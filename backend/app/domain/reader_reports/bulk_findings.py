"""Project formal Bulk contrasts and a bounded set of traceable original result rows."""
import csv
import io
import re
from itertools import islice

from app.domain.bio_insights.bulk_results import BULK_DIRECTIONS, bulk_rank_key, bulk_row_class, finite_metric
from app.domain.bio_insights.contracts import BulkSelection
from .question import question_text


_EXAMPLES_PER_CONTRAST = 5
_PCA_SCORE_EXAMPLES = 8
_IDENTIFIER = re.compile(r'[A-Za-z0-9_]+(?:[.:-][A-Za-z0-9_]+)*')


def _mentioned(label, question):
    return bool(re.search(r'(?<![A-Za-z0-9_])' + re.escape(label) + r'(?![A-Za-z0-9_])', question, re.I))


def _rows(raw):
    return csv.DictReader(io.TextIOWrapper(io.BytesIO(raw), encoding='utf-8-sig', newline=''), delimiter='\t')


def _observation(row, selection, *, named):
    effect = finite_metric(row.get('effect_value'))
    category = bulk_row_class(row, selection)
    observation = dict(feature_id=row['feature_id'], symbol=row.get('symbol'), requested_feature=named,
                       test_status=row['test_status'], effect_name=row.get('effect_name'), effect_unit=row.get('effect_unit'),
                       effect_value=None if row.get('effect_value') == '' else row.get('effect_value'),
                       q_column=selection.q_column,
                       q_value=None if row.get(selection.q_column) == '' else row.get(selection.q_column),
                       meets_selection=category in BULK_DIRECTIONS and selection.direction in ('both', category))
    if row.get('reason'):
        observation['reason'] = row['reason']
    if effect is not None:
        observation['direction'] = 'up' if effect > 0 else 'down' if effect < 0 else 'zero'
    return observation


def _plotted_features(contrasts, figure_inputs):
    selections = {c['contrast_id']: c['selection'] for c in contrasts}
    plotted = {cid: {} for cid in selections}
    for number, figure in enumerate(figure_inputs, 1):
        for fact in figure.get('caption_facts', []):
            if fact.get('figure_type') != 'bulk_expression':
                continue
            selection = fact.get('selection') or {}
            cid = selection.get('contrast_id')
            if selection == selections.get(cid):
                for feature in fact.get('parameters', {}).get('feature_ids', ()):
                    plotted[cid].setdefault(feature, []).append(number)
    return plotted


def selected_bulk_observations(contrasts, raw, question, *, figure_inputs=()):
    """Match exact feature IDs or symbols, then fill remaining slots with the reviewed ranking."""
    tokens = {token.casefold() for token in _IDENTIFIER.findall(question_text(question))}
    selected = {c['contrast_id']: BulkSelection.model_validate(c['selection']) for c in contrasts}
    ranks = {c['contrast_id']: {r['feature_id']: i for i, r in enumerate(c['top_rows'][:_EXAMPLES_PER_CONTRAST])}
             for c in contrasts}
    missing_directions = {
        c['contrast_id']: {d for d in BULK_DIRECTIONS if c['selection']['direction'] in ('both', d) and c['counts'].get(d)}
        - {row.get('direction') for row in c['top_rows'][:_EXAMPLES_PER_CONTRAST]} for c in contrasts}
    representatives = {cid: {} for cid in selected}
    best = {cid: [] for cid in selected}
    plotted = _plotted_features(contrasts, figure_inputs)
    plot_rows = {cid: {} for cid in selected}
    for line, row in enumerate(_rows(raw), 2):
        cid = row['contrast_id']
        if cid not in selected:
            continue
        feature = row['feature_id']
        named = feature.casefold() in tokens or (row.get('symbol') or '').casefold() in tokens
        if feature in plotted[cid]:
            plot_rows[cid][feature] = dict(_observation(row, selected[cid], named=named),
                                           original_table_row=line, figure_feature_only=True)
        if missing_directions[cid]:
            direction = bulk_row_class(row, selected[cid])
            if direction in missing_directions[cid]:
                score = bulk_rank_key(row, selected[cid])
                previous = representatives[cid].get(direction)
                if previous is None or score < previous[0]:
                    representatives[cid][direction] = (score, dict(
                        _observation(row, selected[cid], named=named), original_table_row=line))
        if not named and feature not in ranks[cid]:
            continue
        # Named rows also include nonsignificant and excluded features, with their actual test status.
        rank = (not named, ranks[cid].get(feature, _EXAMPLES_PER_CONTRAST), line)
        items = best[cid]
        if len(items) < _EXAMPLES_PER_CONTRAST or rank < items[-1][0]:
            items.append((rank, dict(_observation(row, selected[cid], named=named), original_table_row=line)))
            items.sort(key=lambda item: item[0])
            del items[_EXAMPLES_PER_CONTRAST:]
    results = {cid: [observation for _, observation in items] for cid, items in best.items()}
    for cid, examples in results.items():
        for direction, (_, example) in representatives[cid].items():
            if any(row.get('direction') == direction and row['meets_selection'] for row in examples):
                continue
            if len(examples) == _EXAMPLES_PER_CONTRAST:
                if examples[-1]['requested_feature']:
                    continue
                examples.pop()
            examples.append(example)
        retained = {row['feature_id'] for row in examples}
        examples.extend(row for feature, row in plot_rows[cid].items() if feature not in retained)
    return results


def bulk_contrast_evidence(scientific, tables, *, question='', figure_inputs=()):
    from app.adapters.research_results_xlsx import result_cell_location

    summary = scientific.get('summary', {})
    version, contrasts = summary.get('comparison_version_id'), summary.get('contrasts')
    if not version or not contrasts:
        return {}
    text = question_text(question)
    primary = [(table, raw) for table, raw in tables
               if table['source'].get('source_kind') == 'bio_insight_result_member'
               and table['source'].get('result_version_id') == version]
    full = next((entry for entry in primary if entry[0]['key'] == 'comparison_results'), None)
    source_rows = scientific.get('bulk_source_observations')
    if source_rows is None and full:
        source_rows = selected_bulk_observations(contrasts, full[1], text, figure_inputs=figure_inputs)
    plotted = _plotted_features(contrasts, figure_inputs)
    result = []
    for contrast in contrasts:
        cid, selection = contrast['contrast_id'], contrast['selection']
        selected = next((entry for entry in primary if entry[0]['source'].get('selection') == selection), None)
        if source_rows is not None:
            observations = [dict(row) for row in source_rows[cid]
                            if not row.get('figure_feature_only') or row['feature_id'] in plotted[cid]]
        elif selected:
            # Legacy snapshots may retain a filtered workbook table without the original comparison.
            observations = selected_bulk_observations([contrast], selected[1], text, figure_inputs=figure_inputs)[cid]
            for row in observations:
                row.pop('original_table_row')
        else:
            reviewed = BulkSelection.model_validate(selection)
            observations = [_observation(row, reviewed, named=False) for row in contrast['top_rows'][:_EXAMPLES_PER_CONTRAST]]
        selected_lines = {}
        if not full and selected and observations:
            features = {o['feature_id'] for o in observations}
            selected_lines = {r['feature_id']: i for i, r in enumerate(_rows(selected[1]), 2) if r['feature_id'] in features}
        for row in observations:
            row.pop('figure_feature_only', None)
            if row['feature_id'] in plotted[cid]:
                row['figure_numbers'] = plotted[cid][row['feature_id']]
            line = row.get('original_table_row') if full else selected_lines.get(row['feature_id'])
            if line is not None:
                table = full[0] if full else selected[0]
                row['worksheet'], row['worksheet_row'] = result_cell_location(table['worksheets'], line - 1)
        units = contrast.get('units') or {}
        result.append(dict(contrast_id=cid, numerator=contrast['numerator'], denominator=contrast['denominator'],
                           requested_comparison=_mentioned(cid, text) or all(
                               _mentioned(contrast[key], text) for key in ('numerator', 'denominator')),
                           counts=contrast['counts'], selection=selection,
                           units={k: units[k] for k in ('observation_level', 'inference_scope', 'n_numerator',
                               'n_denominator', 'complete_pairs', 'biological_n') if k in units},
                           original_result_table='comparison_results', observations=observations))
    return {'contrasts': sorted(result, key=lambda item: not item['requested_comparison'])}


def bulk_pca_evidence(tables, figures):
    """Link the two axes of a native sample PCA to its own processed dataset, independently of contrasts."""
    from app.adapters.research_results_xlsx import result_cell_location

    evidence = []
    for number, figure in enumerate(figures, 1):
        if figure['document_image']['key'] != 'pca_png':
            continue
        origin = figure.get('native_source') or {}
        version = origin.get('processed_version_id')
        if origin.get('source_kind') != 'bio_analysis_artifact' or not version:
            continue
        processed = [(table, raw) for table, raw in tables
                     if table['source'].get('source_kind') == 'bio_analysis_artifact'
                     and table['source'].get('processed_version_id') == version]
        qc = next((raw for table, raw in processed if table['key'] == 'sample_qc'), None)
        pca = {'figure_number': number}
        for table, raw in processed:
            key = table['key']
            if key not in ('pca_scores', 'pca_variance_ratio'):
                continue
            rows = _rows(raw)
            data = []
            if key == 'pca_scores':
                pca['sample_score_count'] = table['expected_rows']
                # Identifiers are used only for the local join. Readers can look up the exact rows.
                examples = list(islice(rows, _PCA_SCORE_EXAMPLES))
                samples = {row['sample_id'] for row in examples}
                groups = {row['sample_id']: row['condition'] for row in _rows(qc)
                          if row['sample_id'] in samples and row.get('condition')} if qc else {}
                values = ((i, dict(pc1=row['pc1'], pc2=row['pc2']) |
                           ({'condition': groups[row['sample_id']]} if row['sample_id'] in groups else {}))
                          for i, row in enumerate(examples, 1))
            else:
                values = ((i, dict(component=row['component'], variance_ratio=row['variance_ratio']))
                          for i, row in enumerate(rows, 1) if row['component'] in ('1', '2'))
            for i, row in values:
                row['worksheet'], row['worksheet_row'] = result_cell_location(table['worksheets'], i)
                data.append(row)
            pca['sample_scores' if key == 'pca_scores' else 'axes'] = data
        if 'axes' in pca or 'sample_scores' in pca:
            evidence.append(pca)
    return evidence
