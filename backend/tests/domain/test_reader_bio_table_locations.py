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


def cell_report(key, design, raw):
    science = dict(assay='donor_paired', study_design=design, summary={'result_member_key': key},
                   methods=[dict(source={'source_id': version}, parameters={'label_names': {'abc': label}})
                            for version, label in [('other', 'wrong label'), ('data', 'Cell type A')]])
    lines = raw.decode().splitlines()
    table = dict(key=key, format='tsv', columns=lines[0].split('\t'), expected_rows=len(lines)-1,
                 source=dict(source_kind='bio_insight_result_member', result_version_id='data'))
    return report(science, [table], [])


def test_composition_evidence_preserves_nulls_and_resolves_exact_source_label():
    raw = (b'category\tlabel_id\tproportion_difference\tp_adjust\tinference_status\n'
           b'label\tabc\t0.125\t0.012\ttested\nunknown\t\t-0.125\t\tdescriptive\n')
    snapshot = cell_report('composition_results', {'method': 'single_cell_composition'}, raw)
    evidence = project_table_evidence(snapshot, [raw], source_linked=True)
    label, other = evidence['single_cell_composition']
    assert label == dict(category='label', label='Cell type A', proportion_difference='0.125',
                         p_adjust='0.012', inference_status='tested', worksheet='composition_results', worksheet_row=2)
    assert other['worksheet_row'] == 3 and other['p_adjust'] == '' and 'label_id' not in other
    assert project_table_evidence(snapshot, [raw]) == {}


def test_cell_expression_uses_each_contrast_and_original_sheet_rows_not_ranks():
    raw = (b'contrast_id\tnumerator\tdenominator\tfeature_id\ttest_status\treason\teffect_value\tp_value\tq_within_contrast\n'
           b'c1\tA\tB\tX\texcluded\tminimum_total_counts\t\t\t\n'
           b'c1\tA\tB\tY\tnot_computable\tconstant_gene\t\t\t\n'
           b'c1\tA\tB\tF\ttested\t\t-0.5\t0.04\t0.05\n'
           b'c2\tB\tC\tF\ttested\t\t0.4\t0.4\t0.7\n'
           b'c1\tA\tB\tG\ttested\t\t1.5\t0.001\t0.02\n')
    snapshot = cell_report('comparison_results', {'single_cell_selection': {'labels_confirmed': True}}, raw)
    first, second = project_table_evidence(snapshot, [raw], source_linked=True)['single_cell_expression']
    assert first['status_counts'] == {'excluded': 1, 'not_computable': 1, 'tested': 2}
    assert first['reasons'] == {'constant_gene': 1, 'minimum_total_counts': 1}
    assert first['descriptive_q_within_contrast_le_0_05'] == {'positive': 1, 'negative': 1}
    assert [(x['feature_id'], x['worksheet_row']) for x in first['observations']] == [('G', 6), ('F', 4)]
    assert second['descriptive_q_within_contrast_le_0_05'] == {}
    assert second['observations'][0]['worksheet_row'] == 5
    assert project_table_evidence(cell_report('comparison_results', {}, raw), [raw], source_linked=True) == {}


def test_paired_composition_counts_are_matched_by_donor_and_compare_proportions():
    raw = b'category\tlabel_id\tnumerator\tdenominator\nlabel\tabc\tA\tB\n'
    counts = (b'category\tlabel_id\tdonor\tcondition\tcell_count\tdenominator_cells\n'
              b'label\tabc\t1\tB\t5\t10\nlabel\tabc\t2\tA\t3\t4\n'
              b'label\tabc\t2\tB\t5\t10\nlabel\tabc\t1\tA\t6\t20\n')
    design = {'method': 'single_cell_composition', 'mode': 'donor_paired'}
    snapshot = cell_report('composition_results', design, raw)
    snapshot['tables'].extend(cell_report('composition_counts', design, counts)['tables'])
    cell, = project_table_evidence(snapshot, [raw, counts], source_linked=True)['single_cell_composition']
    assert cell['paired_proportion_directions'] == {'higher': 1, 'lower': 1}
    assert cell['cell_totals']['A'] == {'category_cells': 9, 'retained_cells': 24}
    assert cell['count_worksheets'] == ['composition_counts']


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


def test_trajectory_joins_selected_cells_and_reports_coverage_within_each_lineage():
    source = {'source_kind': 'bio_insight_result_member', 'result_version_id': 'trajectory'}
    def entry(key, header, rows):
        raw = '\n'.join([header, *rows]).replace('|', '\t').encode()
        return {'key': key, 'format': 'tsv', 'columns': header.split('|'), 'expected_rows': len(rows), 'source': source}, raw

    selection = entry('topic_selection', 'barcode|sample|donor|selected|exclusion_reason', [
        'private-excluded|private-Z|private-unselected-donor|False|condition_not_selected',
        'private-C|private-B|private-donor|True|', 'private-A|private-A|private-donor|True|',
        'private-D|||True|', 'private-B|private-A||True|'])
    result = entry('trajectory_results', 'barcode|cluster|lineage_id|pseudotime|weight|covered', [
        'private-A|0|L1|1|0.6|True', 'private-B|1|L1|8|1|True', 'private-C|2|L1||0|False',
        'private-D|1|L1|5|1|True', 'private-A|0|L2|0|0.4|True', 'private-B|1|L2||0|False',
        'private-C|2|L2|9|1|True', 'private-D|1|L2||0|False'])
    table, raw = zip(result, selection)
    evidence = project_table_evidence(report({'assay': 'slingshot'}, table, []), raw, source_linked=True)['trajectory']
    assert evidence['selection_join'] == {'worksheet': 'topic_selection', 'column': 'barcode'}
    assert evidence['selection_exclusions'] == [{'reason': 'condition_not_selected', 'cells': 1,
                                                'first_row': {'worksheet': 'topic_selection', 'worksheet_row': 2}}]
    assert [(r['selection_row']['worksheet_row'], r['worksheet_row']) for r in evidence['rows'][:4]] == [
        (4, 2), (6, 3), (3, 4), (5, 5)]
    first, second = evidence['lineages']
    assert [(r['covered_cells'], r['shared_covered_cells'], r['cells_without_sample_label']) for r in (first, second)] == [(3,1,1),(2,1,0)]
    assert [(r['first_selection_row']['worksheet_row'], r['covered_cells']) for r in first['samples']] == [(4,2)]
    assert [(r['first_selection_row']['worksheet_row'], r['covered_cells']) for r in second['samples']] == [(3,1),(4,1)]
    assert first['samples'][0]['pseudotime_range'] == [1, 8]
    assert [r['pseudotime_range'] for r in second['samples']] == [[9, 9], [0, 0]]
    assert (first['known_donor_count'], first['cells_without_donor_label']) == (1, 2)
    assert (second['known_donor_count'], second['cells_without_donor_label']) == (1, 0)
    assert [r['pseudotime'] for r in (first['earliest'], first['latest'], second['earliest'], second['latest'])] == ['1','8','0','9']
    assert 'private-' not in str(evidence)


def test_trajectory_import_counts_registrations_only_at_library_level():
    from app.domain.reader_reports.table_evidence import _trajectory_import_dimensions

    old = {'assay': 'single_cell', 'input_shape': {'features': 2}}
    assert _trajectory_import_dimensions(old) == {'feature_count': 2}
    manifest = {**old, 'input_shape': {'features': 2, 'observations': 50}, 'samples': [
        {'sample_id': 'private-A', 'donor': 'private-patient'}, {'sample_id': 'private-B', 'donor': 'private-patient'},
        {'sample_id': 'private-A'}, {'sample_id': None, 'donor': None}]}
    counts = _trajectory_import_dimensions(manifest)
    assert counts == {'feature_count': 2, 'cell_count': 50, 'library_count': 4, 'library_registration': {
        'distinct_registered_samples': 2, 'libraries_without_sample_label': 1,
        'distinct_registered_donors': 1, 'libraries_without_donor_label': 2}}
    manifest['samples'] = [{}]
    assert _trajectory_import_dimensions(manifest)['library_registration'] == {
        'libraries_without_sample_label': 1, 'libraries_without_donor_label': 1}


def test_multiple_libraries_use_raw_barcode_membership_for_missing_topic_labels_only():
    from app.domain.reader_reports.trajectory_findings import lineage_registration

    src = {'source_kind': 'bio_insight_result_member', 'result_version_id': 'native'}
    tables = [{'key': name, 'format': 'tsv', 'source': src} for name in ('trajectory_results','topic_selection')]
    results = b'barcode\tlineage_id\tpseudotime\tcovered\nX\tL1\t1\tTrue\nY\tL1\t5\tTrue\nZ\tL1\t3\tTrue\nQ\tL1\t4\tTrue\nU\tL1\t\tFalse\n'
    selection = b'barcode\tsample\tdonor\tselected\nX\t\t\tTrue\nY\t\t\tTrue\nZ\tprivate-other\t\tTrue\nQ\t\t\tTrue\nU\t\t\tTrue\n'
    libraries = [{'library_id':'lib1','sample_id':'private-s','donor':'private-d'},
                 {'library_id':'lib2','sample_id':'private-t','donor':'private-d'}]
    mapping = [{'barcode': cell,'library_id': lib} for cell, lib in [('Y','lib2'),('X','lib1'),('Z','lib2'),('U','lib2')]]
    output = lineage_registration(tables, [results,selection], libraries, lambda: mapping)
    branch, = output['lineages']
    assert (branch['covered_cells'], branch['unmapped_cells'], branch['conflicting_cells']) == (4,1,1)
    assert branch['library_records'] == [1,2] and branch['known_donor_count'] == 1
    assert branch['samples'] == [{'first_library_record': 1,'covered_cells': 1,'pseudotime_range': [1,1]},
                                 {'first_library_record': 2,'covered_cells': 1,'pseudotime_range': [5,5]}]
    assert 'private-' not in str(output)
    complete = selection.replace(b'\t\t\tTrue', b'\tprivate-s\t\tTrue').replace(b'\t\tTrue', b'\tprivate-d\tTrue')
    assert not lineage_registration(tables, [results,complete], libraries, lambda: pytest.fail('unused raw map'))


def test_sample_labels_alone_do_not_identify_donors_for_covered_cells_from_different_libraries():
    from app.domain.reader_reports.trajectory_findings import lineage_registration

    source = {'source_kind': 'bio_insight_result_member', 'result_version_id': 'native'}
    tables = [dict(key=name, format='tsv', source=source) for name in ('trajectory_results', 'topic_selection')]
    results = b'barcode\tlineage_id\tpseudotime\tcovered\na\tL1\t0\tTrue\nb\tL1\t4\tTrue\n'
    selection = b'barcode\tsample\tdonor\tselected\na\tA\t\tTrue\nb\tB\t\tTrue\n'
    libraries = [dict(library_id='first', sample_id='A', donor='same'), dict(library_id='second', sample_id='B', donor='same')]
    mapping = [dict(barcode='a', library_id='first'), dict(barcode='b', library_id='second')]
    branch, = lineage_registration(tables, [results, selection], libraries, lambda: mapping)['lineages']
    assert (branch['known_sample_count'], branch['known_donor_count'], branch['cells_without_donor_label']) == (2, 1, 0)
    assert [r['pseudotime_range'] for r in branch['samples']] == [[0, 0], [4, 4]]
    unregistered = [dict(r, donor=None) for r in libraries]
    assert not lineage_registration(tables, [results, selection], unregistered, lambda: pytest.fail('unused raw map'))


def test_trajectory_reads_registered_mapping_from_verified_native_binary_member(tmp_path, monkeypatch):
    from types import SimpleNamespace
    from uuid import uuid4

    from app.adapters.bio_dataset_store import BioDatasetStore
    from app.adapters.bio_objects import BioObjects
    from app.core.exceptions import StorageError
    from app.domain.reader_reports.table_evidence import trajectory_import_counts

    raw = b'{"rows":[{"barcode":"X","library_id":"A"}]}'
    objects = BioObjects(tmp_path)
    record = objects.describe(str(uuid4()), raw)
    objects.write(record, raw)
    member = {**record, 'id': 'member', 'role':'observation_map_index', 'format':'json', 'compression':'none',
              'verification_state':'verified', 'source_file_id':None, 'source_member_name':None}
    manifest = {'assay':'single_cell', 'input_shape':{'features':2,'observations':2},
                'samples':[{'library_id':'A','sample_id':'S1'},{'library_id':'B','sample_id':'S2'}],
                'members':[dict(member,key='observation_map_index')]}
    raw_store = SimpleNamespace(require_version=lambda *args: ({'id': 'raw'}, manifest),
                                members=lambda *args: [member], verify_member=BioDatasetStore.verify_member, objects=objects)
    processed = {'raw_source': {'dataset_id': 'd', 'dataset_version_id': 'v'}}
    store = SimpleNamespace(raw_store=raw_store, processed_record=lambda *args, **kw: (None, processed, None))
    monkeypatch.setattr('app.adapters.bio_analysis_store.BioAnalysisStore', lambda assets: store)
    source = {'source_kind':'bio_insight_result_member','result_version_id':'result'}
    tables = [{'key':key,'source':source,'format':'tsv'} for key in ('trajectory_results','topic_selection')]
    snapshot = report({'assay':'slingshot','study_design':{'processed_source_id':'p'}},tables,[])
    raws = [b'barcode\tlineage_id\tpseudotime\tcovered\nX\tL\t1\tTrue', b'barcode\tselected\tsample\tdonor\nX\tTrue\t\t']
    counts = trajectory_import_counts(None, None, 'project', snapshot, raws)
    assert counts['lineage_registration']['lineages'][0]['library_records'] == [1]
    objects.path(record['object_key']).write_bytes(raw.replace(b'"A"', b'"B"'))
    with pytest.raises(StorageError):
        trajectory_import_counts(None, None, 'project', snapshot, raws)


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


def test_every_lineage_has_traceable_coverage_after_the_detailed_example_budget():
    from app.domain.reader_reports.trajectory_findings import lineage_registration

    source = {'source_kind': 'bio_insight_result_member', 'result_version_id': 'trajectory'}
    columns = ['barcode', 'cluster', 'lineage_id', 'pseudotime', 'weight', 'covered']
    trajectory_rows = []
    for number in range(1, 29):
        for i, cell in enumerate(('A', 'B')):
            covered = number != 27
            trajectory_rows.append([cell, str(i), f'L{number}', str(i) if covered else '',
                                    '1' if covered else '0', str(covered)])
    raw = '\n'.join('\t'.join(row) for row in [columns, *trajectory_rows]).encode()
    selection = b'barcode\tsample\tdonor\tselected\nA\t\t\tTrue\nB\tprivate-B\t\tTrue'
    tables = [dict(key='trajectory_results', columns=columns, expected_rows=len(trajectory_rows), source=source, format='tsv'),
              dict(key='topic_selection', columns=['barcode','sample','donor','selected'], expected_rows=2, source=source, format='tsv')]
    evidence = project_table_evidence(report({'assay':'slingshot'}, tables, []), [raw, selection],
                                      source_linked=True, question='L28')['trajectory']
    assert len(evidence['lineages']) == 24 and evidence['lineages'][0]['lineage'] == 'L28'
    extra = evidence['remaining_lineages']
    rows = {r[0]: dict(zip(extra['columns'],r,strict=True)) for r in extra['rows']}
    assert set(rows) == {'L24','L25','L26','L27'}
    assert (rows['L24']['covered_cells'], rows['L24']['known_sample_count'], rows['L24']['cells_without_sample_label']) == (2,1,1)
    assert rows['L27']['covered_cells'] == 0
    for lineage, row in rows.items():
        assert row['worksheet'] == 'trajectory_results' and trajectory_rows[row['worksheet_row']-2][2] == lineage

    libraries = [{'library_id':'lib1','sample_id':'private-A'}, {'library_id':'lib2','sample_id':'private-B'}]
    output = lineage_registration(tables, [raw, selection], libraries,
                                  lambda: [{'barcode':'A','library_id':'lib1'}, {'barcode':'B','library_id':'lib2'}], 'L28')
    extra = output['remaining_lineages']
    rows = [dict(zip(extra['columns'],r,strict=True)) for r in extra['rows']]
    assert {r['lineage'] for r in rows} == {'L24','L25','L26'}
    assert all(r['known_sample_count'] == 2 and r['unmapped_cells'] == 0 for r in rows)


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
