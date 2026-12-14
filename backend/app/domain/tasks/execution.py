"""Unified worker entry point and fenced local Word execution."""
import logging
from threading import Event, Thread

from docx.image.exceptions import UnrecognizedImageError, UnexpectedEndOfFileError

from app.adapters.report_docx import build_report
from app.adapters.task_execution_store import TaskExecutionStore, LeaseLost
from app.core.exceptions import StorageError
from app.domain.regression.common import NumericError
from app.domain.tasks.numeric_failure import fail_numeric_task


from app.domain.storage_governance import export_candidates as candidates
logger = logging.getLogger(__name__)
SAFE_ERRORS = frozenset({'task_source_conflict', 'task_owner_unavailable', 'file_missing', 'file_changed',
    'figure_missing', 'figure_changed', 'report_missing', 'report_changed', 'storage_unavailable',
    'report_render_failed', 'task_execution_failed', 'source_conflict', 'dataset_missing', 'dataset_changed'})


def run_word_task(task_id, task_revision, *, config=None, directory=None, engine=None, staging_directory=None):
    repository = TaskExecutionStore(config=config, directory=directory)
    from app.domain.statistics_reader_reports.legacy_exports import dispatch
    handled, result = dispatch(task_id, task_revision, repository, engine=engine, staging_directory=staging_directory)
    if handled:return result
    lease = repository.claim(task_id, task_revision, task_type='word_report')
    if lease is None:
        return None
    stop = Event()
    def keep_alive():
        while not stop.wait(10):
            try:
                if not repository.heartbeat(lease):
                    return
            except StorageError:
                # A failed heartbeat cannot grant ownership; finalization rechecks expiry.
                logger.warning('task heartbeat unavailable task_id=%s attempt=%s', task_id, lease.attempt_no)
    thread = Thread(target=keep_alive, name='word-task-heartbeat', daemon=True)
    thread.start()
    staged = None
    try:
        from app.domain.fixed_statistics_runtime import numeric_execution_scope
        from app.domain.statistics_execution.verification import verification_scope
        with numeric_execution_scope(timeout_seconds=60), verification_scope():
            snapshot, report, png = repository.load(lease)
            from app.domain.artifact_contracts import saved_report_version
            with repository.connection() as cache_db:
                cached = repository.reports.cached(cache_db,snapshot['explanation']['id'],saved_report_version(snapshot['explanation']))
            if cached:
                report,content = cached,repository.reports.content(cached)
            elif restored := repository.restore_report(lease,snapshot):
                report,content,staged = restored
            else:
                try:
                    content = build_report(snapshot, report, png)
                except NumericError:
                    raise
                except (ValueError, UnrecognizedImageError, UnexpectedEndOfFileError) as exc:
                    raise StorageError('report_render_failed', '无法生成 Word 报告，请检查已保存的图片和文字内容后重试。', 422) from exc
                staged = repository.stage(lease, content, snapshot, report)
            return repository.complete(lease, snapshot, report, staged, content)
    except LeaseLost:
        return None
    except NumericError as exc:
        return fail_numeric_task(repository, lease, exc)
    except Exception as exc:
        code = exc.code if isinstance(exc, StorageError) and exc.code in SAFE_ERRORS | candidates.STORAGE_ERRORS else (
            'storage_unavailable' if isinstance(exc, OSError) else 'task_execution_failed')
        logger.warning('task execution failed task_id=%s attempt=%s code=%s', task_id, lease.attempt_no, code)
        try:
            return repository.fail(lease, code)
        except LeaseLost:
            return None
    finally:
        stop.set()
        thread.join(timeout=1)
        # Durable export candidates are retained across uncertain commits.


def run_explanation_task(task_id, task_revision, **kwargs):
    from app.domain.tasks.explanation_execution import run_explanation_task as execute
    return execute(task_id, task_revision, **kwargs)


def run_boxplot_task(task_id, task_revision, **kwargs):
    from app.domain.tasks.boxplot_execution import run_boxplot_task as execute
    return execute(task_id, task_revision, **kwargs)


def run_task(task_id, task_revision, *, config=None, directory=None):
    if not isinstance(task_id, str) or type(task_revision) is not int:
        return None
    from app.domain.tasks.serial_execution import execution_lock_path, file_lock
    # Keep this until the executor and all of its cleanup have returned. A
    # cancellation/expired lease revokes publication, not an in-flight process.
    with file_lock(execution_lock_path(directory)):
        return _run_task_in_slot(task_id, task_revision, config=config, directory=directory)


def _run_task_in_slot(task_id, task_revision, *, config=None, directory=None):
    from app.domain.bio_insights.task_contracts import INSIGHT_TASKS
    from app.domain.tasks.registry import TASK_HANDLERS

    if not isinstance(task_id, str) or type(task_revision) is not int:
        return None
    repository = TaskExecutionStore(config=config, directory=directory)
    with repository.connection() as db:
        task = db.execute('SELECT task_type FROM tasks WHERE id=%s AND revision=%s',
                          (task_id, task_revision)).fetchone()
    if not task or task['task_type'] not in TASK_HANDLERS:
        return None
    kind = task['task_type']
    execute = TASK_HANDLERS[kind].executor()
    options = {'task_type': kind} if kind in INSIGHT_TASKS else {}
    return execute(task_id, task_revision, config=config, directory=directory, **options)
