import pytest

from app.core.exceptions import StorageError
from app.domain.literature_assistance.draft_review import DraftSelection, select_material, wire_material


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


def example():
    citation = dict(number=1, project_reference_id='internal-ref', title='Private bibliography',
                    excerpts=[dict(id='source-1', quote='Selected excerpt.', reading_scope='abstract'),
                              dict(id='source-2', quote='Private unselected excerpt.', reading_scope='abstract')])
    draft = dict(output_language='en', sections=[dict(id='s', paragraphs=[dict(id='p', parts=[
        dict(text='Other private sentence. Selected manuscript sentence.', citations=[citation])])])])
    selection = DraftSelection(section_id='s', paragraph_id='p', part_index=0, reference_id='internal-ref',
                               sentence='Selected manuscript sentence.', evidence_ids=['source-1'])
    return draft, selection


def test_only_consented_sentence_and_exact_selected_excerpts_leave_the_server():
    draft, selection = example()
    material = select_material(draft, selection)
    assert wire_material(material) == {'sentence': 'Selected manuscript sentence.',
                                      'excerpts': [{'id': 'e1', 'quote': 'Selected excerpt.'}]}
    assert material['reference']['title'] == 'Private bibliography'
    assert material['evidence'][0]['id'] == 'source-1'


@pytest.mark.parametrize('change', [dict(sentence='Invented sentence.'), dict(sentence='manuscript sentence.'),
                                   dict(sentence='Other private sentence. Selected manuscript sentence.'), dict(evidence_ids=['other']),
                                   dict(part_index=5), dict(reference_id='other')])
def test_selection_must_belong_to_this_draft_citation(change):
    draft, selection = example()
    with pytest.raises(StorageError):
        select_material(draft, selection.model_copy(update=change))


def test_sdk_transmits_only_the_two_consented_fields_and_local_aliases():
    import json
    from types import SimpleNamespace
    import httpx2
    from app.adapters.models.openai_responses import OpenAIResponsesProvider, ModelProviderError
    payload = wire_material(select_material(*example()))
    calls = []
    def receive(request):
        calls.append(json.loads(request.content))
        return httpx2.Response(200,json=dict(id='resp_test',object='response',created_at=1,
                                             model='test-model',status='queued',output=[],usage=None))
    policy = SimpleNamespace(tools=[], output_format='draft_evidence_review_v1', model='test-model',
                             max_output_tokens=3000, timeout_seconds=45)
    with httpx2.Client(transport=httpx2.MockTransport(receive)) as client:
        provider = OpenAIResponsesProvider(api_key='fixture',http_client=client)
        with pytest.raises(ModelProviderError):
            provider.create(policy=policy,instructions='Check this excerpt.',payload=dict(payload, project_id='private'))
        provider.create(policy=policy,instructions='Check this excerpt.',payload=payload)
    assert len(calls) == 1 and json.loads(calls[0]['input']) == payload
    schema = calls[0]['text']['format']
    assert schema['strict'] and schema['schema']['properties']['evidence_ids']['items']['enum'] == ['e1']


def test_disabled_new_calls_do_not_block_observing_an_already_submitted_response(monkeypatch):
    from app.domain.literature_assistance.draft_review import provider_allowed
    monkeypatch.setattr('app.core.config.local_config',lambda:dict(
        PAPERASSIST_LITERATURE_REVIEW_ENABLED='0',OPENAI_API_KEY_FILE='/placeholder'))
    disabled = dict(bundle=dict(models=dict(real_calls_enabled=False)))
    assert not provider_allowed('production', disabled, None)
    assert not provider_allowed('production', disabled, dict(status='submitting', provider_response_id=None))
    assert provider_allowed('production', disabled, dict(status='submitted',provider_response_id='resp_existing'))
    assert not provider_allowed('test', disabled, dict(status='submitted',provider_response_id='resp_existing'))


def test_reversed_checkbox_order_preserves_preview_and_task_digest(monkeypatch):
    from types import SimpleNamespace
    from app.domain.literature.service import digest
    from app.domain.literature_assistance import draft_review
    draft, selection = example()
    reader = SimpleNamespace(exact_request=lambda *args:({'candidate_sha256':'a'*64},{}),
                             content=lambda *args:draft)
    monkeypatch.setattr(draft_review,'current_draft',lambda *args:True)
    ids = ['source-1','source-2']
    def frozen(order):
        return draft_review.freeze(None,reader,'project','manuscript','request',1,selection.model_copy(update={'evidence_ids':order}))
    normal, reversed_selection = frozen(ids), frozen(ids[::-1])
    assert digest(normal) == digest(reversed_selection)
    assert reversed_selection['input']['evidence_ids'] == ids
    assert draft_review.wire_material(normal['material']) == draft_review.wire_material(reversed_selection['material'])


def test_scientific_single_letter_terms_end_a_sentence_and_names_remain_intact():
    from app.domain.literature_assistance.draft_review import sentences
    text = 'We assessed vitamin D. Mortality was recorded in arm B. The trial was described by J. R. Smith et al. in Fig. 2.'
    assert sentences(text) == ['We assessed vitamin D.', 'Mortality was recorded in arm B.',
                               'The trial was described by J. R. Smith et al. in Fig. 2.']


def test_draft_review_availability_matches_submission_policy(monkeypatch):
    from app.domain.literature_assistance import draft_review
    version = {'bundle': {'models': {'real_calls_enabled': True}}}
    monkeypatch.setattr(draft_review, 'provider_allowed', lambda *_: False)
    assert not draft_review.submission_allowed('development', version, {'policy': {}})
    assert not draft_review.submission_allowed('development', None, None)
    assert draft_review.submission_allowed('test', None, None)
    monkeypatch.setattr(draft_review, 'provider_allowed', lambda *_: True)
    assert draft_review.submission_allowed('development', version, {'policy': {}})
    assert not draft_review.submission_allowed('development', version, None)
    assert not draft_review.submission_allowed('test', version, None)
