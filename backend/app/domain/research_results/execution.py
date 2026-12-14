"""Offline research outputs use the existing fenced task/ledger transaction."""
import hashlib
from contextlib import contextmanager
import json
import logging
import os
from pathlib import Path
import re
from threading import Event,Thread,BoundedSemaphore
from time import monotonic
from uuid import UUID,uuid5

from app.adapters.task_execution_store import TaskExecutionStore,LeaseLost
from app.adapters.task_store import DatasetTaskAssets
from app.adapters.research_results_store import invalid
from app.adapters.research_objects import ResearchObjects
from app.domain.bioinformatics.contracts import canonical
from app.domain.bioinformatics.service import append_checkpoint
from app.domain.bioinformatics.analysis_execution import _staging,_receipt
from app.domain.storage_governance.bio_manifest import admit_bio_manifest,settle_bio_manifest
from app.domain.storage_governance.deterministic import explicit_retry,authorize_rebuild,STORAGE_RETRY_CODES
from app.core.exceptions import StorageError
from app.domain.tasks.publication_transaction import PublicationFailed
from .task_contracts import input_version,RESEARCH_TASKS
from app.domain.statistics_reader_reports.legacy_exports import is_reader_export, input_identity, LEGACY_TASKS

_SERIAL_RESEARCH_WORKER=BoundedSemaphore(1)
logger=logging.getLogger(__name__)

# Only definite source-domain refusals may commit the read-only validation
# phase. Database/storage availability and unknown exceptions still roll back.
SOURCE_REJECTIONS=frozenset(('research_source_conflict','research_source_not_found',
    'research_source_incomplete','research_source_unsupported','research_locator_invalid',
    'delivery_source_mismatch','delivery_member_source_conflict','delivery_member_file_changed',
    'delivery_member_source_missing','delivery_member_source_incomplete','delivery_member_duplicate',
    'research_source_limit_exceeded','research_fact_unresolved','research_figure_limit_exceeded','research_figure_renderer_retired',
    'research_export_limit_exceeded','research_output_invalid','research_revision_conflict',
    'research_writing_unavailable','manuscript_source_not_visible','bio_input_integrity_changed','bio_source_conflict',
    'bio_version_not_found','bio_processed_not_found','bio_figure_not_found','bio_member_not_found',
    'bio_output_invalid','bio_result_not_ready','source_conflict','task_source_conflict',
    'report_changed','report_missing','report_source_changed','report_source_conflict',
    'pdf_source_not_found','pdf_source_not_ready','file_missing','external_evidence_not_found'))


class _SourceRejected(Exception):
    def __init__(self,code):self.code=code


def service_for(db,task,repository):
    if task['task_type']=='research_fact_draft':
        from app.domain.report_collections.service import scoped_store
        from .candidates import ResearchCandidateService

        # A new version rereads its base manuscript through the owner's material filter.
        owner = db.execute('SELECT role FROM users WHERE id=%s AND active', (task['user_id'],)).fetchone()
        if owner is None:
            raise StorageError('task_owner_unavailable', '任务所属账号或项目已不可用。', 409)
        assets = scoped_store(task['user_id'], repository.config, repository.assets.directory)
        assets.customer = owner['role'] == 'customer'
        return ResearchCandidateService(assets)
    assets=DatasetTaskAssets(task['user_id'],repository.config,repository.assets.directory)
    if is_reader_export(task):
        from app.domain.statistics_reader_reports.legacy_exports import StatisticsLegacyReportService
        return StatisticsLegacyReportService(assets)
    if task['task_type']=='delivery_package':
        from app.domain.delivery_packages.service import DeliveryService
        return DeliveryService(assets)
    if task['task_type']=='research_figure':
        from .figures import ResearchFigureService
        return ResearchFigureService(assets)
    if task['task_type']=='research_report':
        from .reports import ResearchReportService
        return ResearchReportService(assets)
    raise invalid()


def task_sources(service, db, task, *, render=False, progress=None):
    # Only the ZIP writer consumes all member bytes. Each other phase still checks every hash.
    if task['task_type'] == 'delivery_package':
        return service.require_sources(db, task, progress=progress, keep_bytes=render)
    return service.require_sources(db, task, progress=progress)


def checkpoint_for(db,task):
    row=db.execute('SELECT * FROM task_checkpoints WHERE task_id=%s ORDER BY seq DESC LIMIT 1',(task['id'],)).fetchone()
    if not row or row['state_json'].get('input_version')!=(input_identity(task) if is_reader_export(task) else input_version(task)):raise invalid()
    return dict(row)


def result_identifier(task):
    snapshot=task['input_snapshot']
    if is_reader_export(task):return snapshot['reader_export']['report_version_id']
    return snapshot.get('figure_version_id') or snapshot.get('report_version_id') or snapshot.get('snapshot_id') or snapshot['candidate_id']


class ResearchExecution:
    def __init__(self,repository,staging_root):self.repository=repository;self.staging_root=Path(staging_root).resolve()

    @contextmanager
    def source_transaction(self,lease):
        failed=None
        with self.repository.connection(write=True) as db:
            try:
                yield db
            except _SourceRejected as exc:
                # checked() is first in each writer phase. Its source readers
                # only read business state; their sole writes renew this lease.
                # Keep those renewals and the exact rejection in one commit.
                task=self.repository.require_lease(db,lease)
                self.repository._finish(db,task,'failed',exc.code)
                from app.adapters.task_store import TaskStore
                failed=TaskStore.public_task(task)
        if failed is not None:raise PublicationFailed(failed)

    def checked(self,db,lease,checkpoint=None):
        task=self.repository.require_lease(db,lease);self.repository.require_owner(db,task)
        from app.adapters.task_execution_store import LEASE_SECONDS
        last_renewal=None;renewal_interval=min(1.0,LEASE_SECONDS/4)
        def progress(*,force=False):
            nonlocal last_renewal
            # Hashing calls this for every MiB. Only lease SQL is coalesced;
            # each validation/transaction boundary still forces the live fence.
            if not force and last_renewal is not None and monotonic()-last_renewal<renewal_interval:return
            updated=db.execute("""UPDATE task_attempts a SET heartbeat_at=clock_timestamp(),lease_expires_at=clock_timestamp()+(%s*interval '1 second') FROM tasks t
                WHERE t.id=%s AND t.id=a.task_id AND t.current_attempt=%s AND a.attempt_no=t.current_attempt
                AND t.task_type IN ('research_figure','research_report','research_fact_draft','delivery_package','word_report','collection_word_report') AND t.status='running' AND a.status='running'
                AND a.lease_owner=%s AND a.lease_expires_at>clock_timestamp()
                RETURNING a.heartbeat_at,a.lease_expires_at""",(LEASE_SECONDS,lease.task_id,lease.attempt_no,lease.lease_owner))
            if updated.rowcount!=1:raise LeaseLost()
            progress.renewed=dict(updated.fetchone())
            last_renewal=monotonic()
        if task['task_type'] in LEGACY_TASKS:
            service_for(db,task,self.repository).association(db,task)
        progress(force=True)
        cp=checkpoint_for(db,task)
        if checkpoint is not None and checkpoint['id']!=cp['id']:raise invalid()
        service=service_for(db,task,self.repository)
        try:
            payload = task_sources(service, db, task, progress=progress)
        except StorageError as exc:
            if exc.code not in SOURCE_REJECTIONS or not 400<=exc.status<500:raise
            raise _SourceRejected(exc.code) from exc
        progress(force=True)
        return task,cp,service,payload,progress

    def prepare(self,lease,checkpoint,result,output):
        with self.source_transaction(lease) as db:
            task,cp,_,payload,progress=self.checked(db,lease,checkpoint)
            if cp['next_node']!='check':raise invalid()
        if task['task_type']=='research_figure':
            from app.adapters.research_figure_render import validate_figure_result
            try:validate_figure_result(payload,result,output)
            except (ValueError,KeyError,TypeError,OSError) as exc:raise invalid('research_output_invalid',422) from exc
        identifier=result_identifier(task);objects=ResearchObjects(self.repository.assets.directory);members=[];leaves=[];keys=set();total=0
        directory=Path(output).resolve()
        for item in result['outputs']:
            path=Path(item['path']);size=item['size_bytes'];key=item['key']
            if (not re.fullmatch('[A-Za-z0-9_-]{1,100}',key) or key in keys or not path.is_absolute() or path.is_symlink()
                    or path.resolve().parent!=directory or not path.is_file() or type(size) is not int or not 0<size<=268435456
                    or path.stat().st_size!=size or hashlib.sha256(path.read_bytes()).hexdigest()!=item['sha256']):raise invalid('research_output_invalid',422)
            total+=size
            if total>536870912 or len(members)>=256:raise invalid('research_source_limit_exceeded',422)
            record=dict(object_key=f'{objects.prefix}/{identifier}/{item["sha256"]}.bin',sha256=item['sha256'],size_bytes=size);objects.path(record['object_key'])
            properties=item.get('properties',{})
            if not isinstance(properties,dict) or len(canonical(properties))>1024**2:raise invalid('research_output_invalid',422)
            members.append(dict(id=str(uuid5(UUID(identifier),'member:'+key)),**{k:item[k] for k in ('key','role','format')},**record,properties=properties))
            leaves.append(dict(path=str(path),record=record));keys.add(key)
        if not members or {p.resolve() for p in directory.iterdir()}!={Path(l['path']).resolve() for l in leaves}:raise invalid('research_output_invalid',422)
        manifest={**result['manifest'],'members':[{k:v for k,v in m.items() if k!='object_key'} for m in members]}
        prepared=dict(input_sha256=task['input_digest'],members=members,manifest=manifest)
        ref=objects.describe(identifier,canonical(manifest),json=True);prepared['manifest_ref']=ref
        unique={l['record']['object_key']:l for l in leaves};prefix=task['task_type']+':'+identifier+':'
        entries=[(task['task_type'],prefix+'leaf:'+l['record']['sha256'],l['record']) for l in unique.values()]
        entries.append((task['task_type'],prefix+'manifest',ref))
        with self.source_transaction(lease) as db:
            task,cp,_,_,progress=self.checked(db,lease,checkpoint)
            db.execute('SAVEPOINT research_admission')
            try:
                rows=admit_bio_manifest(db,self.repository.assets.directory,task,entries,progress=progress)
            except StorageError as exc:
                if exc.code not in ('storage_quota_exceeded','storage_disk_insufficient'):raise
                # Admission writes provisional reservations before checking the
                # aggregate limit. Undo those rows, retaining the last still-live
                # renewal obtained while this transaction held the writer lock.
                # Otherwise rollback erases renewal and recovery misclassifies a
                # deterministic quota denial as a crashed worker.
                renewed=progress.renewed
                db.execute('ROLLBACK TO SAVEPOINT research_admission')
                db.execute('RELEASE SAVEPOINT research_admission')
                restored=db.execute("""UPDATE task_attempts a SET heartbeat_at=%s,lease_expires_at=%s FROM tasks t
                    WHERE a.task_id=%s AND a.attempt_no=%s AND a.lease_owner=%s AND a.status='running'
                    AND t.id=a.task_id AND t.current_attempt=a.attempt_no AND t.status='running'
                    AND %s>clock_timestamp()""",(renewed['heartbeat_at'],renewed['lease_expires_at'],
                    lease.task_id,lease.attempt_no,lease.lease_owner,renewed['lease_expires_at']))
                if restored.rowcount!=1:raise LeaseLost()
                task=self.repository.require_lease(db,lease)
                self.repository._finish(db,task,'failed',exc.code)
                from app.adapters.task_store import TaskStore
                return TaskStore.public_task(task)
            db.execute('RELEASE SAVEPOINT research_admission')
            state={**cp['state_json'],**({'stage':'publishing'} if task['task_type'] in ('delivery_package','research_report',*LEGACY_TASKS) else {}),'prepared':prepared,'prepared_leaves':list(unique.values()),
                'prepared_reservations':[{k:r[k] for k in ('id','namespace','project_id','owner_id','task_id','kind','operation_key','object_key','size_bytes','sha256')} for r in rows]}
            phase_task=dict(task,updated_at=self.repository.now(db)) if task['task_type'] in ('delivery_package','research_report',*LEGACY_TASKS) else task
            cp=append_checkpoint(db,phase_task,'publish','publish',state,cp);progress(force=True)
        return self.publish(lease,cp)

    def staging_path(self,task,path):
        candidate=Path(path)
        if not candidate.is_absolute() or not candidate.resolve().is_relative_to(self.staging_root/task['id']):raise invalid('research_output_invalid',422)
        for part in [candidate,*candidate.parents]:
            if part.is_symlink() or getattr(part,'is_junction',lambda:False)():raise invalid('research_output_invalid',422)
        return candidate

    def publish(self,lease,checkpoint):
        with self.source_transaction(lease) as db:
            task,cp,_,_,progress=self.checked(db,lease,checkpoint)
            if cp['next_node']!='publish':raise invalid()
            state=cp['state_json'];prepared=state['prepared']
            if prepared['input_sha256']!=task['input_digest']:raise invalid()
            if explicit_retry(db,task):
                identifier=result_identifier(task);kind=task['task_type']
                authorize_rebuild(db,self.repository.assets.directory,task,allowed={kind:('research-results',identifier,re.escape(kind+':'+identifier+':')+r'(?:leaf:[0-9a-f]{64}|manifest)')},progress=progress)
            progress(force=True)
        objects=ResearchObjects(self.repository.assets.directory)
        for leaf in state['prepared_leaves']:
            if objects.path(leaf['record']['object_key']).exists():objects.read(leaf['record'])
            else:objects.write(leaf['record'],self.staging_path(task,leaf['path']).read_bytes())
        objects.write(prepared['manifest_ref'],canonical(prepared['manifest']))
        with self.source_transaction(lease) as db:
            task,cp,service,_,progress=self.checked(db,lease,checkpoint)
            settle_bio_manifest(db,self.repository.assets.directory,task,state['prepared_reservations'],progress=progress)
            progress(force=True)
            # Publication's member writes and final finish fence are never
            # throttled, even when they follow validation within one second.
            return service.publish(db,task,cp,max(self.repository.now(db),task['updated_at']),prepared,progress=lambda:progress(force=True))


def run_research_task(task_id,task_revision,*,task_type,config=None,directory=None,engine=None,staging_directory=None):
    # A process runs one resource-bounded research slice at a time. Production
    # worker deployment additionally has concurrency=1 and a 4 GiB cgroup cap.
    with _SERIAL_RESEARCH_WORKER:
        return _run_research_task(task_id,task_revision,task_type=task_type,config=config,directory=directory,engine=engine,staging_directory=staging_directory)


def _run_research_task(task_id,task_revision,*,task_type,config=None,directory=None,engine=None,staging_directory=None):
    if task_type not in (*RESEARCH_TASKS,*LEGACY_TASKS):raise ValueError('Unknown research task')
    repository=TaskExecutionStore(config=config,directory=directory);lease=repository.claim(task_id,task_revision,task_type=task_type)
    if lease is None:return None
    stop,lost=Event(),Event();attempt=None
    def heartbeat():
        while not stop.wait(10):
            try:
                if not repository.heartbeat(lease):lost.set();return
            except StorageError:pass
    thread=Thread(target=heartbeat,daemon=True);thread.start()
    try:
        from app.core.config import local_config
        staging=staging_directory or os.environ.get('PAPERASSIST_RESEARCH_STAGING_DIR') or local_config().get('PAPERASSIST_RESEARCH_STAGING_DIR')
        if not staging:raise invalid('research_environment_unavailable',409)
        try:attempt,output=_staging(repository,lease,staging)
        except StorageError as exc:
            if exc.code=='bio_environment_unavailable':raise invalid('research_environment_unavailable',409) from exc
            raise
        root=attempt.parent.parent;execution=ResearchExecution(repository,root)
        if task_type in ('delivery_package','research_report',*LEGACY_TASKS):
            with repository.connection(write=True) as db:
                task=repository.require_lease(db,lease);repository.require_owner(db,task);cp=checkpoint_for(db,task)
                if cp['next_node']=='check':
                    append_checkpoint(db,dict(task,updated_at=repository.now(db)),'check','check',{**cp['state_json'],'stage':'source_verification'},cp)
        # Initial validation can hash a large source closure. Keep it read-only
        # so the independent heartbeat can renew the lease while it runs.
        # Prepare/publish still revalidate under their fenced writer phases.
        with repository.connection() as db:
            task=repository.require_lease(db,lease);repository.require_owner(db,task);cp=checkpoint_for(db,task)
            payload = task_sources(service_for(db, task, repository), db, task, render=cp['next_node'] == 'check')
        if task_type in ('delivery_package','research_report',*LEGACY_TASKS) and cp['next_node']=='check':
            with repository.connection(write=True) as db:
                task=repository.require_lease(db,lease);repository.require_owner(db,task)
                if checkpoint_for(db,task)['id']!=cp['id']:raise invalid()
                counts=dict(completed_members=len(payload['raws'])) if task_type=='delivery_package' else dict(table_count=len(payload['tables']),figure_count=len(payload['figures']))
                cp=append_checkpoint(db,dict(task,updated_at=repository.now(db)),'check','check',{**cp['state_json'],**counts,'stage':'organizing_existing_members' if task_type=='delivery_package' else 'organizing_report_inputs'},cp)
                cp=append_checkpoint(db,dict(task,updated_at=repository.now(db)),'check','check',{**cp['state_json'],'stage':'writing_package' if task_type=='delivery_package' else 'rendering_report_and_package'},cp)
        if cp['next_node']=='publish':return execution.publish(lease,cp)
        if cp['next_node']!='check':raise invalid()
        if task_type=='research_figure':
            from app.adapters.research_figure_render import execute_research_figure
            raws=payload.pop('raws')
            for index, panel in enumerate(payload['panels']):
                path = attempt / f'input_{index}.bin'
                path.write_bytes(raws[index])
                panel['path'] = str(path.resolve())
            del raws
            render=engine or execute_research_figure
        elif task_type in ('research_report',*LEGACY_TASKS):
            from app.adapters.research_report_render import stage_report_payload
            from .report_renderer import frozen_report_renderer
            payload=stage_report_payload(payload,attempt)
            frozen=task['input_snapshot'].get('reader_export',task['input_snapshot'])['renderer_identity']
            render=engine or frozen_report_renderer(frozen)
        elif task_type=='delivery_package':
            from app.domain.delivery_packages.render import render_delivery_package
            render=engine or render_delivery_package
        else:
            from .fact_draft import render_fact_draft
            render=engine or render_fact_draft
        _receipt(attempt, lease, 'running_research')
        result = render(payload, output)
        del payload
        if task_type in ('research_report',*LEGACY_TASKS):
            with repository.connection(write=True) as db:
                task=repository.require_lease(db,lease);repository.require_owner(db,task)
                cp=append_checkpoint(db,dict(task,updated_at=repository.now(db)),'check','check',{**cp['state_json'],'stage':'render_and_package_complete'},cp)
        if lost.is_set():raise LeaseLost()
        response=execution.prepare(lease,cp,result,output)
        try:_receipt(attempt,lease,response['status'])
        except OSError:logger.warning('research receipt unavailable task_id=%s',task_id)
        return response
    except PublicationFailed as exc:
        try:_receipt(attempt,lease,'failed_'+exc.task['error_code'])
        except OSError:pass
        return exc.task
    except LeaseLost:
        try:_receipt(attempt,lease,'lease_lost')
        except OSError:pass
        return None
    except Exception as exc:
        from app.core.errors import PUBLIC_CODES
        if task_type in LEGACY_TASKS:
            from app.domain.statistics_reader_reports.validation import numeric_failure
            exc=numeric_failure(exc) or exc
        code=exc.code if isinstance(exc,StorageError) and exc.code in PUBLIC_CODES else ('storage_unavailable' if isinstance(exc,OSError) else 'task_execution_failed')
        logger.warning('research task failed task_id=%s code=%s',task_id,code)
        try:_receipt(attempt,lease,'failed_'+code)
        except OSError:pass
        try:
            receipt=getattr(exc,'execution_receipt',None) if task_type in LEGACY_TASKS else None
            if receipt is not None:return repository.fail(lease,code,execution_receipt=receipt)
            return repository.fail(lease,code)
        except LeaseLost:return None
    finally:stop.set();thread.join(timeout=1)


def run_research_figure_task(task_id,task_revision,**kwargs):return run_research_task(task_id,task_revision,task_type='research_figure',**kwargs)


def run_research_report_task(task_id,task_revision,**kwargs):return run_research_task(task_id,task_revision,task_type='research_report',**kwargs)


def run_research_candidate_task(task_id,task_revision,**kwargs):return run_research_task(task_id,task_revision,task_type='research_fact_draft',**kwargs)


def source_current(db,task):
    try:
        from app.core.config import get_data_dir
        class Repository:config=db.config;assets=type('Assets',(),{'directory':get_data_dir()})()
        task_sources(service_for(db, task, Repository()), db, task)
        return True
    except Exception:return False


def recovery_actions(db,task):
    if task['status']!='failed':return []
    retry_codes=STORAGE_RETRY_CODES|{'research_environment_unavailable','research_render_timeout'}
    if is_reader_export(task):retry_codes=retry_codes|{'numeric_timeout'}
    error=task.get('error_code')
    retryable=error in retry_codes
    if error=='research_source_conflict' and (task['task_type']=='research_report' or is_reader_export(task)):
        from .report_renderer import is_archived_renderer
        snapshot=task['input_snapshot']
        if not is_archived_renderer(snapshot.get('reader_export',snapshot).get('renderer_identity')):return []
        try:retryable=checkpoint_for(db,task)['next_node'] in ('check','publish')
        except StorageError:return []
    return ['retry'] if retryable and source_current(db,task) else []


def retry_in_transaction(store,db,task,expected_revision):
    from app.adapters.research_results_store import now
    from app.adapters.task_store import TaskStore
    from .figures import customer_figure_entrypoint
    from .paper_figure_assembly import require_available_originals

    if task['revision']!=expected_revision or 'retry' not in recovery_actions(db,task):raise invalid('research_revision_conflict')
    if entrypoint := customer_figure_entrypoint(task):
        snapshot = task['input_snapshot']
        config = snapshot['config']
        root_id = config['root_id'] or snapshot['figure_version_id']
        latest = db.execute('''SELECT id FROM research_figure_versions WHERE project_id=%s AND user_id=%s AND root_id=%s
            ORDER BY revision DESC LIMIT 1''', (task['project_id'], task['user_id'], root_id)).fetchone()
        if not latest or latest['id'] != snapshot['figure_version_id']:
            raise invalid('research_revision_conflict')
        file_ids = [panel['source']['source_id'] for panel in config['panels']]
        require_available_originals(db, task['project_id'], task['user_id'], entrypoint, file_ids, root_id)
    previous=task['revision'];task.update(status='queued',revision=previous+1,updated_at=now(),reason_code='retry_requested',error_code=None)
    TaskStore.update_task(db,task,previous);task['_retry_reason']='manual_retry';TaskStore.append_event(db,task,'requeued');TaskStore.enqueue(db,task)
    return TaskStore.public_task(task)
