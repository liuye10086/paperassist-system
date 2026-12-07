"""Original line English response; closed coordinate/population identities."""
from copy import deepcopy
import json
from pathlib import Path
import pytest
from app.core.exceptions import PlotError
from app.domain.figure_workbench import explanations as e
from app.domain.figure_workbench.explanation_v5 import validate_draft_v5,sentence_draft_v5

F=json.loads((Path(__file__).parents[1]/'fixtures/figure_b07/real-v5-response-line-en.json').read_text(encoding='utf8'))

@pytest.fixture(autouse=True)
def postgres_schema():yield None

def check(text,payload=None,*,line_reading=False):
    payload=payload or F['payload'];draft=sentence_draft_v5(payload);draft['results']+=' '+text
    validate_draft_v5(draft,payload,line_reading=line_reading)

@pytest.mark.parametrize('section',F['draft'])
def test_original_line_each_complete_section(section):
    draft=sentence_draft_v5(F['payload']);draft[section]=F['draft'][section]
    validate_draft_v5(draft,F['payload'])

def test_original_line_complete_render_saved_and_exact_frozen_input():
    from app.domain.model_usage.gateway import input_digest
    payload=e.build_payload(F['bundle'])
    assert payload==F['payload'] and e.instructions_for(payload)==F['instructions']
    assert input_digest(instructions=F['instructions'],payload=payload)==F['model_input_digest']
    value=e.render(F['bundle'],F['draft'],{'model_call_id':'offline-r5-line','response_id':F['source_response_id']})
    assert e.validate_saved(F['bundle'],value)==value and value['draft']==F['draft']
    for section in value['sections']:
        for item in section['evidence']:
            fact=payload['facts'][item['key']]
            assert item=={'key':item['key'],'label':fact['label'],'value':fact['value']}
            assert fact['label']+': '+fact['value'] in section['text']

@pytest.mark.parametrize('text',[
    'This figure follows {{method.summary}}.',
    'Review of meaning and applicability must account for {{limitation.8}}.',
    'The saved projection results report the complete ordered coordinates and their valid and missing record counts as {{projection.0.coordinates}}.',
    'The saved results report the complete ordered coordinates as {{projection.0.coordinates}}.',
    'The original statistical record count is {{data.original_n}}, which is reported separately from the projection record counts rather than as an independent participant count.',
    'The distinction between statistical records, projection records and independent participants is governed by {{limitation.1}}.',
    'The descriptive scope limits inference: {{limitation.0}}.',
    'Association does not justify an effectiveness claim: {{limitation.3}}.',
    'The saved series shows a decreasing vertical value, with the complete ordered coordinates and their valid-record and missing-record counts reported in {{projection.0.coordinates}}.',
    'The observation declaration qualifies the procedure rather than verifying independence: {{design.structure}}.',
    'These counts describe records rather than verified independent participants, as qualified by {{limitation.1}}.',
    'The procedure handles missing grouping information according to {{method.rule.missing_group}}.',
    'The vertical values decrease as the horizontal values increase across the saved series.',
    'Local reference checks do not resolve scientific applicability: {{limitation.8}}.',
    'The original analysis reports {{data.original_n}}; this is a separate record population, not an interchangeable count of independent participants.',
    'The retained records supply the plotted coordinates rather than establishing independently verified participant units.',
])
def test_normal_finite_prose_and_bound_population_caveats(text):check(text)

@pytest.mark.parametrize('text',[
    'The saved follow: {{method.summary}}.',
    'The saved account: {{limitation.8}}.',
    'This figure follows.',
    'The results must account for.',
    'The results are governed by.',
    'The saved projection results report the complete ordered coordinates and their valid and missing record counts as {{data.valid}}.',
    'The saved results report the complete ordered coordinates as {{data.original_n}}.',
    'The original statistical record count is {{data.valid}}, which is reported separately from the projection record counts rather than as an independent participant count.',
    'The original statistical record count is {{data.original_n}}, which confirms independence rather than as an independent participant count.',
    'The distinction between statistical records, projection records and independent participants is governed by {{limitation.7}}.',
    'The distinction between statistical records, projection records and verified independent participants is governed by {{limitation.1}}.',
    'Independence is verified and the distinction between statistical records, projection records and independent participants is governed by {{limitation.1}}.',
    'The distinction between statistical records, projection records and independent participants is governed by {{limitation.3}}.',
    'This figure follows {{method.summary}}, which proves causation.',
    'The saved results report weighted complete ordered coordinates as {{projection.0.coordinates}}.',
    'The saved series shows the plotted pattern, with the complete ordered coordinates and their valid-record and missing-record counts reported in {{data.valid}}.',
    'The saved series shows the plotted pattern, with weighted complete ordered coordinates reported in {{projection.0.coordinates}}.',
    'The observation declaration qualifies the procedure rather than verifying independence: {{design.status}}.',
    'The observation declaration verifies independence: {{design.structure}}.',
    'The procedure confirms independence rather than verifying independence: {{design.structure}}.',
    'These counts describe records rather than verified independent participants, as qualified by {{limitation.3}}.',
    'These counts describe verified independent participants, as qualified by {{limitation.1}}.',
    'The procedure handles missing grouping information according to {{axis.x.label}}.',
    'The procedure handles grouping according to a journal study and follows {{method.rule.missing_group}}.',
    'Association justifies an effectiveness claim: {{limitation.3}}.',
    'The original analysis used independent participants, not a reported count of independent participants.',
    'The data confirm independent participants rather than establishing independently verified participant units.',
])
def test_wrong_metric_scope_or_affirmative_and_fragment_remains_rejected(text):
    with pytest.raises(PlotError):check(text)

@pytest.mark.parametrize('value,raw', [('', ''), ('Independent participant counts need not equal projection records',''), ('Causation cannot be inferred','Causation cannot be inferred')])
def test_population_distinction_requires_nonempty_specific_limit(value,raw):
    payload=deepcopy(F['payload']);payload['facts']['limitation.1'].update(value=value,raw=raw)
    with pytest.raises(PlotError):check('The distinction between statistical records, projection records and independent participants is governed by {{limitation.1}}.',payload)


@pytest.mark.parametrize('text', [
    'The figure asks how the plotted vertical measurements vary across the confirmed horizontal order.',
    'The projection supports a descriptive reading rather than additional statistical inference: {{limitation.0}}.',
    'The saved procedure establishes the plotting order and restrictions as follows: {{method.summary}}.',
    'It treats the horizontal positions according to {{method.rule.x_type}} and applies {{method.rule.aggregation}} across positions.',
    'It is not interchangeable with the projection population or a count of independent participants.',
])
def test_bound_line_procedure_and_population_comparison(text):
    check(text, line_reading=True)


@pytest.mark.parametrize('text', [
    'The procedure uses positions according to {{scope.variables}} and applies {{method.rule.aggregation}}.',
    'The procedure uses positions according to a published study and applies {{method.rule.aggregation}}.',
    'The procedure uses positions according to {{method.rule.x_type}} and an external study.',
    'It is interchangeable with the projection population or a count of independent participants.',
    'It is not interchangeable with the projection population or a count of independent participants, but independence is confirmed.',
    'The projection supports a significant effect.',
    'The projection establishes causation.',
    'The projection supports an intervention effect.',
    'The measurements establish treatment efficacy.',
    'The projection supports a treatment benefit.',
    'The projection establishes a temporal effect.',
    'The projection shows a temporal effect.',
    'The projection shows a treatment benefit.',
    'The projection supports a descriptive reading: {{limitation.7}}.',
    'The procedure establishes the plotting order according to {{axis.x.label}}.',
])
def test_line_procedure_requires_a_bound_rule_and_descriptive_evidence(text):
    with pytest.raises(PlotError):
        check(text, line_reading=True)


def test_load_of_pre_upgrade_line_preserves_its_historical_validation():
    check('The projection shows a temporal effect.')
    with pytest.raises(PlotError):
        check('The figure asks how the plotted positions vary.')


def test_count_comparison_needs_projection_and_original_counts_and_the_observation_limit():
    text = 'It is not interchangeable with the projection population or a count of independent participants.'
    for key in ('data.original_n', 'data.valid'):
        payload = deepcopy(F['payload'])
        payload['facts'][key]['raw'] = None
        with pytest.raises(PlotError):
            check(text, payload, line_reading=True)
    payload = deepcopy(F['payload'])
    for ref, fact in payload['facts'].items():
        if ref.startswith('limitation.'):
            fact.update(raw='', value='')
    with pytest.raises(PlotError):
        check(text, payload, line_reading=True)

@pytest.mark.parametrize('expired',[False,True])
def test_original_line_known_receipt_worker_stays_get_only(monkeypatch,expired):
    from tests.domain import test_explanation_v5_receipt_recovery as recovery
    monkeypatch.setattr(recovery,'FIXTURE',F)
    recovery.test_existing_worker_retrieves_same_receipt_without_reserving_or_posting(monkeypatch,expired)
