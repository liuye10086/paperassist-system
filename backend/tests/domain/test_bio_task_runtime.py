import hashlib
import json

import pytest

from app.domain.bio_insights import settings
from app.domain.bioinformatics.settings import BioLimits
from app.domain.bioinformatics.contracts import digest


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


@pytest.fixture
def receipt(tmp_path, monkeypatch):
    libraries = [
        {'filepath': '/opt/paperassist-bio-insights/lib/python3.11/site-packages/numpy.libs/blas.so'},
        {'filepath': '/opt/paperassist-bio-insights/lib/python3.11/site-packages/scikit_bio.libs/omp.so'},
        {'filepath': '/opt/paperassist-single-cell-r/lib/blas.so'},
    ]
    report = dict(
        schema_version=1, status='passed', engine_version='bio_insights_v1.0.0',
        interpreter=settings.INTERPRETER, python='3.11', numeric_threads=1, peak_rss_kib=10,
        lock_sha256=settings.engine_lock_digest(), code_digest=settings.engine_code_digest(),
        packages={'pydeseq2': '0.5.4', 'gseapy': '1.3.1'}, native_libraries=libraries,
        isolation={name: 'denied' for name in ('network', 'file', 'fork', 'subprocess')},
        checks={name: True for name in ('aggregation', 'deseq2_fit', 'gsea', 'single_cell_propeller',
                                       'topic_slingshot', 'microbiome_diversity', 'microbiome_beta',
                                       'microbiome_figures', 'microbiome_parent_validation')},
        propeller_versions={'R': '4.4.3', 'speckle': '1.6.0', 'limma': '3.62.1', 'statmod': '1.5.2'},
        limits=settings.BioInsightsLimits().model_dump(), bulk_limits=BioLimits().model_dump(),
    )
    path = tmp_path / 'runtime.json'
    path.write_text(json.dumps(report), encoding='utf-8')
    monkeypatch.setenv(settings.RUNTIME_MANIFEST_ENV, str(path))
    return path, report


def expected_digest(report, *indices):
    environment = {key: report[key] for key in ('python', 'packages', 'lock_sha256', 'limits')}
    if 'numpy_dispatch' in report:
        environment['numpy_dispatch'] = report['numpy_dispatch']
    return digest(environment | {'native_libraries': [report['native_libraries'][i] for i in indices]})


def test_python_identity_ignores_unloaded_r_and_microbiome_libraries(receipt):
    _, report = receipt
    assert settings.runtime_identity()['environment_digest'] == expected_digest(report, 0)


@pytest.mark.parametrize(('config', 'indices'), [
    ({'kind': 'comparison', 'mode': 'donor_paired'}, (0,)),
    ({'kind': 'comparison', 'schema_version': 5, 'mode': 'descriptive'}, (0,)),
    ({'kind': 'comparison', 'schema_version': 5, 'mode': 'donor_paired'}, (0, 2)),
    ({'kind': 'integration', 'schema_version': 2, 'method': 'slingshot'}, (0, 2)),
    ({'kind': 'comparison', 'schema_version': 4}, (0, 1)),
    ({'kind': 'figure', 'figure_type': 'microbiome_pcoa'}, (0,)),
])
def test_task_identity_matches_only_its_native_dependencies(receipt, config, indices):
    _, report = receipt
    assert settings.task_runtime_identity(config)['environment_digest'] == expected_digest(report, *indices)


def test_descriptive_and_deseq2_tasks_remain_available_without_r_checks(receipt):
    path, report = receipt
    report['checks'].pop('single_cell_propeller')
    report['checks'].pop('topic_slingshot')
    report.pop('propeller_versions')
    report['native_libraries'].pop()
    path.write_text(json.dumps(report), encoding='utf-8')
    compose = {'kind': 'comparison', 'schema_version': 5}
    assert settings.task_runtime_identity(compose | {'mode': 'descriptive'})['available']
    assert settings.task_runtime_identity({'kind': 'comparison', 'mode': 'donor_paired'})['available']
    assert not settings.task_runtime_identity(compose | {'mode': 'donor_paired'})['available']


def test_identical_packages_with_different_numeric_dispatch_do_not_share_results(receipt):
    from app.domain.bio_insights.reproducibility import environment_proof

    path, report = receipt
    identities = []
    for implementation in ('AVX2', 'AVX512_SKX'):
        report['numpy_dispatch'] = {'exp': {'dd': implementation}}
        path.write_text(json.dumps(report), encoding='utf-8')
        identity = settings.runtime_identity()
        assert identity['available']
        identities.append(identity['environment_digest'])
        assert environment_proof(identity)['environment']['numpy_dispatch'] == report['numpy_dispatch']
    assert identities[0] != identities[1]


def test_reproduction_uses_same_environment_as_live_task(receipt):
    from app.domain.bio_insights.reproducibility import environment_proof

    _, report = receipt
    identity = settings.runtime_identity()
    proof = environment_proof(identity)
    assert proof['environment']['native_libraries'] == [report['native_libraries'][0]]
    r_runtime = settings.composition_runtime_identity()
    r_proof = environment_proof(r_runtime, native_runtime='r')
    assert r_proof['environment']['native_libraries'] == report['native_libraries'][::2]
    assert r_proof['render_runtime_identity'] == identity
    microbiome_runtime = settings.microbiome_runtime_identity()
    microbiome_proof = environment_proof(microbiome_runtime, native_runtime='microbiome')
    assert microbiome_proof['runtime_identity'] == microbiome_runtime
    assert microbiome_proof['render_runtime_identity'] == identity


@pytest.mark.parametrize('native_runtime', ['r', 'microbiome'])
@pytest.mark.parametrize('dispatch', [None, {'power': {'ddd': 'baseline'}}])
def test_retained_runtime_preserves_independent_figure_identity(receipt, tmp_path, monkeypatch, native_runtime, dispatch):
    from app.domain.bio_insights.bulk_reproduction_environment import ARCHIVE_DIR_ENV, archived_environment

    _, report = receipt
    if dispatch is not None:
        report['numpy_dispatch'] = dispatch
    lock, code = b'fixture lock', b'# fixture engine'
    report['lock_sha256'] = hashlib.sha256(lock).hexdigest()
    report['code_digest'] = hashlib.sha256(b'runner.py\0' + code + b'\0').hexdigest()
    render_digest = expected_digest(report, 0)
    environment = settings.runtime_environment(report, native_runtime=native_runtime)
    identity = {key: report[key] for key in ('engine_version', 'code_digest', 'lock_sha256')}
    identity['environment_digest'] = digest(environment)
    monkeypatch.setenv(ARCHIVE_DIR_ENV, str(tmp_path))
    root = tmp_path / identity['code_digest'] / identity['environment_digest']
    (root / 'app').mkdir(parents=True)
    (root / 'app/runner.py').write_bytes(code)
    (root / 'requirements-bio-insights.lock.txt').write_bytes(lock)
    (root / 'code-files.json').write_text(json.dumps(['runner.py']), encoding='utf-8')
    (root / 'runtime-standard.json').write_text(json.dumps(report | environment | {'native_runtime': native_runtime}), encoding='utf-8')
    for name in ('reproduce.py', 'render_worker.py'):
        (root / name).write_text('# fixture program', encoding='utf-8')

    retained = archived_environment(identity, 'standard')
    assert retained.proof['runtime_identity'] == {'available': True, **identity}
    assert retained.proof['render_runtime_identity'] == {'available': True, **identity, 'environment_digest': render_digest}
