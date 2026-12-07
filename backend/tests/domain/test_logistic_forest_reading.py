"""Reader-facing conclusions must follow the actual plotted comparisons."""
from copy import deepcopy
import json

import pytest

from app.core.exceptions import PlotError, StorageError
from app.domain.figure_workbench import explanations
from tests.domain.test_explanation_v5 import GOLDENS, narrative


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


def logistic(language='zh'):
    path = GOLDENS.parent / f'real-v5-response-logistic-{language}.json'
    return json.loads(path.read_text(encoding='utf-8'))['bundle']


def render_reading(bundle, paper_refs=(1,)):
    from app.domain.figure_workbench.logistic_forest_reading import render_logistic_forest

    trace = {'skills': [{'name': 'statistical-reading', 'version': '1.2.2'}]}
    payload = explanations._artifact_payload(bundle, explanations.LATEST_VERSION, {'skills_trace': trace})
    draft = narrative(payload)
    refs = ' '.join('{{modeling.coefficients.' + str(i) + '.inference}}' for i in paper_refs)
    draft['paper_text'] = ('基于{{data.valid}}，采用{{purpose.kind}}描述{{scope.variables}}，主要参数见'
                          + refs + '。{{limitation.0}}。' if payload['language'] == 'zh-CN' else
                          'The figure uses {{purpose.kind}} to describe {{scope.variables}}. '
                          'The analysis uses {{data.valid}}. The estimate is ' + refs + '. {{limitation.0}}.')
    sections = render_logistic_forest(draft, payload, bundle['figure'])
    assert list(section['key'] for section in sections) == list(payload['required_references'])
    for section in sections:
        keys = [item['key'] for item in section['evidence']]
        assert len(keys) == len(set(keys))
        assert set(payload['required_references'][section['key']]) <= set(keys)
        for item in section['evidence']:
            assert item['value'] == payload['facts'][item['key']]['value']
    return {section['key']: section['text'] for section in sections}


@pytest.mark.parametrize('language', ['zh', 'en'])
def test_point_interval_and_claim_precede_model_details(language):
    bundle = logistic(language)
    name = bundle['figure']['statistics']['effects'][0]['label']
    sections = render_reading(bundle)
    results = sections['results']
    assert results.index(name) < results.index('9')
    for key in ('results', 'interpretation', 'paper_text'):
        assert name in sections[key]
        assert not any(word in sections[key] for word in ('AIC', '截距', 'intercept', 'limitation.', 'Wald z'))
    assert 'OR = 1' in sections['data']
    assert ('较低者的 9 倍' if language == 'zh' else '9 times those at the lower value') in results
    assert '40' in sections['paper_text']
    assert ('基线概率' if language == 'zh' else 'baseline probability') in sections['interpretation']
    for key in ('interpretation', 'paper_text'):
        if language == 'zh':
            assert '较高' in sections[key] and '幅度' in sections[key]
        else:
            assert 'higher' in sections[key] and 'magnitude' in sections[key]


@pytest.mark.parametrize(('low', 'high', 'claim'), [
    (0.2, 0.9, '较低'), (0.5, 1.4, '包含'), (0.5, 1.0, '包含'), (None, None, '缺少'),
])
def test_reading_follows_plotted_categorical_comparison_and_selected_terms(low, high, claim):
    bundle = logistic()
    result = bundle['result']
    level = {'kind': 'text', 'value': '复杂'}
    reference = {'kind': 'text', 'value': '常规'}
    variable = {'column': 'C', 'name': '课程类型', 'unit': ''}
    result['variables'].append(variable)
    bundle['figure']['variables'].append(variable)
    result['selection']['covariates'].append({'column': 'C', 'levels': [reference, level],
                                             'reference': reference, 'type': 'categorical', 'unit': ''})
    raw = dict(result['statistics']['coefficients'][1], column='C', term='C:复杂', reference=reference,
               level=level, or_value=0.7, or_ci_low=low, or_ci_high=high)
    result['statistics']['coefficients'].append(raw)
    rows = bundle['figure']['statistics']['effects']
    rows.insert(0, dict(rows[0], term='effect:2', label='课程类型: 复杂 / reference 常规',
                        estimate=0.7, ci_low=low, ci_high=high))

    sections = render_reading(bundle, paper_refs=(2,))
    assert sections['results'].index('课程类型') < sections['results'].index('暴露')
    assert '其他协变量' in sections['paper_text']
    assert '复杂' in sections['paper_text'] and '常规' in sections['paper_text']
    assert '暴露' not in sections['paper_text']
    assert claim in sections['paper_text'] and claim in sections['interpretation']


def test_renderer_rejects_unbound_claim_and_conflicting_drawn_effect():
    bundle = logistic()
    with pytest.raises(PlotError):
        render_reading(bundle, paper_refs=(0,))
    changed = deepcopy(bundle)
    changed['figure']['statistics']['effects'][0]['estimate'] = 16
    with pytest.raises(StorageError, match='森林图'):
        render_reading(changed)


def test_excluded_records_are_assigned_to_the_complete_case_conclusion():
    bundle = logistic()
    bundle['result']['check'].update(row_count=44, excluded_count=4)
    sections = render_reading(bundle)
    assert '排除 4 条' in sections['data']
    assert '40 条完整记录' in sections['interpretation']
    assert '排除的 4 条记录是否具有相同关联' in sections['interpretation']


@pytest.mark.parametrize(('estimate', 'low', 'high'), [(1, 0.97, 1.25), (0.98, 0.95, 0.99999)])
def test_estimate_at_null_and_rounded_interval_remain_interpretable_in_english(estimate, low, high):
    bundle = logistic('en')
    bundle['result']['statistics']['coefficients'][1].update(or_value=estimate, or_ci_low=low, or_ci_high=high)
    bundle['figure']['statistics']['effects'][0].update(estimate=estimate, ci_low=low, ci_high=high)
    sections = render_reading(bundle)
    paper = sections['paper_text']
    if estimate == 1:
        assert 'the same as' in paper and 'OR = 1' in paper and 'includes the null' in paper
    else:
        assert '0.99999' in paper and 'below 1' in paper
