"""Describe observed within-pair counts and stored fit diagnostics for selected Bulk features."""
import csv
import io

from openpyxl.utils import get_column_letter

from app.adapters.research_results_xlsx import result_cell_location
from app.domain.bio_insights.bulk_results import finite_metric


def tsv_rows(raw):
    return csv.DictReader(io.TextIOWrapper(io.BytesIO(raw), encoding='utf-8-sig', newline=''), delimiter='\t')


def _display_pair(left, right, *, counts=False):
    """Round for report prose, retaining a difference even on either side of one."""
    # Three significant digits, or whole normalized counts for larger values.
    digits = [max(3, len(str(int(value)))) if counts else 3 for value in (left, right)]
    for extra in range(15):  # At 17 significant digits a finite float round-trips.
        a, b = (float(format(value, f'.{precision + extra}g'))
                for value, precision in zip((left, right), digits))
        if a != b or left == right:
            break
    return tuple(int(value) if counts and value.is_integer() else value for value in (a, b))


def paired_reading(rows, contrast, *, locate_pair=None):
    """Compare the two condition values within each frozen pairing unit."""
    numerator, denominator = contrast['numerator'], contrast['denominator']
    design_pairs = contrast['units'].get('complete_pairs')
    if not design_pairs:
        return None
    # The model writer stores the design's actual pairing field under 'donor'.
    groups = {}
    for group, condition, value in rows:
        if condition not in (numerator, denominator):
            continue
        if not group:
            return None
        values = groups.setdefault(group, {})
        if condition in values:
            return None
        values[condition] = finite_metric(value)
    if len(groups) > design_pairs:
        return None
    observed = {key: (group[numerator], group[denominator]) for key, group in groups.items()
                if group.get(numerator) is not None and group.get(denominator) is not None}
    pairs = observed.values()
    if not pairs:
        return None
    high = sum(a > b for a, b in pairs)
    low = sum(a < b for a, b in pairs)
    shown = {pair: _display_pair(*pair, counts=True) for pair in pairs}
    a_values, b_values = zip(*shown.values())
    ratios = [(a / b, a, b, unit) for unit, (a, b) in observed.items() if b > 0]
    ratio_evidence = {'observed_pairs': len(ratios)}
    examples = []
    if ratios:
        low_ratio, high_ratio = min(ratios), max(ratios)
        values = [_display_pair(item[0], 1)[0] for item in (low_ratio, high_ratio)]
        if values[0] == values[1] and low_ratio[0] != high_ratio[0]:
            values = _display_pair(low_ratio[0], high_ratio[0])
        for key, ratio, (_, a, b, unit) in zip(('lowest', 'highest'), values, (low_ratio, high_ratio)):
            shown_a, shown_b = shown[a, b]
            ratio_evidence[key] = dict(ratio=ratio, numerator_value=shown_a, denominator_value=shown_b)
            examples.append(unit)
    summary = dict(design_pairs=design_pairs, observed_pairs=len(pairs), numerator_higher=high, numerator_lower=low,
                   equal=len(pairs)-high-low, numerator_range=[min(a_values), max(a_values)],
                   denominator_range=[min(b_values), max(b_values)], within_pair_ratio=ratio_evidence)
    if locate_pair:
        zero = next((unit for unit, (_, b) in observed.items() if b == 0), None)
        if zero is not None:
            examples.append(zero)
        summary['observed_pair_examples'] = [locate_pair(unit) for unit in dict.fromkeys(examples)]
        summary['within_pair_ratio'] = {k: v['ratio'] if isinstance(v, dict) else v for k, v in ratio_evidence.items()}
    return summary


def _worksheet_row(table, data_row):
    worksheet, line = result_cell_location(table['worksheets'], data_row)
    return dict(worksheet=worksheet, worksheet_row=line)


def _attach_convergence(entry, selected):
    table, raw = entry
    flags = ('_LFC_converged', '_genewise_converged', '_MAP_converged')
    for number, row in enumerate(tsv_rows(raw), 1):
        observation = selected.get((row['contrast_id'], row['feature_id']))
        if observation is not None and row['tested'] in ('True', 'False'):
            observation['model_convergence'] = dict(_worksheet_row(table, number), tested=row['tested'] == 'True',
                flags={key: row[key] == 'True' for key in flags if row.get(key) in ('True', 'False')})


def _count_reading(row, table_row, columns, samples, sample_rows, contrast):
    def locate_pair(unit):
        members = {}
        for role in ('numerator', 'denominator'):
            uid, sheet, line = sample_rows[unit, contrast[role]]
            members[role] = dict(value=row[uid], cell=f'{columns[uid]}{table_row}', metadata_worksheet=sheet, metadata_row=line)
        return members

    values = ((s['donor'], s['condition'], row[s['unit_id']]) for s in samples)
    return paired_reading(values, contrast, locate_pair=locate_pair)


def _attach_counts(tables, selected, contrasts):
    metadata, raw = tables['model_sample_metadata']
    samples = list(tsv_rows(raw))
    # A reviewed Bulk result fits one shared model. Matrix columns identify units within that fit.
    model_ids = {sample.get('model_id') for sample in samples}
    if len(model_ids) != 1 or not all(model_ids):
        return
    model = model_ids.pop()
    unit_ids = {sample['unit_id'] for sample in samples}
    if len(unit_ids) != len(samples) or '' in unit_ids:
        return
    targets = {}
    for (cid, feature), observation in selected.items():
        if observation['test_status'] == 'tested':
            targets.setdefault(feature, []).append((contrasts[cid], observation))
    if not targets:
        return
    sample_rows = {(s['donor'], s['condition']): (s['unit_id'], *result_cell_location(metadata['worksheets'], i))
                   for i, s in enumerate(samples, 1)}
    for key, layer in [('model_normalized_counts', 'normalized'), ('model_counts', 'raw')]:
        if key not in tables:
            continue
        table, raw = tables[key]
        matrix = tsv_rows(raw)
        if set(matrix.fieldnames) != unit_ids | {'model_id', 'feature_id'}:
            continue
        columns = {uid: get_column_letter(i) for i, uid in enumerate(matrix.fieldnames, 1)}
        remaining = set(targets)
        for number, row in enumerate(matrix, 1):
            feature = row['feature_id']
            if row['model_id'] != model or feature not in remaining:
                continue
            location = _worksheet_row(table, number)
            for contrast, observation in targets[feature]:
                summary = _count_reading(row, location['worksheet_row'], columns, samples, sample_rows, contrast)
                if summary:
                    observation.setdefault('within_pair_counts', {})[layer] = summary | location
                    contrast['paired_sample_metadata_worksheets'] = metadata['worksheets']
            remaining.remove(feature)
            if not remaining:
                break


def add_model_readings(contrasts, primary, *, paired):
    """Use only the selected worksheets of this comparison. Unit and model IDs stay in the local join."""
    tables = {table['key']: (table, raw) for table, raw in primary}
    selected = {}
    for contrast in contrasts:
        examples = contrast['observations']
        focus = [row for row in examples if row['requested_feature']] or examples[:1]
        for row in focus:
            selected[contrast['contrast_id'], row['feature_id']] = row
    if not selected:
        return
    if 'model_convergence' in tables:
        _attach_convergence(tables['model_convergence'], selected)
    if paired and 'model_sample_metadata' in tables:
        _attach_counts(tables, selected, {c['contrast_id']: c for c in contrasts})
