"""Exact KM crossings and the boundary between persisted and current results."""
import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.domain.analysis_sources import statistics_engine
from app.domain.survival.contracts import SurvivalStatistics
from app.domain.survival.kernel import compute_survival


@pytest.fixture(autouse=True)
def postgres_schema():
    # These independent kernel and archived JSON tests do not use persistence.
    yield None


@pytest.mark.parametrize('events', [12, 24])
def test_first_exact_half_is_the_median_even_if_the_tail_is_censored(events):
    rows = [dict(time=float(i), event=i <= events, group=0, row=i + 1) for i in range(1, 25)]
    stats = compute_survival(rows, {'groups': [], 'time_unit': 'day'})
    group = stats['groups'][0]
    # No censoring before day 12, so S(12) = (24 - 12) / 24.
    assert group['points'][11]['survival'] == .5
    assert group['median'] == 12 and group['median_reason'] is None
    group.update(median=None, median_reason='not_reached')
    with pytest.raises(ValidationError, match='Median semantics'):
        SurvivalStatistics.model_validate(stats)


def test_censoring_before_the_crossing_changes_the_risk_set():
    rows = [dict(time=1., event=False, group=0, row=2)]
    rows += [dict(time=float(i + 1), event=i <= 12, group=0, row=i + 2) for i in range(1, 25)]
    group = compute_survival(rows, {'groups': [], 'time_unit': 'day'})['groups'][0]
    assert group['median'] == 13 and group['points'][12]['survival'] == .5


def test_archived_survival_keeps_its_engine_but_new_computation_uses_v2():
    from app.domain.survival.service import SurvivalResult

    path = Path(__file__).parents[1] / 'fixtures/figure_b07/source-bundles/828b02fb-ec71-41ed-a75f-cab93b092529.json'
    archived = json.loads(path.read_bytes())['bundle']['result']
    assert statistics_engine(archived) == 'survival_statistics_dataset_v1'
    assert SurvivalResult.model_validate(archived, strict=True).engine.id == 'survival_statistics_dataset_v1'
    setup = {'source': archived['source'], 'selection': archived['selection']}
    assert statistics_engine(setup) == 'survival_statistics_dataset_v2'


def test_verifying_an_archived_run_replays_the_original_product():
    rows = [dict(time=float(i), event=i <= 12, group=0, row=i + 1) for i in range(1, 25)]
    old = compute_survival(rows, {'groups': [], 'time_unit': 'day', 'engine_id': 'survival_statistics_dataset_v1'})
    assert old['groups'][0]['median'] is None
    assert old['groups'][0]['points'][11]['survival'] > .5


def test_old_survival_snapshot_is_readable_but_new_task_digest_differs():
    from app.domain.statistics_execution.service import RESOURCE_CONTRACT, WORKFLOW, digest, require_snapshot

    old = dict(schema_version=1, file={'id': 'file', 'sha256': 'a' * 64}, plan=None,
               setup={'file_id': 'file', 'source_sha256': 'a' * 64, 'selection': {'task_type': 'survival'}},
               resources=RESOURCE_CONTRACT, output_language='zh-CN')
    new = dict(old, engine_id='survival_statistics_dataset_v2')
    for snapshot in (old, new):
        task = dict(input_snapshot=snapshot, input_digest=digest(snapshot), workflow_version=WORKFLOW)
        assert require_snapshot(task) == snapshot
    assert digest(old) != digest(new)
