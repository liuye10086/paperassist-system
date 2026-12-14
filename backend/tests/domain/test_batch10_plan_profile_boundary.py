"""Plan-only numerical routing preserves the existing profile algorithm."""
from contextlib import contextmanager
from types import SimpleNamespace
import pytest
import sys
from tests.domain.test_analysis_plan import sample,selection

@pytest.fixture(autouse=True)
def postgres_schema():yield None

def test_plan_profile_uses_fixed_kernel_instead_of_parent_statistics(monkeypatch):
    from app.domain.dataset_profile import scan
    original=scan.numeric_profile;calls=[]
    def fixed(kind,rows,options):
        assert kind=='profile_numeric' and options=={}
        calls.append(rows)
        cells=[SimpleNamespace(**r) for r in rows]
        numeric,outliers,precision=original(cells)
        return dict(numeric=numeric,outlier_rows=[c.row for c in outliers],precision_rows=[c.row for c in precision])
    def forbidden(*a,**k):raise AssertionError('Plan statistics ran in privileged parent')
    monkeypatch.setattr(scan,'numeric_profile',forbidden)
    monkeypatch.setattr('app.domain.analysis_plan.profile.compute_bounded',fixed)
    from app.domain.analysis_plan.checks import build_check
    check=build_check(sample(unit='mg'),selection(unit='mg'))
    assert calls and check['selected_fields'][0]['observed_min']==1.
    assert next(i for i in check['issues'] if i['code']=='selected_missing')['coordinates']==['C6','D10','C10']

def test_new_engine_cannot_downgrade_when_execution_task_is_missing(monkeypatch):
    from app.domain.statistics_execution import verification
    from app.core.exceptions import StorageError
    @contextmanager
    def no_row(*a,**k):yield SimpleNamespace(execute=lambda *a,**k:SimpleNamespace(fetchone=lambda:None))
    monkeypatch.setattr(verification,'_storage_connection',no_row)
    with pytest.raises(StorageError):verification.require_receipt(SimpleNamespace(db_config=None),'p','f',{'id':'r','engine':{'execution_contract':'fixed_statistics_v2'}})
    assert verification.require_receipt(SimpleNamespace(db_config=None),'p','f',{'id':'old','engine':{'id':'legacy'}}) is False

@pytest.mark.skipif(sys.platform!='linux',reason='requires the real Linux worker')
def test_profile_bootstrap_preserves_exact_precision_checks_without_loading_model_libraries():
    import json
    import subprocess
    from app.adapters.fixed_statistics_process import run_statistics_isolated

    # Exercise the actual bootstrap in a fresh process so previous tests cannot hide extra imports.
    child = subprocess.run([sys.executable, '-c', '''
import sys
from app.adapters.fixed_statistics_runner import prepare_runtime
prepare_runtime('profile_numeric')
assert 'app.domain.dataset_profile.numeric' in sys.modules
for name in ('numpy', 'scipy', 'statsmodels', 'fastapi', 'openpyxl'):
    assert name not in sys.modules, name
'''], capture_output=True, text=True, timeout=15)
    assert child.returncode == 0, child.stderr

    def profile(values):
        rows = [dict(row=i, column=4, value=v) for i, v in enumerate(values, 2)]
        body = json.dumps(dict(task_type='profile_numeric', rows=rows, selection={})).encode()
        value = run_statistics_isolated(body, timeout_seconds=8, bootstrap_kind='profile_numeric')
        assert value['status'] == 'ok', value
        return value['result']

    clean = profile(['0', '1', '2', '3', '20'])
    assert clean['numeric']['median'] == 2 and clean['numeric']['upper_fence'] == '6'
    assert clean['outlier_rows'] == [6] and clean['precision_rows'] == []
    rejected = profile(['9007199254740992', '1e-600', '1e500', '1'])
    assert rejected['numeric']['status'] == 'unavailable'
    assert rejected['precision_rows'] == [2, 3, 4]
