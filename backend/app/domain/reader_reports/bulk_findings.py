"""Project formal Bulk contrasts and a bounded set of traceable original result rows."""
import re
from itertools import islice

from app.domain.bio_insights.bulk_results import BULK_DIRECTIONS, bulk_rank_key, bulk_row_class, finite_metric
from app.domain.bio_insights.contracts import BulkSelection
from .bulk_model_readings import add_model_readings, paired_reading, tsv_rows as _rows
from .question import question_text


_EXAMPLES_PER_CONTRAST = 5
_PCA_SCORE_EXAMPLES = 8
_IDENTIFIER = re.compile(r'[A-Za-z0-9_]+(?:[.:-][A-Za-z0-9_]+)*')


def _mentioned(label, question):
    return bool(re.search(r'(?<![A-Za-z0-9_])' + re.escape(label) + r'(?![A-Za-z0-9_])', question, re.I))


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
        if row.get('effect_name') == 'effect_log2fc':
            # Null records a checked source row without a reported standard error.
            se = row.get('lfc_se')
            observation['lfc_se'] = se if finite_metric(se) is not None else None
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


def _legacy_standard_errors(raw, source_rows):
    wanted = {row['original_table_row']: (cid, row['feature_id']) for cid, rows in source_rows.items() for row in rows
              if 'original_table_row' in row and row.get('effect_name') == 'effect_log2fc'
              and row.get('effect_value') is not None and 'lfc_se' not in row}
    if not wanted:
        return {}
    source = _rows(raw)
    if 'lfc_se' not in source.fieldnames:
        return {}
    found = {}
    for line, row in enumerate(islice(source, max(wanted) - 1), 2):
        key = wanted.get(line)
        if key == (row['contrast_id'], row['feature_id']) and finite_metric(row['lfc_se']) is not None:
            found[key] = row['lfc_se']
    return found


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
    standard_errors = {}
    if full and (source_rows is None or text != question_text(scientific.get('report_question'))):
        source_rows = selected_bulk_observations(contrasts, full[1], text, figure_inputs=figure_inputs)
    elif full:
        standard_errors = _legacy_standard_errors(full[1], source_rows)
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
            if row.get('lfc_se') is None:
                row.pop('lfc_se', None)
                key = (cid, row['feature_id'])
                if key in standard_errors:
                    row['lfc_se'] = standard_errors[key]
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
    add_model_readings(result, primary, paired=summary.get('design', {}).get('design') == 'paired')
    return {'contrasts': sorted(result, key=lambda item: not item['requested_comparison'])}


def add_paired_expression_readings(scientific, figures, figure_inputs, read_plot):
    """Attach bounded pairwise observations from the selected expression plot's saved data."""
    summary = scientific.get('summary', {})
    if scientific.get('assay') != 'bulk_rna_counts' or summary.get('design', {}).get('design') != 'paired':
        return
    contrasts = {c['contrast_id']: c for c in summary['contrasts']}
    for number, (figure, image) in enumerate(zip(figures, figure_inputs, strict=True), 1):
        fact = next((f for f in image.get('caption_facts', []) if f.get('figure_type') == 'bulk_expression'), None)
        if not fact or figure['native_source'].get('source_kind') != 'bio_insight_result_member':
            continue
        selection = fact['selection']
        contrast = contrasts.get(selection['contrast_id'])
        if not contrast or selection != contrast['selection']:
            continue
        plot, sha = read_plot(figure)
        if not plot or (plot.get('source_id'), plot.get('selection'), plot.get('figure_type'), plot.get('layer')) != (
                summary['comparison_version_id'], selection, 'bulk_expression', 'model_normalized_counts'):
            continue
        if fact['parameters']['feature_ids'] != [plot['feature']['feature_id']]:
            continue
        rows = ((row.get('donor'), row['condition'], row.get('normalized_counts')) for row in plot['rows'])
        evidence = paired_reading(rows, contrast)
        if evidence:
            evidence.update(feature_id=plot['feature']['feature_id'], measurement=plot['layer'],
                            numerator=contrast['numerator'], denominator=contrast['denominator'], figure_number=number, pairing_field=summary['design'].get('pairing_field'),
                            source_member='plot_data', source_sha256=sha)
            image['caption_facts'] = [*image['caption_facts'], {'paired_expression': evidence}]


def read_expression_plot(assets, db, project, figure):
    """Resolve the plot-data member sharing the frozen PNG's published manifest."""
    import json
    from app.adapters.bio_insights_store import BioInsightsStore, invalid
    from app.domain.bio_insights.results import checked_members

    service = BioInsightsStore(assets)
    source = figure['native_source']
    version = service.require(db, 'bio_insight_result_versions', project, source['result_version_id'])
    if version['manifest_sha256'] != figure['manifest_sha256']:
        raise invalid()
    _, members = checked_members(service, db, project, version)
    if not any(m['id'] == source['source_id'] and m['key'] == 'figure_png'
               and m['sha256'] == figure['document_image']['sha256'] for m in members):
        raise invalid()
    data = next((m for m in members if m['key'] == 'plot_data' and m['format'] == 'json'), None)
    if not data:
        return None, None
    return json.loads(service.objects.read(data)), data['sha256']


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
