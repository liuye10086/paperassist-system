from copy import deepcopy
from types import SimpleNamespace

import pytest

from app.domain.statistics_reader_reports.findings import report_findings
from app.domain.statistics_reader_reports.narrative import build_reader_output
from app.domain.statistics_reader_reports.narrative import figure_output


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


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
