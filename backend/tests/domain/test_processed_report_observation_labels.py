from copy import deepcopy
from io import BytesIO

from docx import Document
from openpyxl import load_workbook
import pytest

from app.adapters.research_report_docx import build_report, reader_fact_index
from app.adapters.research_results_xlsx import build_workbook
from tests.domain.test_research_reports import sample


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


def processed_result(version, digest, params):
    native = dict(source_kind='bio_processed_dataset_version', source_id=version, sha256=digest)
    fact = dict(id='fact-' + digest, source_kind=native['source_kind'], source_id=version, source_sha256=digest,
                locator=dict(field_path='params.min_gene_spots'), raw_value=params['min_gene_spots'],
                unit='', observation_level='dataset', verification_status='verified')
    method = dict(id='filter-' + digest, source=native, title='过滤 / Filtering',
                  description='已执行 / Completed', executed=True, parameters=params)
    return native, fact, method


def test_mixed_sources_use_the_exact_fixed_observation_level_in_word_and_excel():
    params = dict(min_gene_spots=3, min_spots=3, in_tissue_only=False, target_sum=10000.0)
    single, cell_fact, cell_method = processed_result('same-id', 'a' * 64, params)
    spatial, spot_fact, spot_method = processed_result('same-id', 'b' * 64, {**params, 'min_gene_spots': 5})
    snapshot = sample()
    finding = snapshot['finding']['content']
    wrapper = dict(source_kind='bio_report_context', source_id='context-id', sha256='c' * 64,
                   title='Selected data', content=dict(assay='single_cell', observation_level='cell',
                   facts=[cell_fact], methods=[cell_method]))
    finding.update(facts=[cell_fact, spot_fact], methods=[cell_method, spot_method],
                   sources=[wrapper, {**spatial, 'title':'Visium', 'content':{'raw_source':{'assay':'visium'}}}])
    for language, gene_threshold, spatial_threshold in [
        ('zh-CN', '每个基因的最少检出细胞数', '最少表达空间点数'),
        ('en', 'Minimum cells expressing each gene', 'Minimum expressing spots'),
    ]:
        snapshot['language'] = language
        original = deepcopy(snapshot)
        document = Document(BytesIO(build_report(snapshot, [])))
        assert [row.cells[0].text for row in document.tables[0].rows[1:]] == [gene_threshold, spatial_threshold]
        cell_text, spot_text = ('\n'.join(p.text for p in document.paragraphs)).split(spatial_threshold + ': 5')
        assert gene_threshold + ': 3' in cell_text and str(params['target_sum']) in cell_text
        assert ('最少保留细胞数' if language == 'zh-CN' else 'Minimum retained cells') not in cell_text
        workbook = load_workbook(BytesIO(build_workbook(snapshot, [])[0]), read_only=True)
        try:
            rows = list(workbook['Facts'].values)[1:]
            assert [(r[0], r[-1]) for r in rows] == [(3, gene_threshold), (5, spatial_threshold)]
            notes = '\n'.join(str(r[-1]) for r in list(workbook['Methods'].values)[1:])
            assert gene_threshold + ': 3' in notes and spatial_threshold + ': 5' in notes
        finally:
            workbook.close()
        assert snapshot == original


@pytest.mark.parametrize('kind', ['missing', 'contradictory', 'ambiguous_context'])
def test_unknown_or_conflicting_assay_uses_an_observation_label(kind):
    native, fact, method = processed_result('x', 'a' * 64, {'min_gene_spots': 2})
    content = {'assay':'single_cell', 'observation_level':'spot'} if kind == 'contradictory' else {}
    sources = [{**native, 'content':content, 'title':'Stored data'}]
    if kind == 'ambiguous_context':
        _, second_fact, _ = processed_result('other', 'b' * 64, {'min_gene_spots': 3})
        sources.append(dict(source_kind='bio_report_context', source_id='ctx', sha256='c' * 64, title='Selection',
                            content=dict(observation_level='cell', facts=[fact, second_fact], methods=[method])))
    _, _, locations = reader_fact_index(dict(facts=[fact], sources=sources), True)
    assert locations[fact['id']] == 'Minimum observations expressing each gene'


def test_nested_historical_spatial_context_uses_its_verified_spot_counts():
    _, threshold, method = processed_result('p', 'c' * 64, {'min_gene_spots': 3})
    count = {**threshold, 'id':'spot-count', 'locator':{'field_path':'summary.raw_observations'},
             'raw_value':96, 'unit':'spots', 'observation_level':'spot', 'origin':'system_computed'}
    old = dict(source_kind='bio_report_context', source_id='ctx', sha256='d' * 64, title='Stored report',
               content=dict(facts=[count, threshold], methods=[method]))
    parent = dict(source_kind='research_report_version', source_id='rep', sha256='e' * 64, title='Previous report',
                  content=dict(finding=dict(content=dict(sources=[old]))))
    finding = dict(facts=[threshold], sources=[parent])
    _, _, locations = reader_fact_index(finding, True)
    assert locations[threshold['id']] == 'Minimum expressing spots'
    # An explicit conflicting new source with the same identity cannot win over frozen spot units.
    finding['sources'].append({**method['source'], 'title':'Conflicting source',
                               'content':{'assay':'single_cell'}})
    _, _, locations = reader_fact_index(finding, True)
    assert locations[threshold['id']] == 'Minimum observations expressing each gene'


def test_chinese_parameters_localize_only_known_fields_and_enums():
    _, fact, method = processed_result('p', 'f' * 64, dict(min_gene_spots=3, min_spots=3, in_tissue_only=False,
        doublet=dict(enabled=False, exclude_predicted=False, expected_rate=None), harmony=dict(batch_key='batch'),
        exploration_allowed=True, statistical_unit='donor', columns=['log1p_total_counts','mt_fraction'],
        independence_basis='donor_reviewed_in_batch_1', future_field='my_saved_value'))
    snapshot = sample()
    source = {**method['source'], 'title':'Stored data', 'content':dict(assay='single_cell')}
    snapshot['finding']['content'].update(facts=[fact], methods=[method], sources=[source])
    doc = Document(BytesIO(build_report(snapshot, [])))
    text = '\n'.join(p.text for p in doc.paragraphs)
    for fragment in ('每个基因的最少检出细胞数', '双细胞检测 / 启用', '排除预测双细胞', '预期双细胞比例',
                     '批次字段: 批次', '允许探索性分析: 是', '统计单位: 供者', '技术协变量列',
                     '线粒体表达比例', 'donor_reviewed_in_batch_1', 'my_saved_value'):
        assert fragment in text
    for wrong in ('仅保留组织内空间点', '最少保留空间点数', 'statistical unit', 'exclude predicted'):
        assert wrong not in text
