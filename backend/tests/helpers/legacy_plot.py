"""Rebuild a historical boxplot job from a real, saved statistics result."""


def seed_legacy_plot(url, *, status='running', response_id='resp_test', created_at=None):
    from app.adapters.storage import get_project_store
    from app.core.config import get_excel_settings
    from app.domain.boxplot import RENDERER
    from app.domain.boxplot_material import build_material
    parts = url.split('/')
    project_id, file_id, run_id = parts[4], parts[6], parts[8]
    store = get_project_store()
    result = store.analysis_result_by_id(project_id, file_id, run_id)
    record = store.file(project_id, file_id)
    from app.domain.fixed_statistics_runtime import numeric_execution_scope
    from app.domain.statistics_execution.verification import verification_scope
    # Reconstruct persisted historical projection material in the real bounded
    # numeric runtime; ordinary HTTP reads must never enter this scope.
    with numeric_execution_scope(timeout_seconds=60), verification_scope():
        payload, expected = build_material(result, record, store.original(record), get_excel_settings())
    job, _ = store.begin_figure_job(result, RENDERER, payload, expected, 'test-model', True)
    changes = dict(status=status, response_id=response_id, container_id='cntr_test',
                   message_code='task_' + status, message_params={})
    if created_at:
        changes['created_at'] = created_at
    return store.update_figure_job(job['id'], **changes)
