"""Spatial report provenance and quantities from frozen, selected figures and tables."""
import hashlib
import json

import pytest

from app.domain.reader_reports.table_evidence import project_table_evidence
from tests.domain.test_reader_bio_table_locations import figure, report


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


def table(name, columns, rows, version='kept'):
    return dict(key=name, format='tsv', source=dict(source_kind='bio_analysis_artifact', processed_version_id=version),
                columns=columns.split(), expected_rows=len(rows)), ('\n'.join(['\t'.join(columns.split()), *rows])+'\n').encode()


@pytest.mark.parametrize('saved_scale', [None, 0.25])
def test_selected_map_and_feature_use_bound_members_and_same_version_tables(saved_scale):
    from app.domain.reader_reports.spatial_findings import add_spatial_plot_readings

    source = dict(source_kind='bio_figure_version', processed_version_id='kept')
    figs = [figure(key, source) for key in ('spatial_gene_0_png', 'umap_png', 'spatial_cluster_png')]
    for i, f in enumerate(figs):
        f['document_image']['sha256'] = str(i+1)*64
    images = [dict(config=dict(title='wrong title'), caption_facts=[]) for _ in figs]
    files = {}
    for i, (key, kind) in enumerate([('spatial_gene_0','spatial_gene'),('spatial_cluster','spatial_cluster')]):
        image = figs[0 if i == 0 else 2]['document_image']
        plot = dict(value_kind='cluster', no_matrix_observation=[False, False, True, False],
                    excluded=[False, False, False, True], kept_values=[0,1])
        if saved_scale is not None:
            plot['image_scale'] = saved_scale
        data = json.dumps(plot).encode()
        files[key+'_data'] = data
        files[key+'_manifest'] = json.dumps(dict(config=dict(kind=kind, gene_ids=['feature-X'], layer='log1p'),
            members=[dict(key=image['key'], sha256=image['sha256']), dict(key=key+'_data', sha256=hashlib.sha256(data).hexdigest())])).encode()
    add_spatial_plot_readings(figs, images, lambda f, key: files[key])
    assert images[1]['caption_facts'] == []
    mapped = images[2]['caption_facts'][0]['spatial_plot']
    assert (mapped['kind'], mapped['registered_positions'], mapped['positions_without_matrix_observation'],
            mapped['excluded_matrix_observations'], mapped['retained_plotted_spots']) == ('spatial_cluster',4,1,1,2)
    if saved_scale is not None:
        assert mapped['image_scale'] == saved_scale
        assert mapped['coordinate_transform'] == 'plot coordinates = full-resolution pixel coordinates × image_scale; unitless image scaling'
    else:
        assert 'image_scale' not in mapped and 'coordinate_transform' not in mapped
    marker_columns = 'cluster feature_id n_group n_rest q_value effect_log2_normalized detected_group detected_rest reason'
    tables, raws = zip(
        table('features','feature_id symbol',['feature-X\twrong'],version='other'),
        table('features','feature_id symbol',['feature-A\tA','feature-X\tX']),
        table('markers_top',marker_columns,['1\tfeature-X\t1\t1\t0.02\t0.5\t1\t1\t']),
        table('observations','kept x y cluster sample_id sample_id_status section section_status donor donor_status',
              ['True\t2\t3\t1\tprivate-S\tknown\t\tpending\tprivate-D\tknown',
               'True\t1\t2\t0\tprivate-S\tknown\t\tpending\t\tpending',
               'False\t99\t90\t\t\tpending\t\tpending\t\tpending']),
        table('cluster_summary','cluster spots statistical_unit',['0\t1\tspot','1\t1\tspot']))
    snap = report({'summary':{'statistical_unit':'spot_exploratory'}}, list(tables), figs)
    ev = project_table_evidence(snap, raws, source_linked=True, figure_inputs=images)
    assert ev['cluster_summary']['figure_numbers'] == [3]
    gene = ev['spatial_features'][0]
    assert (gene['feature_id'],gene['symbol'],gene['figure_numbers']) == ('feature-X','X',[1])
    assert (gene['worksheet'],gene['worksheet_row']) == ('features_2',3)
    marker = gene['marker_rows'][0]
    assert (marker['worksheet'],marker['worksheet_row'],marker['detected_group'],marker['detected_rest']) == ('markers_top',2,'1','1')
    assert marker['effect_log2_normalized']=='0.5'
    scope = ev['cluster_summary']['observation_map']
    assert (scope['retained_rows'],scope['positioned_spots']) == (2,2)
    assert scope['known_donors']==1 and scope['spots_without_donor_label']==1
    assert scope['known_sections']==0 and 'private-' not in str(scope)
    ranges = {r['cluster']:r for r in scope['cluster_coordinate_ranges']}
    assert ranges['1']['x_range'] == [2,2] and ranges['0']['y_range'] == [2,2]
    assert project_table_evidence(snap, raws, source_linked=False)=={}
    unbound = project_table_evidence(snap, raws, source_linked=True, figure_inputs=[{}, {}, {}])
    assert 'spatial_features' not in unbound


def test_gene_uses_full_marker_results_when_not_shortlisted_and_map_coordinates_stay_within_a_section():
    src=dict(source_kind='bio_analysis_artifact',processed_version_id='kept')
    figs=[figure('spatial_gene_0_png',src)]
    images=[dict(caption_facts=[dict(spatial_plot=dict(kind='spatial_gene',feature_id='G',layer='log1p'))])]
    tables,raws=zip(
        table('cluster_summary','cluster spots statistical_unit',['0\t2\tspot']),
        table('features','feature_id symbol',['G\t']),
        table('markers_top','cluster feature_id q_value',['0\tother\t0.01']),
        table('markers','cluster feature_id q_value',['0\tG\t0.65']),
        table('observations','kept x y cluster section section_status',
              ['true\t0\t1\t0\tA\tknown','true\t200\t1\t0\tB\tknown']))
    ev=project_table_evidence(report({'summary':{'statistical_unit':'spot_exploratory'}},list(tables),figs),raws,
                              source_linked=True,figure_inputs=images)
    gene=ev['spatial_features'][0]
    assert gene['marker_rows'][0]['worksheet']=='markers' and gene['marker_rows'][0]['q_value']=='0.65'
    assert 'symbol' not in gene
    scope=ev['cluster_summary']['observation_map']
    assert scope['known_sections']==2 and 'cluster_coordinate_ranges' not in scope


def test_legacy_plot_without_bound_members_is_unenriched_and_a_changed_png_is_rejected():
    from app.core.exceptions import StorageError
    from app.domain.reader_reports.spatial_findings import add_spatial_plot_readings

    f = figure('spatial_gene_0_png', dict(source_kind='bio_figure_version', processed_version_id='frozen'))
    f['document_image']['sha256'] = 'a'*64
    images = [dict(caption_facts=[])]
    config = dict(kind='spatial_gene', gene_ids=['g'])
    add_spatial_plot_readings([f], images, lambda *_: json.dumps({'config': config}).encode())
    assert images[0]['caption_facts'] == []
    msg = dict(config=config, members=[dict(key='spatial_gene_0_png', sha256='b'*64)])
    with pytest.raises(StorageError) as exc:
        add_spatial_plot_readings([f], images, lambda *_: json.dumps(msg).encode())
    assert exc.value.code == 'bio_input_integrity_changed'


def test_retained_qc_candidates_count_each_flag_and_its_union_by_recorded_cluster():
    from app.domain.reader_reports.spatial_findings import spatial_observations

    descriptor, raw = table('observations', 'kept x y cluster extreme_counts_candidate extreme_genes_candidate', [
        'True\t3\t2\t2\tTrue\tTrue',
        'True\t\t\t2\tTrue\tFalse',
        'True\t1\t2\t\tFalse\tTrue',
        'True\t5\t3\t1\tFalse\tFalse',
        'False\t4\t3\t3\tTrue\tTrue',
    ])
    descriptor['worksheets'] = ['observations']
    candidates = spatial_observations((descriptor, raw))['retained_qc_candidates']
    assert candidates['by_flag']['extreme_counts_candidate'] == dict(spots=2, by_cluster={'2':2}, without_cluster=0)
    assert candidates['by_flag']['extreme_genes_candidate'] == dict(spots=2, by_cluster={'2':1}, without_cluster=1)
    assert candidates['any_recorded_flag'] == dict(spots=3, by_cluster={'2':2}, without_cluster=1)


def test_auxiliary_spatial_panels_use_the_displayed_marker_page_and_saved_variance_only():
    from app.domain.reader_reports.spatial_findings import add_spatial_plot_readings

    source = dict(source_kind='bio_figure_version', processed_version_id='retained')
    prefixes = ['pca_variance', 'marker_heatmap_page_2', 'marker_dotplot_page_2']
    files = {}
    figs = []
    panels = []
    for prefix in prefixes:
        image = figure(prefix+'_png', source)
        image['document_image']['sha256'] = 'a'*64
        figs.append(image)
        panels.append(dict(caption_facts=[{'summary': {'statistical_unit': 'spot_exploratory'}}]))
        kind = 'pca' if prefix=='pca_variance' else prefix.split('_page')[0]
        plot = (dict(variance_ratio=[0.063,0.022,0.015]) if kind=='pca' else
                dict(clusters=['0','1'], display_cluster_indices=[1], feature_ids=['A','B','C'],
                     display_feature_indices=[1,2], feature_labels=['A','B-symbol','C-symbol']))
        data = json.dumps(plot).encode()
        files[prefix+'_data'] = data
        files[prefix+'_manifest'] = json.dumps(dict(config=dict(kind=kind), members=[
            dict(key=prefix+'_png',sha256='a'*64),
            dict(key=prefix+'_data',sha256=hashlib.sha256(data).hexdigest())])).encode()
    add_spatial_plot_readings(figs, panels, lambda f, key: files[key])
    variance = panels[0]['caption_facts'][-1]['spatial_plot']
    assert variance['variance_ratio']==[0.063,0.022,0.015] and variance['recorded_components']==3
    table_key = 'cluster feature_id effect_log2_normalized q_value'
    tables,raws=zip(table('markers_top',table_key,['1\tB\t9\t0.9'],version='other'),
                    table('markers_top',table_key,['0\tB\t0.2\t0.02','1\tA\t0.3\t0.003',
                          '1\tB\t0.45\t0.004','1\tC\t0.57\t0.005'],version='retained'))
    snap = report({'summary':{'statistical_unit':'spot_exploratory'}},list(tables),figs)
    pages = project_table_evidence(snap,raws,source_linked=True,figure_inputs=panels)['spatial_marker_pages']
    page, = pages
    assert page['figure_numbers']==[2,3]
    assert page['row_ranges']==[dict(worksheet='markers_top_2', first_row=4, last_row=5)]
    ref, = page['representative_rows']
    assert (ref['cluster'],ref['feature_id'],ref['label'],ref['effect_log2_normalized'])==('1','B','B-symbol','0.45')
    assert (ref['worksheet'],ref['worksheet_row'])==('markers_top_2',4)
    cells = [dict(caption_facts=[{'summary':{'statistical_unit':'cell_exploratory'}}]) for _ in figs]
    add_spatial_plot_readings(figs, cells, lambda *_: pytest.fail('A nonspatial report read spatial auxiliary data'))
    assert all(len(p['caption_facts'])==1 for p in cells)
