"""Reader-facing local summaries use the frozen estimates without recomputation."""
from copy import deepcopy
import csv
from io import BytesIO, StringIO
from types import SimpleNamespace
from unittest.mock import Mock

from openpyxl import load_workbook
import pytest

from app.adapters.bio_reader_narrative import MAX_NARRATIVE_FIELD_CHARS
from app.domain.bioinformatics.contracts import digest
from app.domain.research_results.contracts import FrozenResearchSource
from app.domain.statistics_reader_reports.materials import assemble_statistics_material, local_reader_record
from app.domain.statistics_reader_reports.narrative import LOCAL_DESIGN_SCHEMA, build_reader_output
from tests.domain.test_research_reports import sample
from tests.domain.test_research_statistics_word import word as statistics_word
from tests.domain.test_statistics_report_findings import report_inputs


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None  # Pure projections and in-memory Word. No database, worker or model.


def grouped(unit=''):
    result = dict(
        id='run', file_id='file', source_sha256='a'*64, setup_revision=2, numeric_name='Outcome', group_name='Group',
        selection=dict(task_type='descriptive_boxplot', unit=unit, group_column='B', numeric_column='A',
                       missing_policy='exclude_selected_missing', sheet_name='Study'),
        check=dict(row_count=36, valid_count=36, excluded_count=0,
                   groups=[dict(label='B', count=18), dict(label='A', count=18)]),
        overall=dict(n=36, mean=16.02777777777778, median=16., std=5.930483531773351, q1=11.5, q3=21., min=5., max=26.),
        groups=[
            dict(label='A', statistics=dict(n=18, mean=15.222222222222221, median=15.5, std=6.034757712915637,
                                            q1=10.5, q3=20.5, min=5., max=25.)),
            dict(label='B', statistics=dict(n=18, mean=16.833333333333332, median=16.5, std=5.883676321724669,
                                            q1=12.25, q3=21.75, min=8., max=26.))])
    return FrozenResearchSource(source_kind='analysis_run', source_id='run', project_id='project',
                                sha256=digest(result), provenance='system_computed',
                                content=dict(result=result, execution_verification='verified', output_language='zh-CN'))


def summary(source, language='en', **kwargs):
    item = dict(result=source.content['result'], figure=None, explanation=None)
    return build_reader_output(language, [source], [item], context_schema_version=LOCAL_DESIGN_SCHEMA,
                               summary_only=True, **kwargs)['narrative']


def summary_report(material, language):
    report = sample() | dict(language=language, tables=material['tables'])
    overview = material['overview']
    context = dict(source_kind='statistics_report_context', source_id='context', sha256=digest(overview), title='Study',
                   provenance='research_derived', content=dict(overview, report_question=None))
    report['finding']['content'].update(sources=[context], facts=overview['facts'], methods=overview['methods'],
                                        gaps=[], limitations=[])
    report['reader_report'] = local_reader_record(report, material)
    return report


@pytest.mark.parametrize('language,question,design,unit,lines', [
    ('zh-CN', '随访值如何分布？', '两组配对测量。', '一行一名模拟个体，sample_id 为唯一标识。',
     ['研究问题　随访值如何分布？', '研究设计　两组配对测量。', '观测单位　一行一名模拟个体，sample_id 为唯一标识。',
      '观测结构（研究者声明）　配对观测']),
    ('en', 'How did follow-up values vary?', 'Paired measurements.', 'One participant per row.',
     ['Research question — How did follow-up values vary?', 'Study design — Paired measurements.',
      'Observation unit — One participant per row.', 'Declared observation structure — Paired observations']),
])
def test_summary_design_preserves_field_punctuation_as_separate_word_paragraphs(
        language, question, design, unit, lines, statistics_word):
    source = grouped()
    result = source.content['result']
    result['analysis_context'] = dict(plan=dict(research_request=dict(
        question=question, study_design=design, observation_unit=unit, observation_structure='paired',
        population='PRIVATE_COHORT', output_requirements='NOT_FOR_READING', output_language=language)))
    source = source.model_copy(update={'sha256': digest(result)})
    before = deepcopy(source)
    inputs = dict(title='Summary', language=language, sources=[source], summary_only=True, pngs=[],
                  items=[dict(result=result, figure=None, explanation=None)])
    old = assemble_statistics_material(**inputs, context_schema_version=13)
    new = assemble_statistics_material(**inputs, context_schema_version=LOCAL_DESIGN_SCHEMA)
    assert new['local_output']['narrative']['design_and_data'].splitlines() == lines
    assert new['overview'] == old['overview'] and new['table_raws'] == old['table_raws']
    assert new['local_sources'] == old['local_sources'] and new['files'] == old['files']
    assert old == assemble_statistics_material(**inputs, context_schema_version=13)
    report = summary_report(new, language)
    paragraphs = [p.text for p in statistics_word(report).paragraphs]
    first = paragraphs.index('研究设计与数据范围' if language == 'zh-CN' else 'Study design and data') + 1
    assert paragraphs[first:first+len(lines)] == lines
    assert report['reader_report']['provenance']['real_model_calls'] == 0 and source == before


@pytest.mark.parametrize('language,unit', [('zh-CN', ''), ('en', 'mg/L')])
def test_word_reports_each_saved_group_and_its_units_without_refitting(language, unit, monkeypatch, statistics_word):
    from app.adapters.research_results_xlsx import build_workbook

    monkeypatch.setattr('app.domain.fixed_statistics.summarize_bounded', Mock(side_effect=AssertionError('refit')))
    source = grouped(unit)
    before = deepcopy(source)
    inputs = dict(title='Saved study', language=language, sources=[source], summary_only=True, pngs=[],
                  items=[dict(result=source.content['result'], figure=None, explanation=None)], context_schema_version=9)
    material = assemble_statistics_material(**inputs)
    report = summary_report(material, language)
    overview = material['overview']
    record = report['reader_report']
    doc = statistics_word(report)
    text = '\n'.join(p.text for p in doc.paragraphs)
    rows = [p.text for p in doc.paragraphs if 'n=18' in p.text]
    assert len(rows) == 2
    assert all(value in rows[0] for value in ('A', '15.2222', '15.5', '6.03476', '10.5', '20.5'))
    assert all(value in rows[1] for value in ('B', '16.8333', '16.5', '5.88368', '12.25', '21.75'))
    assert all(value in text for value in ('Group', 'Outcome', '36', '16.0278', '5.93048', '11.5', '21'))
    assert all(value in record['narrative']['abstract'] for value in ('Group', 'Outcome', '15.2222', '16.8333'))
    assert 'Excel' not in record['narrative']['abstract'] and text.count('Excel') == 1
    assert 'P =' not in text and 'P 值为' not in text and 'groups[' not in text
    if language == 'en':
        assert 'sample SD' in rows[0] and 'mg/L' in record['narrative']['key_findings']
        assert 'without model interpretation' in text and 'between-group' in text
        sheet = 'Run 01 Groups'
    else:
        assert '样本标准差' in rows[0] and '未声明' in text and '计量单位' in text
        assert '未包含模型解读' in text and '未估计组间效应' in text
        sheet = '分析01 分组结果'
    tables = {table['key']: raw.decode() for table, raw in zip(material['tables'], material['table_raws'], strict=True)}
    assert sheet in text and '15.222222222222221' in tables[sheet] and '5.883676321724669' in tables[sheet]
    exported = [dict(table, rows=list(csv.reader(StringIO(tables[table['key']]), delimiter='\t'))[1:])
                for table in material['tables']]
    book = load_workbook(BytesIO(build_workbook(report, exported)[0]), read_only=True, data_only=False)
    try:
        saved = [[value or '' for value in row] for row in book[sheet].values]
        assert saved == list(csv.reader(StringIO(tables[sheet]), delimiter='\t'))
        assert rows == [row[1] for row in book['Report narrative'].values if 'n=18' in row[1]]
    finally:
        book.close()
    assert record['provenance']['real_model_calls'] == 0 and record['figures'] == []
    assert record['narrative']['key_findings'] == overview['statistics_findings']['key_findings']
    assert record['narrative']['abstract'] == overview['summary'][0]['results']
    assert source == before


def test_ungrouped_run_and_single_record_groups_do_not_imply_zero_dispersion_or_extra_categories():
    source = grouped()
    result = source.content['result']
    result['groups'][0].update(label='0', statistics=dict(n=1, mean=5., median=5., std=None, q1=5., q3=5.))
    result['groups'][1]['statistics']['std'] = 0.
    body = summary(source)['key_findings']
    assert '0' in body and 'n=1' in body and 'sample SD unavailable' in body and 'sample SD 0' in body
    result.update(group_name=None, groups=[])
    result['selection']['group_column'] = None
    body = summary(source)['key_findings']
    assert 'Run 01 Groups' not in body and 'Run 01 Overall summary' in body
    assert '5.93048' in body and '11.5' in body and '21' in body


@pytest.mark.parametrize('count', [20, 80])
def test_large_group_sets_keep_complete_rows_in_source_order_and_explicit_scope(count):
    source = grouped()
    result = source.content['result']
    result['groups'] = [dict(label=f'arm-{index:02d}', statistics=result['groups'][0]['statistics'])
                        for index in range(1, count + 1)]
    body = summary(source)['key_findings']
    assert body.count('n=18') == 20 and body.index('arm-01') < body.index('arm-20')
    assert len(body) <= MAX_NARRATIVE_FIELD_CHARS and 'Run 01 Groups' in body
    if count > 20:
        assert 'first 20' in body and '80 groups' in body and 'arm-21' not in body
    else:
        assert 'first 20' not in body


def test_matrix_lists_each_saved_pair_once_without_fabricating_inference():
    source, _ = report_inputs('correlation_heatmap')
    body = summary(source)['key_findings']
    assert 'X and Y' in body and 'X and Z' in body and 'Y and Z' in body
    assert body.count('0.8') == 2 and '-1' in body and 'P =' not in body and '95%' not in body
    assert body.count('Run 01 Statistics') == 1


def test_duplicate_and_oversized_headers_use_the_frozen_column_letters_without_relabeling_the_source():
    source, _ = report_inputs('correlation_heatmap')
    source.content['result']['variables'][1]['name'] = 'X'
    body = summary(source)['key_findings']
    assert 'X (A)' in body and 'X (B)' in body
    source = grouped()
    result = source.content['result']
    result['group_name'] = result['numeric_name']
    body = summary(source)['key_findings']
    assert 'Outcome (A)' in body and 'Outcome (B)' in body
    result['group_name'] = result['numeric_name'] = '12345' * 5000
    before = deepcopy(source)
    report = summary(source)
    assert 'column A' in report['abstract'] and 'column B' in report['abstract']
    assert '15.2222' in report['key_findings'] and source == before


def test_matrix_scope_and_group_label_limits_do_not_truncate_numbers_or_hide_the_complete_table():
    source, _ = report_inputs('correlation_heatmap')
    result = source.content['result']
    result['variables'] = [dict(column=name, name=name, unit='') for name in 'ABCDEFGHIJ']
    result['statistics']['matrix'] = [[1. if i == j else .125 for i in range(10)] for j in range(10)]
    body = summary(source)['key_findings']
    assert '45 pairs' in body and 'first 20' in body and body.count('0.125') == 20
    assert 'Run 01 Statistics' in body and len(body) <= MAX_NARRATIVE_FIELD_CHARS
    source = grouped()
    source.content['result']['groups'][0]['label'] = 'long group' * 2200
    body = summary(source)['key_findings']
    assert 'Run 01 Groups' in body and len(body) <= MAX_NARRATIVE_FIELD_CHARS
    assert '15.2222' in body and '16.8333' in body


def test_omnibus_and_saved_pairwise_results_keep_holm_values_separate_from_unadjusted_intervals():
    source, _ = report_inputs('group_boxplot')
    result = source.content['result']
    result['groups'].append(dict(label='C', statistics=dict(n=5, mean=5., median=5.)))
    result['selection'].update(method='welch_anova', design='multiple')
    stats = result['statistics']
    pairs = [dict(left_index=i, right_index=j, estimate=dict(name='mean_difference', value=delta),
                  confidence_interval=dict(level=.95, low=delta-3., high=delta+3.), adjusted_p_value=adjusted)
             for i, j, delta, adjusted in [(0, 1, -2.8, .06), (0, 2, -1.2, .35), (1, 2, 1.6, .28)]]
    stats.update(method='welch_anova', design='multiple', sample_sizes=[5, 5, 5], estimate=dict(name=None, value=None),
                 confidence_interval=dict(low=None, high=None), inference=dict(alternative='omnibus'),
                 p_value=dict(value=.04, method='welch_anova_f'), family=dict(policy='all_pairs_holm'), pairwise=pairs)
    report = summary(source)
    assert '0.04' in report['abstract']
    body = report['key_findings']
    assert all(value in body for value in ('0.06', '0.35', '0.28', 'Holm', 'A minus B', '-2.8 mm', '95% CI'))
    assert 'no simultaneous adjustment' in report['limitations']


def test_many_term_model_reports_estimates_and_intervals_instead_of_deferring_to_excel():
    source, _ = report_inputs('forest')
    result = source.content['result']
    coefficients = result['statistics']['coefficients']
    for column in 'CDE':
        result['variables'].append(dict(column=column, name=f'Predictor-{column}', unit='kg'))
        result['selection']['covariates'].append(dict(result['selection']['covariates'][0], column=column, unit='kg'))
        coefficients.append(dict(coefficients[1], column=column, term=column))
    report = summary(source)
    body = report['key_findings']
    assert all(name in body for name in ('Exposure', 'Predictor-C', 'Predictor-D', 'Predictor-E'))
    assert body.count('95% CI') == 4 and '1.84276' in body and '2.15724' in body
    assert 'intercept' not in body and 'Excel' not in report['abstract'] and '4 predictors' in report['abstract']


def test_one_predictor_summary_keeps_the_estimate_and_interval_in_the_abstract():
    source, _ = report_inputs('forest')
    report = summary(source)
    assert '95% CI' in report['abstract'] and 'Exposure' in report['abstract']
    assert 'only predictor' in report['key_findings'] and 'No other variables were adjusted for' in report['key_findings']


def test_local_summaries_preserve_the_seventeen_saved_fixture_inputs_and_their_method_boundaries():
    from tests.domain.test_explanation_v5 import bundles

    cases = bundles()
    before = deepcopy(cases)
    for case in cases:
        result = case['result']
        source = SimpleNamespace(content=dict(result=result, execution_verification='verified'))
        report = summary(source, case['figure']['language'])
        assert 'Excel' not in report['abstract'] and report['key_findings'].count('Excel') == 1
        assert all(0 < len(value) <= MAX_NARRATIVE_FIELD_CHARS for value in report.values())
        if result['selection'].get('method') == 'logistic':
            assert '比值比' in report['abstract'] and '95%' in report['abstract']
        if result.get('result_type') == 'roc':
            boundary = '不能判定某个阈值' if case['figure']['language'] == 'zh-CN' else 'does not establish the suitability of a specific threshold'
            assert 'AUC' in report['abstract'] and boundary in report['limitations']
        if result.get('result_type') == 'survival':
            assert 'n=' in report['abstract'] and 'P =' not in report['key_findings']
    assert len(cases) >= 17 and cases == before


def test_context_rebuild_distinguishes_old_local_summaries_without_altering_detailed_reports(monkeypatch):
    from app.core.exceptions import StorageError
    from app.domain.statistics_reader_reports import service, summary_results

    source = grouped()
    request = service.StatisticsReportPrepareRequest(
        title='Summary', language='zh-CN', selection=dict(kind='statistics_summary', file_id='file',
                                                        analysis_run_id='run', setup_revision=2))
    reader = service.StatisticsReaderReportService.__new__(service.StatisticsReaderReportService)
    reader.assets, reader.store = object(), SimpleNamespace(user_id='user')
    monkeypatch.setattr(service, 'require_phase', lambda *a: None)
    monkeypatch.setattr(service, 'ResearchSourceReader', lambda _: SimpleNamespace(_read_source_in_phase=lambda *a, **kw: source))
    db = Mock()
    phase = object()
    def make(version=9, **options):
        return reader._build(db, 'project', request, phase=phase, context_schema_version=version, **options)

    current, material = make()
    old, original = make(include_saved_estimates=False)
    assert 'include_saved_estimates' not in old and current['include_saved_estimates'] is True
    assert current['local_output_sha256'] != old['local_output_sha256'] and current == make()[0]
    assert current['tables'] == old['tables'] and current['supporting_files'] == old['supporting_files']
    assert '15.2222' not in original['local_output']['narrative']['key_findings']
    assert '15.2222' in material['local_output']['narrative']['key_findings']
    def restore(content, identifier, sha=None):
        row = dict(content_json=content, content_sha256=sha or digest(content), collection_id=None, collection_version_id=None)
        reader.require = Mock(return_value=row)
        db.execute.return_value.fetchall.side_effect = [[dict(file_id='file', sha256='a'*64, current_sha256='a'*64)],
                                                      content['anchors']]
        return reader.checked(db, 'project', identifier, phase=phase)

    for content in (old, current):
        identifier = service.identity('project', service.KIND, digest(content))
        _, rebuilt, checked = restore(content, identifier)
        assert rebuilt == content and digest(checked['local_output']) == content['local_output_sha256']

    # Unrelated summaries retain their original keys. Both layouts with a
    # declaration must reconstruct the exact prose selected at publication.
    assert make(LOCAL_DESIGN_SCHEMA) == make(13)
    original_source = source
    source = deepcopy(source)
    result = source.content['result']
    result['analysis_context'] = dict(plan=dict(research_request=dict(
        question='随访值有何差异？', study_design='横断面研究', observation_unit='样本。', observation_structure='independent')))
    source = source.model_copy(update={'sha256': digest(result)})
    for schema in (13, LOCAL_DESIGN_SCHEMA):
        archived, material_for_schema = make(schema)
        assert archived['schema_version'] == schema
        key = service.identity('project', service.KIND, digest(archived))
        _, rebuilt, checked = restore(archived, key)
        assert rebuilt == archived and checked['local_output'] == material_for_schema['local_output']
        prose = checked['local_output']['narrative']['design_and_data']
        if schema == 13:
            assert prose == '分析 1。 问题 随访值有何差异？ · 设计 横断面研究 · 观测单位 样本。。 声明为独立观测。'
        else:
            assert prose.splitlines() == ['研究问题　随访值有何差异？', '研究设计　横断面研究', '观测单位　样本。', '观测结构（研究者声明）　独立观测']
    source = original_source

    # A change to the summary formatter applies only to the next context.
    monkeypatch.setattr(summary_results, 'summary_findings', lambda *args: ('新版摘要', '新版结果'))
    assert make()[0]['overview']['statistics_findings']['abstract'] == '新版摘要'
    _, rebuilt, checked = restore(current, identifier)
    assert rebuilt == current and checked['local_output'] == material['local_output']
    modified = deepcopy(current)
    modified['overview']['statistics_findings']['abstract'] = '改写的摘要'
    with pytest.raises(StorageError, match='研究来源'):
        restore(modified, identifier, digest(current))
    with pytest.raises(StorageError, match='研究来源'):
        restore(modified, identifier)
    forged_id = service.identity('project', service.KIND, digest(modified))
    with pytest.raises(StorageError, match='研究来源'):
        restore(modified, forged_id)  # The local output digest still binds the original findings.
    changed = deepcopy(current)
    changed['runs'][0]['sha256'] = 'b' * 64
    with pytest.raises(StorageError, match='研究来源'):
        restore(changed, service.identity('project', service.KIND, digest(changed)))
    request.selection = service.AnalysisSelection(kind='analysis', file_id='file', analysis_run_id='run',
                                                  figure_id=None, explanation_id=None)
    assert make() == make(include_saved_estimates=False)
