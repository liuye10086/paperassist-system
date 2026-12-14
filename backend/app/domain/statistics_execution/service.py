import hashlib
import json
from uuid import uuid4
from app.adapters.task_store import TaskStore, source_conflict
from app.core.exceptions import StorageError

WORKFLOW = 'statistics_compute_v1'
RESOURCE_CONTRACT = {'version': 'fixed_statistics_v2', 'sandbox_version': 'fixed_statistics_linux_v1_as1073741824_cpu30_wall30', 'timeout_seconds': 60, 'memory_bytes':1073741824, 'cpu_seconds':30, 'cpu_affinity_count':1, 'paid': False}


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()).hexdigest()


def input_version(task):
    snapshot = require_snapshot(task)
    setup = snapshot['setup']
    plan = setup.get('analysis_plan') or {}
    return dict(kind='statistics_compute', setup_revision=setup['revision'], output_language=snapshot['output_language'],
        source=setup.get('source'), analysis_plan_id=plan.get('plan_id') or plan.get('id'), workflow_version=WORKFLOW)


def require_snapshot(task):
    try:
        snapshot = task['input_snapshot']
        fields = {'schema_version','file','setup','plan','resources','output_language'}
        if 'engine_id' in snapshot:
            from app.domain.survival.contracts import ENGINE
            if snapshot['setup']['selection']['task_type'] != 'survival' or snapshot['engine_id'] != ENGINE:
                raise source_conflict()
            fields.add('engine_id')
        if (task['workflow_version'] != WORKFLOW or set(snapshot) != fields
                or type(snapshot['schema_version']) is not int or snapshot['schema_version'] != 1
                or snapshot['resources'] != RESOURCE_CONTRACT or digest(snapshot) != task['input_digest']
                or snapshot['file']['id'] != snapshot['setup']['file_id']
                or snapshot['file']['sha256'] != snapshot['setup']['source_sha256']):
            raise source_conflict()
        return snapshot
    except (KeyError,TypeError,ValueError) as exc:
        raise source_conflict() from exc


def validate_setup(store, project_id, file_id, setup, *, recompute=False):
    from app.domain.analysis_plan.service import validate_plan_reference
    from app.domain.dataset_analysis import load_dataset
    from app.domain.analysis import source
    frozen_source = setup.get('source')
    if frozen_source is not None:
        if not frozen_source.get('dataset_id'):
            raise source_conflict()
        load_dataset(store, project_id, file_id, frozen_source['dataset_id'], expected_source=frozen_source)
    else:
        if setup.get('schema_version') is not None or setup['selection']['task_type'] != 'descriptive_boxplot':
            raise source_conflict()
        source(store, project_id, file_id)
    # A directly saved raw-data descriptive setup is supported without a plan.
    # Validate the source and any published binding before classifying a missing plan.
    plan = validate_plan_reference(store, project_id, file_id, setup, recompute=recompute)
    if plan is None and frozen_source is not None and (frozen_source['kind'] != 'dataset_version'
            or setup['selection']['task_type'] != 'descriptive_boxplot'):
        raise StorageError('analysis_plan_required', '请先确认并发布分析计划，再对此字段和数据版本执行统计。', 409)
    return plan


def create(project_id, file_id, request, assets):
    scoped = TaskStore(assets.owner_id, assets.db_config)
    with scoped.connection(write=True) as db:
        scoped.require_project(db, project_id)
        row = db.execute('SELECT setup_json FROM analysis_setups WHERE file_id=%s', (file_id,)).fetchone()
        if not row:
            raise StorageError('setup_conflict', '分析配置尚未保存。', 409)
        setup = json.loads(row['setup_json'])
        if setup['revision'] != request.expected_revision:
            raise StorageError('setup_conflict', '分析配置已变化，请重新读取。', 409)
        record = assets.file(project_id, file_id)
        plan = validate_setup(assets, project_id, file_id, setup)
        return enqueue_validated(db, scoped, project_id, record, setup, plan, request.idempotency_key)


def enqueue_validated(db, scoped, project_id, record, setup, plan, key):
    """Freeze a checked setup and its outbox entry in the caller's write transaction."""
    from app.domain.artifact_contracts import artifact_language
    snapshot = dict(schema_version=1, file={k: record[k] for k in ('id', 'filename', 'sha256')},
                    setup=setup, plan=plan, resources=RESOURCE_CONTRACT,
                    output_language=plan.get('research_request', {}).get('output_language', 'zh-CN')
                    if plan else artifact_language(setup))
    if setup['selection']['task_type'] == 'survival':
        # Keep v1 receipts readable without reusing them for an exact-product request.
        from app.domain.survival.contracts import ENGINE
        snapshot['engine_id'] = ENGINE
    fingerprint = digest(snapshot)
    # An explicit request key replays its original outcome. An unkeyed Start
    # may replace a failed attempt, while an active or valid result is shared.
    existing = scoped.find_request(db, project_id, 'statistics_compute', key) if key else None
    if existing:
        if existing['input_digest'] != fingerprint:
            raise StorageError('task_idempotency_conflict', '同一请求标识已用于不同输入。', 409)
        return scoped.public_task(existing)
    matching = db.execute("""SELECT * FROM tasks WHERE project_id=%s AND user_id=%s
        AND task_type='statistics_compute' AND input_digest=%s AND status IN ('queued','running','succeeded')
        ORDER BY created_at DESC LIMIT 1""", (project_id, scoped.user_id, fingerprint)).fetchone()
    if matching:
        # Starting a new request still requires current access, even for an identical historical task.
        return scoped.reuse_request(db, matching, key)
    now = db.execute('SELECT clock_timestamp() AS now').fetchone()['now']
    task = dict(id=str(uuid4()), project_id=project_id, user_id=scoped.user_id, task_type='statistics_compute',
                idempotency_key=key or str(uuid4()), input_digest=fingerprint, input_snapshot=snapshot, workflow_version=WORKFLOW,
                status='queued', phase='compute', revision=1, current_attempt=0, reason_code=None, created_at=now, updated_at=now)
    scoped.insert_task(db, task)
    scoped.append_event(db, task, 'created')
    scoped.enqueue(db, task)
    return scoped.public_task(task)


def retry_in_transaction(store, db, task, expected_revision):
    if task['revision'] != expected_revision:
        raise StorageError('task_revision_conflict', '任务已变化。', 409)
    if task['status'] != 'failed' or task.get('error_code') not in ('storage_unavailable','task_worker_interrupted'):
        raise StorageError('task_transition_invalid', '此统计失败须修正输入或运行环境后重新提交。', 409)
    snapshot = require_snapshot(task)
    row = db.execute('SELECT setup_json FROM analysis_setups WHERE file_id=%s', (snapshot['file']['id'],)).fetchone()
    if not row or json.loads(row['setup_json']) != snapshot['setup']:
        raise source_conflict()
    task.update(status='queued',revision=expected_revision+1,reason_code='retry_requested',error_code=None,
        execution_receipt=None,updated_at=db.execute('SELECT clock_timestamp() AS now').fetchone()['now'])
    store.update_task(db, task, expected_revision); store.append_event(db, task, 'requeued'); store.enqueue(db,task)
    return store.public_task(task)
