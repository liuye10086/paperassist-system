"""Real local execution of setup work before the broker / crash drills start."""
from pathlib import Path
import sys

import pytest


@pytest.fixture
def offline_worker(request):
    # A test host without the Linux sandbox must use the locked Worker image.
    # Neither the real broker nor the dispatcher is started by these calls.
    if sys.platform == 'linux':
        return None
    stack = request.getfixturevalue('isolated_worker_stack')
    from tests.queue.test_real_worker import worker_stack
    helper = Path(__file__).resolve().parents[1] / 'helpers' / 'legacy_plot.py'

    def run(code, *args, artifact_transport=False):
        mounted = Path(__file__).with_name('batch08_artifact_bootstrap.py') if artifact_transport else helper
        worker_stack.compose(stack, [
            'run', '--rm', '--no-deps', '-T', '--entrypoint', 'python',
            '--volume', f'{mounted}:/app/{mounted.name}:ro', 'worker', '-c',
            'import sys; from app.workers.config import configure_execution_environment, load_secrets; '
            'configure_execution_environment(); load_secrets(); ' + code, *args,
        ], timeout=120)
    return run


@pytest.fixture
def offline_statistics(offline_worker, monkeypatch):
    if offline_worker is None:
        return None
    from tests.api import test_boxplot

    def seed(client, url):
        offline_worker('from legacy_plot import seed_legacy_plot; seed_legacy_plot(sys.argv[1])', url)

    # Only the setup helper runs here. Cloud retrieval, HTTP acceptance and
    # worker crash handling remain on the measured paths.
    monkeypatch.setattr(test_boxplot, 'seed_legacy', seed)

    def consume(client, task_id):
        path = '/api/v1/tasks/' + task_id
        task = client.get(path).json()
        assert task['status'] == 'queued' and task['task_type'] in {
            'statistics_compute', 'analysis_plan', 'figure_projection',
        }, task
        offline_worker('from app.domain.tasks.execution import run_task; '
                       'run_task(sys.argv[1], int(sys.argv[2]))', task_id, str(task['revision']))
        return client.get(path).json()
    return consume


@pytest.fixture
def offline_word(offline_worker):
    if offline_worker is None:
        from app.domain.tasks.execution import run_word_task
        return run_word_task

    def consume(task_id, revision):
        offline_worker('from app.domain.tasks.execution import run_word_task; '
                       'run_word_task(sys.argv[1], int(sys.argv[2]))', task_id, str(revision))
    return consume
