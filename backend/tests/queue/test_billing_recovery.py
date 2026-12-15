"""Opt-in, real RabbitMQ and prefork Worker. Only the upstream SDK transport is synthetic."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import time
from urllib.parse import urlsplit

import pytest

from app.adapters.task_execution_store import LEASE_SECONDS
from app.db.database import database_connection
from tests.api.test_analysis import client  # noqa: F401
from tests.api.test_boxplot import cloud  # noqa: F401
from tests.domain.test_explanation_policy import execution_policy
from tests.integration.test_billing_usage import _balance, _set_paid, _usage
from tests.integration.test_explanations import ready
from tests.queue.external_confirmation import confirm

pytestmark = pytest.mark.skipif(
    os.environ.get("PAPERASSIST_RUN_BILLING_QUEUE") != "1" or sys.platform != "linux",
    reason="Run through tests/helpers/run_billing_queue.ps1 with an isolated broker and database.",
)


@contextmanager
def _process(*args):
    # Child processes inherit this test's temporary schema and asset directory only.
    env = os.environ.copy()
    env.pop("PAPERASSIST_TEST_MIGRATION_DATABASE_URL", None)
    with subprocess.Popen(
        [sys.executable, *args], env=env, start_new_session=True,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL,
    ) as process:
        try:
            yield process
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=12)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait(timeout=5)


def _wait_for(label, processes, check, timeout):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        for process in processes:
            assert process.poll() is None, (label, "subprocess exited", process.returncode)
        if check():
            return
        time.sleep(0.5)
    pytest.fail(f"Timed out waiting for {label}.")


def _published(task_id, revision):
    with database_connection() as db:
        row = db.execute("""SELECT published_at FROM task_outbox WHERE task_id=%s
            AND task_revision=%s AND event_type='task_ready'""", (task_id, revision)).fetchone()
        assert row is not None
        return row["published_at"] is not None


def _succeeded(task_id):
    with database_connection() as db:
        row = db.execute("SELECT status,error_code FROM tasks WHERE id=%s", (task_id,)).fetchone()
    assert row["status"] in ("queued", "running", "succeeded"), (row["status"], row["error_code"])
    return row["status"] == "succeeded"


def _assert_settled(task_id, call_id, project):
    with database_connection() as db:
        calls = db.execute("SELECT id FROM model_calls WHERE task_id=%s", (task_id,)).fetchall()
        assert [row["id"] for row in calls] == [call_id]
        slot = db.execute("""SELECT active,paid,opening_balance_micro_usd FROM billing_tasks
            WHERE task_id=%s AND project_id=%s""", (task_id, project)).fetchone()
        assert slot["paid"] and not slot["active"] and slot["opening_balance_micro_usd"] == 1
        events = db.execute("""SELECT revision,cost_micro_usd,charged_micro_usd,delta_micro_usd,reason
            FROM billing_usage_events WHERE task_id=%s ORDER BY revision""", (task_id,)).fetchall()
        assert [dict(row) for row in events] == [dict(
            revision=1, cost_micro_usd=50, charged_micro_usd=1, delta_micro_usd=1, reason="overrun",
        )]
        assert not db.execute("SELECT 1 FROM budget_reservations WHERE call_id=%s", (call_id,)).fetchone()
    totals, details = _usage(project)
    assert list(details) == [call_id]
    assert (totals["call_count"], totals["cost_micro_usd"], totals["charged_micro_usd"],
            totals["platform_micro_usd"], _balance(project)) == (1, 50, 1, 49, 0)


def test_receipt_crash_recovers_once_and_bills_the_original_task(
        client, cloud, postgres_schema, tmp_path, monkeypatch):
    assert os.environ.get("PAPERASSIST_QUEUE_TEST_ALLOWED") == "1"
    assert re.fullmatch(r"paperassist\.test\.[a-f0-9]{32}", os.environ["PAPERASSIST_TASK_QUEUE"])
    broker_host = urlsplit(os.environ["PAPERASSIST_BROKER_URL"]).hostname
    assert broker_host == "127.0.0.1"
    assert postgres_schema.environment == "test" and postgres_schema.url.host == "127.0.0.1"
    assert re.fullmatch(r"pa_test_[a-f0-9]{32}", postgres_schema.schema)
    assert set(os.listdir("/sys/class/net")) == {"lo"}
    assert not Path(".env").exists()
    assert LEASE_SECONDS == 60
    policy = execution_policy()
    policy["policy"]["max_output_tokens"] = 10_000
    policy.update(input_token_allowance=100_000, task_limit_micro_usd=1_000_000)
    policy_file = tmp_path / "queue-policy.json"
    policy_file.write_text(json.dumps(policy), encoding="utf-8")
    monkeypatch.setenv("PAPERASSIST_EXPLANATION_POLICY_FILE", str(policy_file))

    # The setup helpers use a synthetic workbook and a saved fixture chart. Submit
    # the measured request directly so no in-process helper consumes its outbox.
    base, _, _, figure, url = ready(client)
    project = base.split("/")[4]
    _set_paid(project, 1)
    body = dict(expected_revision=figure["setup_revision"], figure_id=figure["id"],
                external_processing=confirm(client, url))
    headers = {"Idempotency-Key": "queue-receipt"}
    response = client.post(url, json=body, headers=headers)
    assert response.status_code == 202
    task = response.json()["task"]
    assert (task["task_type"], task["status"]) == ("explanation", "queued")
    task_id, revision = task["id"], task["revision"]
    assert not _published(task_id, revision)
    assert _balance(project) == 1 and _usage(project)[0]["call_count"] == 0
    marker = Path("/data") / (".crash-" + task_id)
    methods = Path("/data") / (".calls-" + task_id)
    assert not marker.exists() and not methods.exists()

    with _process("-m", "app.workers", "dispatch") as dispatcher:
        _wait_for("broker confirmation", [dispatcher], lambda: _published(task_id, revision), 45)
        with _process("tests/queue/explanation_bootstrap.py", "worker") as worker:
            services = [dispatcher, worker]
            _wait_for("receipt crash", services, marker.exists, 60)
            assert marker.read_text(encoding="ascii") == "receipt"
            assert methods.read_text(encoding="ascii").splitlines() == ["POST"]
            with database_connection() as db:
                calls = db.execute("""SELECT id,provider_response_id FROM model_calls
                    WHERE task_id=%s AND project_id=%s""", (task_id, project)).fetchall()
                assert len(calls) == 1 and calls[0]["provider_response_id"]
                call_id = calls[0]["id"]
                active = db.execute("""SELECT 1 FROM task_attempts WHERE task_id=%s AND attempt_no=1
                    AND status='running' AND lease_expires_at>clock_timestamp()""", (task_id,)).fetchone()
                assert active
                assert not db.execute("SELECT 1 FROM billing_usage_events WHERE task_id=%s", (task_id,)).fetchone()
            assert _balance(project) == 1
            _wait_for("lease expiry and receipt recovery", services,
                      lambda: _succeeded(task_id), LEASE_SECONDS + 65)
            state = client.get("/api/v1/tasks/" + task_id).json()
            assert (state["status"], state["current_attempt"]) == ("succeeded", 2)
            with database_connection() as db:
                attempts = db.execute("""SELECT attempt_no,status,error_code FROM task_attempts
                    WHERE task_id=%s ORDER BY attempt_no""", (task_id,)).fetchall()
                assert [(r["attempt_no"], r["status"], r["error_code"]) for r in attempts] == [
                    (1, "failed", "task_worker_interrupted"), (2, "succeeded", None)]
                assert db.execute("""SELECT count(*) AS n FROM task_outbox
                    WHERE task_id=%s AND event_type='task_ready' AND published_at IS NOT NULL""",
                                  (task_id,)).fetchone()["n"] >= 2
            observed = methods.read_text(encoding="ascii").splitlines()
            assert observed[0] == "POST" and len(observed) >= 2 and set(observed[1:]) == {"GET"}
            saved = client.get(url).json()["explanation"]
            assert saved["provenance"]["model_call_id"] == call_id
            _assert_settled(task_id, call_id, project)
            replay = client.post(url, json=body, headers=headers)
            assert replay.status_code == 200
            assert replay.json()["task"]["id"] == task_id
            assert replay.json()["explanation"]["id"] == saved["id"]
            assert methods.read_text(encoding="ascii").splitlines() == observed
            _assert_settled(task_id, call_id, project)
