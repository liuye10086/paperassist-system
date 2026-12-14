"""Offline replay of the retained completed provider output; no model or DB."""
from copy import deepcopy
import json
from pathlib import Path

import pytest

from app.core.exceptions import PlotError, StorageError
from app.domain.figure_workbench import explanations as e
from app.domain.figure_workbench.explanation_v5 import sentence_draft_v5, validate_draft_v5

FIXTURE = json.loads((Path(__file__).parents[1] / 'fixtures/figure_b07/real-v5-response-boxplot-en.json').read_text(encoding='utf-8'))


@pytest.fixture(autouse=True)
def postgres_schema():
    """Pure validation and rendering; deliberately bypass the database fixture."""
    yield None


@pytest.mark.parametrize('section', FIXTURE['draft'])
def test_each_actual_provider_section_accepts_normal_bound_english(section):
    draft = sentence_draft_v5(FIXTURE['payload'])
    draft[section] = FIXTURE['draft'][section]
    validate_draft_v5(draft, FIXTURE['payload'])


def test_actual_completed_response_round_trips_render_and_validate_saved():
    original = deepcopy(FIXTURE)
    saved = e.render(FIXTURE['bundle'], FIXTURE['draft'], {'model_call_id': 'offline-retained-call', 'response_id': FIXTURE['source_response_id']})
    assert saved['draft'] == FIXTURE['draft']
    assert e.validate_saved(FIXTURE['bundle'], saved) == saved
    assert len(saved['sections']) == 6
    assert 'independent participants' in saved['sections'][1]['text']
    bad = deepcopy(saved)
    bad['draft']['data'] = bad['draft']['data'].replace('do not establish', 'establish')
    with pytest.raises(StorageError):
        e.validate_saved(FIXTURE['bundle'], bad)
    assert FIXTURE == original


def test_actual_payload_instructions_and_model_input_digest_remain_frozen():
    from app.domain.model_usage.gateway import input_digest
    payload = e.build_payload(FIXTURE['bundle'])
    assert payload == FIXTURE['payload']
    assert e.instructions_for(payload) == FIXTURE['instructions']
    assert input_digest(instructions=e.instructions_for(payload), payload=payload) == FIXTURE['model_input_digest'] == '25bbfe273aa02bde856e1fbc570992ef31b81c13457e864ee5b18ed30f4a79c0'


@pytest.mark.parametrize('tail', [
    ' These record counts establish a count of independent participants.',
    ' These record counts do not establish a count of independent participants but independence is confirmed.',
    ' These record counts do not establish a count of independent participants, and the observations are independent.',
    ' These record counts do not establish a count of independent participants except that independence was verified.',
    ' Independent observations were confirmed.',
    ' Assessing independence requires considering {{limitation.2}}, which establishes independence.',
    ' Assessing independence requires considering {{data.valid}}.',
    ' The study uses a randomized design.',
    ' This figure uses an observational cohort.',
    ' The saved results show regression.',
    ' According to Smith et al., the saved results show {{data.valid}}.',
    ' This figure shows https://example.org.',
    ' They report 12 records.',
    ' They report two records.',
    ' They report both groups.',
    ' The mean is described by {{data.valid}}.',
    ' They report a significant improvement.',
    ' The saved results cause improvement.',
    ' This figure describes {{unknown.reference}}.',
    ' This figure describes {{facts.data.valid}}.',
    ' This figure describes {insert-template}.',
])
def test_actual_prose_still_rejects_unbound_claims_and_scope_bypasses(tail):
    draft = deepcopy(FIXTURE['draft'])
    draft['paper_text'] += tail
    with pytest.raises(PlotError):
        e.render(FIXTURE['bundle'], draft, {'model_call_id': 'offline', 'response_id': 'offline'})


@pytest.mark.parametrize('fragment', [
    'Report {{purpose.kind}}.',
    'Described by {{purpose.kind}}.',
    'Its type described by {{purpose.kind}}.',
    '{{purpose.kind}}.',
    'The displayed type: {{purpose.kind}}.',
])
def test_extra_grammar_does_not_accept_reference_or_passive_fragments(fragment):
    draft = deepcopy(FIXTURE['draft'])
    draft['purpose'] = 'This figure describes {{scope.variables}}. ' + fragment
    with pytest.raises(PlotError):
        e.render(FIXTURE['bundle'], draft, {'model_call_id': 'offline', 'response_id': 'offline'})


@pytest.mark.parametrize('section', ['data', 'paper_text'])
def test_safe_v5_independence_prose_remains_rejected_by_legacy_guard(section):
    from app.domain.figure_workbench.explanation_facts import validate_draft
    with pytest.raises(PlotError):
        validate_draft({section: FIXTURE['draft'][section]}, FIXTURE['payload'])


@pytest.mark.parametrize('tail', [
    ' This figure uses independent{{purpose.kind}} observations.',
    ' This figure uses regression{{scope.variables}}.',
    ' This figure describes {{purpose.kind}} according {{scope.variables}}to Smith.',
])
def test_tokens_cannot_hide_a_legacy_forbidden_word_boundary(tail):
    from app.domain.figure_workbench.explanation_facts import validate_draft
    draft = sentence_draft_v5(FIXTURE['payload'])
    draft['paper_text'] += tail
    with pytest.raises(PlotError):
        validate_draft(draft, FIXTURE['payload'])
    with pytest.raises(PlotError):
        validate_draft_v5(draft, FIXTURE['payload'])

def _style_entry(revision, engine=None):
    from app.domain.figure_workbench.contracts import FigureConfig

    config = FigureConfig(figure_kind='boxplot', language='en').model_dump()
    return {'version': {'id': f'version-{revision}', 'config': config}, 'revision': revision,
            'figure': deepcopy(FIXTURE['bundle']['figure']), 'projection': {'id': 'same-computation'},
            'explanation': None if engine is None else {'id': f'explanation-{revision}', 'engine': {'id': engine}}}


def test_style_reuse_keeps_independent_explanations_separate():
    entries = [_style_entry(3), _style_entry(2, e.LATEST_VERSION), _style_entry(1, e.LATEST_VERSION)]
    e.suggest_reuse(entries, FIXTURE['bundle']['result'])
    assert 'reusable_explanation_id' not in entries[0]
    assert entries[0]['compatible_explanation_ids'] == ['explanation-2', 'explanation-1']


@pytest.mark.parametrize('change', ['palette', 'label', 'projection', 'blocked', 'derived'])
def test_style_reuse_requires_one_bound_original_and_no_outstanding_call(change):
    target, original = _style_entry(2), _style_entry(1, e.LATEST_VERSION)
    if change == 'palette':
        target['version']['config']['style']['palette'] = 'gray'
    elif change == 'label':
        target['version']['config']['style']['title'] = 'A different title'
    elif change == 'projection':
        target['projection']['id'] = 'new-computation'
    elif change == 'blocked':
        target['explanation_reuse_blocked'] = True
    else:
        original['explanation']['derived_from'] = 'another-explanation'
    e.suggest_reuse([target, original], FIXTURE['bundle']['result'])
    assert target.get('reusable_explanation_id') == ('explanation-1' if change == 'palette' else None)
    assert 'compatible_explanation_ids' not in target


def test_legacy_selection_needs_a_renderer_that_can_read_the_original_contract():
    target, prior = _style_entry(2), _style_entry(1, e.V4_VERSION)
    latest = _style_entry(3)
    latest['figure']['engine']['id'] = 'openai_figure_workbench_v4'
    latest['figure']['presentation']['schema_version'] = 3
    e.suggest_reuse([latest, target, prior], FIXTURE['bundle']['result'])
    assert 'reusable_explanation_id' not in target
    assert target['compatible_explanation_ids'] == ['explanation-1']
    assert 'compatible_explanation_ids' not in latest
