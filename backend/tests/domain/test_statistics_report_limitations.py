from types import SimpleNamespace

import pytest

from app.domain.statistics_reader_reports.narrative import build_reader_output
from tests.domain.test_statistics_report_findings import comparison, descriptive


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


def declared_comparison():
    result = comparison()
    result['selection']['assumptions'] = {'distribution': 'normal', 'independent_units': True,
                                         'inference_confirmed': True}
    result['statistics']['family'] = {'policy': 'none'}
    result['statistics']['confidence_interval']['reason'] = None
    result['analysis_context'] = {'plan': {'research_request': {'study_design': 'USER DESIGN',
                                                                'observation_structure': 'independent'}}}
    return result


def report_limits(results, language, *, version=6):
    sources = [SimpleNamespace(content={'result': result, 'execution_verification': 'verified'})
               for result in results]
    items = []
    for result in results:
        group = result.get('result_type') == 'group_comparison'
        items.append({'result': result, 'figure': {'figure_kind': 'group_boxplot' if group else 'boxplot',
                                                  'title': 'Distribution'},
                      'explanation': {'sections': [{'key': key, 'text': 'Distribution of observed values.'}
                                                   for key in ('methods', 'results', 'interpretation')]}})
    return build_reader_output(language, sources, items, context_schema_version=version)['narrative']['limitations']


@pytest.mark.parametrize('language', ['zh-CN', 'en'])
def test_whole_report_attributes_descriptive_limits_and_recognizes_declared_design(language):
    groups = declared_comparison()
    dist = descriptive()
    dist['analysis_context'] = groups['analysis_context']
    report = report_limits([dist, groups], language)
    paragraphs = report.split('\n\n')
    descriptive_scope, group_scope = ('分析 1', '分析 2') if language == 'zh-CN' else ('Analysis 1', 'Analysis 2')
    intervals = '置信区间' if language == 'zh-CN' else 'confidence interval'
    assert any(descriptive_scope in p and intervals in p for p in paragraphs)
    assert any(group_scope in p and 'Welch' in p for p in paragraphs)
    assert ('设计已有声明' if language == 'zh-CN' else 'study design was reported') in report
    assert '研究设计、样本来源、实验步骤及测量背景尚未提供' not in report
    assert not any(term in report for term in ('AI', '像素', '有效数字', 'pixels', 'significant digits', 'USER DESIGN'))


def test_missing_design_is_attributed_to_its_own_result():
    groups = declared_comparison()
    report = report_limits([descriptive(), groups], 'en')
    missing = [p for p in report.split('\n\n') if 'study design was not reported' in p]
    assert len(missing) == 1 and 'Analysis 1' in missing[0] and 'Analysis 2' not in missing[0]


def test_keep_method_specific_limits_for_only_the_matching_analysis():
    from app.domain.statistics_reader_reports.limitations import report_limitations

    paired = declared_comparison()
    paired['selection'].update(design='paired', method='paired_t')
    rank = declared_comparison()
    rank['selection'].update(design='multiple', method='welch_anova')
    rank['statistics']['family']['policy'] = 'all_pairs_holm'
    rank['statistics']['pairwise'] = [{'confidence_interval': {'low': -1., 'high': 2.}}]
    matrix = {'result_type': 'correlation', 'selection': {'method': 'spearman'}, 'statistics': {'mode': 'matrix'}}
    roc = {'result_type': 'roc', 'selection': {'method': 'roc_auc', 'evaluation_role': 'apparent_exploratory'}}
    old = dict(descriptive(), result_type=None)
    text = report_limitations([paired, rank, matrix, roc, old], 'en')
    assert 'independent pairs' in text[0] and 'within-pair differences' in text[0]
    assert 'Holm' in text[1] and 'no simultaneous adjustment' in text[1]
    assert 'exploratory matrix' in text[2] and 'pairwise tests' in text[2]
    assert 'external validation' in text[3] and 'threshold' in text[3]
    assert 'Descriptive statistics' in text[4] and all('Holm' not in line for line in text[2:])


def test_frozen_evaluation_and_diagnostics_determine_the_warning():
    from app.domain.statistics_reader_reports.limitations import report_limitations

    linear = {'result_type': 'regression', 'selection': {'method': 'ols'},
              'statistics': {'warnings': ['influence_screening']}}
    km = {'result_type': 'survival', 'selection': {'method': 'kaplan_meier'},
          'statistics': {'groups': [{'label':'Observed'}], 'warnings':['no_between_group_test']}}
    external = {'result_type': 'roc', 'selection': {'method': 'roc_auc', 'evaluation_role': 'external_validation'}}
    text = report_limitations([linear, km, external], 'en')
    assert 'influence' in text[0] and 'threshold' not in text[0]
    assert 'noninformative censoring' in text[1] and 'between-group' not in text[1]
    assert 'external' in text[2] and 'exploratory' not in text[2]


def test_excluded_records_limit_only_the_estimates_using_complete_cases():
    from app.domain.statistics_reader_reports.limitations import report_limitations

    correlation = {'result_type': 'correlation', 'selection': {'method': 'spearman', 'missing_policy':'complete_cases'},
                   'statistics': {'mode': 'pair'}, 'check': {'excluded_count': 2}}
    roc = {'result_type': 'roc', 'selection': {'method':'roc_auc', 'evaluation_role':'external_validation',
                                               'missing_policy':'complete_cases'}, 'check': {'excluded_count': 0}}
    text = report_limitations([correlation, roc], 'en')
    exclusions = [p for p in text if 'excluded records' in p]
    assert len(exclusions) == 1 and 'Analysis 1' in exclusions[0] and 'Analysis 2' not in exclusions[0]


@pytest.mark.parametrize(('language', 'notice'), [
    ('zh-CN', '由用户声明，未独立核实'),
    ('en', 'reported by the user and were not independently verified'),
])
def test_declared_design_status_appears_once_and_does_not_change_frozen_versions(language, notice):
    from app.domain.statistics_reader_reports.narrative import CURRENT_CONTEXT_SCHEMA

    report = report_limits([declared_comparison()], language, version=CURRENT_CONTEXT_SCHEMA)
    assert report.count(notice) == 1
    assert 'USER DESIGN' not in report
    assert notice not in report_limits([declared_comparison()], language, version=12)
    assert notice not in report_limits([descriptive()], language, version=CURRENT_CONTEXT_SCHEMA)
