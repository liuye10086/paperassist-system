"""Project scientific evidence from verified native tables and source metadata."""

import csv
import io
import json
from collections import Counter
from itertools import islice


MAX_BULK_EXAMPLES = 12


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


def native_science(snapshot):
    sources = snapshot.get('finding', {}).get('content', {}).get('sources', [])
    if len(sources) != 1 or sources[0].get('source_kind') != 'bio_report_context':
        return {}
    return sources[0]['content']


def trajectory_import_counts(assets, db, project, snapshot, table_raws=None):
    """Read import dimensions and, when needed, trace covered cells to registered source libraries."""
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
    version, manifest = store.raw_store.require_version(db, project, raw['dataset_id'], raw['dataset_version_id'])
    counts = _trajectory_import_dimensions(manifest)
    if counts.get('library_count', 0) <= 1 or table_raws is None:
        return counts
    expected = next((m for m in manifest['members'] if m['key'] == 'observation_map_index'), None)
    if expected:
        from .trajectory_findings import lineage_registration

        def read_mapping():
            member = next((m for m in store.raw_store.members(db, version) if m['id'] == expected['id']), None)
            store.raw_store.verify_member(member, expected)
            return json.loads(store.raw_store.objects.read(member))['rows']

        registered = lineage_registration(snapshot['tables'], table_raws, manifest['samples'], read_mapping,
                                         question=scientific.get('report_question'))
        if registered:
            counts['lineage_registration'] = registered
    return counts


def _trajectory_import_dimensions(manifest):
    if manifest['assay'] != 'single_cell':
        return {}
    counts = {'feature_count': manifest['input_shape']['features']}
    if 'observations' in manifest['input_shape']:
        counts['cell_count'] = manifest['input_shape']['observations']
    libraries = manifest.get('samples')
    if libraries:
        counts['library_count'] = len(libraries)
        registration = {}
        for field, label in (('sample_id', 'sample'), ('donor', 'donor')):
            labels = [library[field] for library in libraries if library.get(field)]
            registration[f'libraries_without_{label}_label'] = len(libraries) - len(labels)
            if labels:
                registration[f'distinct_registered_{label}s'] = len(set(labels))
        counts['library_registration'] = registration
    return counts


def _cluster_counts(tables, figures, figure_inputs):
    from app.adapters.reader_report_presentation import cluster_summary_column, report_table
    from .spatial_findings import spatial_features, spatial_marker_pages, spatial_observations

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
        summary = {
            'observation_unit': unit, 'rows': rows,
            'total_observations': sum(row['observations'] for row in rows),
            'worksheet': table['worksheets'][0], 'worksheet_range': f'A2:C{len(rows) + 1}',
            'figure_numbers': numbers,
            'inference_scope': 'exploratory clusters within the selected observations',
        }
        if unit == 'spot':
            observations = next((entry for entry in tables if entry[0]['key'] == 'observations'
                                 and entry[0]['source'].get('source_kind') == 'bio_analysis_artifact'
                                 and entry[0]['source'].get('processed_version_id') == version), None)
            if observations:
                scope = spatial_observations(observations)
                if scope:
                    summary['observation_map'] = scope
        summaries.append(summary)
    result = {}
    if len(summaries) == 1:
        result['cluster_summary'] = summaries[0]
    elif summaries:
        result['cluster_summaries'] = summaries
    features = spatial_features(tables, figures, figure_inputs)
    if features:
        result['spatial_features'] = features
    markers = spatial_marker_pages(tables, figures, figure_inputs)
    if markers:
        result['spatial_marker_pages'] = markers
    return result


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


def _cell_composition(scientific, tables, entry):
    from app.adapters.research_results_xlsx import result_cell_location

    table, _ = entry
    sheets = table['worksheets']
    version = table['source']['result_version_id']
    names = next((m['parameters'].get('label_names', {}) for m in scientific['methods']
                  if m['source']['source_id'] == version), {})
    counts = next((item for item in tables if item[0]['key'] == 'composition_counts'
                   and item[0]['source']['result_version_id'] == version), None)
    units = {}
    if counts:
        for cell in _rows(counts):
            category = units.setdefault((cell['category'], cell['label_id']), {})
            group = category.setdefault(cell['condition'], {})
            group[cell['donor'] or cell['unit_id']] = (int(cell['cell_count']), int(cell['denominator_cells']))
    categories = []
    for index, row in enumerate(_rows(entry), 1):
        label = row.pop('label_id')
        if label in names:
            row['label'] = names[label]
        groups = units.get((row['category'], label))
        if groups:
            row['count_worksheets'] = counts[0]['worksheets']
            row['cell_totals'] = {condition: dict(category_cells=sum(a for a, _ in group.values()),
                                                  retained_cells=sum(b for _, b in group.values()))
                                  for condition, group in groups.items()}
            if scientific['study_design']['mode'] == 'donor_paired':
                left, right = groups[row['numerator']], groups[row['denominator']]
                changes = Counter()
                for donor in left.keys() & right.keys():
                    a, b = left[donor]
                    c, d = right[donor]
                    delta = a*d - b*c
                    changes['higher' if delta > 0 else 'lower' if delta < 0 else 'equal'] += 1
                row['paired_proportion_directions'] = changes
        row['worksheet'], row['worksheet_row'] = result_cell_location(sheets, index)
        categories.append(row)
    return {'single_cell_composition': categories}


def _cell_expression(entry):
    from app.adapters.research_results_xlsx import result_cell_location

    sheets = entry[0]['worksheets']
    # Exclusions before testing are distinct from failures inside the test family.
    # Keep only a few ranked observations per contrast, never the whole matrix.
    results = {}
    fields = ('feature_id', 'symbol', 'effect_name', 'effect_value', 'effect_unit', 'lfc_se',
              'p_value', 'q_within_contrast', 'q_global_family', 'p_value_underflow')
    for index, row in enumerate(_rows(entry), 1):
        cid = row['contrast_id']
        if cid not in results:
            results[cid] = dict(contrast_id=cid, numerator=row['numerator'], denominator=row['denominator'],
                                worksheets=sheets, status_counts=Counter(), reasons=Counter(),
                                descriptive_q_within_contrast_le_0_05=Counter(), observations=[])
        result = results[cid]
        result['status_counts'][row['test_status']] += 1
        if row['reason']:
            result['reasons'][row['reason']] += 1
        if row['test_status'] != 'tested' or not row['q_within_contrast']:
            continue
        effect = float(row['effect_value'])
        if float(row['q_within_contrast']) <= 0.05:
            direction = 'positive' if effect > 0 else 'negative' if effect < 0 else 'zero'
            result['descriptive_q_within_contrast_le_0_05'][direction] += 1
        top = result['observations']
        rank = (float(row['q_within_contrast']), float(row['p_value']), index)
        if len(top) < 8 or rank < top[-1][0]:
            point = {field: row[field] for field in fields if row.get(field)}
            point['worksheet'], point['worksheet_row'] = result_cell_location(sheets, index)
            top.append((rank, point))
            top.sort()
            del top[8:]
    for result in results.values():
        result['observations'] = [point for _, point in result['observations']]
    return {'single_cell_expression': list(results.values())}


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
    if source_linked:
        design = scientific.get('study_design', {})
        key = scientific.get('summary', {}).get('result_member_key')
        entry = next((item for item in tables if item[0]['key'] == key), None)
        if entry and design.get('method') == 'single_cell_composition' and key == 'composition_results':
            return _cell_composition(scientific, tables, entry)
        if entry and design.get('single_cell_selection') and key == 'comparison_results':
            return _cell_expression(entry)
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
        from .trajectory_findings import trajectory_evidence

        trajectory = trajectory_evidence(tables, question=question, source_linked=source_linked)
        if source_linked:
            trajectory.update(_trajectory_location(scientific, tables, snapshot['figures'], figure_inputs))
        if trajectory_import:
            trajectory['source_import'] = trajectory_import
        return {'trajectory': trajectory} if trajectory else {}
    return _cluster_counts(all_tables, snapshot['figures'], figure_inputs) if source_linked else {}
