"""Run the existing Linux PDF sandbox for the Windows development API."""
import json
import subprocess

from app.core.exceptions import StorageError
from app.core.paths import development_worker_project

# Only the supervisor reads stdin. The PDF parser still starts through
# parse_pdf_isolated and receives bytes only after its sandbox signals READY.
_READ = """import json, sys
sys.path.insert(0, '/app')
from app.core.exceptions import StorageError
from app.domain.manuscript_writing.draft_feedback import read_feedback
try:
    print(json.dumps(read_feedback('feedback.pdf', sys.stdin.buffer.read())))
except StorageError as error:
    print(json.dumps({'code': error.code, 'status': error.status}))
"""


def read_development_pdf_feedback(content: bytes) -> str:
    # Never follow a remote Docker context or attach the live Worker's data and secrets.
    command = [
        'docker', '--host=npipe:////./pipe/dockerDesktopLinuxEngine', 'run', '--pull=never',
        '--rm', '-i', '--network=none', '--read-only', '--log-driver=none', '--user=10001',
        '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=24',
        '--memory=768m', '--cpus=1', '--entrypoint=python',
        development_worker_project() + '-worker:local', '-I', '-B', '-c', _READ,
    ]
    try:
        reply = subprocess.run(command, input=content, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                               timeout=75, check=True, creationflags=subprocess.CREATE_NO_WINDOW)
    except subprocess.TimeoutExpired:
        raise StorageError('parse_timeout', 'PDF 解析超时。') from None
    except (OSError, subprocess.CalledProcessError):
        raise StorageError('parse_environment_unavailable', '本机 PDF 受限解析环境不可用。') from None
    try:
        result = json.loads(reply.stdout)
    except ValueError:
        raise StorageError('parse_output_invalid', 'PDF 意见解析输出无效。') from None
    if isinstance(result, str):
        return result
    if isinstance(result, dict) and isinstance(result.get('code'), str) and result.get('status') in (422, 503):
        raise StorageError(result['code'], 'PDF 意见解析失败。', result['status'])
    raise StorageError('parse_output_invalid', 'PDF 意见解析输出无效。')
