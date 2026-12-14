"""Resolve exact frozen report identities for execution and recovery."""

from functools import partial
import hashlib
from importlib.metadata import version
import json
from pathlib import Path
import signal
import subprocess
import sys
from tempfile import TemporaryDirectory

from app.adapters.research_results_store import invalid
from app.core.exceptions import StorageError


# Keep the seven hashed files from 3932384 together. Its renderer hashed raw
# checkout bytes, so already-frozen tasks can carry either line ending digest.
_LEGACY_ROOT = Path(__file__).parents[2] / 'adapters/research_report_legacy_3932384'
_LEGACY_FILES = tuple(f'app/adapters/{name}.py' for name in (
    'research_report_render', 'research_report_child', 'research_report_docx',
    'research_results_xlsx', 'research_report_images', 'research_method_text',
)) + ('app/domain/research_results/report_package.py',)
_LEGACY_LINE_ENDINGS = {
    '95be3a1cab17f7cacc22761ec38212caf772c32e93a0ad715d2ceaa20a9fcfa2': b'\n',
    '9b2e8022d84d8532925b898af0f6e1f4f26eaa10df55b4c1c03a29f8952b3091': b'\r\n',
}
_READER_ROOT = _LEGACY_ROOT.with_name('research_report_legacy_07c91a3')
_READER_FILES = _LEGACY_FILES[:-1] + ('app/adapters/reader_report_presentation.py', _LEGACY_FILES[-1])
_SHARED_FILES = frozenset(('app/adapters/research_report_child.py', 'app/adapters/research_report_images.py',
                           'app/domain/research_results/report_package.py'))
_READER_LINE_ENDINGS = {
    '3ae2c176d6924c528ae59a4e0a32b14dec0f5cdb84c9b0dbd11318dd88782b1e': b'\n',
    '9a06e9ae035f1323fe614ae50f4b3883af0b9d1ea56841b6100063d6bbdb6704': b'\r\n',
}
_STATISTICS_DIR = 'app/domain/statistics_reader_reports'
_STATISTICS_FILES = tuple(f'{_STATISTICS_DIR}/{name}.py' for name in ('render', 'render_child', 'render_labels'))
_STATISTICS_LINE_ENDINGS = {
    '64a1253b15b7e8ea5e65c8dd564e8829fc19103aac6ed18f733771a2b3ca15e9': b'\n',
    '85f8d22e8f8891f0afb4e1f69d8252b1e90e3ba253f4eb791d6d86107e558dfb': b'\r\n',
}
_PREVIOUS_READER_ROOT = _LEGACY_ROOT.with_name('research_report_legacy_bd85829')
_BATCH1_DOCX = _LEGACY_ROOT.with_name('research_report_legacy_analysis_batch1') / 'research_report_docx.py'
_PRE_BULK_FILES = _LEGACY_ROOT.with_name('research_report_legacy_analysis_batch4')
_PRE_WORD_LAYOUT_FILES = _LEGACY_ROOT.with_name('research_report_legacy_before_word_layout')
_PRE_WORD_LAYOUT_ENDINGS = {
    '46b6973bfb6749531f6ef370a32264c06d4509d58fb82ac0538715690501d6b2': b'\n',
    'e17c87ed30f689340a9b1e1468833407ee265e5944071f9a9781140396b6a63c': b'\r\n',
}
_PRE_BULK_ENDINGS = {
    '18e50372773316cbecb59708e29bd692a76376489ad9be83d6d02f69d5a4756c': b'\n',
    '21043c4c527421bbc709c3a7d116880d7344f40ac602a565cf520beb8671e742': b'\r\n',
}
_BATCH1_BASE_ENDINGS = {
    '2574c86440ea6b092a09c2dd46778939a4b1b29d337ed068535a02fe3beb498f': b'\n',
    'c060a667f5cffb3d610c83b3a567f2f87c93e8b5a1853a44d41a5d196b283d09': b'\r\n',
}
_PREVIOUS_BASE_ENDINGS = {
    'ec81c24e6a1923650da64356b59e57614892d7b4872f7b79314ef4cfbd36f864': b'\n',
    '1919d9853a835a73306dc0c12c6ac9cb18cdcaa2e930ddf3e7d6f9915d472fda': b'\r\n',
    **_BATCH1_BASE_ENDINGS,
    **_PRE_BULK_ENDINGS,
    **_PRE_WORD_LAYOUT_ENDINGS,
}
_PREVIOUS_STATS_ENDINGS = {
    'b5f6adfba1b3119c0d67e7d0801aad22b7ddb25a5cfdb825e1cda291e42dfd63': b'\n',
    '5e56529c3c1d843ad08336374d18eeae0aac4b8a274f163b9630dac3df86dba9': b'\r\n',
}
# This base spans several statistics layouts. Its method and rendering
# modules are byte-identical to two files already in the replay archive.
_PRE_STATS_LAYOUT_ENDINGS = {
    'cdcac4a2909ccb63ccf1c054c2d0ca300c57bcc231c5a9a21d0d54a22cec499d': b'\n',
    'c99fb4f7341811536082a522c0e689e2ec7dc9b54b100a594faa85d23170609a': b'\r\n',
}
_FIRST_STATS_LAYOUT = _LEGACY_ROOT.with_name('research_report_legacy_statistics_layout1')
_FIRST_STATS_LAYOUT_ENDINGS = {
    '20e301fdd4f0c2160403dcd2539de4580bdb716ce6480159b9dd7a4ea2102551': b'\n',
    'b74dc9b1c292295112a12098a5b866d2d682c09812e5192bf44164b318611111': b'\r\n',
}
_SECOND_STATS_LAYOUT = _LEGACY_ROOT.with_name('research_report_legacy_statistics_layout2')
_SECOND_STATS_LAYOUT_ENDINGS = {
    'cab1fe9f4437242527a481fdd37602afc8fb57d18ba3964ccdadd567c746db2d': b'\n',
    'c9b215d572fd59def01ffdc4eb92423e706ebd2667bc20f8646ff8993c981509': b'\r\n',
}
# Two method-text revisions used the same statistics layout and dictionary.
# One Windows checkout had LF for just the two updated base modules.
_MIXED_METHODS_BASE = 'efdd139fbd305de6b458a93783881f080759d8ec22d34b76f21ccaf929a29bed'
_CONCISE_FILES = _LEGACY_ROOT.with_name('research_report_legacy_a4bd92a')
_CONCISE_METHODS_ENDINGS = {
    'f5ae7992eab51b7fd294e6edf7bf0cafa39ca7feb7cc8c3a2da7287b7de1500a': b'\n',
    '4dbcbfbe6a73494bfb18cb419285c418a6602923f0f39a1495cf3abc96c4d6b2': b'\r\n',
    _MIXED_METHODS_BASE: b'\r\n',
}
_THIRD_STATS_LAYOUT = _LEGACY_ROOT.with_name('research_report_legacy_statistics_layout3')
_THIRD_STATS_LAYOUT_ENDINGS = {
    '9d1eb19ff65d7ccf67a3c2d884f3853eee05016b109b1ba37068e7200f8da804': b'\n',
    'ad08bed647e9c60768f6ef4c4c5d441e204558cff97abf26cc4764bafbe675f3': b'\r\n',
}
_FOURTH_STATS_LAYOUT_ENDINGS = {
    '00319a48eb7324b5b8d1f24c4d0ba74984b2076b24b46e4901def812aef7da53': b'\n',
    '1fd9e27c50011ff576cb3999e6d223fac617cfdc6b60789c877e8535db9e1648': b'\r\n',
}
_STATS_LAYOUTS = {
    **{sha: (_FIRST_STATS_LAYOUT, eol) for sha, eol in _FIRST_STATS_LAYOUT_ENDINGS.items()},
    **{sha: (_SECOND_STATS_LAYOUT, eol) for sha, eol in _SECOND_STATS_LAYOUT_ENDINGS.items()},
    **{sha: (_THIRD_STATS_LAYOUT, eol) for sha, eol in _THIRD_STATS_LAYOUT_ENDINGS.items()},
    **{sha: (Path(__file__).parents[1] / 'statistics_reader_reports', eol)
       for sha, eol in _FOURTH_STATS_LAYOUT_ENDINGS.items()},
}


def is_legacy_renderer(saved):
    """3932384 predates reader narratives and used a different frozen content schema."""
    return (isinstance(saved, dict) and saved.get('renderer_version') == 'research_report_v1'
            and isinstance(saved.get('code_digest'), str) and saved['code_digest'] in _LEGACY_LINE_ENDINGS)


def _reader_base(saved):
    if not isinstance(saved, dict):
        return None
    base = saved
    adapter = None
    if saved.get('renderer_version') == 'statistics_reader_render_v1':
        adapter = saved.get('adapter_sha256')
        if set(saved) != {'renderer_version', 'base', 'adapter_sha256'} or not isinstance(adapter, str):
            return None
        base = saved['base']
    if (isinstance(base, dict) and base.get('renderer_version') == 'research_report_v1'
            and isinstance(base.get('code_digest'), str)):
        if (base['code_digest'] in _PRE_STATS_LAYOUT_ENDINGS
                and (adapter is None or adapter in _PREVIOUS_STATS_ENDINGS
                     or adapter in _STATS_LAYOUTS and adapter not in _FOURTH_STATS_LAYOUT_ENDINGS)):
            return base
        if (base['code_digest'] in _CONCISE_METHODS_ENDINGS
                and (adapter is None or adapter in _THIRD_STATS_LAYOUT_ENDINGS or adapter in _FOURTH_STATS_LAYOUT_ENDINGS)):
            return base
        for base_hashes, adapter_hashes in ((_READER_LINE_ENDINGS, _STATISTICS_LINE_ENDINGS),
                                             (_PREVIOUS_BASE_ENDINGS, _PREVIOUS_STATS_ENDINGS)):
            if base['code_digest'] in base_hashes and (adapter is None or adapter in adapter_hashes):
                return base
    return None


def is_archived_renderer(saved):
    return is_legacy_renderer(saved) or _reader_base(saved) is not None


def _source_bytes(path, eol):
    return path.read_bytes().replace(b'\r\n', b'\n').replace(b'\n', eol)


def _archived_renderer(saved):
    base = _reader_base(saved)
    shared_base = base is not None and base['code_digest'] in _PRE_STATS_LAYOUT_ENDINGS
    concise = base is not None and base['code_digest'] in _CONCISE_METHODS_ENDINGS
    previous = shared_base or concise or base is not None and base['code_digest'] in _PREVIOUS_BASE_ENDINGS
    if base is None:
        base = saved
        files, root, endings = _LEGACY_FILES, _LEGACY_ROOT, _LEGACY_LINE_ENDINGS
    elif previous:
        files, root, endings = _READER_FILES, _PREVIOUS_READER_ROOT, _PREVIOUS_BASE_ENDINGS
        if shared_base:
            endings = _PRE_STATS_LAYOUT_ENDINGS
        elif concise:
            endings = _CONCISE_METHODS_ENDINGS
    else:
        files, root, endings = _READER_FILES, _READER_ROOT, _READER_LINE_ENDINGS
    code_digest = base['code_digest']
    expected = dict(renderer_version='research_report_v1', code_digest=code_digest,
                    dependencies={name: version(name) for name in ('python-docx', 'openpyxl', 'Pillow', 'pdfplumber')},
                    limits=dict(render_seconds=120, package_seconds=180, subprocess_memory_bytes=2 * 1024**3))
    if base != expected:
        raise invalid()
    try:
        sources = {}
        for name in files:
            directory = _LEGACY_ROOT if name in _SHARED_FILES else root
            if shared_base or concise:
                directory = Path(__file__).parents[3]
            path = directory / name
            if (shared_base or concise) and path.name == 'research_report_docx.py':
                path = _CONCISE_FILES / path.name
            elif concise and path.name == 'research_method_text.py':
                path = _CONCISE_FILES / path.name
            elif shared_base and path.name == 'research_method_text.py':
                path = _PRE_WORD_LAYOUT_FILES / path.name
            elif shared_base and path.name == 'research_report_render.py':
                path = _PREVIOUS_READER_ROOT / name
            elif code_digest in _BATCH1_BASE_ENDINGS and name == 'app/adapters/research_report_docx.py':
                path = _BATCH1_DOCX
            elif code_digest in _PRE_BULK_ENDINGS and path.name in ('research_report_docx.py','research_results_xlsx.py'):
                path = _PRE_BULK_FILES / path.name
            elif code_digest in _PRE_WORD_LAYOUT_ENDINGS and path.name in (
                'research_report_docx.py', 'research_results_xlsx.py', 'research_method_text.py',
            ):
                path = _PRE_WORD_LAYOUT_FILES / path.name
            eol = endings[code_digest]
            if code_digest == _MIXED_METHODS_BASE and path.name in ('research_report_render.py', 'research_method_text.py'):
                eol = b'\n'
            sources[name] = _source_bytes(path, eol)
        if hashlib.sha256(b''.join(sources.values())).hexdigest() != code_digest:
            raise invalid()
        child = 'app/adapters/research_report_child.py'
        if saved['renderer_version'] == 'statistics_reader_render_v1':
            adapter = saved['adapter_sha256']
            if adapter in _STATS_LAYOUTS:
                archive, adapter_eol = _STATS_LAYOUTS[adapter]
            else:
                adapter_eol = (_PREVIOUS_STATS_ENDINGS if previous else _STATISTICS_LINE_ENDINGS)[adapter]
            # These wrappers share the same entry point and subprocess.
            wrapper = {name: _source_bytes((root if name.endswith('/render_labels.py') else _READER_ROOT) / name, adapter_eol)
                       for name in _STATISTICS_FILES}
            if adapter in _STATS_LAYOUTS:
                wrapper[f'{_STATISTICS_DIR}/render_labels.py'] = _source_bytes(archive / 'render_labels.py', adapter_eol)
            if adapter in _THIRD_STATS_LAYOUT_ENDINGS or adapter in _FOURTH_STATS_LAYOUT_ENDINGS:
                from app.domain.statistics_reader_reports.render_labels import labels as current_labels
                mapping = current_labels()
            else:
                mapping = json.loads((root / 'statistics_labels.json').read_bytes())
            labels = json.dumps(mapping, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()
            if hashlib.sha256(b''.join(wrapper.values()) + labels).hexdigest() != adapter:
                raise invalid()
            sources.update(wrapper)
            # Only these two public dictionaries are imported by the archived label adapter.
            sources[f'{_STATISTICS_DIR}/tables.py'] = b'LABELS = ' + repr(mapping).encode() + b'\nSECTIONS = {}\nMETHODS = {}\n'
            sources['app/core/exceptions.py'] = (Path(__file__).parents[2] / 'core/exceptions.py').read_bytes()
            child = f'{_STATISTICS_DIR}/render_child.py'
    except (OSError, ValueError) as exc:
        raise invalid() from exc
    return partial(_execute_legacy_report, saved, sources, child)


def frozen_report_renderer(saved):
    if is_archived_renderer(saved):
        return _archived_renderer(saved)
    from app.adapters.research_report_render import execute_research_report
    from app.domain.statistics_reader_reports.render import VERSION, execute_statistics_report, frozen_renderer_identity

    if not isinstance(saved, dict) or saved != frozen_renderer_identity(saved):
        raise invalid()
    return execute_statistics_report if saved['renderer_version'] == VERSION else execute_research_report


def _execute_legacy_report(saved, sources, child, payload, output):
    if sys.platform != 'linux':
        raise StorageError('research_environment_unavailable', '报告安全生成需要 Linux Worker。', 409)
    try:
        with TemporaryDirectory(dir=Path(output).parent, prefix='report-renderer-') as directory:
            root = Path(directory)
            for name, raw in sources.items():
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(raw)
            # Ensure the child imports this historical package tree even when
            # the current app is installed in the worker's Python environment.
            for package in root.rglob('*'):
                if package.is_dir():
                    (package / '__init__.py').touch()
            result = subprocess.run(
                [sys.executable, '-I', '-B', str(root / child)],
                input=json.dumps(dict(payload=payload, output=str(output))).encode('utf-8'),
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=305, env={}, cwd='/',
                start_new_session=True, check=False,
            )
        if result.returncode == -signal.SIGALRM:
            raise StorageError('research_render_timeout', '报告或打包超过执行时限。', 422)
        if result.returncode or len(result.stdout) > 2 * 1024**2:
            raise ValueError('Invalid report output')
        value = json.loads(result.stdout)
        if value.get('error') == 'research_export_limit_exceeded':
            raise StorageError('research_export_limit_exceeded', '报告超过单元格、文件数或容量限制，请减少选定结果或拆分报告。', 422)
        if value['manifest']['renderer_identity'] != saved:
            raise ValueError('Legacy report renderer changed')
        return value
    except subprocess.TimeoutExpired as exc:
        raise StorageError('research_render_timeout', '报告或打包超过执行时限。', 422) from exc
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise StorageError('research_output_invalid', '报告未通过完整性检查，请减少数据范围或核对来源。', 422) from exc
