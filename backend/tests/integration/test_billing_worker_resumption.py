"""A recovered worker with a saved receipt finishes one billable business task."""

from app.adapters.task_execution_store import TaskExecutionStore
from app.adapters.task_store import TaskStore
from app.db.database import database_connection
from tests.integration.test_billing_usage import _balance, _call, _set_paid, _usage
from tests.integration.test_model_usage import context  # noqa: F401


def test_lease_loss_after_valid_receipt_waits_for_task_success_before_charging(context):
    service, _, project, task_id = context
    _set_paid(project, 300)
    receipt = _call(context, 'boxplot:v1', cost=400)
    repository = TaskExecutionStore(config=service.store.config)
    with database_connection(write=True) as db:
        task = service.store.require_task(db, task_id)
        TaskStore.start_attempt(db, task)
        db.execute(
            """UPDATE task_attempts SET lease_owner='lost-worker',
            lease_expires_at=clock_timestamp()-interval '1 second' WHERE task_id=%s""",
            (task_id,),
        )
    assert repository.recover_expired() == 1
    with database_connection() as db:
        saved = service.store.require_task(db, task_id)
        assert saved['status'] == 'queued'
        assert not db.execute("SELECT 1 FROM billing_usage_events WHERE task_id=%s", (task_id,)).fetchone()
        assert db.execute("SELECT active FROM billing_tasks WHERE task_id=%s", (task_id,)).fetchone()[
            'active'
        ]
    lease = repository.claim(task_id, saved['revision'], task_type='boxplot')
    assert lease.attempt_no == 2
    with database_connection(write=True) as db:
        task = repository.require_lease(db, lease)
        repository._finish(db, task, 'succeeded', None)
    assert _balance(project) == 0
    totals, rows = _usage(project)
    assert totals['call_count'] == 1
    assert totals['charged_micro_usd'] == 300
    assert totals['platform_micro_usd'] == 100
    assert rows[receipt['id']]['reason'] == 'overrun'
    with database_connection() as db:
        assert (
            len(db.execute("SELECT * FROM billing_usage_events WHERE task_id=%s", (task_id,)).fetchall()) == 1
        )
