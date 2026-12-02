from copy import deepcopy

import pytest

from app.domain.manuscript_writing.bundle import DOCUMENT_EXCERPT_LIMIT, document_excerpt
from app.domain.manuscript_writing.live_review_candidate import prepare
from app.domain.manuscript_writing.method_document_numbers import add_method_document_context
from app.domain.manuscript_writing.numeric_contract import validate_bindings
from tests.domain.test_writing_numeric_context_review import context_case


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


def source(identity, role, items):
    return dict(id=identity, kind='document_version', role=role, content=dict(items=items))


def project(sources, selected_ids):
    local = dict(sources={}, numeric_context={'c1': {'location': 'old context'}})
    payload = dict(numeric_context=[dict(alias='c1')], sources=[], evidence=[])
    for i, item in enumerate((s for s in sources if s['id'] in selected_ids), 1):
        alias = f's{i}'
        local['sources'][alias] = item['id']
        payload['sources'].append(dict(alias=alias, role=item['role'], kind=item['kind'], facts=[],
                                       **document_excerpt(item)))
    add_method_document_context(dict(sources=sources), payload, local)
    return payload, local


def test_method_counts_keep_their_source_original_paragraph_unit_and_island_order():
    cohort = 'The archive contains 344 records, including 152 Adélie adult records.'
    nests = 'Complete nests on Biscoe, Dream and Torgersen numbered 9, 8 and 8.'
    methods = source('method-version', 'methods', [dict(kind='text', text=cohort),
        dict(kind='text', text='Unconfirmed estimate 21', review_action='unreadable'),
        dict(kind='text', text=nests)])
    other = source('other-version', 'user_results', [dict(kind='text', text='An observed difference of 77 g.')])
    omitted = source('omitted-version', 'methods', [dict(kind='text', text='Separate sampling of 200 animals.')])
    payload, local = project([other, methods, omitted], ['method-version', 'other-version'])
    assert [context['alias'] for context in payload['numeric_context']] == ['c1', 'c2', 'c3']
    for i, (text, values, position) in enumerate([(cohort, ['344', '152'], 0), (nests, ['9', '8', '8'], 2)], 2):
        expected = dict(kind='provided_context', source_role='methods', origin='user_provided',
                        location=f's2.content.items[{position}]', text=text,
                        values=[dict(fact_path=f'/numbers/{j}', value=value) for j, value in enumerate(values)])
        assert payload['numeric_context'][i - 1] == dict(expected, alias=f'c{i}', source_aliases=['s2'])
        assert local['numeric_context'][f'c{i}'] == dict(expected, source_ids=['method-version'])
    assert all(not s['facts'] for s in payload['sources'])
    binding = dict(source_alias='c3', fact_path='/numbers/2', value='8')
    numeric_payload = dict(payload, numeric_context=payload['numeric_context'][1:])
    classified = validate_bindings(dict(text='Torgersen contributed 8 nests.', source_aliases=[],
                                   evidence_aliases=[], study_numeric_bindings=[binding]), numeric_payload)
    assert classified == dict(study=[], context=[binding], literature=[])


def test_cut_or_ambiguous_paragraph_does_not_authorize_a_partial_number_or_hide_other_methods():
    safe = 'The matching unit was a nest with 2 adults.'
    ambiguous = 'Unresolved instrument tolerance ±3 mm.'
    # Only the prefix of the final number fits into the authorized excerpt.
    offset = DOCUMENT_EXCERPT_LIMIT - len(ambiguous) - len(safe) - 3
    clipped = 'x' * offset + '4512 adults.'
    method = source('method-version', 'methods', [dict(kind='text', text=t) for t in (ambiguous, safe, clipped)])
    payload, local = project([method], ['method-version'])
    assert payload['sources'][0]['document_excerpt'].endswith('4')
    assert [row['text'] for row in payload['numeric_context'][1:]] == [safe]
    assert local['numeric_context']['c2']['values'] == [dict(fact_path='/numbers/0', value='2')]


def test_unresolved_tolerance_does_not_erase_clear_counts_in_the_same_method_paragraph():
    text = 'We screened 344 records. The tolerance was ±3 mm; 152 records concerned breeding adults.'
    method = source('method-version', 'methods', [dict(kind='text', text=text)])
    payload, _ = project([method], ['method-version'])
    assert [(row['text'], row['values']) for row in payload['numeric_context'][1:]] == [(text, [
        dict(fact_path='/numbers/0', value='344'), dict(fact_path='/numbers/1', value='152')])]


def test_approved_method_binding_retains_document_identity_without_requiring_a_paper_plan():
    raw, snapshot, bundle, body, resolve = context_case()
    assert not raw.get('paper_plan')
    bundle['execution_contract']['sci_numeric_catalog_version'] = 1
    local = bundle['local_manifest']
    local['sources']['s2'] = 'method-version'
    row = local['numeric_context']['c1']
    row.update(location='s2.content.items[3]', source_role='methods', source_ids=['method-version'])
    candidate, _ = prepare(raw, snapshot, bundle, body, resolve)
    paragraph = candidate['sections'][2]['paragraphs'][0]
    assert paragraph['source_ids'] == [local['sources']['s1'], 'method-version']
    assert paragraph['numeric_bindings'][1]['kind'] == 'context'
    # Old frozen contracts keep their original source attribution.
    historical = deepcopy(bundle)
    del historical['execution_contract']['sci_numeric_catalog_version']
    old, _ = prepare(raw, snapshot, historical, body, resolve)
    assert old['sections'][2]['paragraphs'][0]['source_ids'] == [local['sources']['s1']]
