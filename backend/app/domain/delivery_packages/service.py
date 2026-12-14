"""Frozen delivery facts and existing fenced packaging tasks."""
from uuid import uuid4
import json
from psycopg.types.json import Jsonb
from app.adapters.research_intake_store import latest_confirmed_requirement
from app.adapters.research_results_store import ResearchResultsStore,identity,now,invalid
from app.domain.bioinformatics.contracts import digest
from app.core.exceptions import StorageError
from app.db.jsonb import jsonb_limit_exceeded
from app.domain.research_intake.service import request_key
from app.domain.bioinformatics.service import append_checkpoint
from .contracts import SnapshotWrite,Selection,AcceptanceWrite
from .reader_files import analysis_member_filenames, analysis_package_filename, native_filename, reader_zip, research_member_filename, summary_title
from .report_figures import REPORT_IMAGE_FORMATS, report_figure_candidates
from .sources import resolve_members,require_document_delivery


def insert(db,table,value):
    if table not in ('delivery_snapshots','delivery_acceptance_events'):raise ValueError()
    db.execute('INSERT INTO '+table+'('+','.join(value)+') VALUES('+','.join(['%s']*len(value))+')',tuple(Jsonb(v) if isinstance(v,(dict,list)) else v for v in value.values()))


def normalized(value):return json.loads(json.dumps(value,default=lambda x:x.isoformat()))


def analysis_member_supported(kind, format):
    """Keep system-generated reconstruction data out of customer releases."""
    formats = {
        'research_report_member': ('docx', 'xlsx'),
        'research_report_figure': REPORT_IMAGE_FORMATS,
        'research_figure_member': REPORT_IMAGE_FORMATS,
    }
    return kind == 'file' or format in formats.get(kind, ())


def member_quality_items(members):
    """Derived warnings follow the selected version of each file, never the next draft."""
    items = set()
    for member in members:
        image = member.get('image')
        selection = member['selection']
        figure = (member['format'] in ('png', 'tiff', 'jpg', 'jpeg', 'svg')
                  or selection['kind'] == 'research_figure_member' or selection.get('figure_mapping') is not None)
        member_id = member['id']
        if image and figure:
            if image['mapping_status'] == 'pending_verification':
                items.add('figure_mapping:' + member_id)
            for key in ('text_verification', 'font_verification', 'semantic_verification'):
                if image.get(key) in ('unknown', 'unverified', 'pending'):
                    items.add(key + ':' + member_id)
        metadata = member['source_metadata']
        if metadata.get('scientific_binding_status') == 'unverified':
            items.add('source_alignment:' + member_id)
        inherited = metadata.get('presentation') or {}
        if metadata.get('source_quality_unresolved') or inherited.get('quality', {}).get('real_compliance') == 'pending':
            items.add('source_quality:' + member_id)
    return items


class DeliveryService(ResearchResultsStore):
    def scope(self,db,project,delivery):
        self.store.require_project(db,project)
        row=db.execute('SELECT * FROM research_deliveries WHERE id=%s AND project_id=%s',(delivery,project)).fetchone()
        if not row or (getattr(self.assets, 'assignment', None) is not None and row['kind'] != 'analysis'):
            raise invalid('research_source_not_found',404)
        return dict(row)

    def row(self,db,project,delivery,identifier):
        self.scope(db,project,delivery)
        row=db.execute('SELECT * FROM delivery_snapshots WHERE id=%s AND project_id=%s AND delivery_id=%s AND user_id=%s',(identifier,project,delivery,self.store.user_id)).fetchone()
        if not row:raise invalid('research_source_not_found',404)
        if digest(row['snapshot_json'])!=row['sha256']:raise invalid()
        return dict(row)

    @staticmethod
    def reader_view(db, snapshot):
        if snapshot.get('delivery_kind') != 'analysis' or snapshot['mode'] != 'complete':
            return snapshot
        names = analysis_member_filenames(db, snapshot['project_id'], snapshot['members'])
        return dict(snapshot, members=[dict(m, display_name=names[m['id']]) for m in snapshot['members']])

    def view(self,row,db=None):
        value=dict(row['snapshot_json'],sha256=row['sha256'])
        project=row['project_id'];delivery=row['delivery_id'];identifier=row['id']
        base=f'/api/v1/projects/{project}/deliveries/{delivery}/snapshots/{identifier}'
        value['members']=[dict(m,download_url=base+'/members/'+m['id']+'/download') for m in value['members']]
        if db is None:
            return value
        generated = member_quality_items(value['members'])
        value['manual_quality_items'] = [item for item in value['quality_items'] if item not in generated]
        return self.reader_view(db, value)

    def get(self,project,delivery,identifier):
        with self.store.connection() as db:return self.view(self.row(db,project,delivery,identifier),db)

    def listing(self,project,delivery,key=None):
        with self.store.connection() as db:
            self.scope(db,project,delivery)
            rows=db.execute('SELECT * FROM delivery_snapshots WHERE project_id=%s AND delivery_id=%s AND user_id=%s AND (%s::text IS NULL OR request_key=%s) ORDER BY revision DESC',(project,delivery,self.store.user_id,key,key)).fetchall()
            if key and not rows:raise invalid('research_source_not_found',404)
            return self.view(rows[0],db) if key else dict(items=[self.view(row,db) for row in rows])

    def prepare_snapshot(self,db,project,delivery,request):
        from app.domain.manuscripts.contracts import blind_review_removed
        if request.mode!='complete':raise blind_review_removed()
        registered=self.scope(db,project,delivery)
        assigned = getattr(self.assets, 'assignment', None) is not None
        if assigned:
            latest = latest_confirmed_requirement(db, project)
            if latest is None or latest['id'] != request.requirement_version_id:
                raise StorageError('delivery_requirement_changed', '交付需关联客户最新正式需求。', 409)
        requirement=db.execute('SELECT * FROM research_requirement_versions WHERE id=%s AND project_id=%s',(request.requirement_version_id,project)).fetchone()
        if not requirement or digest(requirement['content_json'])!=requirement['sha256']:raise invalid('research_source_not_found',404)
        if registered['kind'] not in requirement['content_json']['services']:raise invalid()
        parent=db.execute('SELECT * FROM delivery_snapshots WHERE delivery_id=%s ORDER BY revision DESC LIMIT 1',(delivery,)).fetchone()
        if (parent['revision'] if parent else 0)!=request.expected_revision or (parent['id'] if parent else None)!=request.parent_snapshot_id:
            raise StorageError('delivery_snapshot_changed', '交付已有新版本，请读取最近的快照。', 409)
        if (not parent and request.stage!='first') or (parent and request.stage=='first'):
            raise StorageError('research_revision_conflict', '交付阶段与已有快照不符，请核对当前交付阶段。', 409)
        # Historical blind snapshots stay readable but never seed new ones.
        if parent and parent['snapshot_json'].get('mode')!='complete':raise blind_review_removed()
        round_binding=dict(status='not_applicable',reason=request.opinion_round)
        if bool(request.opinion_round_id)!=bool(request.opinion_round_event_id):raise invalid()
        if request.opinion_round_id:
            from app.domain.review_rounds.service import ReviewRoundService
            round_service=ReviewRoundService(self.assets)
            fixed=round_service.round_row(db,project,request.opinion_round_id)
            event=db.execute('SELECT * FROM review_round_events WHERE id=%s AND round_id=%s AND project_id=%s AND user_id=%s',(request.opinion_round_event_id,fixed['id'],project,self.store.user_id)).fetchone()
            if not event:raise invalid('research_source_not_found',404)
            round_service.validate_event(event)
            root=db.execute('SELECT * FROM manuscripts WHERE id=%s AND project_id=%s AND user_id=%s',(fixed['snapshot_json']['manuscript']['id'],project,self.store.user_id)).fetchone()
            if not root or root['delivery_id']!=delivery:raise invalid()
            selected_roots={m.manuscript_id for m in request.members if m.kind=='manuscript_export'}
            if selected_roots and selected_roots!={root['id']}:raise invalid()
            round_binding=dict(status='fixed_existing_event',round_id=fixed['id'],round_number=fixed['round_number'],round_sha256=fixed['snapshot_sha256'],event_id=event['id'],revision=event['revision'],event_sha256=event['snapshot_sha256'],manuscript=fixed['snapshot_json']['manuscript'])
        members, _, files = resolve_members(self, db, project, registered, request.members, request.mode,
                                            keep_bytes=False)
        if assigned and any(not analysis_member_supported(member['selection']['kind'], member['format']) for member in members):
            raise StorageError('research_source_unsupported', '请仅选择分析报告、图件或可交付的附件。', 422)
        formats={m['format'] for m in members};gaps=['required_format:'+x for x in sorted(set(request.required_formats)-formats)]
        quality = member_quality_items(members)
        quality.update(item for item in request.quality_items if item.strip())
        old=parent['snapshot_json']['members'] if parent else [];oldmap={m['id']:m for m in old};newmap={m['id']:m for m in members}
        changes=dict(added=sorted(set(newmap)-set(oldmap)),removed=sorted(set(oldmap)-set(newmap)),replaced=[],reason=request.change_note)
        return dict(
            schema_version=1, project_id=project, delivery_id=delivery, delivery_kind=registered['kind'],
            revision=request.expected_revision + 1, parent_snapshot_id=request.parent_snapshot_id, stage=request.stage,
            requirement_version_id=request.requirement_version_id, requirement_sha256=requirement['sha256'],
            mode=request.mode, required_formats=sorted(set(request.required_formats)), change_note=request.change_note,
            opinion_round=request.opinion_round, opinion_round_binding=round_binding,
            source_notices=[dict(member_id=m['id'], notices=m['source_metadata']['source_notices'])
                            for m in members if m['source_metadata'].get('source_notices')],
            members=members, gaps=gaps, quality_items=sorted(quality),
            completeness='missing_required' if gaps else 'quality_unresolved' if quality else 'complete',
            changes=changes, source_file_ids=files, acceptance='not_recorded',
        )

    def preview(self, project, delivery, request):
        with self.store.connection() as db:
            snapshot = self.prepare_snapshot(db, project, delivery, request)
            # Account for the two fields added when freezing, without changing the preview digest.
            stored = dict(snapshot, id=str(uuid4()), created_at=now().isoformat(timespec='microseconds'))
            if jsonb_limit_exceeded(db, normalized(stored)):
                raise invalid('research_source_limit_exceeded', 422)
            preview = self.reader_view(db, snapshot)
            if getattr(self.assets, 'assignment', None) is not None:
                return dict(preview, preview_sha256=digest(normalized(preview)))
            return preview

    def freeze(self, project, delivery, request, key):
        with self.store.connection(write=True) as db:
            row, status = self.freeze_in_transaction(db, project, delivery, request, key)
            return self.view(row, db), status

    def freeze_in_transaction(self, db, project, delivery, request, key):
        from app.domain.storage_governance.guards import require_scope_open
        request_key(key)
        sha = digest(request.model_dump(mode='json'))
        self.scope(db, project, delivery)
        self.lock(db, project, 'delivery:' + delivery)
        replay = db.execute('SELECT * FROM delivery_snapshots WHERE delivery_id=%s AND request_key=%s',
                            (delivery, key)).fetchone()
        if replay:
            if replay['request_digest'] != sha:
                raise invalid('research_idempotency_conflict')
            if digest(replay['snapshot_json']) != replay['sha256']:
                raise invalid()
            return dict(replay), 200

        snapshot = self.prepare_snapshot(db, project, delivery, request)
        identifier = identity(project, 'delivery-snapshot', delivery + ':' + key)
        moment = now()
        snapshot.update(id=identifier, created_at=moment.isoformat())
        require_scope_open(db, project, file_ids=snapshot['source_file_ids'])
        row = dict(id=identifier, project_id=project, delivery_id=delivery, user_id=self.store.user_id,
                   revision=snapshot['revision'], parent_snapshot_id=request.parent_snapshot_id,
                   requirement_version_id=request.requirement_version_id, stage=request.stage,
                   request_key=key, request_digest=sha, snapshot_json=normalized(snapshot),
                   sha256=digest(snapshot), created_at=moment)
        if jsonb_limit_exceeded(db, row['snapshot_json']):
            raise invalid('research_source_limit_exceeded', 422)
        insert(db, 'delivery_snapshots', row)
        return row, 201

    def candidates(self,project,delivery):
        with self.store.connection() as db:
            registered=self.scope(db,project,delivery);items=[]
            assigned = getattr(self.assets, 'assignment', None) is not None
            for family in ('report','figure'):
                kind = 'research_' + family + '_member'
                title_column='config_json' if family=='figure' else 'content_json'
                include_report_figures = family == 'report' and registered['kind'] == 'analysis'
                figure_context = ''
                if include_report_figures:
                    figure_context = """, CASE WHEN m.role='zip' AND m.format='zip' THEN jsonb_build_object(
                        'figures', coalesce(v.content_json->'figures','[]'::jsonb), 'language',v.content_json->'language',
                        'reader_report',jsonb_build_object('figures',coalesce(v.content_json#>'{reader_report,figures}','[]'::jsonb)))
                        END AS figure_context,
                        CASE WHEN v.content_json#>>'{reader_report,origin}'='statistics_summary'
                             THEN v.content_json#>>'{finding,content,methods,0,title}' END AS summary_method,
                        v.content_json#>>'{reader_report,sources,0,setup_revision}' AS setup_revision"""
                for row in db.execute(f"SELECT m.*,v.root_id,v.revision,v.created_at AS generated_at,v.{title_column}->>'title' AS title {figure_context} FROM research_{family}_members m JOIN research_{family}_versions v ON v.id=m.{family}_version_id JOIN tasks t ON t.id=v.task_id WHERE m.project_id=%s AND m.user_id=%s AND t.status='succeeded' ORDER BY v.created_at DESC,m.key",(project,self.store.user_id)):
                    if include_report_figures and row['figure_context'] is not None:
                        for figure in report_figure_candidates(row['figure_context']):
                            items.append(dict(
                                selection=dict(kind='research_report_figure', version_id=row['report_version_id'],
                                               member_id=figure['id'], figure_mapping=dict(
                                                   figure_number=str(figure['figure_number']), panel_order=[], caption='', confirmed=False)),
                                label=figure['name'], format=figure['format'], status='succeeded', sha256=figure['sha256'],
                                created_at=row['generated_at'], report_title=row['title'], report_revision=row['revision']))
                    if row['format']=='pdf' or (assigned and not analysis_member_supported(kind, row['format'])):continue
                    label=f"{family} r{row['revision']} {row['key']}"
                    if registered['kind']=='analysis':
                        title = summary_title(row['title'],row['summary_method'],row['setup_revision']) if include_report_figures else row['title']
                        label=research_member_filename(kind,row['format'],title)
                    item = dict(selection=dict(kind=kind, version_id=row[family+'_version_id'], member_id=row['id']),
                                label=label, format=row['format'], status='succeeded', sha256=row['sha256'], created_at=row['generated_at'])
                    if include_report_figures:
                        item['report_revision'] = row['revision']
                    items.append(item)
            if not assigned:
                for row in db.execute("SELECT e.*,v.manuscript_id,v.snapshot_json FROM manuscript_exports e JOIN manuscript_versions v ON v.id=e.version_id JOIN manuscripts m ON m.id=v.manuscript_id JOIN tasks t ON t.id=e.task_id WHERE v.project_id=%s AND v.user_id=%s AND (m.delivery_id=%s OR m.delivery_id IS NULL) AND t.status='succeeded' ORDER BY e.created_at DESC",(project,self.store.user_id,delivery)):
                    try:require_document_delivery(self,db,project,delivery,row['manuscript_id'])
                    except StorageError as exc:
                        if exc.code not in ('research_source_conflict','research_writing_unavailable'):raise
                        continue
                    task=self.store.require_task(db,row['task_id']);binding=task['input_snapshot'].get('presentation',{}).get('binding',{})
                    items.append(dict(selection=dict(kind='manuscript_export',version_id=row['version_id'],manuscript_id=row['manuscript_id'],export_id=row['id']),label=(row['metadata_json'] or {}).get('filename') or row['id'],format='docx',status='succeeded',language=binding.get('language_view',row['snapshot_json']['output_language']),review_mode=binding.get('review_mode','identified'),presentation_id=binding.get('presentation_version_id')))
            for row in db.execute('''SELECT f.*, a.provenance_json AS native_artifact FROM files f
                LEFT JOIN delivery_artifact_sources a ON a.file_id=f.id AND a.project_id=f.project_id
                WHERE f.project_id=%s ORDER BY f.uploaded_at DESC,f.id''', (project,)):
                item = dict(selection=dict(kind='file',file_id=row['id']),label=row['filename'],
                            format=row['filename'].rsplit('.',1)[-1].lower(),status='existing_upload')
                if row['native_artifact']:
                    item.update(status='succeeded', label=native_filename(row['native_artifact']),
                                sha256=row['sha256'], created_at=row['uploaded_at'])
                items.append(item)
            if assigned:
                latest = latest_confirmed_requirement(db, project)
                requirements = [dict(id=latest['id'], version=latest['version'], sha256=latest['sha256'],
                                     created_at=latest['created_at'])] if latest else []
                return dict(items=items, requirements=requirements, opinion_rounds=[])
            requirements=[dict(id=r['id'],version=r['version'],sha256=r['sha256']) for r in db.execute('SELECT id,version,sha256 FROM research_requirement_versions WHERE project_id=%s ORDER BY version DESC',(project,))]
            rounds=[]
            for round_row in db.execute("SELECT r.* FROM review_rounds r JOIN manuscripts m ON m.id=(r.snapshot_json->'manuscript'->>'id') WHERE r.project_id=%s AND r.user_id=%s AND m.delivery_id=%s ORDER BY r.round_number DESC",(project,self.store.user_id,delivery)):
                if digest(round_row['snapshot_json'])!=round_row['snapshot_sha256']:raise invalid()
                events=[]
                for event in db.execute('SELECT * FROM review_round_events WHERE round_id=%s AND project_id=%s AND user_id=%s ORDER BY revision DESC',(round_row['id'],project,self.store.user_id)):
                    if digest(event['snapshot_json'])!=event['snapshot_sha256']:raise invalid()
                    events.append(dict(id=event['id'],revision=event['revision'],kind=event['kind'],sha256=event['snapshot_sha256']))
                rounds.append(dict(id=round_row['id'],round_number=round_row['round_number'],label=round_row['snapshot_json']['title'],events=events))
            return dict(items=items,requirements=requirements,opinion_rounds=rounds)

    def member(self,project,delivery,identifier,member_id):
        with self.store.connection() as db:
            row = self.row(db,project,delivery,identifier)
            member, raw = self.member_bytes(db,row,member_id)
            shown = self.reader_view(db,row['snapshot_json'])
            display = next(m.get('display_name') for m in shown['members'] if m['id'] == member_id)
            return dict(member,filename=display) if display else member,raw

    def member_bytes(self,db,row,member_id):
        snapshot=row['snapshot_json'];member=next((m for m in snapshot['members'] if m['id']==member_id),None)
        if not member:raise invalid('research_source_not_found',404)
        project=row['project_id'];registered=self.scope(db,project,row['delivery_id'])
        current,raws,_=resolve_members(self,db,project,registered,[Selection.model_validate(member['selection'])],snapshot['mode'],frozen_members=[member])
        if current[0]!=member:raise invalid()
        return member,raws[0]

    def acceptance(self,project,delivery,identifier,request,key):
        request_key(key);hashed=digest(request.model_dump(mode='json'))
        with self.store.connection(write=True) as db:
            self.lock(db,project,'delivery-acceptance:'+identifier+':'+key)
            row=self.row(db,project,delivery,identifier)
            if request.snapshot_sha256!=row['sha256']:raise invalid()
            replay=db.execute('SELECT * FROM delivery_acceptance_events WHERE snapshot_id=%s AND request_key=%s',(identifier,key)).fetchone()
            if replay:
                if replay['request_digest']!=hashed:raise invalid('research_idempotency_conflict')
                return replay['event_json'],200
            if (request.kind=='correction')!=(request.corrects_event_id is not None):raise invalid()
            if request.corrects_event_id and not db.execute('SELECT 1 FROM delivery_acceptance_events WHERE id=%s AND snapshot_id=%s',(request.corrects_event_id,identifier)).fetchone():raise invalid('research_source_not_found',404)
            moment=now();event=dict(id=str(uuid4()),snapshot_id=identifier,actor_id=self.store.user_id,actor_kind='current_user',created_at=moment.isoformat(),**request.model_dump(mode='json'))
            insert(db,'delivery_acceptance_events',dict(id=event['id'],snapshot_id=identifier,delivery_id=delivery,project_id=project,user_id=self.store.user_id,snapshot_sha256=row['sha256'],request_key=key,request_digest=hashed,event_json=event,created_at=moment))
            return event,201

    def acceptances(self,project,delivery,identifier):
        with self.store.connection() as db:
            self.row(db,project,delivery,identifier)
            return dict(items=[r['event_json'] for r in db.execute('SELECT event_json FROM delivery_acceptance_events WHERE snapshot_id=%s ORDER BY created_at,id',(identifier,))])

    def package(self,project,delivery,identifier,key=None):
        with self.store.connection(write=key is not None) as db:
            row=self.row(db,project,delivery,identifier)
            if key is not None:request_key(key);self.lock(db,project,'delivery-package:'+identifier)
            existing=db.execute("SELECT * FROM tasks WHERE project_id=%s AND user_id=%s AND task_type='delivery_package' AND input_snapshot->>'snapshot_id'=%s ORDER BY created_at LIMIT 1",(project,self.store.user_id,identifier)).fetchone()
            status=200
            if key is not None:
                requested=self.store.find_request(db,project,'delivery_package','delivery-package:'+digest(key))
                if requested and requested['input_snapshot']['snapshot_id']!=identifier:raise invalid('research_idempotency_conflict')
            if not existing and key is not None:
                from app.domain.research_results.task_contracts import input_version
                snap=dict(schema_version=1,kind='delivery_package',workflow_version='delivery_package_v1',project_id=project,delivery_id=delivery,snapshot_id=identifier,snapshot_sha256=row['sha256'],source_file_ids=row['snapshot_json']['source_file_ids'],real_model_calls=False,real_network_calls=False,output_language='zh-CN')
                moment=now();task_id=identity(project,'delivery-package-task',identifier)
                existing=dict(id=task_id,project_id=project,user_id=self.store.user_id,task_type='delivery_package',idempotency_key='delivery-package:'+digest(key),input_snapshot=snap,input_digest=digest(snap),workflow_version='delivery_package_v1',status='queued',phase='export',revision=1,current_attempt=0,reason_code=None,created_at=moment,updated_at=moment)
                self.store.insert_task(db,existing,validated_file_ids=snap['source_file_ids']);append_checkpoint(db,existing,'check','check',dict(input_version=input_version(existing),stage='frozen_inputs',completed_members=0,total_members=len(row['snapshot_json']['members'])));self.store.append_event(db,existing,'created');self.store.enqueue(db,existing);status=201
            if not existing:return dict(task=None,task_id=None,download_url=None,progress=None),status
            from app.domain.tasks.progress import public_progress
            progress=public_progress(db,existing)
            return dict(task_id=existing['id'],task=self.store.public_task(existing),download_url=f'/api/v1/projects/{project}/deliveries/{delivery}/snapshots/{identifier}/download' if existing['status']=='succeeded' else None,progress=progress),status

    def require_sources(self, db, task, *, progress=None, keep_bytes=True):
        from app.domain.research_results.task_contracts import input_version
        input_version(task);snap=task['input_snapshot'];row=self.row(db,task['project_id'],snap['delivery_id'],snap['snapshot_id'])
        if snap['snapshot_sha256']!=row['sha256']:raise invalid()
        raws = self.require_snapshot_sources(db, row, progress=progress, keep_bytes=keep_bytes)
        return dict(snapshot=self.view(row),raws=raws)

    def require_snapshot_sources(self, db, row, *, progress=None, keep_bytes=True):
        snapshot = row['snapshot_json']
        project_id = row['project_id']
        registered = self.scope(db, project_id, row['delivery_id'])
        selections = [Selection.model_validate(member['selection']) for member in snapshot['members']]
        members, raws, files = resolve_members(self, db, project_id, registered, selections, snapshot['mode'],
                                               progress, frozen_members=snapshot['members'], keep_bytes=keep_bytes)
        if members != snapshot['members'] or files != snapshot['source_file_ids']:
            raise invalid()
        return raws

    def publish(self,db,task,checkpoint,moment,prepared,*,progress):
        if len(prepared['members'])!=1 or prepared['members'][0]['format']!='zip':raise invalid()
        progress();previous=task['revision'];task.update(status='succeeded',phase='verify',revision=previous+1,updated_at=moment,reason_code=None,error_code=None)
        append_checkpoint(db,task,'done','done',{**checkpoint['state_json'],'stage':'published','completed_members':checkpoint['state_json'].get('total_members',0),'result_id':task['input_snapshot']['snapshot_id']},checkpoint)
        self.store.finish_attempt(db,task);self.store.update_task(db,task,previous);self.store.append_event(db,task,'succeeded');return self.store.public_task(task)

    def download(self,project,delivery,identifier):
        with self.store.connection() as db:
            row = self.row(db,project,delivery,identifier)
            return self.reader_package(db,row) if getattr(self.assets,'assignment',None) is not None else self.package_bytes(db,row)

    def reader_package(self,db,row):
        from hashlib import sha256

        snapshot = row['snapshot_json']
        if snapshot['mode'] != 'complete' or snapshot.get('delivery_kind') != 'analysis':
            return self.package_bytes(db,row)
        _, stored = self.package_bytes(db,row)
        members = snapshot['members']
        names = analysis_member_filenames(db,row['project_id'],members)
        raw = reader_zip(stored,members,names)
        return dict(filename=analysis_package_filename(snapshot),sha256=sha256(raw).hexdigest(),size_bytes=len(raw)),raw

    def ready_package(self,db,row):
        return db.execute('''SELECT * FROM tasks WHERE project_id=%s AND user_id=%s AND task_type='delivery_package'
            AND input_snapshot->>'snapshot_id'=%s AND status='succeeded' ''',
            (row['project_id'],self.store.user_id,row['id'])).fetchone()

    def package_bytes(self,db,row):
        task=self.ready_package(db,row)
        if not task:raise invalid('research_source_incomplete',409)
        self.require_sources(db, task, keep_bytes=False)
        cp=db.execute('SELECT * FROM task_checkpoints WHERE task_id=%s ORDER BY seq DESC LIMIT 1',(task['id'],)).fetchone()
        member=cp['state_json']['prepared']['members'][0]
        from app.adapters.bio_analysis_store import object_by_key
        from app.adapters.research_objects import ResearchObjects
        obj=object_by_key(db,row['project_id'],self.store.user_id,member)
        raw=ResearchObjects(self.assets.directory).read(obj)
        from app.domain.research_results.report_package import verify_package
        verify_package(raw)
        return dict(filename='delivery-'+row['id']+'.zip',sha256=member['sha256'],size_bytes=member['size_bytes']),raw


def run_delivery_package_task(task_id,task_revision,**kwargs):
    from app.domain.research_results.execution import run_research_task
    return run_research_task(task_id,task_revision,task_type='delivery_package',**kwargs)
