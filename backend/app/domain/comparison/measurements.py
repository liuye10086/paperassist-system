"""Row audits retain source rows. A paired inference uses matched observational units."""


# The kernel records zero removals for signed ranks only. A paired t
# test keeps equal measurements and does not count how many were equal.
PAIRED_T_EXCLUSIONS = ('因差值为零排除的配对数', 'Pairs excluded for a zero difference')
ZERO_PAIRS = ('零差值完整对数', 'Complete pairs with zero difference')


def saved_pair_labels(result, payload, expected_sha):
    """Recover the old label only when the complete historical digest matches."""
    if (result.get('selection', {}).get('method') != 'paired_t'
            or 'comparison.zero_count' not in payload['facts']):
        return payload
    from app.domain.external_processing import digest
    if digest(payload) == expected_sha:
        return payload
    zero = payload['facts']['comparison.zero_count']
    old = {**zero, 'label': ZERO_PAIRS[payload['language'] == 'en']}
    archived = {**payload, 'facts': {**payload['facts'], 'comparison.zero_count': old}}
    return archived if digest(archived) == expected_sha else payload


def long_pair(selection):
    return selection.get('design') == 'paired' and (selection.get('data_roles') or {}).get('structure') == 'paired_long'


def comparison_count(result):
    if result['selection']['design'] == 'paired':
        return result['statistics']['sample_sizes'][0]
    return result['check']['valid_count']


def paired_direction(selection):
    if selection['design'] == 'paired':
        return 'first_minus_second' if long_pair(selection) else selection.get('paired_direction', 'before_minus_after')
    return None


def measurement_fields(result):
    """Only the measured endpoint is a field in a long pair. Times are group labels."""
    selection = result['selection']
    if not long_pair(selection):
        return [v for v in result['variables'] if v['column'] != selection.get('id_column')]
    column = selection['numeric_column']
    check = result['analysis_context']['plan']['check']
    fields = check.get('data_check', check)['selected_fields']
    name = next(field['name'] for field in fields if field['letter'] == column)
    return [dict(column=column, name=name, unit=selection['unit'])]


def comparison_variables(result, labels):
    return [{**field, 'name': labels['field:' + field['column']], 'unit': labels['unit:' + field['column']]}
            for field in measurement_fields(result)]
