"""Freeze a saved statistics plot with the release image's scientific Python."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile


def render_statistics_panel(source, *, language=None):
    from app.core.exceptions import StorageError

    python = os.environ.get('PAPERASSIST_STATISTICS_FIGURE_PYTHON')
    if not python:
        # Development installations may already include Matplotlib in the application environment.
        from app.domain.research_results.statistics_figures import render_statistics_figure
        try:
            return render_statistics_figure(source, language=language)
        except ImportError as exc:
            raise StorageError('research_environment_unavailable', '统计图绘图环境不可用。', 503) from exc

    command = [python, '-I', '-B', str(Path(__file__).resolve())]
    if language is not None:
        command.append(language)
    try:
        with tempfile.TemporaryDirectory() as directory:
            result = subprocess.run(
                command, input=source.model_dump_json().encode('utf-8'),
                cwd=directory, env={
                    'MPLCONFIGDIR': directory, 'MPLBACKEND': 'Agg',
                    'OPENBLAS_NUM_THREADS': '1', 'OMP_NUM_THREADS': '1', 'MKL_NUM_THREADS': '1',
                },
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=60, check=False,
            )
    except subprocess.TimeoutExpired as exc:
        raise StorageError('research_render_timeout', '统计图渲染超时。', 422) from exc
    except OSError as exc:
        raise StorageError('research_environment_unavailable', '统计图绘图环境不可用。', 503) from exc

    if result.returncode == 2:
        raise ValueError('Unsupported saved statistics')
    if result.returncode == 3:
        raise StorageError(**json.loads(result.stdout))
    if result.returncode:
        raise StorageError('research_environment_unavailable', '统计图绘图环境不可用。', 503)
    if not result.stdout.startswith(b'\x89PNG\r\n\x1a\n') or len(result.stdout) > 4 * 1024**2:
        raise StorageError('research_output_invalid', '统计图输出未通过检查。', 422)
    return result.stdout


def main():
    import resource

    resource.setrlimit(resource.RLIMIT_AS, (2 * 1024**3, 2 * 1024**3))
    resource.setrlimit(resource.RLIMIT_CPU, (55, 55))
    # Isolated mode ignores PYTHONPATH. Load the same checkout as the parent.
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    from app.core.exceptions import StorageError
    from app.domain.research_results.contracts import FrozenResearchSource
    from app.domain.research_results.statistics_figures import render_statistics_figure

    try:
        source = FrozenResearchSource.model_validate_json(sys.stdin.buffer.read(4 * 1024**2 + 1))
        png = render_statistics_figure(source, language=sys.argv[1] if len(sys.argv) > 1 else None)
    except (ValueError, KeyError, TypeError):
        return 2
    except StorageError as exc:
        # Propagate the existing validation codes for repeated and paired records.
        sys.stdout.buffer.write(json.dumps(dict(code=exc.code, message=exc.message, status=exc.status)).encode())
        return 3
    sys.stdout.buffer.write(png)
    return 0


if __name__ == '__main__':
    sys.exit(main())
