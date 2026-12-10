"""Versioned numeric catalogs; provided prose never becomes computed evidence."""
from copy import deepcopy
import re
from app.domain.manuscripts.illustrations import BODY_REFERENCE
from .numeric_review import numbers, value as numeric_value
from .school_record_identifiers import without_record_identifiers

REPORTED_RESULTS_LOCATION = 'reported_results'
REPORTED_RESULTS_INSTRUCTION = '''Numeric context at reported_results contains explicitly user-reported results. Keep the attribution and distinguish these values from system-computed results. Use the exact context alias, path and value for each reported number. The selected material aliases indicate the frozen sources for that report.'''

INSTRUCTION = '''Use numeric contract 2. The source facts are the complete finite list of computed study values. Numeric context c-aliases describe provided methods or frozen illustration text, never computed study findings. Evidence e-aliases only offer quoted literature values pending new human claim review. For every numeric expression other than a valid figure/table identity, use a study_numeric_bindings row with an exact catalog source_alias, fact_path and value; this legacy field now carries typed catalog suggestions. Do not invent paths, change signs or precision, bind a figure/table number as a study fact, or use an evidence alias as a blanket numeric exemption. source_aliases lists only selected s-aliases; c-aliases belong only in binding rows. Keep provided-method statements separate from new study claims where possible. All suggestions remain pending scientific and language review.'''

# INSTRUCTION is frozen for contracts without an explicit instruction revision.
EXACT_INSTRUCTION = INSTRUCTION + '''
Before final serialization, check each final paragraph independently: after excluding valid figure/table identities, the set of numeric strings extracted from its text must exactly equal the set of normalized binding values. No missing or extraneous values are allowed. Repeated occurrences need coverage of that value; several exact catalog tuples may share a value, but every supplied value must actually occur in this paragraph. A qualitative comparison alone does not authorize binding unprinted numerical premises; source_aliases may still trace its selected study sources. Do not insert extra numbers merely to justify unused bindings.
Formula constants are numeric expressions too: n-1, n−1 and (n−1)p contain -1, not 1. If the supplied provided_context catalog contains the matching signed value for this method, copy that exact c-alias/fact_path/value tuple into study_numeric_bindings. It remains provided-method context, never a computed study result. If no suitable tuple exists, keep the unsupported detail explicit rather than inventing a path or result.
For example, given a provided_context tuple {"source_alias":"c1","fact_path":"/numbers/0","value":"-1"} for the stated divisor, text "The divisor is n−1; interpolation uses (n−1)p." has exactly the numeric set {"-1"} and uses that tuple; an empty list or a +1 binding fails. This is a conditional example, not an additional catalog entry. Text "Group B has a higher mean than Group A." has no numeric expressions and needs an empty binding list even if its selected study sources contain means 2.5 and 3.5. A valid Figure 1 identity alone also needs no numeric binding.
The server's check has these executable semantics (numbers normalizes supported signs and whitespace without rounding or equating 3 with 3.0; BODY_REFERENCE removes only valid figure/table identity text):
```python
actual = set(numbers(BODY_REFERENCE.sub('', paragraph['text'])))
supplied = {numeric_value(row['value']) for row in paragraph['study_numeric_bindings']}
assert actual == supplied
```
This equality does not replace exact tuple membership or claim review. Keep literature claims within the supplied quote and reading_scope: one study's abstract or plan does not establish what studies usually do. Attribute the specific quoted study; an e-alias never makes a new generalization, translation or claim verified. All such claims still require new human review.'''


def is_numeric_v2(bundle):
    contract=bundle.get('execution_contract', {})
    return contract.get('schema_version',1)==2 or contract.get('schema_version') in (3,4) and contract.get('numeric_contract_version')==2


def context_facts(bundle):
    return {alias: {(f['fact_path'], f['value']) for f in row['values']}
            for alias, row in bundle.get('local_manifest', {}).get('numeric_context', {}).items()}


def text_facts(text, prefix):
    return [dict(fact_path=f'{prefix}/{i}', value=v)
            for i, v in enumerate(numbers(BODY_REFERENCE.sub('', text)))]


_CARDINALS = {word: str(value) for value, word in enumerate(
    'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split()
)}
_CARDINALS.update(dict(zip('twenty thirty forty fifty sixty seventy eighty ninety'.split(), map(str, range(20, 100, 10)), strict=True)))
_NUMBER_TERM = (r'\b(?:' + '|'.join(_CARDINALS)
                + r'|hundred|thousand|million|billion|trillion|dozen|point|half|halves|quarters?|thirds?|'
                  r'first|second[s]?|fourth[s]?|fifth[s]?|sixth[s]?|seventh[s]?|eighth[s]?|ninth[s]?|tenth[s]?)\b')
_WRITTEN_NUMBER = re.compile(
    r'(?:(?:\b(?:minus|negative|plus|positive)\s+)|(?<!\w)[−-]\s*)?'
    + _NUMBER_TERM + r'(?:[\s\-‑]+(?:and\s+(?:a\s+)?)?' + _NUMBER_TERM + r')*', re.IGNORECASE)


def written_cardinal_values(text):
    """Recognize standalone English cardinals without extracting part of a compound."""
    return [_CARDINALS[term] for match in _WRITTEN_NUMBER.finditer(text)
            if (term := match[0].lower()) in _CARDINALS]


def includes_written_literature_counts(frozen):
    from .frozen import SCI_INITIAL_PROSE_REVISIONS

    if frozen.get('article_instruction_revision') in SCI_INITIAL_PROSE_REVISIONS:
        return True
    skills = (frozen.get('skills_snapshot') or {}).get('trace', {}).get('skills', ())
    return any(skill['name'] == 'narrative-review' and skill['version'] in ('1.1.0', '1.1.1', '1.1.2') for skill in skills)


def add_literature_numbers(evidence, *, include_written_cardinals=False, localized_notation=False):
    for excerpt in evidence:
        quote = excerpt['quote']
        if localized_notation:
            from .literature_numbers import literature_number_facts
            excerpt['numeric_facts'] = literature_number_facts(quote)
        else:
            try:
                excerpt['numeric_facts'] = text_facts(quote, '/quote/numbers')
            except ValueError:
                # Preserve the original projection when reproducing a frozen request.
                excerpt['numeric_facts'] = []
                continue
        if include_written_cardinals:
            excerpt['numeric_facts'].extend(dict(fact_path=f'/quote/cardinals/{i}', value=value)
                                            for i, value in enumerate(written_cardinal_values(quote)))


def add_reported_results(base, request, payload, local, safe_text):
    """Project the explicitly bound report without mixing it into study facts."""
    paragraph = next((paragraph for group in base.get('results_groups', []) if group['id'] == 'reported-result'
                      for paragraph in group['paragraphs'] if paragraph['id'] == 'results:reported'), None)
    if paragraph is None or paragraph['origin'] != 'user_provided' or paragraph.get('citations'):
        return
    source_ids = paragraph['source_ids']
    if not source_ids or not set(source_ids) <= set(request['selected_source_ids']):
        return
    alias = f"c{len(local['numeric_context']) + 1}"
    text = safe_text(paragraph['text'])
    row = dict(kind='provided_context', location=REPORTED_RESULTS_LOCATION, origin='user_provided',
               text=text, values=text_facts(text, '/numbers'))
    local['numeric_context'][alias] = dict(deepcopy(row), source_ids=deepcopy(source_ids))
    source_aliases = [key for key, source_id in local['sources'].items() if source_id in source_ids]
    payload['numeric_context'].append(dict(row, alias=alias, source_aliases=source_aliases))


def add_catalogs(base, request, payload, local, safe_text, *, reviewed_sources=False):
    """Only selected, explicit text projections; never recursively mine prose."""
    from .context import normalize_sections, paragraph_sources_selected
    rows = {}; seen = set()
    selected=set(request['selected_source_ids'])
    def add(text, location, origin):
        text = safe_text(text)
        key = (origin, text)
        if key in seen: return
        seen.add(key)
        values = text_facts(text, '/numbers')
        if values:
            rows['c' + str(len(rows) + 1)] = dict(kind='provided_context', location=location,
                origin=origin, text=text, values=values)
    for section in normalize_sections(base):
        if section['id'] != 'materials_and_methods': continue
        for i, paragraph in enumerate(section['paragraphs']):
            if paragraph.get('origin') == 'user_provided' and not paragraph.get('citations') and paragraph_sources_selected(
                    paragraph, selected, reviewed_sources=reviewed_sources):
                add(paragraph['text'], f'materials_and_methods[{i}]', 'user_provided')
    # A complete old draft can keep its original explicit methods alongside
    # generated sections. These originals retain user origin and selection.
    for i, paragraph in enumerate(base.get('methods', [])):
        if paragraph.get('origin') == 'user_provided' and not paragraph.get('citations') and paragraph_sources_selected(
                paragraph, selected, reviewed_sources=reviewed_sources):
            add(paragraph['text'], f'provided_methods[{i}]', 'user_provided')
    for i, item in enumerate(payload['illustrations']):
        if item['kind'] != 'figure': continue
        for field in ('title', 'caption'):
            if field in item: add(item[field], f'illustrations[{i}].{field}', 'frozen_illustration')
        for j, panel in enumerate(item.get('panels', [])):
            add(panel.get('description', ''), f'illustrations[{i}].panels[{j}]', 'frozen_illustration')
    local['numeric_context'] = deepcopy(rows)
    payload['numeric_contract_version'] = 2
    payload['numeric_context'] = [dict(alias=alias, **row) for alias, row in rows.items()]
    add_literature_numbers(payload['evidence'])


def _catalogs(payload):
    study = {s['alias']: {(f['fact_path'], f['value']) for f in s['facts']} for s in payload['sources']}
    context = {s['alias']: {(f['fact_path'], f['value']) for f in s['values']} for s in payload['numeric_context']}
    literature = {e['alias']: {(f['fact_path'], f['value']) for f in e['numeric_facts']} for e in payload['evidence']}
    return study, context, literature


def output_schema(payload, *, inline_bindings=True):
    from .live_contracts import LiveOutput
    schema = deepcopy(LiveOutput.model_json_schema())
    catalogs = _catalogs(payload)
    choices = []
    has_values = False
    for catalog in catalogs:
        for alias, pairs in catalog.items():
            for path, raw in sorted(pairs):
                # Check the numeric representation without rounding it.
                numeric_value(raw)
                has_values = True
                if inline_bindings:
                    choices.append(dict(type='object', additionalProperties=False,
                        properties={key: dict(type='string', enum=[val]) for key, val in
                            (('source_alias', alias), ('fact_path', path), ('value', raw))},
                        required=['source_alias', 'fact_path', 'value']))
    paragraph = schema['$defs']['LiveParagraph']['properties']
    if choices: schema['$defs']['StudyNumericBinding'] = dict(anyOf=choices)
    elif not has_values: paragraph['study_numeric_bindings']['maxItems'] = 0
    for field, aliases in (('source_aliases', list(catalogs[0])), ('evidence_aliases', list(catalogs[2]))):
        if aliases: paragraph[field]['items'] = dict(type='string', enum=aliases)
        else: paragraph[field]['maxItems'] = 0
    return schema


def validate_bindings(paragraph, payload, *, record_ids=()):
    study, context, literature = _catalogs(payload)
    result = dict(study=[], context=[], literature=[])
    for binding in paragraph['study_numeric_bindings']:
        alias = binding['source_alias']; pair = (binding['fact_path'], binding['value'])
        if alias in study:
            if alias not in paragraph['source_aliases'] or pair not in study[alias]: raise ValueError('Unknown exact study fact')
            kind = 'study'
        elif alias in context:
            if pair not in context[alias]: raise ValueError('Unknown exact provided-context value')
            kind = 'context'
        elif alias in literature:
            if alias not in paragraph['evidence_aliases'] or pair not in literature[alias]: raise ValueError('Unknown exact literature value')
            kind = 'literature'
        else: raise ValueError('Unknown numeric catalog alias')
        result[kind].append(deepcopy(binding))
    numeric_text = without_record_identifiers(BODY_REFERENCE.sub('', paragraph['text']), record_ids)
    actual = set(numbers(numeric_text))
    supplied = {numeric_value(b['value']) for b in paragraph['study_numeric_bindings']}
    if actual != supplied: raise ValueError('Unbound or extraneous numeric expression')
    return result
