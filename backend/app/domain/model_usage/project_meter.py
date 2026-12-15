"""One project admission for an entire task. All operations share the caller's transaction."""
from app.auth.project_access import assignment_for_owner
from app.core.exceptions import StorageError
from app.domain.model_usage.billing import call_price, cost_projection
from app.domain.model_usage.contracts import ModelPolicy
from app.domain.model_usage.observation import SUPPORTED_TASKS
from app.domain.model_usage.pricing import reserve_micro_usd


# The monetary guard is independent of the customer's last available credit.
# Even a provider returning no usable cost evidence cannot allow unbounded requests.
MAX_TASK_MICRO_USD = 25_000_000
MAX_TASK_CALLS = 64
FINISHED = ('succeeded', 'failed', 'cancelled')


def _project(db, task):
    project = db.execute("""SELECT * FROM billing_projects
        WHERE project_id=%s AND user_id=%s FOR UPDATE""", (task['project_id'], task['user_id'])).fetchone()
    if not project:
        raise StorageError('billing_project_missing', '项目额度记录缺失，请联系管理员。', 409)
    return project


def _cumulative_grants(db, project):
    """Protect every new top-up, even when a negative admin correction offsets it in the net grant."""
    if project['kind'] != 'paid':
        return 0
    reductions = db.execute("""SELECT coalesce(sum(delta_micro_usd),0) AS amount
        FROM billing_ledger WHERE project_id=%s AND delta_micro_usd<0""",
        (project['project_id'],)).fetchone()['amount']
    return project['granted_micro_usd'] - int(reductions)


def _cached(db, task):
    """These two legacy workers also support a local cache hit after enqueue."""
    snap = task['input_snapshot']
    if task['task_type'] == 'boxplot' and snap.get('result') and snap.get('versions'):
        return db.execute("""SELECT 1 FROM figures WHERE analysis_run_id=%s AND renderer_version=%s
                             AND figure_config_version_id IS NULL""",
                          (snap['result']['id'], snap['versions']['figure'])).fetchone()
    if task['task_type'] == 'explanation' and snap.get('figure') and snap.get('versions'):
        return db.execute("SELECT 1 FROM explanations WHERE figure_id=%s AND engine_version=%s",
                          (snap['figure']['id'], snap['versions']['explanation'])).fetchone()
    return False


def enqueue_task(db, task):
    if task['task_type'] in SUPPORTED_TASKS and not _cached(db, task):
        admit_task(db, task, enqueuing=True)


def project_busy(db, task):
    """Check again for each row of a recovery batch, including earlier admissions in this transaction."""
    return db.execute("""SELECT 1 FROM billing_tasks
            WHERE project_id=%s AND task_id<>%s AND paid AND active""",
            (task['project_id'], task['id'])).fetchone() is not None


def admit_task(db, task, *, enqueuing=False):
    """A lease change or another chapter retains the original actor and spending ceiling."""
    project = _project(db, task)
    admission = db.execute("SELECT * FROM billing_tasks WHERE task_id=%s", (task['id'],)).fetchone()
    paid = project['kind'] == 'paid'
    # A worker crash may happen before the first POST. The automatic retry is
    # still the original task and cannot switch its actor or claim a later grant.
    continuing = admission and (admission['active'] or task.get('_retry_reason') == 'worker_interrupted' or db.execute("""
        SELECT 1 FROM model_calls WHERE task_id=%s AND status NOT IN ('reserved','released') LIMIT 1""",
        (task['id'],)).fetchone())
    # A saved response may still be polled. Recheck every new reservation and
    # every POST under the same write fence as a manual rejection or admin freeze.
    if (project['frozen'] or project['admin_frozen']) and not (enqueuing and continuing):
        raise StorageError('billing_frozen', '此项目已冻结，请联系管理员。', 409)
    if admission and admission['active']:
        return admission['paid']
    if not continuing and paid and project['balance_micro_usd'] <= 0:
        raise StorageError('billing_empty', '本项目额度已用尽，追加额度后可继续生成。', 409)
    if paid and project_busy(db, task):
        raise StorageError('billing_busy', '该项目已有生成任务，请等待完成后再试。', 409)
    if continuing:
        db.execute("UPDATE billing_tasks SET active=true WHERE task_id=%s", (task['id'],))
    else:
        scope = assignment_for_owner(task['user_id'])
        actor = scope.analyst_id if scope else task['user_id']
        db.execute("""INSERT INTO billing_tasks
            (task_id,project_id,actor_id,paid,active,opening_balance_micro_usd,opening_granted_micro_usd)
            VALUES (%s,%s,%s,%s,true,%s,%s)
            ON CONFLICT (task_id) DO UPDATE SET active=true,actor_id=EXCLUDED.actor_id,
            opening_balance_micro_usd=EXCLUDED.opening_balance_micro_usd,
            opening_granted_micro_usd=EXCLUDED.opening_granted_micro_usd,created_at=EXCLUDED.created_at""",
            (task['id'], task['project_id'], actor, paid, project['balance_micro_usd'], _cumulative_grants(db, project)))
    return paid


def _guard_amount(call):
    cost, status = cost_projection(call)
    if status != 'pending':
        return cost
    # Unconfirmed work still counts towards the safety guard, never towards a cash debit.
    snapshot = call['policy_snapshot']
    fields = {key: value for key, value in snapshot.items() if key in ModelPolicy.model_fields}
    policy = ModelPolicy.model_validate(dict(fields, price=call['price_snapshot']))
    quote = reserve_micro_usd(policy, snapshot['input_token_allowance'], call['billing_tool_micro_usd'] or 0)
    return max(quote, cost, call['estimated_cost_micro_usd'] or 0)


def price_new_call(db, task, request):
    price, tool = call_price(db, request.policy)
    if admit_task(db, task):
        prior = db.execute("""SELECT usage_status,estimated_cost_micro_usd,provider_state,policy_snapshot,
                price_snapshot,billing_tool_micro_usd,billing_token_estimate_micro_usd,billing_tool_estimate_micro_usd,
                actual_token_micro_usd,actual_tool_micro_usd
            FROM model_calls WHERE task_id=%s AND status<>'released' LIMIT %s""",
            (task['id'], MAX_TASK_CALLS)).fetchall()
        current = reserve_micro_usd(request.policy.model_copy(update={'price': price}),
                                    request.input_token_allowance, tool or 0)
        if len(prior) >= MAX_TASK_CALLS or sum(map(_guard_amount, prior)) + current > MAX_TASK_MICRO_USD:
            raise StorageError('billing_task_limit', '单次任务超过安全上限，请缩小任务范围或联系管理员。', 409)
    return price.model_dump(), tool


def task_updated(db, task):
    if task['task_type'] not in SUPPORTED_TASKS or task['status'] in ('running', 'queued'):
        return
    # Waiting for manual intervention must not permanently block unrelated later work.
    db.execute('UPDATE billing_tasks SET active=false WHERE task_id=%s AND active', (task['id'],))
    if task['status'] in FINISHED:
        if task['status'] == 'failed' and task.get('error_code') == 'billing_frozen':
            from app.domain.model_usage.service import close_frozen_calls
            close_frozen_calls(db, task)
        _settle(db, task)


def refresh_settlement(db, call):
    """Late receipts use the same settlement calculation, under the same project lock."""
    task = db.execute('SELECT id,user_id,project_id,status FROM tasks WHERE id=%s', (call['task_id'],)).fetchone()
    if task['status'] in FINISHED:
        _settle(db, task)


def _exclusion(task, call, rejected):
    if task['status'] != 'succeeded' or call['previous_reason'] == 'failed':
        return 'failed'
    if call['provider_status'] != 'completed' or call['mismatched'] or call['id'] in rejected:
        return 'invalid'
    if ':repair:' in call['call_key']:
        return 'correction'
    return None


def _original_credit(opening, movements):
    """Track the part of each net debit that came from the opening balance."""
    available = opening
    spent = {}
    for row in movements:
        task_id, amount = row['task_id'], int(row['amount'])
        if amount > 0:
            original = min(available, amount)
            available -= original
            if task_id is not None:
                spent.setdefault(task_id, []).append((original, amount - original))
            continue
        # Undo that task's latest debit first, restoring its newer funds before
        # its original funds. A pre-admission debit has no tracked amount to restore.
        stack = spent.get(task_id)
        refund = -amount
        while stack and refund > 0:
            original, newer = stack.pop()
            restored = min(original, max(0, refund - newer))
            available += restored
            if refund < original + newer:
                stack.append((original - restored, max(0, newer - refund)))
            refund -= original + newer
    return available


def _spending_ceiling(db, project, admission, previous, needed):
    opening = admission['opening_balance_micro_usd']
    balance = project['balance_micro_usd']
    if previous >= opening or needed <= previous or balance <= 0:
        return previous
    new_grants = max(0, _cumulative_grants(db, project) - admission['opening_granted_micro_usd'])
    available = max(0, balance - new_grants)
    if new_grants and previous + available < min(opening, needed):
        # An intervening debit may already have consumed all or part of a
        # later grant. A subsequent refund can restore original funds. Replay
        # this project's window only when the simple lower bound is insufficient.
        # Group a settlement's call reallocations into one real movement. At a
        # timestamp tie, let debits consume refunds before considering them free.
        window = project['project_id'], admission['created_at']
        movements = db.execute("""SELECT * FROM (
                SELECT e.created_at,e.task_id,sum(e.delta_micro_usd) AS amount
                FROM model_calls c JOIN billing_usage_events e ON e.call_id=c.id
                WHERE c.project_id=%s AND e.created_at>=%s
                GROUP BY e.created_at,e.task_id HAVING sum(e.delta_micro_usd)<>0
                UNION ALL
                SELECT created_at,NULL,-delta_micro_usd FROM billing_ledger
                WHERE project_id=%s AND created_at>=%s AND delta_micro_usd<0
            ) movements ORDER BY created_at,amount>0,task_id NULLS FIRST""", window + window)
        available = min(balance, max(available, _original_credit(opening, movements)))
    return min(opening, previous + available)


def _settle(db, task):
    """Revalue in submission order so corrected component costs can only move the net debit once."""
    project = _project(db, task)
    admitted = db.execute('SELECT * FROM billing_tasks WHERE task_id=%s', (task['id'],)).fetchone()
    if not admitted:
        return  # Pre-migration and cache-only work is never charged retroactively.
    calls = db.execute("""SELECT c.*,e.revision AS debit_revision,e.charged_micro_usd,
        e.cost_micro_usd AS previous_cost,e.cost_status AS previous_status,e.reason AS previous_reason,
        EXISTS(SELECT 1 FROM usage_events u WHERE u.call_id=c.id AND u.reason_code='model_mismatch') AS mismatched
        FROM model_calls c LEFT JOIN LATERAL (SELECT * FROM billing_usage_events e
            WHERE e.call_id=c.id ORDER BY e.revision DESC LIMIT 1) e ON TRUE
        WHERE c.task_id=%s AND c.project_id=%s AND c.user_id=%s AND c.status NOT IN ('reserved','released')
        ORDER BY c.created_at,c.id""", (task['id'], task['project_id'], task['user_id'])).fetchall()
    if not calls:
        return
    rejected = {row['call_id'] for row in db.execute("""SELECT state_json->'school_chapter_retry'->>'call_id'
        AS call_id FROM task_checkpoints WHERE task_id=%s AND state_json ? 'school_chapter_retry'""",
        (task['id'],))}
    previous = sum(call['charged_micro_usd'] or 0 for call in calls)
    valued = []
    needed = 0
    for call in calls:
        cost, state = cost_projection(call)
        reason = _exclusion(task, call, rejected) if admitted['paid'] else 'free'
        valued.append((call, cost, state, reason))
        if not reason:
            needed += cost
    remaining = _spending_ceiling(db, project, admitted, previous, needed)
    change = 0
    settled_at = None
    for call, cost, state, reason in valued:
        charged = 0 if reason else min(cost, remaining)
        remaining -= charged
        reason = reason or ('overrun' if charged < cost else 'pending' if state == 'pending' else 'billed')
        if (cost, charged, state, reason) == (call['previous_cost'], call['charged_micro_usd'],
                                             call['previous_status'], call['previous_reason']):
            continue
        delta = charged - (call['charged_micro_usd'] or 0)
        change += delta
        if settled_at is None:
            settled_at = db.execute('SELECT clock_timestamp() AS at').fetchone()['at']
        db.execute("""INSERT INTO billing_usage_events
            (call_id,revision,task_id,cost_micro_usd,charged_micro_usd,delta_micro_usd,cost_status,reason,created_at)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
            (call['id'], (call['debit_revision'] or 0) + 1, task['id'], cost, charged, delta, state, reason, settled_at))
    if change:
        db.execute("""UPDATE billing_projects SET balance_micro_usd=balance_micro_usd-%s
            WHERE project_id=%s""", (change, task['project_id']))
