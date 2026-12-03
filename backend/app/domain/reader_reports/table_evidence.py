"""Project scientific evidence from verified native tables and source metadata."""

import csv
import io
import json
import re
from itertools import islice


MAX_BULK_EXAMPLES = 12
MAX_TRAJECTORY_ROWS = 24


def _rows(entry):
    table, raw = entry
    delimiter = '\t' if table['format'] == 'tsv' else ','
    return csv.DictReader(io.StringIO(raw.decode('utf-8-sig')), delimiter=delimiter)


def _input_counts(tables, version, features):
    counts = next((entry for entry in tables if entry[0]['key'] == 'model_counts'
                   and entry[0]['source'].get('result_version_id') == version), None)
    if counts is None or not features:
        return {}
    rows = _rows(counts)
    if 'model_id' not in rows.fieldnames:
        return {}
    totals = {}
    for row in rows:
        feature = row['feature_id']
        if feature not in features:
            continue
        values = [value for column, value in row.items() if column not in ('model_id', 'feature_id')]
        if not values or not all(values):
            continue
        try:
            totals[feature] = sum(map(int, values))
        except ValueError:
            continue
        if totals.keys() == features:
            break
    return totals


def _bulk_testing_limits(scientific, tables):
    selected = {contrast['contrast_id'] for contrast in scientific.get('summary', {}).get('contrasts', [])}
    comparison = next((entry for entry in tables if entry[0]['key'] == 'comparison_results'), None)
    if comparison is None or not selected:
        return []
    rows = (row for row in _rows(comparison) if row['contrast_id'] in selected and row.get('reason'))
    examples = [dict(contrast=row['contrast_id'], feature=row['feature_id'], status=row['test_status'], reason=row['reason'])
                for row in islice(rows, MAX_BULK_EXAMPLES)]
    needed = {row['feature'] for row in examples if row['reason'] == 'minimum_total_counts'}
    version = comparison[0]['source'].get('result_version_id')
    totals = _input_counts(tables, version, needed)
    for row in examples:
        if row['reason'] == 'minimum_total_counts' and row['feature'] in totals:
            row['model_input_total_count'] = totals[row['feature']]
            row['model_input_count_scope'] = 'model_cohort'
    return examples


def _trajectory_row(row):
    return dict(cluster=row['cluster'], lineage=row['lineage_id'], pseudotime=row['pseudotime'] or None,
                weight=row['weight'] or None, covered=row['covered'].lower() == 'true')


def _numbered_groups(question, label):
    numbers = r'\d+(?:\s*(?:[,，、]?\s*(?:and|or|versus|vs\.?|和|及|与)|[,，、&])\s*\d+)*'
    matches = re.findall(rf'(?:{label})\s*({numbers})(?![A-Za-z0-9_])', question, re.I)
    return {number for match in matches for number in re.findall(r'\d+', match)}


def _requested_trajectory_rows(entry, question):
    from app.adapters.research_results_xlsx import result_cell_location
    from .question import question_text

    question = question_text(question)
    clusters = _numbered_groups(question, r'簇|分群|(?<![A-Za-z0-9_])clusters?')
    lineages = {label.casefold() for label in
                re.findall(r'(?<![A-Za-z0-9_])(?:L\d+|Lineage\d+)(?![A-Za-z0-9_])', question, re.I)}
    for number in _numbered_groups(question, r'谱系|(?<![A-Za-z0-9_])lineages?\s+'):
        lineages.update(('l' + number, 'lineage' + number))
    if not (clusters or lineages):
        return []
    groups = {}
    size = 0
    for index, row in enumerate(_rows(entry), 1):
        cluster, lineage = row['cluster'], row['lineage_id'].casefold()
        if (clusters and cluster not in clusters) or (lineages and lineage not in lineages):
            continue
        key = (cluster if clusters else None, lineage if lineages else None)
        if size == MAX_TRAJECTORY_ROWS:
            # Preserve room for later requested groups in a table ordered by lineage or cluster.
            largest = max(groups.values(), key=len)
            if len(groups.get(key, ())) >= len(largest) - 1:
                continue
            largest.pop()
        else:
            size += 1
        groups.setdefault(key, []).append((index, row))
    examples = []
    for index, row in sorted(item for group in groups.values() for item in group):
        sheet, number = result_cell_location(entry[0]['worksheets'], index)
        examples.append(dict(_trajectory_row(row), worksheet=sheet, worksheet_row=number))
    return examples


def _trajectory(tables, *, question=None):
    trajectory = next((entry for entry in tables if entry[0]['key'] == 'trajectory_results'), None)
    if trajectory is None:
        return {}
    count = trajectory[0]['expected_rows']
    evidence = {'row_count': count}
    if count <= MAX_TRAJECTORY_ROWS:
        evidence['rows'] = [_trajectory_row(row) for row in _rows(trajectory)]
    elif question:
        examples = _requested_trajectory_rows(trajectory, question)
        if examples:
            evidence['requested_row_examples'] = examples
    units = next((entry for entry in tables if entry[0]['key'] == 'topic_units'
                  and entry[0]['source'].get('result_version_id') == trajectory[0]['source'].get('result_version_id')), None)
    if units is not None:
        samples = {sample for row in _rows(units) for sample in json.loads(row['samples']) if sample}
        if samples:
            evidence['known_selected_sample_count'] = len(samples)
    return evidence


def native_science(snapshot):
    sources = snapshot.get('finding', {}).get('content', {}).get('sources', [])
    if len(sources) != 1 or sources[0].get('source_kind') != 'bio_report_context':
        return {}
    return sources[0]['content']


def trajectory_import_counts(assets, db, project, snapshot):
    """Read aggregate input dimensions after the report freeze has checked its source lineage."""
    scientific = native_science(snapshot)
    if scientific.get('assay') != 'slingshot':
        return {}
    processed_id = scientific['study_design'].get('processed_source_id')
    if not processed_id:
        return {}

    from app.adapters.bio_analysis_store import BioAnalysisStore

    store = BioAnalysisStore(assets)
    _, processed, _ = store.processed_record(db, project, processed_id, verify_raw_bytes=False)
    raw = processed.get('raw_source') or processed['identity']['raw_source']
    _, manifest = store.raw_store.require_version(db, project, raw['dataset_id'], raw['dataset_version_id'])
    if manifest['assay'] != 'single_cell':
        return {}
    counts = {'feature_count': manifest['input_shape']['features']}
    if manifest.get('samples'):
        counts['library_count'] = len(manifest['samples'])
    return counts


def _cluster_counts(tables, figures):
    from app.adapters.reader_report_presentation import cluster_summary_column, report_table

    summaries = []
    for table, raw in tables:
        if not cluster_summary_column(table):
            continue
        _, (column, counts) = report_table(table, raw, summarize=True)
        version = table['source']['processed_version_id']
        unit = 'spot' if column == 'spots' else 'cell'
        numbers = [
            number for number, figure in enumerate(figures, 1)
            if unit == 'spot'
            and figure['document_image']['key'] in ('spatial_cluster_png', 'spatial_clusters_png')
            and figure['native_source'].get('processed_version_id') == version
        ]
        rows = [{'cluster': cluster, 'observations': int(count)} for cluster, count in counts]
        summaries.append({
            'observation_unit': unit, 'rows': rows,
            'total_observations': sum(row['observations'] for row in rows),
            'worksheet': table['worksheets'][0], 'worksheet_range': f'A2:C{len(rows) + 1}',
            'figure_numbers': numbers,
            'inference_scope': 'exploratory clusters within the selected observations',
        })
    if len(summaries) == 1:
        return {'cluster_summary': summaries[0]}
    return {'cluster_summaries': summaries} if summaries else {}


def _trajectory_location(scientific, tables, figures, figure_inputs):
    table = next((table for table, _ in tables if table['key'] == 'trajectory_results'), None)
    if table is None:
        return {}
    version = table['source']['result_version_id']
    numbers = []
    for index, figure in enumerate(figures):
        key = figure['document_image']['key']
        if key == 'topic_plot' and figure['native_source'].get('result_version_id') == version:
            numbers.append(index + 1)
        elif key == 'figure_png' and index < len(figure_inputs):
            captions = figure_inputs[index].get('caption_facts', [])
            if any(
                isinstance(methods := fact.get('methods'), dict)
                and methods.get('figure_type') == 'topic_slingshot'
                and methods.get('source_id') == version and methods.get('analysis_recomputed') is False
                for fact in captions
            ):
                numbers.append(index + 1)
    location = {'observation_unit': 'cell', 'worksheet': table['worksheets'][0], 'figure_numbers': numbers,
                'inference_scope': 'relative pseudotime within each fitted lineage'}
    if len(table['worksheets']) > 1:
        location['continuation_worksheets'] = table['worksheets'][1:]
    if 'selected_cells' in scientific.get('summary', {}):
        location['selected_cell_count'] = scientific['summary']['selected_cells']
    return location


def project_table_evidence(snapshot, table_raws, *, trajectory_import=None, source_linked=False,
                           question='', figure_inputs=()):
    scientific = native_science(snapshot)
    if not scientific:
        return {}
    all_tables = list(zip(snapshot['tables'], table_raws, strict=True))
    if source_linked:
        from app.adapters.research_results_xlsx import result_worksheet_names

        all_tables = [(dict(table, worksheets=names), raw)
                      for (table, raw), names in zip(all_tables, result_worksheet_names(snapshot['tables']), strict=True)]
    tables = [(table, raw) for table, raw in all_tables if table['source'].get('source_kind') == 'bio_insight_result_member']
    if scientific.get('assay') == 'bulk_rna_counts':
        version = scientific.get('summary', {}).get('comparison_version_id')
        if source_linked and version:
            tables = [entry for entry in tables if entry[0]['source'].get('result_version_id') == version]
        limits = _bulk_testing_limits(scientific, tables)
        result = {'bulk_testing_limits': limits} if limits else {}
        if source_linked:
            from app.domain.bio_insights.contracts import BULK_CONTRAST_FIGURES
            from .bulk_findings import bulk_contrast_evidence, bulk_pca_evidence

            comparisons = bulk_contrast_evidence(scientific, all_tables, question=question, figure_inputs=figure_inputs)
            if comparisons:
                for contrast in comparisons['contrasts']:
                    numbers = [number for number, figure in enumerate(figure_inputs, 1)
                               if any(fact.get('figure_type') in BULK_CONTRAST_FIGURES
                                      and fact.get('selection') == contrast['selection']
                                      for fact in figure.get('caption_facts', []))]
                    if numbers:
                        contrast['figure_numbers'] = numbers
                result['bulk_contrasts'] = comparisons
            pca = bulk_pca_evidence(all_tables, snapshot['figures'])
            if pca:
                result['bulk_pca'] = pca
        return result
    if scientific.get('assay') == 'slingshot':
        trajectory = _trajectory(tables, question=question if source_linked else None)
        if source_linked:
            trajectory.update(_trajectory_location(scientific, tables, snapshot['figures'], figure_inputs))
        if trajectory_import:
            trajectory['source_import'] = trajectory_import
        return {'trajectory': trajectory} if trajectory else {}
    return _cluster_counts(all_tables, snapshot['figures']) if source_linked else {}
