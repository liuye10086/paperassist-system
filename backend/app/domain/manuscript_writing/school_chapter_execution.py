"""Execute the signed chapter plan and persist one accepted response per step."""
import json

from psycopg.types.json import Jsonb
from app.adapters.task_store import TaskStore, source_conflict
from app.core.exceptions import StorageError
from app.domain.dataset_preparation.service import append_checkpoint
from app.domain.literature.service import digest
from app.domain.model_usage.contracts import CallRequest, ModelPolicy
from app.domain.model_usage.gateway import input_digest
from .frozen import wire_payload
from .service import checkpoint


def completed_steps(db, task_id):
    rows = db.execute("""SELECT state_json->'school_chapter' AS step FROM task_checkpoints
        WHERE task_id=%s AND node='check' AND state_json ? 'school_chapter' ORDER BY seq""", (task_id,))
    return [row['step'] for row in rows]


def reusable_prefix(db, bundle):
    """Offer the most recent exhausted draft only when this exact version, plan and source mapping match."""
    if not bundle.get('school_chapter_posts'):
        return None, []
    prior = db.execute("""SELECT t.id,t.status,t.error_code, r.base_version_id,b.bundle_sha256,
            b.bundle_json->'execution_contract' AS contract,b.bundle_json->'local_manifest' AS local_manifest
        FROM manuscript_writing_requests r JOIN tasks t ON t.id=r.task_id
        JOIN manuscript_writing_bundles b ON b.id=t.input_snapshot->'execution'->>'bundle_id'
        WHERE r.project_id=%s AND r.user_id=%s AND r.manuscript_id=%s
        ORDER BY r.created_at DESC,r.task_id DESC LIMIT 1""",
        (bundle['project_id'], bundle['user_id'], bundle['manuscript_id'])).fetchone()
    if not (prior and prior['status'] == 'failed' and prior['error_code'] == 'manuscript_writing_invalid'
            and prior['base_version_id'] == bundle['base_version_id'] and prior['bundle_sha256'] == bundle['bundle_sha256']
            and prior['contract'] == bundle['execution_contract'] and prior['local_manifest'] == bundle['local_manifest']):
        return None, []
    exhausted = db.execute("""SELECT 1 FROM task_checkpoints WHERE task_id=%s
        AND state_json ? 'school_chapter_exhausted' LIMIT 1""", (prior['id'],)).fetchone()
    if not exhausted:
        return None, []
    steps = [dict(s, origin_request_id=s.get('origin_request_id', prior['id'])) for s in completed_steps(db, prior['id'])]
    if not steps:
        return None, []
    if len(steps) >= bundle['school_chapter_posts'] or any(s['index'] != index for index, s in enumerate(steps)):
        raise source_conflict()
    origin = 'synthetic_fixture' if db.config.environment == 'test' else 'openai_live'
    if db.execute("""SELECT count(*) AS n FROM model_calls WHERE id=ANY(%s) AND provider_status='completed'
        AND provider_state->>'writing_provider_provenance'=%s""", ([s['call_id'] for s in steps], origin)).fetchone()['n'] != len(steps):
        return None, []
    return dict(request_id=prior['id'], completed_steps=len(steps), total_steps=bundle['school_chapter_posts'],
                prefix_sha256=digest(steps)), steps


def check_completed_candidate(db, task, bundle, provenance):
    from .school_chapter_plan import assemble_outputs
    steps = completed_steps(db, task['id'])
    if len(steps) != bundle['school_chapter_posts'] or steps[-1]['call_id'] != provenance['model_call_id']:
        raise source_conflict()
    admitted = {r['id']: (r['task_id'], r['step_index']) for r in db.execute("""SELECT c.id,c.task_id,
        split_part(c.call_key, ':', 2) AS step_index FROM model_calls c
        JOIN manuscript_writing_call_admissions a ON a.model_call_id=c.id
        JOIN manuscript_writing_bundles b ON b.id=a.bundle_id
        JOIN tasks t ON t.id=c.task_id WHERE c.id=ANY(%s)
          AND c.project_id=%s AND c.user_id=%s AND b.manuscript_id=%s AND b.base_version_id=%s AND b.bundle_sha256=%s
          AND a.authorization_id=t.input_snapshot->'execution'->>'authorization_id'
          AND a.logical_task_id=t.input_snapshot->'execution'->>'logical_task_id'
          AND a.bundle_id=t.input_snapshot->'execution'->>'bundle_id'
          AND a.status='submission_started' AND c.provider_status='completed'
          AND c.provider_state->>'writing_provider_provenance'=%s""",
        ([s['call_id'] for s in steps], task['project_id'], task['user_id'], bundle['manuscript_id'],
         bundle['base_version_id'], bundle['bundle_sha256'], provenance['provider_provenance']))}
    if any(s['index'] != i or admitted.get(s['call_id']) != (s.get('origin_request_id', task['id']), str(i))
           for i, s in enumerate(steps)):
        raise source_conflict()
    assembled = assemble_outputs(wire_payload(bundle['wire_json']), [s['output'] for s in steps])
    if assembled != provenance['raw_output']:
        raise source_conflict()


def next_call(db, task, bundle, completed):
    from .school_chapter_plan import step_wire

    index = len(completed)
    rejected = [row['step'] for row in db.execute("""SELECT state_json->'school_chapter_retry' AS step
        FROM task_checkpoints WHERE task_id=%s AND node='check' AND state_json ? 'school_chapter_retry'
        ORDER BY seq""", (task['id'],))]
    attempts = [item for item in rejected if item['index'] == index]
    feedback = attempts[-1]['reason'] if attempts else None
    short_draft = next((item['short_draft'] for item in reversed(attempts) if 'short_draft' in item), None)
    frozen = bundle['execution_contract']
    wire = step_wire(bundle['wire_json'], frozen, index, [item['output'] for item in completed],
                     correction=feedback, short_draft=short_draft)
    body = json.loads(wire)
    payload = json.loads(body['input'])
    allowance = len(wire.encode()) + frozen['protocol_allowance']
    if allowance > frozen['max_input_allowance']:
        raise StorageError('manuscript_writing_input_limit', '本章证据与前文超过本次输入上限。', 422)
    key = f'school-chapter:{index}:' + (f'repair:{len(attempts)}' if attempts else 'base')
    request = CallRequest(task_id=task['id'], expected_task_revision=task['revision'], call_key=key,
                          input_digest=input_digest(instructions=body['instructions'], payload=payload),
                          policy=ModelPolicy.model_validate(bundle['policy_json']),
                          input_token_allowance=allowance)
    return request, wire, len(rejected), payload.get('short_chapter_draft')


def authorized_call(db, task, bundle):
    done = completed_steps(db, task['id'])
    if len(done) >= bundle['school_chapter_posts']:
        raise source_conflict()
    request, wire, _, _ = next_call(db, task, bundle, done)
    return request, wire


def save_step(repository, lease, service, key, data):
    with repository.connection(write=True) as db:
        task = repository.require_lease(db, lease)
        repository.require_owner(db, task)
        service.writing.assert_current(db, task)
        previous = checkpoint(db, task)
        append_checkpoint(db, task, 'check', 'check', {'input_digest': task['input_digest'], key: data}, previous)


def execute_chapters(repository, lease, task, service, snapshot, bundle, gateway, provenance):
    from .execution import wait
    from .live_execution import compose_live_candidate, response_json
    from .school_chapter_plan import ChapterValidationError, ShortChapterError, assemble_outputs, step_output

    payload = wire_payload(bundle['wire_json'])
    with repository.connection() as db:
        completed = completed_steps(db, task['id'])
        index = len(completed)
        request, wire, failures, short_draft = next_call(db, task, bundle, completed)
        call = db.execute('SELECT * FROM model_calls WHERE task_id=%s AND call_key=%s',
                          (task['id'], request.call_key)).fetchone()
    if call and not call['provider_response_id'] and call['status'] in ('submitting', 'submission_unknown'):
        return wait(repository, lease, 'submission_unknown', 'model_submission_unknown')
    outcome = (gateway.refresh(call['id']) if call and call['provider_response_id'] else
               gateway.submit_frozen_writing(request, wire_json=wire, execution_lease=lease))
    call, response = outcome['call'], outcome.get('response')
    if not call.get('provider_response_id'):
        return wait(repository, lease, 'submission_unknown', 'model_submission_unknown')
    if isinstance(response, dict) and response.get('status') in ('queued', 'in_progress'):
        return repository.defer(lease)
    with repository.connection() as db:
        mismatched = db.execute("SELECT 1 FROM usage_events WHERE call_id=%s AND reason_code='model_mismatch' LIMIT 1",
                                (call['id'],)).fetchone()
    if mismatched:
        return repository.fail(lease, 'manuscript_writing_invalid')
    prior = [item['output'] for item in completed]
    final = index + 1 == bundle['school_chapter_posts']
    try:
        raw = response_json(response)
        accepted = step_output(payload, index, raw, prior, short_draft=short_draft)
        if final:
            output = assemble_outputs(payload, [*prior, accepted])
            candidate = compose_live_candidate(output, snapshot, bundle, call['id'], provenance)
    except (ValueError, KeyError, TypeError) as exc:
        if failures >= bundle['execution_contract']['max_corrections']:
            save_step(repository, lease, service, 'school_chapter_exhausted', dict(index=index, call_id=call['id']))
            return repository.fail(lease, 'manuscript_writing_invalid')
        # A short draft is previous prose to extend. Only local validators supply instructions.
        reason = str(exc) if isinstance(exc, ChapterValidationError) else 'Return complete JSON matching this step, with exact source aliases, citation anchors and numeric bindings.'
        correction = dict(index=index, call_id=call['id'], reason=reason)
        if isinstance(exc, ShortChapterError):
            correction['short_draft'] = exc.short_draft
        save_step(repository, lease, service, 'school_chapter_retry', correction)
        return repository.defer(lease, seconds=0)
    entry = dict(index=index, call_id=call['id'], output=accepted)
    if not final:
        save_step(repository, lease, service, 'school_chapter', entry)
        return repository.defer(lease, seconds=0)
    # Accept the last step and publish the complete candidate within one transaction.
    with repository.connection(write=True) as db:
        task = repository.require_lease(db, lease)
        repository.require_owner(db, task)
        service.writing.assert_current(db, task)
        previous = checkpoint(db, task)
        if previous['next_node'] not in ('check', 'await_confirmation'):
            raise source_conflict()
        state = {'input_digest': task['input_digest']}
        previous = append_checkpoint(db, task, 'check', 'check', dict(state, school_chapter=entry), previous)
        changed = db.execute("""UPDATE manuscript_writing_requests SET candidate_json=%s,candidate_sha256=%s,
            updated_at=%s WHERE task_id=%s AND candidate_json IS NULL""",
            (Jsonb(candidate), digest(candidate), repository.now(db), task['id']))
        if changed.rowcount != 1:
            raise source_conflict()
        append_checkpoint(db, task, 'done', 'done', state, previous)
        repository._finish(db, task, 'succeeded', None)
        return TaskStore.public_task(task)
