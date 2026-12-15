"""Unified admission and accounting. All database effects fit one short transaction."""
from datetime import datetime, timezone
import hashlib
import json
import re
from uuid import uuid4

from pydantic import ValidationError

from app.adapters.model_usage_store import ModelUsageStore
from app.core.exceptions import StorageError
from app.domain.model_usage.accounting import tool_only_failure
from app.domain.model_usage.contracts import CallRequest, MAX_ACCOUNTED_MICRO_USD, PriceSnapshot
from app.domain.model_usage.observation import SUPPORTED_TASKS
from app.domain.model_usage.pricing import estimate_usage, reliable_token_estimate
from app.domain.model_usage.project_meter import admit_task, price_new_call, refresh_settlement

TERMINAL = {'completed', 'incomplete', 'failed', 'cancelled'}


def public_writing_provider_provenance(call):
    """Compatibility name; all new admissions use the common trusted reader."""
    from app.domain.model_usage.provenance import public_provider_provenance
    return public_provider_provenance(call)


def _error(code, message, status=409):
    return StorageError(code, message, status)


def _key(value, maximum=128):
    return isinstance(value, str) and bool(re.fullmatch(r'[\x21-\x7e]{1,' + str(maximum) + '}', value))


def _digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False,
        separators=(',', ':'), allow_nan=False).encode('utf-8')).hexdigest()


def _release_reserved(db, call, event_key, reason_code):
    call_id = call['id']
    digest = _digest(dict(event_type='release', reason_code=reason_code))
    existing = ModelUsageStore.find_event(db, call_id, event_key)
    if existing:
        if existing['event_digest'] != digest:
            raise _error('model_usage_event_conflict', '调用撤销事件标识内容冲突。')
        return call
    if call['status'] != 'reserved':
        raise _error('model_call_transition_invalid', '已开始提交或结果未知的调用不能撤销。')
    now = datetime.now(timezone.utc)
    ModelUsageStore.insert_event(db, dict(id=str(uuid4()), call_id=call_id, event_key=event_key,
        event_digest=digest, event_type='release', provider_usage=None, price_snapshot=call['price_snapshot'],
        estimated_cost_micro_usd=0, usage_status='estimated', reason_code=reason_code, created_at=now))
    call.update(status='released', estimated_cost_micro_usd=0, usage_status='estimated', updated_at=now)
    ModelUsageStore.update_call(db, call)
    db.execute("UPDATE budget_reservations SET status='released',accounted_micro_usd=0,updated_at=%s WHERE call_id=%s",
               (now, call_id))
    db.execute("""UPDATE manuscript_writing_call_admissions SET status='released'
        WHERE model_call_id=%s AND status='reserved'""", (call_id,))
    return call


def close_frozen_calls(db, task):
    """A freeze can interrupt a reservation or a confirmed, partially completed plot."""
    scope = (task['id'], task['project_id'], task['user_id'])
    for row in db.execute("""SELECT * FROM model_calls WHERE task_id=%s AND project_id=%s
            AND user_id=%s AND status='reserved'""", scope).fetchall():
        _release_reserved(db, dict(row), 'billing:freeze:release', 'billing_frozen')
    # Preserve container evidence and cost. Never close a POST of unknown outcome
    # or a saved response that still has to be retrieved.
    db.execute("""UPDATE model_calls SET status='failed',error_code='billing_frozen',updated_at=clock_timestamp(),
        estimated_cost_micro_usd=billing_tool_estimate_micro_usd,
        usage_status=CASE WHEN billing_tool_estimate_micro_usd IS NULL THEN 'pending' ELSE 'estimated' END
        WHERE task_id=%s AND project_id=%s AND user_id=%s AND status='submitting'
        AND provider_response_id IS NULL AND provider_status IS NULL AND provider_state->>'container_id' IS NOT NULL
        AND provider_state->>'phase' IN ('container_ready','file_ready')""", scope)


class ModelUsageService:
    def __init__(self, user_id, config=None):
        self.store = ModelUsageStore(user_id, config)

    def consume_observation_grant(self, call_id, response_id):
        from app.domain.model_usage.observation import consume_grant
        return consume_grant(self.store, call_id, response_id)

    @staticmethod
    def _require_running(task, revision):
        if task['revision'] != revision:
            raise _error('task_revision_conflict', '任务版本已变化，请重新读取。')
        if task['status'] != 'running' or task['task_type'] not in SUPPORTED_TASKS:
            raise _error('task_transition_invalid', '当前任务不能执行模型调用。')

    @staticmethod
    def _require_execution_lease(db, task, lease):
        from app.adapters.task_execution_store import LeaseLost, TaskLease
        if not isinstance(lease, TaskLease) or lease.task_id != task['id']:
            raise LeaseLost()
        row = db.execute('''SELECT a.id FROM task_attempts a
            WHERE a.task_id=%s AND a.attempt_no=%s AND a.attempt_no=%s
              AND a.status='running' AND a.lease_owner=%s AND a.lease_expires_at>clock_timestamp()''',
            (task['id'], task['current_attempt'], lease.attempt_no, lease.lease_owner)).fetchone()
        if row is None or task['status'] != 'running':
            raise LeaseLost()

    def reserve_call(self, request, execution_lease=None):
        """Persist the idempotent call before any provider submission."""
        try:
            request = CallRequest.model_validate(request.model_dump() if isinstance(request, CallRequest) else request)
        except (ValidationError, TypeError, ValueError) as exc:
            raise _error('model_usage_input_invalid', '模型调用参数或价格无效。', 422) from exc
        policy = {**request.policy.model_dump(), 'input_token_allowance': request.input_token_allowance}
        with self.store.connection(write=True) as db:
            task = self.store.require_task(db, request.task_id)
            external = task['input_snapshot'].get('external_processing')
            if external is not None:
                policy['external_processing_version'] = external['version']
            if execution_lease is not None:
                self._require_execution_lease(db, task, execution_lease)
                self._require_running(task, request.expected_task_revision)
            row = db.execute('SELECT * FROM model_calls WHERE task_id=%s AND call_key=%s',
                             (request.task_id, request.call_key)).fetchone()
            if row:
                existing = dict(row)
                old_policy = {key: value for key, value in existing['policy_snapshot'].items()
                              if key not in ('expected_task_revision', 'tool_reserve_version', 'tool_reserve_micro_usd')}
                old_policy.setdefault('output_format', 'text')
                if existing['input_digest'] != request.input_digest or old_policy != policy:
                    raise _error('model_call_idempotency_conflict', '同一调用标识已用于不同输入或策略。')
                return existing
            self._require_running(task, request.expected_task_revision)
            admission = None
            if task['workflow_version']=='manuscript_writing_v2':
                self._require_execution_lease(db, task, execution_lease)
                from app.domain.manuscript_writing.authorization import reserve_admission
                admission = reserve_admission(self.store, db, task, request)
            price, tool = price_new_call(db, task, request)
            now = datetime.now(timezone.utc)
            policy['expected_task_revision'] = request.expected_task_revision
            call = dict(id=str(uuid4()), user_id=self.store.user_id, project_id=task['project_id'],
                task_id=task['id'], attempt_no=task['current_attempt'], call_key=request.call_key,
                input_digest=request.input_digest, provider='openai', model=request.policy.model,
                policy_snapshot=policy, price_snapshot=price, billing_tool_micro_usd=tool, status='reserved',
                provider_status=None, provider_request_id=None, provider_response_id=None, error_code=None,
                estimated_cost_micro_usd=None, usage_status='pending', created_at=now, updated_at=now)
            self.store.insert_call(db, call)
            if admission is not None:
                from app.domain.manuscript_writing.authorization import insert_admission
                insert_admission(db, call, admission)
            return call

    def begin_submission(self, call_id, execution_lease=None, expected_task_revision=None, *, provenance_context=None):
        with self.store.connection(write=True) as db:
            call = self.store.require_call(db, call_id)
            if call['status'] != 'reserved':
                return False
            task = self.store.require_task(db, call['task_id'])
            revision = call['policy_snapshot']['expected_task_revision']
            if execution_lease is not None:
                self._require_execution_lease(db, task, execution_lease)
                if expected_task_revision is not None:
                    revision = expected_task_revision
            self._require_running(task, revision)
            admit_task(db, task)
            if task['task_type'] == 'literature_assistance' and task['input_snapshot'].get('schema_version') == 3:
                self._require_execution_lease(db, task, execution_lease)
                from app.domain.literature_assistance.draft_review import verify_submission
                verify_submission(db, self.store, task, call)
            if task['workflow_version']=='manuscript_writing_v2':
                self._require_execution_lease(db,task,execution_lease)
                from app.domain.manuscript_writing.authorization import begin_admission
                from app.domain.manuscript_writing.policy import capabilities
                if self.store.config.environment!='test' and not capabilities()['real_calls_enabled']:
                    raise _error('manuscript_writing_not_authorized','真实写作开关和密钥必须同时配置。')
                begin_admission(self.store,db,task,call)
                call['provider_state']={**(call.get('provider_state') or {}),'writing_provider_provenance':'synthetic_fixture' if self.store.config.environment=='test' else 'openai_live'}
            if provenance_context is not None:
                from app.domain.model_usage.provenance import apply_admission_provenance
                call['provider_state']=apply_admission_provenance(call,task,provenance_context)
            if (task['task_type'] == 'figure_explanation'
                    and task['input_snapshot'].get('external_processing', {}).get('version') == 8):
                from app.domain.figure_workbench.skill_approval import require_new_submission
                evidence = (call.get('provider_state') or {}).get('submission_provenance', {})
                synthetic_fixture = self.store.config.environment == 'test' and evidence.get('kind') == 'synthetic_fixture'
                require_new_submission(db, task, synthetic_fixture=synthetic_fixture)
            from app.domain.model_usage.observation import start
            now = datetime.now(timezone.utc)
            call.update(status='submitting', provider_state=start(call.get('provider_state'), now), updated_at=now)
            self.store.update_call(db, call)
            return True

    def get_call(self, call_id):
        with self.store.connection() as db:
            return self.store.require_call(db, call_id)

    def begin_plot_step(self, call_id, step, *, execution_lease, expected_task_revision, provenance_context=None):
        """Commit a single POST fence before returning permission to use the network."""
        phases = {'container': (None, 'container_creating'),
                  'upload': ('container_ready', 'file_uploading'),
                  'response': ('file_ready', 'response_creating')}
        if step not in phases:
            raise _error('model_usage_input_invalid', '图表执行阶段无效。', 422)
        with self.store.connection(write=True) as db:
            call = self.store.require_call(db, call_id)
            task = self.store.require_task(db, call['task_id'])
            self._require_execution_lease(db, task, execution_lease)
            self._require_running(task, expected_task_revision)
            policy = call['policy_snapshot']
            if task['task_type'] not in ('boxplot', 'figure_workbench') or policy.get('tools') != ['code_interpreter']:
                raise _error('model_usage_input_invalid', '图表任务和工具策略不匹配。', 422)
            state = dict(call.get('provider_state') or {})
            previous, following = phases[step]
            if (call['provider_response_id'] or state.get('phase') != previous
                    or call['status'] != ('reserved' if step == 'container' else 'submitting')):
                return False
            admit_task(db, task)
            # Excel reconstruction happens outside a write transaction. Recheck
            # its frozen sources under the same lock that authorizes this POST.
            from app.adapters.task_execution_store import TaskExecutionStore
            TaskExecutionStore(config=self.store.config).sources(db, task)
            if step=='container' and provenance_context is not None:
                from app.domain.model_usage.provenance import apply_admission_provenance
                state=apply_admission_provenance(call,task,provenance_context)
            state.update(version=1, phase=following)
            now = datetime.now(timezone.utc)
            if step == 'response':
                from app.domain.model_usage.observation import start
                state = start(state, now)
            call.update(provider_state=state, status='submitting', updated_at=now)
            self.store.update_call(db, call)
            return True

    def record_plot_step(self, call_id, step, *, container_id=None, input_file_id=None,
                         input_file_path=None, request_id=None):
        """Save known side effects even if their worker lease expired during the POST."""
        from app.adapters.models.openai_plot import CONTAINER_ID, FILE_ID, valid_file_path
        if request_id is not None and not _key(request_id, 256):
            raise _error('model_usage_input_invalid', '图表回执标识无效。', 422)
        if step == 'container' and isinstance(container_id, str) and CONTAINER_ID.fullmatch(container_id):
            before, after = 'container_creating', 'container_ready'
            values = dict(container_id=container_id, container_request_id=request_id)
        elif (step == 'upload' and isinstance(input_file_id, str) and FILE_ID.fullmatch(input_file_id)
                and valid_file_path(input_file_path)):
            before, after = 'file_uploading', 'file_ready'
            values = dict(input_file_id=input_file_id, input_file_path=input_file_path, upload_request_id=request_id)
        else:
            raise _error('model_usage_input_invalid', '图表供应商回执无效。', 422)
        with self.store.connection(write=True) as db:
            call = self.store.require_accounting_call(db, call_id)
            state = dict(call.get('provider_state') or {})
            # Duplicate acknowledgements must never overwrite IDs or roll phases back.
            identifiers = {key: value for key, value in values.items() if not key.endswith('request_id')}
            if all(state.get(key) == value for key, value in identifiers.items()):
                return call
            if (state.get('phase') != before or call['provider_response_id']
                    or call['status'] not in ('submitting', 'submission_unknown')):
                raise _error('model_call_transition_invalid', '图表执行回执与已保存阶段不一致。')
            state.update(values, phase=after)
            if step == 'container':
                # This adapter creates one dedicated container, independent of the number of Python runs.
                call['billing_tool_estimate_micro_usd'] = call['billing_tool_micro_usd']
            call.update(provider_state=state, status='submitting', error_code=None,
                        updated_at=datetime.now(timezone.utc))
            self.store.update_call(db, call)
            if step == 'container':
                refresh_settlement(db, call)
            return call

    def fail_plot_preparation(self, call_id, *, error_code, status_code, request_id=None):
        """A definite upload-to-expired-container response is not a lost POST receipt."""
        if (error_code != 'plot_container_expired' or status_code not in (404, 410)
                or (request_id is not None and not _key(request_id, 256))):
            raise _error('model_usage_input_invalid', '图表准备失败回执无效。', 422)
        with self.store.connection(write=True) as db:
            call = self.store.require_accounting_call(db, call_id)
            state = dict(call.get('provider_state') or {})
            if call['status'] == 'failed' and call['error_code'] == error_code:
                return call
            if (call['provider_response_id'] or call['provider_status'] or not state.get('container_id')
                    or state.get('phase') != 'file_uploading'
                    or call['status'] not in ('submitting', 'submission_unknown')):
                raise _error('model_call_transition_invalid', '图表准备失败与已保存阶段不一致。')
            state['upload_status_code'] = status_code
            if request_id is not None:
                state['upload_request_id'] = request_id
            estimate = call.get('billing_tool_estimate_micro_usd')
            call.update(status='failed', error_code=error_code, provider_state=state,
                        estimated_cost_micro_usd=estimate, usage_status='pending' if estimate is None else 'estimated',
                        updated_at=datetime.now(timezone.utc))
            self.store.update_call(db, call)
            refresh_settlement(db, call)
            return call

    def mark_submission_unknown(self, call_id, *, error_code, request_id=None):
        if not _key(error_code) or (request_id is not None and not _key(request_id, 256)):
            raise _error('model_usage_input_invalid', '模型提交状态参数无效。', 422)
        with self.store.connection(write=True) as db:
            call = self.store.require_accounting_call(db, call_id)
            if call['status'] in ('completed', 'failed', 'released'):
                return call
            # A lost COMMIT acknowledgement must not erase a durable receipt.
            # Read it again under the write lock before declaring uncertainty.
            if (call.get('provider_response_id') or (call['status'] == 'submitting'
                    and (call.get('provider_state') or {}).get('phase') in ('container_ready', 'file_ready'))):
                return call
            if call['status'] not in ('submitting', 'submitted', 'submission_unknown'):
                raise _error('model_call_transition_invalid', '此调用尚未开始提交。')
            call.update(status='submission_unknown', error_code=error_code,
                        updated_at=datetime.now(timezone.utc))
            if request_id is not None:
                call['provider_request_id'] = request_id
            self.store.update_call(db, call)
            return call

    def record_response(self, call_id, *, event_key, response_id, request_id, model,
                        status, usage, tool_cost_micro_usd=None, response=None):
        if (not _key(event_key) or not _key(response_id, 256) or not _key(model)
                or (request_id is not None and not _key(request_id, 256))
                or not isinstance(status, str) or status not in TERMINAL | {'queued', 'in_progress'}
                or (tool_cost_micro_usd is not None and (type(tool_cost_micro_usd) is not int
                    or not 0 <= tool_cost_micro_usd <= MAX_ACCOUNTED_MICRO_USD))):
            raise _error('model_usage_input_invalid', '模型回执参数无效。', 422)
        try:
            digest = _digest(dict(response_id=response_id, model=model, status=status,
                                  usage=usage, tool_cost_micro_usd=tool_cost_micro_usd))
        except (TypeError, ValueError) as exc:
            raise _error('model_usage_input_invalid', '模型用量回执格式无效。', 422) from exc
        with self.store.connection(write=True) as db:
            call = self.store.require_accounting_call(db, call_id)
            event = self.store.find_event(db, call_id, event_key)
            if event and event['event_digest'] != digest:
                raise _error('model_usage_event_conflict', '同一用量事件标识已用于不同内容。')
            if call['provider_response_id'] and call['provider_response_id'] != response_id:
                raise _error('model_usage_event_conflict', '模型回执与已记录响应不一致。')
            if (call['status'] in ('released', 'reserved') or tool_only_failure(call)
                    or (call.get('provider_state') or {}).get('phase') in (
                        'container_creating', 'container_ready', 'file_uploading', 'file_ready')):
                raise _error('model_call_transition_invalid', '此调用不能保存供应商回执。')
            other = db.execute('SELECT id FROM model_calls WHERE provider=%s AND provider_response_id=%s AND id<>%s',
                               (call['provider'], response_id, call_id)).fetchone()
            if other:
                raise _error('model_usage_event_conflict', '供应商响应已属于其他模型调用。')
            terminal_saved = call['provider_status'] in TERMINAL
            from app.domain.model_usage.tool_evidence import merge_tool_evidence, response_tool_evidence
            trusted=(isinstance(response,dict) and response.get('status')==status
                     and response.get('model',model)==model and model==call['model'])
            evidence = response_tool_evidence(response, response_id) if trusted else None
            state = call.get('provider_state') or {}
            previous = state.get('tool_execution_evidence') or {}
            # A repeated/older pending receipt cannot downgrade a complete response.
            if evidence is not None and previous.get('complete') is not True:
                evidence = merge_tool_evidence(previous, evidence)
                call['provider_state'] = {**state, 'tool_execution_evidence': evidence}
                self.store.update_call(db, call)
            if event or (terminal_saved and status not in TERMINAL):
                if request_id is not None:
                    call.update(provider_request_id=request_id, updated_at=datetime.now(timezone.utc))
                    self.store.update_call(db, call)
                return call
            same_receipt = db.execute('''SELECT * FROM usage_events
                WHERE call_id=%s AND event_type='observation' AND event_digest=%s''',
                (call_id, digest)).fetchone()
            if terminal_saved and same_receipt:
                # Retain the new audit key without letting an old receipt undo a
                # correction, even while another component is still unpriced.
                replay = dict(same_receipt)
                replay.update(id=str(uuid4()), event_key=event_key, created_at=datetime.now(timezone.utc))
                self.store.insert_event(db, replay)
                return call
            if terminal_saved and call['usage_status'] == 'estimated' and not call.get('reconciliation_revision'):
                raise _error('model_usage_event_conflict', '已结算的供应商终态用量不能变更。')
            price = PriceSnapshot.model_validate(call['price_snapshot'])
            if call['policy_snapshot']['tools']:
                if tool_cost_micro_usd is None and state.get('container_id'):
                    tool_cost_micro_usd = call['billing_tool_micro_usd']
                if tool_cost_micro_usd is not None:
                    call['billing_tool_estimate_micro_usd'] = tool_cost_micro_usd
            measured = estimate_usage(price, usage, tools=call['policy_snapshot']['tools'],
                                      tool_cost_micro_usd=tool_cost_micro_usd)
            if model != call['model']:
                measured.update(estimated_cost_micro_usd=None, usage_status='pending', reason_code='model_mismatch')
            settled = status in TERMINAL and measured['usage_status'] == 'estimated'
            if not settled:
                measured['usage_status'] = 'pending'
            # Evidence cannot erase a larger previously observed partial estimate.
            amount = measured['estimated_cost_micro_usd']
            if not settled and call['estimated_cost_micro_usd'] is not None:
                amount = max(call['estimated_cost_micro_usd'], amount or 0)
            now = datetime.now(timezone.utc)
            self.store.insert_event(db, dict(id=str(uuid4()), call_id=call_id, event_key=event_key,
                event_digest=digest, event_type='observation', provider_usage=measured['provider_usage'],
                price_snapshot=call['price_snapshot'], estimated_cost_micro_usd=measured['estimated_cost_micro_usd'],
                usage_status=measured['usage_status'], reason_code=measured['reason_code'], created_at=now))
            if terminal_saved and call['usage_status'] == 'estimated' and call.get('reconciliation_revision'):
                # Preserve the established original estimate contract. Later evidence
                # is audited separately without rewriting a completed estimate.
                return call
            original_status = call['status']
            if status in TERMINAL:
                tokens = reliable_token_estimate(price, measured, tool_cost_micro_usd)
                if tokens is not None:
                    pending = measured['reason_code'] in ('usage_missing', 'price_unsupported')
                    current = call.get('billing_token_estimate_micro_usd')
                    state = dict(call.get('provider_state') or {})
                    if pending and (current is None or state.get('billing_token_pending')):
                        call['billing_token_estimate_micro_usd'] = max(current or 0, tokens)
                        state['billing_token_pending'] = True
                    elif not pending:
                        call['billing_token_estimate_micro_usd'] = tokens
                        state.pop('billing_token_pending', None)
                    call['provider_state'] = state
            call.update(status=('completed' if status in ('completed', 'incomplete') else 'failed')
                if status in TERMINAL else 'submitted', provider_status=status,
                provider_request_id=request_id or call['provider_request_id'], provider_response_id=response_id,
                estimated_cost_micro_usd=amount, usage_status=measured['usage_status'], error_code=None, updated_at=now)
            if call.get('provider_state'):
                call['provider_state'] = {**call['provider_state'], 'phase': 'response_ready'}
            if call.get('reconciliation_revision'):
                call['status'] = original_status
            self.store.update_call(db, call)
            if status in TERMINAL:
                refresh_settlement(db, call)
            if call.get('reconciliation_revision'):
                from app.domain.model_usage.accounting import accounting_projection, reconciliation_status
                if reconciliation_status(call) == 'reconciled':
                    return call
                row = db.execute('SELECT * FROM budget_reservations WHERE call_id=%s LIMIT 1', (call_id,)).fetchone()
                if row is None:
                    return call
                accounted, _ = accounting_projection(call, row)
                db.execute('''UPDATE budget_reservations SET accounted_micro_usd=%s,status='held',updated_at=%s
                    WHERE call_id=%s''', (accounted, now, call_id))
                return call
            db.execute('''UPDATE budget_reservations SET accounted_micro_usd=%s,status=%s,updated_at=%s
                WHERE call_id=%s''', (amount or 0, 'settled' if settled else 'held', now, call_id))
            return call

    def release_unsubmitted(self, call_id, *, event_key, reason_code):
        if not _key(event_key) or not _key(reason_code):
            raise _error('model_usage_input_invalid', '撤销模型调用的参数无效。', 422)
        with self.store.connection(write=True) as db:
            call = self.store.require_call(db, call_id)
            return _release_reserved(db, call, event_key, reason_code)

    def project_usage(self, project_id, *, page=1, page_size=10):
        return self._usage(project_id, None, page, page_size)

    def task_usage(self, task_id, *, page=1, page_size=10):
        return self._usage(None, task_id, page, page_size)

    def _usage(self, project_id, task_id, page, page_size):
        from app.domain.model_usage.accounting import accounting_projection, public_reconciliation
        if (type(page) is not int or not 1 <= page <= 1_000_000
                or type(page_size) is not int or not 1 <= page_size <= 50):
            raise _error('model_usage_input_invalid', '模型用量分页参数无效。', 422)
        with self.store.connection() as db:
            if task_id:
                task = self.store.require_task(db, task_id)
                project_id = task['project_id']
            else:
                self.store.require_project(db, project_id)
            column, key = ('task_id', task_id) if task_id else ('project_id', project_id)
            where = ' WHERE c.user_id=%s AND c.' + column + '=%s'
            params = (self.store.user_id, key)
            # Old calls carry one copy of the same hold per budget scope. Count it once.
            all_calls = db.execute('''SELECT c.*, r.reserved_micro_usd, r.accounted_micro_usd,
                r.status AS reservation_status FROM model_calls c LEFT JOIN LATERAL (
                    SELECT reserved_micro_usd,accounted_micro_usd,status FROM budget_reservations
                    WHERE call_id=c.id ORDER BY budget_id LIMIT 1
                ) r ON true''' + where, params).fetchall()
            estimated = accounted = reserved = 0
            summary = dict(actual_micro_usd=0, reconciled_count=0, partial_count=0, pending_count=0)
            for call in all_calls:
                estimated += call['estimated_cost_micro_usd'] or 0
                reservation = {**call, 'status': call['reservation_status']} if call['reservation_status'] else None
                used, held = accounting_projection(call, reservation)
                accounted += used
                reserved += held
                public = public_reconciliation(call)
                summary['actual_micro_usd'] += public['actual_micro_usd'] or 0
                if public['status'] in ('reconciled', 'partial', 'pending'):
                    summary[public['status'] + '_count'] += 1
            rows = db.execute('''SELECT c.*,t.task_type,t.workflow_version,
                (SELECT MAX(e.created_at) FROM usage_events e WHERE e.call_id=c.id AND e.event_type='reconciliation') AS reconciled_at
                FROM model_calls c JOIN tasks t ON t.id=c.task_id''' + where
                + ' ORDER BY c.created_at DESC,c.id LIMIT %s OFFSET %s',
                params + (page_size, (page - 1) * page_size)).fetchall()
            public_fields = ('id', 'task_type', 'model', 'status', 'provider_status', 'usage_status',
                             'estimated_cost_micro_usd', 'created_at', 'updated_at')
            items = [{**{field: row[field] for field in public_fields},
                'provider_provenance': public_writing_provider_provenance(row),
                'reconciliation': public_reconciliation(dict(row), row['reconciled_at'])} for row in rows]
            return dict(currency='USD', period='cumulative', estimated_micro_usd=estimated,
                reserved_micro_usd=reserved, accounted_micro_usd=accounted, reconciliation=summary,
                pending_count=sum(call['usage_status'] == 'pending' and call['status'] != 'released' for call in all_calls),
                items=items, total=len(all_calls), page=page, page_size=page_size)
