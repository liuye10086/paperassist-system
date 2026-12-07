"""Evidence about individual pairs available in the selected statistical result."""
from collections import Counter

from .narrative import localized


def paired_readings(sources, language):
    readings = []
    for index, source in enumerate(sources, 1):
        result = source.content['result']
        selection = result.get('selection', {})
        if result.get('result_type') != 'group_comparison' or selection.get('design') != 'paired':
            continue
        audit = result.get('row_audit', {})
        design = result.get('analysis_context', {}).get('plan', {}).get('research_request', {})
        reading = dict(analysis=index, source_sheet=selection.get('sheet_name'),
                       declared_design={key: design[key] for key in ('population', 'observation_unit', 'study_design',
                                                                    'relationship_description') if design.get(key)},
                       original_columns={name: selection[name] for name in ('before_column', 'after_column') if name in selection},
                       unit=selection.get('unit', ''))
        if 'excluded_rows' in audit:
            missing = audit['excluded_rows']
            reading.update(excluded_by_reason=dict(Counter(r['reason'] for r in missing)),
                           excluded_source_row_examples=[{k: row[k] for k in ('row', 'coordinates', 'reason') if k in row}
                                                         for row in missing[:8]],
                           excluded_rows_total=len(missing),
                           audit_worksheet=localized(language, f'分析{index:02d} 纳入排除明细', f'Run {index:02d} Record audit'))
        plot = source.content.get('frozen_plot') or {}
        rows = plot.get('group_rows', [])
        values = plot.get('groups', [])
        included = audit.get('included_rows', [])
        if len(rows) == len(values) == 2 and included and all(
                group_rows == included and len(group_values) == len(included)
                for group_rows, group_values in zip(rows, values)):
            differences = [before - after for before, after in zip(*values)]
            reading['before_minus_after'] = dict(
                pairs=len(differences), positive=sum(d > 0 for d in differences),
                zero=differences.count(0), negative=sum(d < 0 for d in differences),
                minimum=min(differences), maximum=max(differences),
                worksheet=localized(language, f'分析{index:02d} 原始绘图取值', f'Run {index:02d} Saved plot data'))
        readings.append(reading)
    return readings
