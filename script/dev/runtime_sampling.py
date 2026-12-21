"""Run python script/dev/runtime_sampling.py start, status or stop with the local stack.

Start after the development containers are healthy. Stop before clearing script/.runtime
so the API no longer references its maintenance file. Run start again after a reboot.
"""
import argparse
from io import StringIO
import os
from pathlib import Path
import subprocess
import sys
from tempfile import NamedTemporaryFile
import time
from uuid import uuid4

import worker_stack
from app.domain import runtime_status as runtime
from dotenv import dotenv_values

ROOT = worker_stack.ROOT
ENV = ROOT / 'backend' / '.env'
CONTROL = ROOT / 'script' / '.runtime' / 'runtime-sampling'
DIRECTORY = 'PAPERASSIST_RUNTIME_CONTROL_DIR'
NAMESPACE = 'PAPERASSIST_RUNTIME_NAMESPACE'


def settings():
    return {DIRECTORY: CONTROL.as_posix(), NAMESPACE: worker_stack.development_worker_project(ROOT)}


def require_local():
    config = runtime.get_database_config()
    if config.environment != 'development' or config.url.host not in ('127.0.0.1', 'localhost', '::1'):
        raise ValueError('Development database on loopback required.')
    local = ('npipe://', 'unix://')
    if os.environ.get('DOCKER_HOST') and not os.environ['DOCKER_HOST'].startswith(local):
        raise ValueError('Local Docker required.')
    endpoint = worker_stack.docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'], timeout=5)
    if not endpoint.strip().startswith(local):
        raise ValueError('Local Docker required.')


def set_enabled(enabled):
    """Atomically add/remove only our own block. The API reads this file per request."""
    original = ENV.read_bytes()
    newline = '\r\n' if b'\r\n' in original else '\n'
    lines = ['', '# Local runtime sampling (script/dev/runtime_sampling.py)']
    lines.extend(f'{key}="{value}"' for key, value in settings().items())
    block = (newline.join(lines) + newline).encode()
    before, managed, after = original.partition(block)
    other = before + after
    values = dotenv_values(stream=StringIO(other.decode('utf-8-sig')), interpolate=False)
    if any(key in values for key in settings()):
        raise ValueError('Existing runtime configuration is not owned by the local sampler.')
    if enabled == bool(managed):
        return
    if not enabled and before and after and not before.endswith(b'\n') and not after.startswith((b'\r', b'\n')):
        other = before + newline.encode() + after
    with NamedTemporaryFile(dir=ENV.parent, prefix='.env.', delete=False) as stream:
        temporary = Path(stream.name)
        stream.write(original + block if enabled else other)
    try:
        if ENV.read_bytes() != original:
            raise ValueError('Local configuration changed during sampling setup.')
        temporary.replace(ENV)
    finally:
        temporary.unlink(missing_ok=True)


def sample():
    require_local()
    stack = worker_stack.load(ROOT)
    if not stack:
        raise ValueError('Start the development stack first.')
    rows = worker_stack.owned_containers(stack)
    stamp = runtime.now_utc().isoformat()
    services = {}
    for key, name in [('worker', 'worker'), ('dispatcher', 'dispatcher'), ('broker', 'rabbitmq')]:
        matches = [row for row in rows if row['service'] == name]
        health = 'unknown'
        if not matches or (len(matches) == 1 and matches[0]['status'] != 'running'):
            health = 'unavailable'
        elif len(matches) == 1:
            health = {'healthy': 'healthy', 'unhealthy': 'unavailable'}.get(matches[0]['health'], 'unknown')
        services[key] = dict(status=health, observed_at=stamp)
    # The development stack has health checks but no bound Worker startup receipt.
    receipt = runtime.collect(dict(runtime.binding(), observed_at=stamp, services=services,
                                   worker_startup_id=None, external_limits=None))
    runtime.write_status(receipt)


def start():
    CONTROL.mkdir(parents=True, exist_ok=True)
    maintenance = CONTROL / 'maintenance.json'
    if not maintenance.exists():
        state = runtime.Maintenance(**runtime.binding(), mode='normal', updated_at=runtime.now_utc().isoformat())
        worker_stack.private_write(maintenance, state.model_dump_json())
    if runtime.maintenance_state()['mode'] != 'normal':
        raise ValueError('Maintenance state cannot be changed by the sampler.')
    sample()
    if runtime.public_status()['reason'] != 'observed_available':
        raise ValueError('First sample not healthy. Check the local services.')
    token = uuid4().hex
    running = CONTROL / 'running'
    worker_stack.private_write(running, token)
    try:
        subprocess.Popen([sys.executable, '-B', str(Path(__file__).resolve()), 'run', token],
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                         creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0), start_new_session=os.name != 'nt')
        set_enabled(True)
    except Exception:
        running.unlink(missing_ok=True)
        raise


def run(token):
    # Replacing the token hands sampling to a new process without ever signalling another PID.
    running = CONTROL / 'running'
    deadline = time.monotonic() + runtime.SAMPLE_SECONDS
    while running.exists() and running.read_text(encoding='utf-8') == token:
        if time.monotonic() >= deadline:
            deadline = time.monotonic() + runtime.SAMPLE_SECONDS
            try:
                sample()
            except (ValueError, OSError, RuntimeError):
                pass  # Leave the old timestamp intact. The API marks stale samples unknown.
        time.sleep(1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['start', 'stop', 'status', 'run'])
    parser.add_argument('token', nargs='?', help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.action == 'run':
        run(args.token)
        return
    if args.action == 'stop':
        set_enabled(False)
        (CONTROL / 'running').unlink(missing_ok=True)
        print('Local runtime sampling disabled.')
        return
    if args.action == 'start':
        if any(key in os.environ for key in settings()):
            raise ValueError('Runtime control variables already set.')
        require_local()
        os.environ.update(settings())
        start()
    state = runtime.public_status()
    print('Local runtime:', state['reason'], state['observed_at'] or '-')


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, RuntimeError):
        sys.exit('Sampling unavailable. Check the local development stack, database and runtime settings.')
