"""Bound each complete worker source check, never rendering or failure writes."""
from contextlib import contextmanager
from contextvars import ContextVar

from app.core.exceptions import StorageError
from app.domain.regression.common import NumericError

_WORKER=ContextVar('statistics_legacy_report_verification',default=False)


@contextmanager
def worker_verification():
    token=_WORKER.set(True)
    try:yield
    finally:_WORKER.reset(token)


def numeric_failure(error):
    """Retain the true numeric cause even if an outer DB rollback wraps it."""
    from app.domain.fixed_statistics_runtime import numeric_cause
    numeric = numeric_cause(error)
    if numeric is None:return None
    failure=StorageError(numeric.code,numeric.message,422)
    failure.execution_receipt=getattr(numeric,'execution_receipt',None)
    return failure


def validate_sources(check):
    # Read-side source/retry checks retain their existing receipt validation;
    # only the real worker performs bounded independent numerical verification.
    if not _WORKER.get():return check()
    from app.domain.statistics_execution.verification import local_numeric_node
    try:
        return local_numeric_node(check)()
    except NumericError as error:
        # StorageError survives enclosing storage connection context managers;
        # the numeric ContextVar/timer have already been restored at this point.
        raise numeric_failure(error) from error
