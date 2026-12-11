"""The v5 workbench rejects and reports unbound facts without saving provider prose."""
import json
from types import SimpleNamespace

import pytest

from app.core.exceptions import PlotError
from app.domain.figure_workbench import execution, explanations
from app.domain.figure_workbench.explanation_v5 import sentence_draft_v5, validate_draft_v5
from tests.domain.test_explanation_v5 import find
from tests.domain.test_explanation_v5_chinese_prose import CATALOG


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


@pytest.fixture
def scatter():
    payload = CATALOG['explanation:scatter:zh-CN']['payload']
    return payload, sentence_draft_v5(payload)


def test_scatter_accepts_saved_correlation_coefficient(scatter):
    payload, draft = scatter
    draft['results'] += ' 保存的相关系数为{{correlation.coefficient}}。'
    assert validate_draft_v5(draft, payload) == draft


def test_retained_pearson_purpose_still_rejects_its_unbound_quantity(scatter):
    payload, draft = scatter
    draft['purpose'] = '用{{purpose.kind}}比较{{scope.variables}}的配对测量值，考察两个变量是否呈线性关联。'
    with pytest.raises(PlotError) as failure:
        validate_draft_v5(draft, payload)
    assert failure.value.receipt()['explanation_verification'] == {
        'section': 'purpose', 'rule': 'unbound_number', 'fact_categories': ['figure_context'],
    }


@pytest.mark.parametrize('language', ['zh-CN', 'en'])
def test_new_pearson_scatter_approval_freezes_usable_exact_reference_frames(language, monkeypatch):
    from app.domain.figure_workbench import skill_approval
    from app.domain.figure_workbench.explanation_v5 import MANUSCRIPT_INSTRUCTIONS_V5

    monkeypatch.setenv('PAPERASSIST_SKILL_WORKFLOWS', 'statistical_explanation')
    bundle = find('scatter', language)
    payload = explanations.build_payload(bundle)
    approved, base = skill_approval.prepare(payload, bundle, None, {})

    marker = 'Validated Pearson scatter sentence frames:\n'
    assert marker in base
    draft = json.loads(base.split(marker, 1)[1])
    assert validate_draft_v5(draft, approved['payload']) == draft
    provenance = dict(model_call_id='offline', response_id='offline', skills_trace=approved['skills_snapshot']['trace'])
    saved = explanations.render(bundle, draft, provenance)
    assert explanations.validate_saved(bundle, saved) == saved
    main = next(section for section in saved['sections'] if section['key'] == 'results')
    assert {fact['key'] for fact in main['evidence']} >= {
        'correlation.method', 'correlation.n', 'correlation.coefficient', 'correlation.p_value', 'correlation.confidence_interval',
    }

    # A previously approved base reconstructs the original frozen material.
    frozen = skill_approval.runtime.SkillSnapshot.model_validate(approved['skills_snapshot'])
    old = skill_approval._material(payload, bundle, frozen, MANUSCRIPT_INSTRUCTIONS_V5, None, {})
    assert old['payload'] == approved['payload'] and old['payload_sha256'] != approved['payload_sha256']
    figure = bundle['figure']
    version_id = figure['figure_config_version_id']
    external = dict(version=8, version_id=version_id, confirmed_by='owner', payload_sha256=old['payload_sha256'])
    request = dict(version_id=version_id, figure_id=figure['id'],
                   external=dict(confirmed=True, payload_sha256=old['payload_sha256']))
    task = dict(id='historical', task_type='figure_explanation', user_id='owner', input_digest=skill_approval.digest(request),
                input_snapshot=dict(figure=figure, external_processing=external, skills_snapshot=approved['skills_snapshot'],
                                    explanation_base_instructions=MANUSCRIPT_INSTRUCTIONS_V5))
    monkeypatch.setattr(skill_approval.bindings, 'resolve', lambda *args, **kwargs: None)
    assert skill_approval.replay(None, task, payload, bundle) == old


@pytest.mark.parametrize(('text', 'reason', 'categories'), [
    ('保存的结果已核对。', 'missing_reference', ['correlation']),
    ('保存的相关系数为0.987654。', 'unbound_number', ['correlation']),
    ('保存的相关系数为{{internal_do_not_publish_872}}。', 'unknown_reference', []),
    ('保存的双侧 P 值为{{correlation.coefficient}}。', 'unsupported_claim', ['correlation']),
])
def test_failed_worker_persists_only_safe_explanation_diagnostics(scatter, monkeypatch, text, reason, categories):
    payload, draft = scatter
    ref = '保存的结果显示{{correlation.coefficient}}。'
    assert ref in draft['results']
    # Keep all required references for the free-claim cases so the first
    # rejection specifically comes from the claim that was added.
    draft['results'] = (draft['results'].replace(ref, text) if reason == 'missing_reference'
                        else draft['results'] + ' ' + text)
    lease = object()

    def fail(actual_lease, error_code, *, execution_receipt=None):
        assert actual_lease is lease
        return {'error_code': error_code, 'execution_receipt': execution_receipt}

    repo = SimpleNamespace(claim=lambda *args, **kwargs: lease, fail=fail)
    monkeypatch.setattr(execution, 'TaskExecutionStore', lambda **kwargs: repo)
    monkeypatch.setattr(execution, '_call', lambda *args: {'status': 'completed'})
    monkeypatch.setattr(execution, '_execute', lambda *args: validate_draft_v5(draft, payload))
    result = execution.run_figure_explanation_task('task1', 7, provider_factory=lambda: pytest.fail('model called'))
    assert result == {'error_code': 'explanation_invalid', 'execution_receipt': {
        'schema_version': 1, 'status': 'failed', 'nodes': [], 'error_code': 'explanation_invalid',
        'explanation_verification': {'section': 'results', 'rule': reason, 'fact_categories': categories},
    }}
    encoded = json.dumps(result, ensure_ascii=False)
    assert text not in encoded and '872' not in encoded and '0.987654' not in encoded
