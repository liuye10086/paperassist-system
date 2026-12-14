import re
from copy import deepcopy
from types import SimpleNamespace

import pytest

from app.domain.statistics_reader_reports.findings import report_findings
from app.domain.statistics_reader_reports.narrative import CURRENT_CONTEXT_SCHEMA, build_reader_output
from app.domain.statistics_reader_reports.narrative import figure_output, projection_quality
from app.domain.statistics_reader_reports.paired_evidence import paired_readings
from app.domain.statistics_reader_reports.tables import result_tables


@pytest.mark.parametrize('method', ['paired_t', 'wilcoxon'])
def test_wide_after_minus_before_is_preserved_in_disclosure_plot_and_report(method):
    from app.domain.comparison.kernel import compute_comparison
    from app.domain.external_processing import disclosure, freeze_confirmation
    from app.domain.statistics_reader_reports.narrative import observations, paired_presentation
    from tests.domain.test_comparison_artifacts import comparison_result, worker_material

    result, groups = comparison_result(design='paired', method=method)
    result['selection']['paired_direction'] = 'after_minus_before'
    if method == 'wilcoxon':
        result['selection']['assumptions']['distribution'] = 'symmetric_differences'
    result['variables'].reverse()
    result['groups'].reverse()
    groups.reverse()
    result['statistics'] = compute_comparison(groups, method=method)
    for variable, group, label in zip(result['variables'], result['groups'], ['Followup', 'Baseline']):
        variable['name'] = group['label'] = label
    snapshot = {'result': result, 'file': {'filename': 'source.xlsx'}}
    preview = disclosure(snapshot, 'boxplot', 'owner')
    assert preview['summary']['paired_direction'] == 'after_minus_before'
    labels = {item['key']: item['value'] for item in preview['labels']}
    external = freeze_confirmation(snapshot, 'boxplot', 'owner', dict(
        version=preview['version'], confirmed=True, source_digest=preview['source_digest'], labels=labels))
    payload, expected = worker_material(result, groups, external=external)
    assert payload['plot_config']['paired_direction'] == 'after_minus_before'
    assert payload['paired_values'] == [[2.,1.], [5.,3.], [8.,5.]]
    assert expected['paired_summary']['difference']['mean'] == 2.
    assert 'Followup - Baseline' in expected['caption']
    frozen = dict(group_rows=result['row_audit']['group_rows'], groups=groups)
    source = SimpleNamespace(source_id=result['id'], content=dict(result=result, frozen_plot=frozen))
    reading, = paired_readings([source], 'en')
    assert reading['original_columns'] == {'before_column':'B', 'after_column':'C'}
    assert reading['after_minus_before']['positive'] == 3 and 'before_minus_after' not in reading
    assert 'after minus before' in observations(result, 'en')
    assert '后测减前测' in observations(result, 'zh-CN')
    assert paired_presentation(result)
    assert any('配对差值方向\t后测减前测' in data.decode() for _, data in result_tables(source, 1, 'zh-CN'))
    item = dict(result=result, figure=dict(figure_kind='paired_connected', title='Change'), explanation={})
    text = figure_output(item, 1, 'en', context_schema_version=CURRENT_CONTEXT_SCHEMA, paired=reading)
    assert 'Followup − Baseline' in text['reading'] and '3 positive' in text['observations']


def test_paired_observations_use_matched_source_rows_and_report_missing_cells():
    selection = dict(design='paired', sheet_name='Readings', before_column='B', after_column='C', unit='g')
    result = dict(result_type='group_comparison', selection=selection,
                  row_audit=dict(included_rows=[2, 3, 5], excluded_rows=[
                      dict(row=4, coordinates=['C4'], reason='selected_missing')]))
    plot = dict(group_rows=[[2, 3, 5], [2, 3, 5]], groups=[[6., 7., 8.], [6., 3., 9.]])
    pair = SimpleNamespace(content=dict(result=result, frozen_plot=plot))
    facts, = paired_readings([pair], 'en')
    assert facts['before_minus_after'] == dict(pairs=3, positive=1, zero=1, negative=1,
                                               minimum=-1., maximum=4., worksheet='Run 01 Saved plot data')
    assert facts['excluded_source_row_examples'] == result['row_audit']['excluded_rows']
    assert facts['audit_worksheet'] == 'Run 01 Record audit'
    plot['group_rows'][1][1] = 4
    assert 'before_minus_after' not in paired_readings([pair], 'en')[0]
    selection['design'] = 'independent'
    assert paired_readings([pair], 'en') == []


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


@pytest.mark.parametrize(('language', 'fit', 'projection'), [('zh-CN', '拟合', '可能不同'),
                                                          ('en', 'fitted', 'can differ')])
def test_new_forest_word_uses_the_model_population(language, fit, projection):
    item = dict(figure={'statistics': {'n': 40}}, projection={'result': {'audit': {'valid_n': 42}}},
                explanation={'provenance': {'section_renderer': 'logistic_forest_v2'}})
    note = projection_quality(item, language)
    assert fit in note and '40' in note and '42' not in note and projection not in note
    item['explanation']['provenance']['section_renderer'] = 'logistic_forest_v1'
    assert projection in projection_quality(item, language)


def comparison():
    return {
        'id': 'group', 'result_type': 'group_comparison',
        'selection': {'method': 'welch_t', 'design': 'independent', 'unit': 'mm'},
        'variables': [{'column': 'A', 'name': 'Width', 'unit': 'mm'}],
        'groups': [{'label': 'A', 'statistics': {'n': 5, 'mean': 3.8, 'median': 4}},
                   {'label': 'B', 'statistics': {'n': 5, 'mean': 6.6, 'median': 6}}],
        'statistics': {'sample_sizes': [5, 5], 'estimate': {'name': 'mean_difference', 'value': -2.8},
                       'p_value': {'value': .146802}, 'confidence_interval': {'level': .95, 'low': -6.83452, 'high': 1.23452}},
    }


def descriptive():
    return {'id': 'dist', 'numeric_name': 'Width', 'selection': {'unit': 'mm'},
            'overall': {'n': 22, 'median': 30, 'mean': 33.6364},
            'check': {'row_count': 471, 'valid_count': 22, 'excluded_count': 449}}


def report_inputs(kind):
    from tests.domain.test_explanation_v5 import find

    if kind == 'group_boxplot':
        result = comparison()
        result['check'] = dict(row_count=10, valid_count=10, excluded_count=0)
        figure = dict(figure_kind=kind, title='Width', series=[
            dict(label='A', n=5, q1=2, median=4, q3=5), dict(label='B', n=5, q1=5, median=6, q3=8)])
    else:
        bundle = find(kind)
        result, figure = bundle['result'], bundle['figure']
    source = SimpleNamespace(content=dict(result=result, execution_verification='verified'), source_id=result['id'])
    sections = [dict(key=key, text='Saved source text.', evidence=[]) for key in ('methods', 'results', 'interpretation')]
    item = dict(figure=figure, result=result, explanation=dict(sections=sections), user_caption='A saved caption.')
    return source, item


@pytest.mark.parametrize('language', ['zh-CN', 'en'])
@pytest.mark.parametrize('kind', ['boxplot', 'group_boxplot', 'scatter', 'forest', 'roc_curve', 'kaplan_meier'])
def test_illustrated_findings_link_the_actual_full_result_sheets(language, kind):
    source, item = report_inputs(kind)
    saved = deepcopy(item)
    old = build_reader_output(language, [source], [item], context_schema_version=8)
    current = build_reader_output(language, [source], [item], context_schema_version=CURRENT_CONTEXT_SCHEMA)
    pointer = '原值核对表' if language == 'zh-CN' else 'Source values'
    assert pointer in old['narrative']['key_findings']
    body = current['narrative']['key_findings']
    assert pointer not in body
    actual = {meta['key']: data.decode() for meta, data in result_tables(source, 1, language)}
    for text in (body, current['narrative']['abstract']):
        names = re.findall(r'“((?:分析|Run )\d\d [^”]+)”', text)
        assert names and all(name in actual for name in names)
        assert 'Excel' in text
    cited = '\n'.join(data for name, data in actual.items() if name in body)
    if kind == 'boxplot':
        for key in ('q1', 'q3'):
            assert f"\t{item['result']['overall'][key]}\t" in cited
    elif kind == 'group_boxplot':
        assert all(f'\t{value}\t' in cited for value in (3.8, 6.6, 0.146802))
    elif kind == 'forest':
        assert 'Exposure' in body and '\tExposure\t' in cited
    assert item == saved
    assert build_reader_output(language, [source], [item], context_schema_version=8) == old


@pytest.mark.parametrize('language', ['zh-CN', 'en'])
@pytest.mark.parametrize('kind', ['boxplot', 'group_boxplot'])
def test_boxplot_boundaries_distinguish_descriptive_observations_from_tests(language, kind):
    _, item = report_inputs(kind)
    if kind == 'group_boxplot':
        item['result']['statistics']['confidence_interval'].update(low=None, high=None)
    old = figure_output(item, 1, language, context_schema_version=8)
    current = figure_output(item, 1, language, context_schema_version=CURRENT_CONTEXT_SCHEMA)
    claim = '推断结果' if language == 'zh-CN' else 'inferential estimates'
    assert claim in old['limitations'] and claim not in current['limitations']
    if kind == 'boxplot':
        assert ('未进行显著性检验' if language == 'zh-CN' else 'No significance test') in current['limitations']
    else:
        assert ('置信区间见结果表' if language == 'zh-CN' else 'confidence intervals are in') not in current['reading']
        assert ('组间检验' if language == 'zh-CN' else 'group comparison') in current['limitations']
    assert 'A saved caption.' in current['interpretation']
    assert current['observations'] == old['observations']


def same_sheet_runs():
    dist, group = descriptive(), comparison()
    for result in (dist, group):
        result.update(file_id='workbook', source_sha256='original',
                      source={'dataset_id':'sheet-1', 'dataset_sha256':'prepared-v1'})
        result['selection'].update(sheet_name='Sheet1', numeric_column='A')
    dist['selection'].update(missing_policy='exclude_selected_missing')
    dist['overall'].update(n=17, mean=6.47, median=6)
    dist['check'].update(row_count=18, valid_count=17, excluded_count=1)
    group['check'] = {'row_count':18, 'valid_count':10, 'excluded_count':8}
    group['selection'].update(group_column='B', missing_policy='complete_cases')
    return dist, group


@pytest.mark.parametrize(('language','question','scope','precision','null'), [
    ('zh-CN','两组的 Width 相差多少？','7 条','精度','零'),
    ('en','How do the groups differ in Width?','7 observations','precision','zero'),
])
def test_summary_answers_the_question_while_body_explains_which_records_informed_it(language, question, scope, precision, null):
    dist, group = same_sheet_runs()
    kwargs = dict(results=[dist, group], items=[dict(result=r, figure=True) for r in (dist, group)],
                  language=language, report_question={'question':question})
    old_abstract, old_body = report_findings(**kwargs)
    assert old_abstract in old_body
    abstract, body = report_findings(**kwargs, context_schema_version=6)
    assert all(value in abstract for value in ('Width','10','-2.8','-6.83452','1.23452',null))
    assert abstract not in body and '0.146802' not in abstract
    assert all(value in body for value in ('3.8','6.6','0.146802','17','10',scope,precision))
    assert ('图 2' if language == 'zh-CN' else 'Figure 2') in body


@pytest.mark.parametrize('difference', ['dataset', 'file', 'sheet', 'outcome', 'grouped_description'])
def test_same_counts_on_other_sources_or_conditional_descriptions_cannot_establish_nested_samples(difference):
    dist, group = same_sheet_runs()
    if difference == 'dataset':
        dist['source']['dataset_sha256'] = 'prepared-v2'
    elif difference == 'file':
        dist['file_id'] = 'workbook-2'
    elif difference == 'sheet':
        dist['selection']['sheet_name'] = 'Sheet2'
    elif difference == 'outcome':
        dist['selection']['numeric_column'] = 'C'
    else:
        dist['selection']['group_column'] = 'D'
    abstract, body = report_findings([dist, group], [], 'en', {'question':'How do the groups differ?'},
                                     context_schema_version=6)
    assert '7 observations' not in body and '7 observations' not in abstract
    assert '-2.8' in abstract and '6.6' in body


def test_same_measure_sample_scope_applies_to_a_non_welch_result():
    dist, group = same_sheet_runs()
    model = dict(group, id='model', result_type='regression',
                 selection={'sheet_name':'Sheet1','outcome_column':'A', 'method':'ols',
                            'covariates':[{'column':'D','type':'continuous'}]},
                 variables=[{'column':'A','name':'Width'},{'column':'D','name':'Distance'}],
                 statistics={'n':13,'coefficients':[{'column':'D','term':'Distance','beta':-.54,'ci_low':-.81,'ci_high':-.27}]})
    abstract, body = report_findings([dist, model], [], 'en', {'question':'What is the regression coefficient for Distance?'},
                                    context_schema_version=6)
    assert all(n in abstract for n in ('-0.54','-0.81','-0.27','Distance'))
    assert abstract not in body and all(n in body for n in ('17','13','4 observations','precision'))


def test_only_rows_with_known_group_exclusions_are_named_in_the_descriptive_only_count():
    dist, group = same_sheet_runs()
    excluded = [dict(row=i, coordinates=[f'B{i}'], reason='group_not_selected') for i in range(12, 18)]
    excluded.extend([dict(row=18, coordinates=['A18'], reason='selected_missing'),
                     dict(row=19, coordinates=['B19'], reason='selected_missing')])
    group['row_audit'] = {'excluded_rows':excluded}
    args = ([dist, group], [], 'en', {'question':'How do the groups differ in Width?'})
    _, body = report_findings(*args, context_schema_version=6)
    assert '6 belonged to other groups' in body and '1 had no group label' in body
    assert 'Run 02 Record audit' in body
    # The group filter runs before the numeric check: an unselected group record
    # might also have a missing measurement. Counts alone cannot label all six.
    dist['overall']['n'] = 16
    _, body = report_findings(*args, context_schema_version=6)
    assert '6 belonged to other groups' not in body


def test_new_report_does_not_repeat_all_three_group_means_for_an_omnibus_question():
    group = comparison()
    group['selection']['method'] = 'welch_anova'
    group['groups'].append({'label':'C','statistics':{'n':8,'mean':8.14,'median':8}})
    group['statistics'].update(method='welch_anova', sample_sizes=[5,5,8],
                               estimate={'value':None, 'name':None}, p_value={'value':.031})
    abstract, body = report_findings([group], [], 'en', {'question':'Do the groups differ on Width?'},
                                     context_schema_version=6)
    assert '0.031' in abstract and 'omnibus' in abstract
    assert '8.14' not in abstract and '8.14' in body and abstract not in body


def test_records_in_a_third_selected_group_remain_part_of_the_holm_family():
    dist, group = same_sheet_runs()
    group['selection']['method'] = 'welch_anova'
    group['groups'].append({'label':'C','statistics':{'n':4,'mean':8,'median':8}})
    group['statistics'].update(method='welch_anova', sample_sizes=[5,5,4], estimate={'value':None,'name':None},
        pairwise=[dict(left_index=0,right_index=2,estimate={'name':'mean_difference','value':-4.2},
                       confidence_interval={'low':-7,'high':-1,'level':.95}, method='welch_t',adjusted_p_value=.028)])
    abstract, body = report_findings([dist, group], [], 'en', {'question':'Do group A and group C differ on Width?'},
                                     context_schema_version=6)
    assert 'Holm' in abstract
    assert '14' in body and '3 observations' in body and '9 observations' in body and 'Holm' in body
    assert 'other 8 observations' not in body


def test_exploratory_matrix_scope_describes_complete_rows_without_claiming_inference():
    dist, group = same_sheet_runs()
    matrix = dict(group, id='matrix', result_type='correlation',
                  selection={'sheet_name':'Sheet1','columns':['A','B'],'method':'spearman'},
                  variables=[{'column':'A','name':'Width'},{'column':'B','name':'Depth'}],
                  statistics={'n':9,'mode':'matrix','matrix':[[1,.5],[.5,1]]})
    abstract, body = report_findings([dist, matrix], [], 'zh-CN', {'question':'Width 和 Depth 相关吗？'},
                                     context_schema_version=6)
    assert '9 条' in body and '相关矩阵' in body and '本次推断' not in body


@pytest.mark.parametrize('language', ['zh-CN', 'en'])
@pytest.mark.parametrize('kind', ['boxplot', 'group_boxplot'])
def test_new_boxplot_captions_use_frozen_series_without_claiming_visual_encodings(language, kind):
    series = [dict(label='A', n=5, q1=2, median=4, q3=5, whislo=1, whishi=7)]
    if kind == 'group_boxplot':
        series.append(dict(label='B', n=5, q1=5, median=6, q3=8, whislo=3, whishi=11))
    item = dict(figure=dict(figure_kind=kind, title='Width', series=series,
                    presentation=dict(axes={'x': {'label':'requested-axis'}},
                                      legend={'entries':[{'label':'A','color':'#E69F00'}]})),
                result=comparison(), explanation=dict(sections=[
                    {'key': key, 'text':'Saved scientific methods and interpretation.'}
                    for key in ('methods','results','interpretation')]))
    legacy = figure_output(item, 1, language, context_schema_version=3)
    current = figure_output(item, 1, language, context_schema_version=4)
    assert 'requested-axis' in legacy['reading']
    assert 'requested-axis' not in current['reading']
    assert '橙色' not in current['reading'] and 'orange' not in current['reading']
    assert '2' in current['observations'] and '4' in current['observations'] and '5' in current['observations']
    if kind == 'group_boxplot':
        assert all(token in current['observations'] for token in ('A','B','6','8'))


@pytest.mark.parametrize(('origin', 'title'), [('project_goal', 'Project research objective'),
                                              ('confirmed_requirement', 'Commissioned question')])
def test_study_section_identifies_the_frozen_origin_of_the_question(origin, title):
    result = descriptive()
    source = SimpleNamespace(content={'result':result,'execution_verification':'verified'})
    explanation = {'sections':[{'key':s, 'text':'Documented descriptive summary.'}
                               for s in ('methods','results','interpretation')]}
    item = {'result':result, 'figure':{'figure_kind':'boxplot','title':'Width'}, 'explanation': explanation}
    question = {'source':origin, 'question':'What is the distribution of Width?'}
    material = build_reader_output('en',[source],[item],context_schema_version=3,report_question=question)
    assert material['narrative']['design_and_data'].startswith(title + ' — ' + question['question'])


def test_v3_methods_take_scientific_evidence_and_study_preserves_distinct_questions():
    question = '两组均值相差多少？'
    declarations = [dict(question='描述观测值分布', study_design='横断面研究', observation_unit='样本'),
                    dict(question=question, study_design='', observation_structure='independent', observation_unit='样本')]
    sources, items = [], []
    for i, declaration in enumerate(declarations):
        result = dict(descriptive(), id=str(i), analysis_context={'plan':{'research_request':declaration}})
        sources.append(SimpleNamespace(content={'result':result,'execution_verification':'verified'}))
        methods = {'key':'methods', 'text':'本图采用的已保存方法为样本标准差。未外发该原文。',
                   'evidence':[{'key':k,'label':label,'value':v} for k,label,v in [
                       ('method.summary','计算及绘图方法','样本标准差采用 n−1 分母。'), ('design.status','设计状态','未外发该原文'),
                       ('design.structure','观测结构','用户声明独立观察'), ('method.outcome_encoding','二元结局编码','事件记为 1，非事件记为 0'),
                       ('method.training','训练方法','采用冻结的评分模型')]]}
        items.append(dict(result=result, figure={'figure_kind':'boxplot','title':'Width'},
                          explanation={'sections':[methods, {'key':'results','text':'样本均值'}, {'key':'interpretation','text':'描述分布'}]}))
    kwargs = dict(report_question={'source':'confirmed_requirement','question':question})
    new = build_reader_output('zh-CN',sources,items,context_schema_version=3,**kwargs)
    old = build_reader_output('zh-CN',sources,items,context_schema_version=2,**kwargs)
    study = new['narrative']['design_and_data']
    assert study.count(question) == 1 and all(text in study for text in ('描述观测值分布','横断面研究','样本','mm'))
    assert '未提供' not in study
    methods = new['narrative']['methods_summary']
    assert all(text in methods for text in ('n−1','事件记为 1','冻结的评分模型'))
    assert '未外发' not in methods and '用户声明独立观察' not in methods and '本图采用' not in methods
    assert new['figures'] == old['figures'] and '未外发' in old['narrative']['methods_summary']
    items[0]['explanation']['sections'][0].pop('evidence')
    fallback = build_reader_output('zh-CN',sources,items,context_schema_version=3,**kwargs)
    assert items[0]['explanation']['sections'][0]['text'] in fallback['narrative']['methods_summary']


@pytest.mark.parametrize(('language','question','table','figure','null'), [
    ('zh-CN', '两组平均宽度相差多少？', '分析02 统计结果', '图 3', '包含零'),
    ('en', 'Do the two groups differ in mean width?', 'Run 02 Statistics', 'Figure 3', 'includes zero'),
])
def test_summary_selects_the_comparison_and_links_original_positions(language, question, table, figure, null):
    dist, group = descriptive(), comparison()
    items = [{'result': dist, 'figure': {'id':'one'}}, {'result': dist, 'figure': {'id':'two'}},
             {'result': group, 'figure': {'id':'three'}}]
    abstract, findings = report_findings([dist, group], items, language, {'question':question})
    for text in [abstract, findings]:
        assert all(token in text for token in ['3.8', '6.6', '-2.8', '95%', '-6.83452', '1.23452', 'mm', table, figure, null])
        assert ('分析02 分组结果' if language == 'zh-CN' else 'Run 02 Groups') in text
        assert ('均值较低' if language == 'zh-CN' else 'lower') in text
    assert abstract.count('2.8') == 1
    if language == 'zh-CN':
        assert abstract.startswith('A 组的 Width 均值为 3.8 mm（n=5），B 组为 6.6 mm（n=5）。')
        assert 'Welch 双样本 t 检验的双侧 P 值为 0.146802' in abstract
    else:
        assert abstract.startswith('Mean Width was 3.8 mm in A (n=5) and 6.6 mm in B (n=5).')
        assert 'two-sided P value from the Welch two-sample t test was 0.146802' in abstract
    assert '33.6364' not in abstract and '33.6364' in findings
    assert '471' in findings and '449' in findings
    assert ('分析01 质量与可用性' if language == 'zh-CN' else 'Run 01 Quality checks') in findings


def test_focus_distinguishes_multiple_outcomes_using_the_requested_measure():
    width = comparison()
    mass = deepcopy(width)
    mass.update(id='mass', variables=[{'name':'Mass','column':'B','unit':'g'}])
    mass['statistics']['estimate']['value'] = -4.71
    results = [width, mass]
    items = [dict(result=r,figure=None) for r in results]
    abstract, _ = report_findings(results, items, 'en', {'question':'Compare the groups on Mass'})
    assert '-4.71' in abstract and '-2.8' not in abstract
    assert 'Run 02 Statistics' in abstract and 'Figure' not in abstract


def test_logistic_odds_ratio_uses_the_requested_non_intercept_term_and_its_own_interval():
    result = {'id':'logit','result_type':'regression','selection':{'method':'logistic','outcome_column':'C','positive':{'value':'1'}},
              'variables':[{'name':name,'column':c,'unit':''} for c,name in [('A','Age'),('B','Exposure'),('C','Event')]],
              'statistics':{'n':40,'coefficients':[{'column':None,'term':'intercept'},
                  {'column':'A','term':'A','or_value':1.1,'or_ci_low':1.01,'or_ci_high':1.22},
                  {'column':'B','term':'B','level':None,'reference':None,'or_value':9.0,'or_ci_low':2.15086,'or_ci_high':37.6593}]}}
    abstract, _ = report_findings([result], [dict(result=result,figure=None)], 'en',
                                            {'question':'How does Exposure relate to the odds of Event?'})
    assert all(value in abstract for value in ('Exposure','Event','40','9','2.15086','37.6593','95%', 'odds'))
    assert '1.22' not in abstract and 'risk ratio' not in abstract
    result['selection']['positive'] = {'kind':'text', 'value':'source label kept local'}
    abstract, _ = report_findings([result], [], 'en', {'question':'What are the odds of Event with Exposure?'})
    assert 'coded as 1' in abstract and 'source label kept local' not in abstract


def test_unavailable_comparison_reports_the_documented_scope_without_claiming_to_answer():
    group = comparison()
    abstract, _ = report_findings([group], [dict(result=group, figure=None)], 'en',
                                  {'question': 'How do group A and group C differ in Width?'})
    assert 'requested comparison' in abstract and 'A minus B' in abstract
    assert 'A minus C' not in abstract


def test_reversed_group_request_preserves_the_frozen_estimate_and_identifies_the_observation_unit():
    group = comparison()
    group['analysis_context'] = {'plan': {'research_request': {'observation_unit': 'one specimen per record'}}}
    abstract, _ = report_findings([group], [], 'en', {'question':'How do group B and group A differ?'})
    assert 'one specimen per record' in abstract and 'A minus B' in abstract
    assert 'requested comparison' not in abstract


def test_correlation_matrix_reads_named_pair_and_does_not_pick_the_largest_coefficient():
    result = {'id':'m', 'result_type':'correlation', 'selection':{'method':'spearman'},
              'variables':[{'name': name} for name in ('Width','Mass','Age')],
              'statistics':{'n':32,'mode':'matrix','matrix':[[1,.12,-.86],[.12,1,.02],[-.86,.02,1]]}}
    abstract, _ = report_findings([result], [], 'en', {'question':'Are Width and Mass correlated?'})
    assert all(token in abstract for token in ('32', 'Width', 'Mass', '0.12', 'Spearman'))
    assert '-0.86' not in abstract and '95%' not in abstract


def test_roc_uses_interval_and_direction_of_saved_score():
    result = {'id':'roc', 'result_type':'roc', 'selection':{'direction':'lower_is_positive', 'method':'roc_auc', 'score_column':'B'},
              'variables':[{'column':'B','name':'Index'}],
              'statistics':{'n':30,'positive_n':10,'negative_n':20,'auc':.75,'direction':'lower_is_positive',
                            'confidence_interval':{'low':.51,'high':.98,'level':.95}}}
    abstract, _ = report_findings([result], [], 'en', {'question':'What is the AUC of Index?'})
    assert all(token in abstract for token in ('Index', '30', '10', '20', '0.75', '0.51', '0.98', '95%', 'Lower'))
    result['statistics']['direction'] = 'higher_is_positive'
    abstract, _ = report_findings([result], [], 'en', {'question':'What is the AUC of Index?'})
    assert 'Higher scores' in abstract and 'Lower scores' not in abstract


def test_survival_labels_each_count_and_distinguishes_unreached_median_from_zero():
    result = {'id':'s', 'result_type':'survival', 'selection':{'method':'kaplan_meier','time_unit':'weeks'},
              'statistics':{'n':15,'groups':[
                  {'label':'Control','n':8,'event_n':6,'censored_n':2,'median':12,'median_reason':None},
                  {'label':'Treatment','n':7,'event_n':2,'censored_n':5,'median':None,'median_reason':'not_reached'}]}}
    abstract, _ = report_findings([result], [], 'en', {'question':'What was median survival?'})
    assert all(token in abstract for token in ('Control','Treatment','12 weeks', 'not reached','6 events','5 censored'))


def test_explicit_supplementary_analysis_stays_in_body():
    group = comparison()
    corr = {'id':'pair', 'result_type':'correlation', 'selection':{'method':'pearson'},
            'variables':[{'name':'Width'},{'name':'Mass'}],
            'statistics':{'n':10,'mode':'pair','coefficient':.724,'confidence_interval':{'low':None,'high':None,'level':.95}}}
    abstract, body = report_findings([corr, group], [], 'zh-CN', {'question':'主要比较两组的 Width 差异，Width 与 Mass 的相关性仅作补充。'})
    assert '-2.8' in abstract and '0.724' not in abstract and '0.724' in body


def test_omnibus_uses_only_computed_pairwise_contrast_with_its_adjustment():
    group = comparison()
    group['groups'].append({'label':'C','statistics':{'n':5,'mean':7.8,'median':8}})
    group['statistics'].update(method='welch_anova',estimate={'value':None, 'name':None}, pairwise=[
        dict(left_index=0,right_index=2,estimate={'name':'mean_difference','value':-4},confidence_interval={'low':-7,'high':-1,'level':.95},
             adjusted_p_value=.036,p_value={'value':.012},method='welch_t')])
    primary, _ = report_findings([group], [], 'en', {'question':'Do group A and group C differ in mean Width?'})
    assert all(token in primary for token in ('A minus C', '0.036', 'Holm', 'unadjusted'))
    assert '0.012' not in primary and '6.6' not in primary


def test_large_collection_keeps_the_primary_effect_and_its_reference():
    group = comparison()
    group['analysis_context'] = {'plan': {'research_request': {'observation_unit': 'Specimens. ' * 160}}}
    others = [dict(descriptive(), id=str(i),numeric_name=('Range '*16)+str(i)) for i in range(29)]
    abstract, body = report_findings([*others, group], [], 'en', {'question':'How much do the groups differ in mean Width?'})
    assert all(token in abstract for token in ('-2.8','-6.83452','1.23452','Run 30 Statistics'))
    assert len(body) <= 12000 and 'Run 01 Overall summary' in body and 'Run 30 Statistics' in body


def test_regression_summarizes_the_requested_categorical_contrast_not_the_first_coefficient():
    result = {'id':'r','result_type':'regression','selection':{'method':'ols','outcome_column':'C'}, 'variables':[
        {'name':'Dose','column':'A'},{'name':'Weight','column':'C'}],
        'statistics':{'n':67,'coefficients':[
            {'column':'A','term':'mid', 'level':{'value':'Medium'}, 'reference':{'value':'Low'},'beta':2.4,'ci_low':1,'ci_high':4},
            {'column':'A','term':'high', 'level':{'value':'High'}, 'reference':{'value':'Low'},'beta':8.2,'ci_low':4,'ci_high':11}]}}
    abstract, _ = report_findings([result], [], 'en', {'question':'In the regression how does Weight differ for High vs Low Dose?'})
    assert 'High vs Low' in abstract and '8.2' in abstract and '2.4' not in abstract
    abstract, _ = report_findings([result], [], 'en', {'question':'In the regression how does Weight differ for High vs Medium Dose?'})
    assert 'requested contrast' in abstract and 'High vs Medium)' not in abstract


def test_native_group_names_are_matched_when_the_commission_names_an_unavailable_arm():
    group = comparison()
    for item, label in zip(group['groups'], ('治疗组', '对照组'), strict=True):
        item['label'] = label
    abstract, _ = report_findings([group], [], 'zh-CN', {
        'question': '两组的 Width 差异多大？', 'comparisons': '治疗组与安慰剂组'})
    assert '未直接估计' in abstract and '治疗组 减 对照组' in abstract


def test_a_named_group_contrast_does_not_prioritize_an_unrelated_survival_run():
    group = comparison()
    for item, label in zip(group['groups'], ('0', '1'), strict=True):
        item['label'] = label
    survival = {'id':'s', 'result_type':'survival', 'selection':{'method':'kaplan_meier','time_unit':'weeks'},
                'statistics':{'n':24,'groups':[{'label':'Overall','n':24,'event_n':4,'censored_n':20,'median':None}]}}
    abstract, body = report_findings([survival, group], [], 'en', {'question':'0 vs 1'})
    assert 'Run 02 Statistics' in abstract and 'Run 01 Statistics' not in abstract and 'Run 01 Statistics' in body


def test_long_tied_results_keep_complete_estimates_references_and_valid_fields():
    groups = []
    for index in range(4):
        result = comparison()
        result['id'] = str(index)
        for item, label in zip(result['groups'], ('Long','Other'), strict=True):
            item['label'] = (label * 130)[:500]
        result['selection']['unit'] = 'Quantity' * 10
        groups.append(result)
    abstract, body = report_findings(groups, [], 'en', {'question':'Do the two groups differ?'})
    assert len(abstract) <= 12000 and len(body) <= 12000
    assert 'Additional findings' in abstract and 'Run 01 Statistics' in abstract and 'Run 04 Statistics' in body


def test_paired_rank_effect_stays_unitless_and_has_no_invented_confidence_interval():
    result = comparison()
    result['selection'].update(design='paired', method='wilcoxon')
    result['statistics'].update(estimate={'name':'rank_biserial', 'value':-.56}, confidence_interval={'low':None, 'high':None, 'level':.95})
    abstract, _ = report_findings([result], [], 'en', {'question':'What was the paired change?'})
    assert all(token in abstract.lower() for token in ('5 complete pairs', 'rank-biserial', '-0.56', 'median'))
    assert '95%' not in abstract and '-0.56 mm' not in abstract


@pytest.mark.parametrize(('language', 'age', 'question'), [
    ('zh-CN', '年龄', '调整年龄后两组的 Width 相差多少？'),
    ('en', 'Age', 'After adjusting for Age, do the groups differ in Width?'),
])
def test_adjusted_group_difference_requires_both_the_adjuster_and_group_contrast(language, age, question):
    from app.domain.regression.kernel import terms

    a, b = ({'kind':'text','value':label} for label in ('A','B'))
    selection = {'method':'ols','sheet_name':'Study','outcome_column':'W','outcome_unit':'mm','covariates':[
        {'column':'C','type':'continuous','levels':[],'reference':None,'unit':'years'},
        {'column':'G','type':'categorical','levels':[a,b],'reference':a,'unit':''}]}
    coefficients = [dict(term, beta=beta, ci_low=low, ci_high=high)
                    for term, (beta, low, high) in zip(terms(selection), [(1,.5,1.5),(.126,.01,.24),(1.38,.32,2.44)],strict=True)]
    model = {'id':'model','result_type':'regression','selection':selection,'variables':[
        {'column':'W','name':'Width','unit':'mm'}, {'column':'C','name':age,'unit':'years'}, {'column':'G','name':'Group','unit':''}],
        'file_id':'study', 'statistics':{'n':40,'coefficients':coefficients}}
    crude = dict(comparison(), file_id='study')
    crude['selection'].update(sheet_name='Study', numeric_column='W', group_column='G')
    primary, body = report_findings([crude,model], [], language, {'question':question})
    assert all(value in primary for value in (age,'1.38','0.32','2.44','B','A'))
    assert '0.126' not in primary and '-2.8' not in primary and '-2.8' in body

    # Keep the age field in the source schema as an identifier. Only the frozen
    # fitted covariates determine whether an effect was adjusted for that field.
    model['selection']['id_column'] = 'C'
    model['selection']['covariates'] = selection['covariates'][1:]
    model['statistics']['coefficients'] = [coefficients[0], coefficients[2]]
    primary, body = report_findings([crude,model], [], language, {'question':question})
    assert age in primary and ('调整后的组间' if language == 'zh-CN' else 'adjusted group difference') in primary
    assert '1.38' not in primary and '-2.8' not in primary
    assert '1.38' in body and '-2.8' in body

    supplement = ('主要比较两组的粗均值差，调整年龄后的回归仅作补充。' if language == 'zh-CN'
                  else 'Do the two groups differ in mean Width? Regression adjusted for Age is secondary.')
    primary, _ = report_findings([crude, model], [], language, {'question': supplement})
    assert '-2.8' in primary and '1.38' not in primary

@pytest.mark.parametrize('language, single, multiple', [
    ('zh-CN', '唯一预测变量', '2 个预测变量'), ('en', 'only predictor', '2 predictors')])
def test_reader_distinguishes_predictors_from_coefficients_and_keeps_frozen_text(language, single, multiple):
    result = dict(id='r', result_type='regression', variables=[
        {'name': 'Dose', 'column': 'A'}, {'name': 'Age', 'column': 'B'}, {'name': 'Weight', 'column': 'C'}],
        selection={'method': 'ols', 'outcome_column': 'C', 'covariates': [{'column': 'A', 'type': 'categorical'}]},
        statistics=dict(n=67, coefficients=[
            {'column':'A','term':'mid','level':{'value':'Medium'},'reference':{'value':'Low'},'beta':2.4,'ci_low':1,'ci_high':4},
            {'column':'A','term':'high','level':{'value':'High'},'reference':{'value':'Low'},'beta':8.2,'ci_low':4,'ci_high':11}]))
    def findings(version):
        return report_findings([result], [], language, {'question': 'Regression'}, context_schema_version=version)
    previous = findings(9)
    _, body = findings(CURRENT_CONTEXT_SCHEMA)
    assert single in body and 'Dose' in body and multiple not in body
    assert single not in previous[1] and previous == findings(9)
    result['selection']['covariates'].append({'column': 'B', 'type':'continuous'})
    result['statistics']['coefficients'].append({'column':'B','term':'Age','beta':.2,'ci_low':.1,'ci_high':.3})
    _, body = findings(CURRENT_CONTEXT_SCHEMA)
    assert all(term in body for term in (multiple, 'Age', 'Dose')) and single not in body


@pytest.mark.parametrize('language, rows, pairs', [('zh-CN', '行', '完整对'), ('en', 'rows', 'complete pairs')])
def test_long_pair_report_keeps_source_rows_distinct_from_matched_pairs_and_preserves_v13(language, rows, pairs):
    from app.domain.research_results.contracts import FrozenResearchSource
    from app.domain.statistics_reader_reports.materials import report_overview
    from tests.domain.test_comparison_artifacts import long_comparison

    result, _ = long_comparison(language)
    original = deepcopy(result)
    source = FrozenResearchSource(source_kind='analysis_run', source_id=result['id'], project_id='project',
                                  title='Repeated visits', sha256='a' * 64, provenance='system_computed',
                                  content=dict(result=result, execution_verification='verified', output_language=language))

    def overview(version):
        return report_overview([source], [dict(result=result)], language, context_schema_version=version,
                               summary_only=True)

    current = overview(CURRENT_CONTEXT_SCHEMA)
    facts = {f['locator']['field_path']: (f['raw_value'], f['unit']) for f in current['facts']}
    assert facts['check.row_count'] == (7, rows)
    assert facts['check.valid_count'] == (6, rows)
    assert facts['check.excluded_count'] == (1, rows)
    assert facts['statistics.sample_sizes[0]'] == (3, pairs)
    assert 'Visit 1 − Baseline' in current['summary'][0]['results']
    from app.domain.statistics_reader_reports.findings import _group_result
    numeric = deepcopy(result)
    for group, label in zip(numeric['groups'], ('1.0', '0.0'), strict=True):
        group['label'] = label
    statement = _group_result(numeric, language, None, part='summary')
    assert ('时点 1.0 减 时点 0.0' if language == 'zh-CN' else 'visit 1.0 minus visit 0.0') in statement
    sheets = {meta['key']: raw.decode() for meta, raw in result_tables(source, 1, language)}
    assert any(f'\t6\t{rows}\t' in tsv for tsv in sheets.values())
    assert any(f'\t3\t{pairs}\t' in tsv for tsv in sheets.values())
    legacy = overview(13)
    assert ('6 个完整配对' if language == 'zh-CN' else '6 complete pairs') in legacy['summary'][0]['results']
    assert ('宽表' if language == 'zh-CN' else 'Wide-format') in legacy['methods'][0]['description']
    assert all(f['locator']['field_path'] != 'statistics.sample_sizes[0]' for f in legacy['facts'])
    assert result == original == source.content['result']

@pytest.mark.parametrize('language', ['zh-CN', 'en'])
def test_paired_figure_follows_the_declared_order_and_counts_only_checked_links(language):
    from tests.domain.test_comparison_artifacts import long_comparison
    result, _ = long_comparison(language)
    figure = dict(figure_kind='paired_connected', title='Ordered visits', figure_number=1)
    explanation = dict(sections=[dict(key=k, text='Original complete detail') for k in ('methods','results','interpretation')])
    item = dict(figure=figure, explanation=explanation, result=result, user_caption='Checked by analyst')
    source = SimpleNamespace(content=dict(result=result, frozen_plot={
        'group_rows': [[3,5,7], [2,4,6]], 'groups': [[5.,3.,2.],[4.,3.,6.]]}))
    counts, = paired_readings([source], language)
    current = figure_output(item, 1, language, context_schema_version=CURRENT_CONTEXT_SCHEMA, paired=counts)
    assert 'Visit 1 − Baseline' in current['reading']
    assert 'Original complete detail' not in current['reading']
    assert ('1 对为正，1 对为负，1 对为零' if language=='zh-CN'
            else '1 positive, 1 negative and 1 zero') in current['observations']
    assert 'Checked by analyst' in current['interpretation']
    for version in (13, 14):
        legacy = figure_output(item, 1, language, context_schema_version=version, paired=counts)
        assert 'Original complete detail' in legacy['reading']
    source.content['frozen_plot']['group_rows'][1].reverse()
    mismatch, = paired_readings([source], language)
    unverified = figure_output(item, 1, language, context_schema_version=CURRENT_CONTEXT_SCHEMA, paired=mismatch)
    assert 'Visit 1 − Baseline' in unverified['reading']
    assert '1 positive' not in unverified['observations'] and '1 对为正' not in unverified['observations']
