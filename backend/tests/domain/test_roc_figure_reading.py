from copy import deepcopy
import pytest
from app.core.exceptions import PlotError
from app.domain.figure_workbench import explanations
from tests.domain.test_explanation_v5 import find


@pytest.fixture(autouse=True)
def postgres_schema():
    yield


def inputs(language='en'):
    bundle = find('roc_curve', language)
    provenance = dict(
        model_call_id='fixture',
        response_id='fixture',
        skills_trace={'skills': [{'name': 'statistical-reading', 'version': '1.2.3'}]},
    )
    return bundle, provenance


@pytest.mark.parametrize('language', ['en', 'zh-CN'])
@pytest.mark.parametrize('skill_version', ['1.2.3', '1.2.4'])
def test_roc_native_evidence_and_historical_version(language, skill_version):
    bundle, provenance = inputs(language)
    provenance['skills_trace']['skills'][0]['version'] = skill_version
    result = bundle['result']
    stats = result['statistics']
    threshold = stats['points'][1]['threshold']
    result.setdefault('analysis_context', {}).setdefault('plan', {}).setdefault('research_request', {})[
        'question'
    ] = f'Operating point at {threshold}'
    payload = explanations._artifact_payload(bundle, explanations.LATEST_VERSION, provenance)
    assert payload['facts']['roc.point.0']['raw'] == stats['points'][1]
    assert payload['facts']['roc.precision']['raw'] == stats['confidence_interval']
    assert payload['facts']['roc.ranking']['raw'] == stats['auc']
    draft = {
        k: '. '.join('{{' + r + '}}' for r in refs) + '.'
        for k, refs in payload['required_references'].items()
    }
    if language == 'en':
        draft['purpose'] += ' The frozen score ranks observations across the thresholds.'
    saved = explanations.render(bundle, draft, provenance)
    assert explanations.validate_saved(bundle, saved) == saved
    assert len(saved['sections']) == 6
    for s in saved['sections']:
        assert '{{' not in s['text']
    if language == 'en':
        assert 'The frozen score ranks' in saved['sections'][0]['text']
        for boundary in (
            'The score was not externally validated.',
            'The available records do not establish that the score was independently validated.',
        ):
            additional = {**draft, 'interpretation': draft['interpretation'] + ' ' + boundary}
            assert boundary in explanations.render(bundle, additional, provenance)['sections'][4]['text']
        for invalid in (
            'This score is externally validated.',
            'Calibration was not investigated, but the score is externally validated.',
            'The threshold is 0.2.',
            'This represents three score of observations.',
        ):
            with pytest.raises(PlotError):
                explanations.render(
                    bundle, {**draft, 'interpretation': draft['interpretation'] + ' ' + invalid}, provenance
                )
    older = deepcopy(provenance)
    older['skills_trace']['skills'][0]['version'] = '1.2.2'
    historical = explanations._artifact_payload(bundle, explanations.LATEST_VERSION, older)
    assert 'roc.ranking' not in historical['facts']


def test_lower_score_and_interval_crossing_chance_change_the_inference():
    bundle, provenance = inputs()
    stats = bundle['result']['statistics']
    stats.update(
        direction='lower_is_positive',
        auc=0.45,
        confidence_interval={'low': 0.2, 'high': 0.7, 'level': 0.95, 'method': 'delong_normal_clipped'},
    )
    bundle['result']['selection']['direction'] = 'lower_is_positive'
    payload = explanations._artifact_payload(bundle, explanations.LATEST_VERSION, provenance)
    facts = payload['facts']
    assert 'lower' in facts['roc.direction']['value'] and '≤' in facts['roc.point.0']['value']
    assert 'worse than chance' in facts['roc.ranking']['value']
    assert 'compatible with chance' in facts['roc.precision']['value']
