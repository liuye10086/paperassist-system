"""Exercise task selection and recovery against the isolated test schema."""
import builtins
from inspect import signature
from typing import get_args

from app.adapters.task_execution_store import SUPPORTED_TASK_TYPES
from app.domain.bio_insights.task_contracts import INSIGHT_TASKS
from app.domain.tasks import registry
from app.domain.tasks.contracts import TaskType
from app.domain.tasks.execution import _run_task_in_slot
from app.domain.tasks.resume import TaskResumeService
from tests.api.test_admin_operations import accounts, admin, parse_task_wait  # noqa: F401


def track_imports(monkeypatch):
    original = builtins.__import__
    import_module = registry.import_module
    imported = set()

    def observe(name, *args, **kwargs):
        imported.add(name)
        return original(name, *args, **kwargs)

    def resolve(name):
        imported.add(name)
        return import_module(name)

    monkeypatch.setattr(builtins, '__import__', observe)
    monkeypatch.setattr(registry, 'import_module', resolve)
    return imported


def test_stale_message_does_not_load_workflows(postgres_schema, monkeypatch):
    imported = track_imports(monkeypatch)
    assert _run_task_in_slot('missing', 1, config=postgres_schema) is None
    assert 'app.domain.literature.execution' not in imported
    assert 'app.domain.statistics_execution.execution' not in imported


def test_resuming_parse_does_not_load_unrelated_recovery_handlers(admin, accounts, monkeypatch):
    owner = accounts[0]['id']
    task = parse_task_wait(admin, owner)
    service = TaskResumeService(owner)
    request = dict(operation='retry', wait_id=None, expected_task_revision=task['revision'],
                   input_version=task['input_version'])
    imported = track_imports(monkeypatch)
    accepted = service.resume(task['id'], request, idempotency_key='parse-one')
    assert accepted['status'] == 'queued'
    assert 'app.domain.tasks.file_parse_retry' in imported
    assert 'app.domain.journals.adaptation_service' not in imported
    assert 'app.domain.review_rounds.document_exports' not in imported


def test_handlers_cover_all_executable_types_and_only_generic_retries():
    supported = set(get_args(TaskType)) - {'pdf_export'}
    assert set(registry.TASK_HANDLERS) == set(SUPPORTED_TASK_TYPES) == supported
    for kind, handlers in registry.TASK_HANDLERS.items():
        executor = handlers.executor()
        assert callable(executor), kind
        options = {'task_type': kind} if kind in INSIGHT_TASKS else {}
        signature(executor).bind('task-id', 1, config=None, directory=None, **options)
        if kind in ('layout_docx', 'bio_cloud_run'):
            assert handlers.retry() is None
        else:
            retry = handlers.retry()
            assert callable(retry), kind
            signature(retry).bind(None, None, {}, 1)
            if kind in ('manuscript_draft', 'manuscript_docx'):
                signature(retry).bind(None, None, {}, 1, assets=None)
