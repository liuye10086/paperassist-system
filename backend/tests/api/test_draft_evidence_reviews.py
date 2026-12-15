"""Customer, worker, charge ledger and version-scope checks using synthetic sources."""
import json
from fastapi.testclient import TestClient

from app.db.database import database_connection
from app.domain.literature_assistance.execution import run_assistance_task
from app.domain.manuscript_writing.execution import run_manuscript_writing_task
from app.main import app
from tests.api.test_customer_sci_workflow import article_request, sci_project
from tests.api.test_customer_workspace import sign_in
from tests.api.test_manuscript_writing_live import authorize, request_v2
from tests.api.test_manuscripts import body
from tests.integration.test_customer_sci_to_word import SciFixtureProvider, create_fact, request, selected_pubmed_reference
from tests.integration.test_literature_assistance import SyntheticProvider
from tests.helpers.literature import internal_call


def make_cited_draft(client):
    project = sci_project(client, 'narrative_review')
    draft, _, _, reference, quote = selected_pubmed_reference(client, project, 'en')
    root, snapshot = create_fact(client, project, body(methods={}, citation_draft=draft))
    binding = snapshot['citation_snapshot']['paragraphs'][0]['fragments'][0]['bindings'][0]
    evidence_id = binding['evidence'][0]['id']
    bundle = request(client, 'POST', root + '/writing-previews', status=201, key='preview',
                     json=article_request('narrative_review', selected_evidence_ids=[evidence_id]))
    _, consent = authorize(client, root, bundle)
    payload = request_v2(bundle, consent)
    task = request(client, 'POST', root + '/writing-requests', status=202, key='draft', json=payload)['task']
    sections = {k:dict(text='Synthetic review.') for k in
                ('title','abstract','introduction','literature_scope','themes','discussion','conclusion')}
    sections['themes'] = dict(text='A synthetic claim about the protocol.', evidence_aliases=['e1'])
    sections['discussion'] = dict(text='A second claim needs independent review.', evidence_aliases=['e1'])
    assert run_manuscript_writing_task(task['id'], 1, provider=SciFixtureProvider(sections))['status'] == 'succeeded'
    reader = root + '/writing-requests/' + task['id'] + '/draft-reader'
    content = request(client,'GET',reader+'?revision=1')['draft']
    section = next(s for s in content['sections'] if s['id']=='themes')
    paragraph = section['paragraphs'][0]
    selection = dict(section_id='themes', paragraph_id=paragraph['id'], part_index=0,
                     reference_id=reference['id'], sentence=paragraph['parts'][0]['text'], evidence_ids=[evidence_id])
    return reader, root, payload, selection, quote


class EvidenceProvider(SyntheticProvider):
    def receipt(self):
        receipt = super().receipt()
        receipt['response']['output'][0]['content'][0]['text'] = json.dumps(dict(
            status='partial', relevance='related', reason='The quote only describes the study protocol.',
            narrowed_statement='The study planned a comparison.', limitations=['Only one excerpt was supplied.'],
            evidence_ids=['e1']))
        return receipt


def test_customer_reconfirms_an_unsent_wait_after_model_is_enabled():
    with TestClient(app) as client:
        sign_in(client,'reconfirm-check@example.test','customer')
        reader, _, _, selection, _ = make_cited_draft(client)
        path = reader+'/evidence-reviews'
        preview = request(client,'POST',path+'/preview?revision=1',json=selection)
        confirmation = dict(selection=selection,preview_digest=preview['preview_digest'],confirmed=True)
        job = request(client,'POST',path+'?revision=1',json=confirmation,key='first',status=202)
        waiting = run_assistance_task(job['id'],1)
        assert waiting['status']=='waiting_confirmation' and waiting['error_code']=='literature_assistance_not_authorized'
        with database_connection() as db:
            assert not db.execute('SELECT id FROM model_calls WHERE task_id=%s',(job['id'],)).fetchone()
        # The isolated fixture may accept a newly confirmed selection; only its synthetic provider can run.
        resumed = request(client,'POST',path+'?revision=1',json=confirmation,key='new-confirmation')
        assert resumed['id']==job['id'] and resumed['status']=='queued' and resumed['revision']>waiting['revision']
        repeated = request(client,'POST',path+'?revision=1',json=confirmation,key='another-tab')
        assert repeated['revision']==resumed['revision']
        provider = EvidenceProvider()
        done = run_assistance_task(job['id'],resumed['revision'],provider_factory=lambda:provider)
        assert done['status']=='succeeded' and len(provider.posts)==1


def test_interrupted_unsubmitted_reservation_is_released_on_recovery_if_draft_was_replaced(monkeypatch):
    from app.adapters.task_execution_store import TaskExecutionStore, LeaseLost
    from app.domain.model_usage.service import ModelUsageService
    with TestClient(app) as client:
        sign_in(client,'interrupted-check@example.test','customer')
        reader, root, payload, selection, _ = make_cited_draft(client)
        path = reader+'/evidence-reviews'
        preview = request(client,'POST',path+'/preview?revision=1',json=selection)
        job = request(client,'POST',path+'?revision=1',json=dict(selection=selection,
                      preview_digest=preview['preview_digest'],confirmed=True),key='once',status=202)
        provider = EvidenceProvider()
        def crash_before_begin(*args,**kwargs):
            raise LeaseLost()
        with monkeypatch.context() as patch:
            patch.setattr(ModelUsageService,'begin_submission',crash_before_begin)
            assert run_assistance_task(job['id'],job['revision'],provider_factory=lambda:provider) is None
        with database_connection(write=True) as db:
            assert db.execute('SELECT status FROM model_calls WHERE task_id=%s',(job['id'],)).fetchone()['status']=='reserved'
            db.execute("UPDATE task_attempts SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE task_id=%s",(job['id'],))
        store = TaskExecutionStore()
        assert store.recover_expired() == 1
        with database_connection() as db:
            resuming = db.execute('SELECT revision FROM tasks WHERE id=%s',(job['id'],)).fetchone()['revision']
        request(client,'POST',root+'/writing-requests',status=202,key='next',json=dict(payload,logical_task_id='task-1'))
        done = run_assistance_task(job['id'],resuming,provider_factory=lambda:provider)
        assert provider.posts == [] and done['status'] == 'failed'
        with database_connection() as db:
            saved = db.execute('SELECT status,estimated_cost_micro_usd FROM model_calls WHERE task_id=%s',(job['id'],)).fetchone()
            assert saved == dict(status='released',estimated_cost_micro_usd=0)


def test_paid_but_invalid_result_is_reused_after_a_second_confirmation():
    class InvalidPaid(EvidenceProvider):
        def receipt(self):
            receipt = super().receipt()
            receipt['response']['output'][0]['content'][0]['text'] = '{}'
            return receipt
    with TestClient(app) as client:
        sign_in(client,'invalid-check@example.test','customer')
        reader, _, _, selection, _ = make_cited_draft(client)
        path = reader+'/evidence-reviews'
        preview = request(client,'POST',path+'/preview?revision=1',json=selection)
        confirmed = dict(selection=selection,preview_digest=preview['preview_digest'],confirmed=True)
        job = request(client,'POST',path+'?revision=1',json=confirmed,key='once',status=202)
        provider = InvalidPaid()
        done = run_assistance_task(job['id'],job['revision'],provider_factory=lambda:provider)
        assert done['status'] == 'failed' and done['error_code'] == 'literature_assistance_invalid'
        repeated = request(client,'POST',path+'?revision=1',json=confirmed,key='another-tab')
        assert repeated['id'] == job['id'] and repeated['status'] == 'failed'
        with database_connection() as db:
            calls = db.execute('SELECT status,provider_response_id,estimated_cost_micro_usd FROM model_calls WHERE task_id=%s',
                               (job['id'],)).fetchall()
            assert len(calls) == 1 and calls[0]['status']=='completed' and calls[0]['provider_response_id']
            assert calls[0]['estimated_cost_micro_usd'] is not None


def test_disabling_new_checks_after_post_still_gets_and_accounts_for_the_response(monkeypatch):
    from app.domain.literature_assistance import draft_review
    with TestClient(app) as client:
        sign_in(client,'observe-check@example.test','customer')
        reader, _, _, selection, _ = make_cited_draft(client)
        path = reader+'/evidence-reviews'
        preview = request(client,'POST',path+'/preview?revision=1',json=selection)
        job = request(client,'POST',path+'?revision=1',status=202,key='once',json=dict(
            selection=selection,preview_digest=preview['preview_digest'],confirmed=True))
        provider = EvidenceProvider(pending=True)
        deferred = run_assistance_task(job['id'],job['revision'],provider_factory=lambda:provider)
        assert deferred['status']=='running' and len(provider.posts)==1
        provider.pending=False
        # Exercise normal worker dispatch with only the SDK constructor replaced by a fixture.
        # Simulate the deployment flag changing after the initial admission.
        allowed = draft_review.provider_allowed
        monkeypatch.setenv('PAPERASSIST_LITERATURE_REVIEW_ENABLED','0')
        monkeypatch.setenv('OPENAI_API_KEY_FILE','unread-placeholder')
        def deployed_gate(environment, configuration, call):
            assert environment == 'test' and call['provider_response_id']
            return allowed('production',dict(bundle=dict(models=dict(real_calls_enabled=False))),call)
        monkeypatch.setattr(draft_review,'provider_allowed',deployed_gate)
        monkeypatch.setattr('app.domain.explanation_policy.explanation_api_key',lambda:'unused-fixture')
        monkeypatch.setattr('app.adapters.models.openai_responses.OpenAIResponsesProvider',lambda **kw:provider)
        done = run_assistance_task(job['id'],deferred['revision'])
        assert done['status'] == 'succeeded' and provider.gets == ['resp_assistance_synthetic']
        assert len(provider.posts) == 1
        with database_connection() as db:
            row = db.execute('SELECT status,estimated_cost_micro_usd FROM model_calls WHERE task_id=%s',(job['id'],)).fetchone()
            assert row['status']=='completed' and row['estimated_cost_micro_usd'] is not None


def test_draft_checks_require_consent_and_one_charge_for_one_frozen_selection(monkeypatch):
    with TestClient(app) as client, TestClient(app) as other:
        owner = sign_in(client,'evidence-owner@example.test','customer')
        sign_in(other,'evidence-other@example.test','customer')
        reader, root, payload, selection, quote = make_cited_draft(client)
        path = reader+'/evidence-reviews'
        preview = path+'/preview?revision=1'
        create = path+'?revision=1'
        history = dict(revision=1, **{k:selection[k] for k in ('section_id','paragraph_id','part_index','reference_id')})
        assert other.post(preview,json=selection).status_code == 404
        assert other.get(path,params=history).status_code == 404
        from app.domain.literature_assistance.contracts import installed_execution_policy
        from app.domain.model_usage.contracts import ModelPolicy
        from app.domain.model_usage.pricing import reserve_micro_usd
        execution = installed_execution_policy()
        estimate = reserve_micro_usd(ModelPolicy.model_validate(execution['policy']), execution['input_token_allowance'])
        before = client.get(path, params=history).json()
        assert 'call_estimate_micro_usd' not in before
        # Public responses omit cost. The internal execution policy still uses the same reserve.
        from app.domain.literature_assistance.draft_review import DraftEvidenceReviews
        from app.domain.report_collections.service import scoped_store
        project, _, manuscript, _, writing_id, _ = reader.removeprefix('/api/v1/projects/').split('/')
        internal = DraftEvidenceReviews(scoped_store(owner)).list(
            project, manuscript, writing_id, 1, selection['section_id'], selection['paragraph_id'],
            selection['part_index'], selection['reference_id'])
        assert internal.pop('call_estimate_micro_usd') == estimate
        assert internal == before
        assert before['items'] == [] and before['is_current']
        assert before['can_submit'] is True
        assert client.post(preview,json=dict(selection, sentence='Private text from a different draft.')).status_code == 409
        approved = request(client,'POST',preview,json=selection)
        outbound = dict(sentence=selection['sentence'], excerpts=[dict(id='e1', quote=quote)])
        assert approved['material'] == outbound
        confirmation = dict(selection=selection,preview_digest=approved['preview_digest'],confirmed=True)
        key = {'Idempotency-Key':'approval'}
        with monkeypatch.context() as patch:
            from app.domain.literature_assistance import draft_review
            patch.setattr(draft_review, 'submission_allowed', lambda *args: False)
            unavailable = client.get(path, params=history).json()
            assert unavailable['is_current'] and unavailable['can_submit'] is False
            assert unavailable['items'] == [] and 'call_estimate_micro_usd' not in unavailable
            denied = client.post(create, json=confirmation, headers=key)
            assert denied.status_code == 409 and denied.json()['detail']['code'] == 'literature_assistance_not_authorized'
            assert client.get(path, params=history).json()['items'] == []
        assert other.post(create,json=confirmation,headers=key).status_code == 404
        assert client.post(create,json=dict(confirmation,confirmed=False),headers=key).status_code == 422
        assert client.post(create,json=dict(confirmation,confirmed=1),headers=key).status_code == 422
        assert client.post(create,json=dict(confirmation,preview_digest='0'*64),headers=key).status_code == 409
        assert request(client,'GET',path,params=history)['items'] == []
        job = request(client,'POST',create,status=202,key='approval',json=confirmation)
        assert request(client,'POST',create,key='repeated-tab',json=confirmation)['id'] == job['id']
        provider = EvidenceProvider()
        assert run_assistance_task(job['id'],job['revision'],provider_factory=lambda:provider)['status'] == 'succeeded'
        assert provider.posts == [outbound]
        check = request(client,'GET',path,params=history)['items'][0]
        assert check['result']['status'] == 'partial'
        assert check['result']['evidence_ids'] == selection['evidence_ids']
        assert internal_call(job, check)['usage']['total_tokens'] == 150
        assert check['model_calls'][0]['provenance'] == 'synthetic_fixture'
        with database_connection() as db:
            from app.maintenance.literature_assistance_audit import audit_literature_assistance
            assert audit_literature_assistance(db)[0]['invalid'] == 0
            linked = db.execute("""SELECT c.id FROM literature_assistance_requests r JOIN model_calls c
                ON c.id=r.model_call_id AND c.task_id=r.task_id WHERE r.task_id=%s""", (job['id'],)).fetchall()
            assert len(linked) == 1
            assert db.execute('SELECT count(*) AS n FROM usage_events WHERE call_id=%s',(linked[0]['id'],)).fetchone()['n'] > 0
        # A replacement draft arriving after charge reservation must stop an outgoing POST.
        from app.domain.model_usage.service import ModelUsageService
        begin = ModelUsageService.begin_submission
        def replace_draft_then_admit(service, *args, **kwargs):
            request(client,'POST',root+'/writing-requests',status=202,key='next',json=dict(payload,logical_task_id='task-1'))
            return begin(service, *args, **kwargs)
        monkeypatch.setattr(ModelUsageService,'begin_submission',replace_draft_then_admit)
        with monkeypatch.context() as patch:
            patch.setattr(draft_review, 'submission_allowed', lambda *args: False)
            saved = request(client, 'GET', path, params=history)
            assert not saved['can_submit'] and saved['items'][0]['id'] == job['id']
            assert saved['items'][0]['status'] == 'succeeded'
            assert request(client, 'POST', create, key='read-again-disabled', json=confirmation)['id'] == job['id']
        # The succeeded check remains immutable. Use a different cited sentence from another section.
        draft = request(client,'GET',reader+'?revision=1')['draft']
        p = next(s for s in draft['sections'] if s['id']=='discussion')['paragraphs'][0]
        second_selection = dict(selection,section_id='discussion',paragraph_id=p['id'],sentence=p['parts'][0]['text'])
        second_preview = request(client,'POST',preview,json=second_selection)
        second_job = request(client,'POST',create,status=202,key='second-check',json=dict(
            selection=second_selection,preview_digest=second_preview['preview_digest'],confirmed=True))
        next_provider = EvidenceProvider()
        assert run_assistance_task(second_job['id'],1,provider_factory=lambda:next_provider)['status'] == 'failed'
        assert next_provider.posts == []
        with database_connection() as db:
            unsubmitted = db.execute('SELECT status,estimated_cost_micro_usd FROM model_calls WHERE task_id=%s',
                                     (second_job['id'],)).fetchone()
            assert unsubmitted == dict(status='released',estimated_cost_micro_usd=0)
        assert client.post(preview,json=selection).status_code == 409
        assert client.post(create,json=confirmation,headers=key).status_code == 409
        assert request(client,'GET',path,params=history)['items'][0]['result'] == check['result']
