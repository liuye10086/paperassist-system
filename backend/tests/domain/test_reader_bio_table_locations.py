"""Bind reader-facing locations to the selected table and figure versions."""
from collections import Counter
from io import BytesIO

import pytest
from openpyxl import load_workbook

from app.adapters.research_results_xlsx import build_workbook
from app.domain.reader_reports.table_evidence import project_table_evidence
from tests.domain.test_research_reports import sample


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


def report(science, tables, figures):
    snapshot = sample() | {'tables': tables, 'figures': figures}
    snapshot['finding']['content']['sources'] = [
        {'source_kind': 'bio_report_context', 'source_id': 'report', 'title': 'Frozen analysis', 'content': science}
    ]
    return snapshot


def figure(key, source):
    return {'document_image': {'key': key}, 'native_source': source}


def test_spatial_summary_matches_saved_table_and_only_the_selected_spatial_figure():
    counts = [379, 56, 237, 170, 162, 158]
    source = {'source_kind': 'bio_analysis_artifact', 'processed_version_id': 'retained'}
    columns = ['cluster', 'spots', 'statistical_unit']
    rows = [[str(index), str(count), 'spot'] for index, count in enumerate(counts)]
    raw = ('\n'.join('\t'.join(row) for row in [columns, *rows]) + '\n').encode()
    table = {'key': 'cluster_summary', 'format': 'tsv', 'columns': columns, 'expected_rows': len(rows), 'source': source}
    other = table | {'key': 'CLUSTER_SUMMARY', 'source': {'source_kind': 'other'}}
    figures = [figure('spatial_gene_0_png', source)] * 10 + [
        figure('spatial_clusters_png', {**source, 'processed_version_id': 'other'}),
        figure('spatial_clusters_png', {**source, 'source_kind': 'bio_figure_version'}),
    ]
    snapshot = report({'summary': {'statistical_unit': 'spot_exploratory'}}, [other, table], figures)
    assert project_table_evidence(snapshot, [raw, raw]) == {}
    summary = project_table_evidence(snapshot, [raw, raw], source_linked=True)['cluster_summary']
    assert summary['figure_numbers'] == [12]
    assert summary['observation_unit'] == 'spot'
    assert summary['total_observations'] == 1162
    assert summary['worksheet_range'] == 'A2:C7'
    assert summary['rows'] == [{'cluster': str(i), 'observations': count} for i, count in enumerate(counts)]
    workbook, _ = build_workbook(snapshot, [dict(t, rows=rows) for t in snapshot['tables']])
    book = load_workbook(BytesIO(workbook), read_only=True)
    assert summary['worksheet'] == 'cluster_summary_2'
    assert list(book[summary['worksheet']].values)[1:] == [tuple(row) for row in rows]
    book.close()


def test_trajectory_counts_cells_separately_from_lineage_rows_and_binds_custom_figures():
    source = {'source_kind': 'bio_insight_result_member', 'result_version_id': 'trajectory'}
    columns = ['barcode', 'cluster', 'lineage_id', 'pseudotime', 'weight', 'covered']
    raw = ('\t'.join(columns) + '\ncellA\t0\tL1\t0\t1\ttrue\ncellB\t1\tL1\t1\t1\ttrue\n'
           'cellA\t0\tL2\t0\t1\ttrue\ncellB\t1\tL2\t2\t1\ttrue\n').encode()
    table = {'key': 'trajectory_results', 'format': 'tsv', 'source': source, 'columns': columns, 'expected_rows': 4}
    figures = [figure('topic_plot', source), figure('figure_png', {**source, 'result_version_id': 'custom'}),
               figure('topic_plot', {**source, 'result_version_id': 'unrelated'})]
    science = {'assay': 'slingshot', 'summary': {'selected_cells': 2, 'lineage_count': 2}}
    snapshot = report(science, [table], figures)
    fig_inputs = [{}, {'caption_facts': [{'methods': {'figure_type': 'topic_slingshot', 'source_id': 'trajectory',
                                                       'analysis_recomputed': False}}]}, {}]
    evidence = project_table_evidence(snapshot, [raw], source_linked=True, figure_inputs=fig_inputs,
                                      trajectory_import={'library_count': 1})['trajectory']
    assert evidence['observation_unit'] == 'cell'
    assert evidence['worksheet'] == 'trajectory_results'
    assert evidence['figure_numbers'] == [1, 2]
    assert evidence['row_count'] == 4 and evidence['selected_cell_count'] == 2
    assert evidence['source_import']['library_count'] == 1
    assert 'cellA' not in str(evidence)


def test_bulk_figure_links_only_the_recorded_comparison_and_selection():
    selection = {'contrast_id': 'B_A', 'q_column': 'q_within_contrast', 'q_threshold': 0.05,
                 'minimum_absolute_effect': 1.0, 'direction': 'both'}
    science = {'assay': 'bulk_rna_counts', 'summary': {'comparison_version_id': 'fixed', 'contrasts': [
        {'contrast_id': 'B_A', 'numerator': 'B', 'denominator': 'A', 'counts': {}, 'top_rows': [], 'selection': selection}
    ]}}
    source = {'source_kind': 'bio_insight_result_member', 'result_version_id': 'plot'}
    snapshot = report(science, [], [figure('figure_png', source)] * 3)
    captions = [
        {'figure_type': 'bulk_pca', 'title': 'B_A', 'selection': None},
        {'figure_type': 'bulk_volcano', 'selection': selection},
        {'figure_type': 'bulk_volcano', 'selection': {**selection, 'direction': 'up'}},
    ]
    evidence = project_table_evidence(snapshot, [], source_linked=True,
                                      figure_inputs=[{'caption_facts': [c]} for c in captions])
    assert evidence['bulk_contrasts']['contrasts'][0]['figure_numbers'] == [2]


def test_large_trajectory_links_requested_cluster_and_lineage_to_continuation_sheet(monkeypatch):
    from app.adapters import research_results_xlsx

    monkeypatch.setattr(research_results_xlsx, 'MAX_SHEET_ROWS', 10)
    source = {'source_kind': 'bio_insight_result_member', 'result_version_id': 'trajectory'}
    columns = ['barcode', 'cluster', 'lineage_id', 'pseudotime', 'weight', 'covered']
    rows = [[f'cell{i}', '2' if i % 13 == 0 else '0', 'L2' if i > 5 else 'L1',
             str(i), '1', 'true'] for i in range(27)]
    raw = ('\n'.join('\t'.join(row) for row in [columns, *rows]) + '\n').encode()
    table = {'key': 'trajectory_results', 'format': 'tsv', 'source': source, 'columns': columns, 'expected_rows': len(rows)}
    snapshot = report({'assay': 'slingshot'}, [table], [])
    evidence = project_table_evidence(snapshot, [raw], source_linked=True, question='请解读 L2 中簇 2 的伪时间。')['trajectory']
    examples = evidence['requested_row_examples']
    assert [(r['worksheet'], r['worksheet_row'], r['pseudotime']) for r in examples] == [
        ('trajectory_results_2', 6, '13'), ('trajectory_results_3', 10, '26')]
    workbook, _ = build_workbook(snapshot, [dict(table, rows=rows)])
    book = load_workbook(BytesIO(workbook), read_only=True)
    for example in examples:
        assert book[example['worksheet']][f"D{example['worksheet_row']}"].value == example['pseudotime']
    book.close()


@pytest.mark.parametrize('question', [
    'Compare pseudotime for clusters 0 and 1 across lineages 1 and 2.',
    dict(question='比较相对伪时间', comparisons='', focus_objects=['簇 0、1', 'L1', 'L2']),
    '请比较簇 0、1 在谱系 L1 和 L2 的相对伪时间。',
    'Compare cluster 0 and cluster 1 across L1 and L2.',
])
def test_large_trajectory_includes_each_requested_group_within_the_example_budget(question):
    columns = ['barcode', 'cluster', 'lineage_id', 'pseudotime', 'weight', 'covered']
    rows = [[f'cell{i}', cluster, lineage, str(i), '1', 'true']
            for lineage in ('L1', 'L2', 'L3') for cluster in ('0', '1', '2') for i in range(28)]
    raw = ('\n'.join('\t'.join(row) for row in [columns, *rows]) + '\n').encode()
    table = {'key': 'trajectory_results', 'format': 'tsv', 'columns': columns, 'expected_rows': len(rows),
             'source': {'source_kind': 'bio_insight_result_member', 'result_version_id': 'trajectory'}}
    evidence = project_table_evidence(report({'assay': 'slingshot'}, [table], []), [raw],
                                      source_linked=True, question=question)['trajectory']
    examples = evidence['requested_row_examples']
    assert Counter((r['cluster'], r['lineage']) for r in examples) == {
        ('0', 'L1'): 6, ('1', 'L1'): 6, ('0', 'L2'): 6, ('1', 'L2'): 6}
    for row in examples:
        assert rows[row['worksheet_row'] - 2][1:4] == [row['cluster'], row['lineage'], row['pseudotime']]
