"""The Windows API uses a local, disposable Linux supervisor only for development PDF feedback."""
import json
from types import SimpleNamespace
import subprocess

import pytest

from app.adapters import development_pdf_feedback as dev
from app.core.exceptions import StorageError
from app.domain.manuscript_writing import draft_feedback
from tests.helpers.pdf_samples import TEXT, pdf_bytes


@pytest.fixture(autouse=True)
def postgres_schema(monkeypatch):
    monkeypatch.setattr(draft_feedback, 'sys', SimpleNamespace(platform='win32'))
    monkeypatch.setattr(subprocess, 'CREATE_NO_WINDOW', 0, raising=False)
    monkeypatch.setattr(draft_feedback, 'local_config', lambda: {'PAPERASSIST_ENV': 'development'})


def test_pdf_input_is_passed_only_on_stdin_to_disposable_local_worker(monkeypatch):
    data = pdf_bytes([TEXT])
    def run(command, **options):
        assert command[:3] == ['docker', '--host=npipe:////./pipe/dockerDesktopLinuxEngine', 'run']
        assert {'--pull=never', '--network=none', '--rm', '--read-only', '--log-driver=none',
                '--cap-drop=ALL', '--security-opt=no-new-privileges', '--memory=768m',
                dev.development_worker_project() + '-worker:local'} <= set(command)
        assert not any(token.startswith(('--mount', '--volume', '-v', '--env')) for token in command)
        assert 'private-name' not in str(command)
        assert options['input'] == data and options['timeout'] == 75
        return SimpleNamespace(stdout=json.dumps('评审意见').encode())

    monkeypatch.setattr(dev.subprocess, 'run', run)
    assert draft_feedback.read_feedback('private-name.pdf', data) == '评审意见'
    for raw, code in [(b'', 'empty_file'), (b'x' * (10485760 + 1), 'file_too_large')]:
        with pytest.raises(StorageError) as exc:
            draft_feedback.read_feedback('private-name.pdf', raw)
        assert exc.value.code == code


@pytest.mark.parametrize(('response', 'expected'), [
    (subprocess.TimeoutExpired('docker', 75), 'parse_timeout'),
    (FileNotFoundError(), 'parse_environment_unavailable'),
    (subprocess.CalledProcessError(125, 'docker'), 'parse_environment_unavailable'),
    (b'invalid', 'parse_output_invalid'),
    (b'{"code":"draft_feedback_incomplete","status":422}', 'draft_feedback_incomplete'),
    (b'{"code":"encrypted_document","status":503}', 'encrypted_document'),
    (json.dumps('a' * 10001).encode(), 'draft_feedback_too_long'),
])
def test_dev_failure_never_falls_back_to_an_in_process_reader(monkeypatch, response, expected):
    def run(*args, **kwargs):
        if isinstance(response, Exception):
            raise response
        return SimpleNamespace(stdout=response)

    monkeypatch.setattr(dev.subprocess, 'run', run)
    monkeypatch.setattr(draft_feedback, 'parse_pdf_isolated', lambda *_: pytest.fail('unexpected retry'))
    with pytest.raises(StorageError) as exc:
        draft_feedback.read_feedback('note.pdf', pdf_bytes([TEXT]))
    assert exc.value.code == expected


@pytest.mark.parametrize(('platform', 'environment'), [
    ('linux', 'development'), ('win32', 'production'), ('win32', 'test'),
])
def test_other_environments_keep_the_native_sandbox(monkeypatch, platform, environment):
    monkeypatch.setattr(draft_feedback, 'sys', SimpleNamespace(platform=platform))
    monkeypatch.setattr(draft_feedback, 'local_config', lambda: {'PAPERASSIST_ENV': environment})
    monkeypatch.setattr(dev, 'read_development_pdf_feedback', lambda *_: pytest.fail('dev container'))
    def native(*args):
        raise StorageError('parse_environment_unavailable', 'native sandbox')
    monkeypatch.setattr(draft_feedback, 'parse_pdf_isolated', native)
    with pytest.raises(StorageError, match='native sandbox'):
        draft_feedback.read_feedback('note.pdf', pdf_bytes([TEXT]))
