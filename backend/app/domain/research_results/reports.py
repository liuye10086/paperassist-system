"""Fixed report intents and atomic multi-format publication."""
from contextlib import nullcontext
import json

from app.adapters.research_results_store import ResearchResultsStore,base,insert,identity,now,invalid
from app.adapters.research_objects import ResearchObjects
from app.adapters.bio_analysis_store import scoped_object,object_by_key
from app.adapters.analysis_request_receipts import read_receipt,bind_receipt,target
from app.domain.bioinformatics.contracts import digest
from app.domain.bioinformatics.service import require_key,append_checkpoint
from .contracts import ResearchReportRequest
from .sources import ResearchSourceReader
from .findings import ResearchFindingService
from .figures import ResearchFigureService
from .report_tables import _collect_tables_in_phase
from app.domain.source_byte_verification import VerificationPhase, require_phase, phase_guard
from .task_contracts import input_version
from app.adapters.research_method_text import METHOD_PRESENTATION_VERSION
from app.core.exceptions import StorageError


OUTPUT_POLICY='no_generated_pdf_v1'


def report_renderer_identity(content):
    """Use the statistical layout for native reports and direct statistical findings."""
    sources = content['finding']['content']['sources']
    if sources and all(s['source_kind'] in ('statistics_report_context', 'analysis_run') for s in sources):
        from app.domain.statistics_reader_reports.render import renderer_identity
    else:
        from app.adapters.research_report_render import renderer_identity
    return renderer_identity()


def narrative_required(language):
    message=('Generate a reader narrative for this report before exporting.' if language=='en'
             else '请先生成此报告的详细解读，再导出报告。')
    return StorageError('reader_report_narrative_required',message,409)


class ResearchReportService(ResearchResultsStore):
    def freeze(self,db,project,request,*,progress=None,attach_reader=True):
        with VerificationPhase(db,self.assets,project) as phase:
            return self._freeze_in_phase(db,project,request,phase=phase,progress=progress,attach_reader=attach_reader)

    @phase_guard
    def _freeze_in_phase(self,db,project,request,*,phase,progress=None,frozen_pdf_id=None,legacy_content=False,
                         attach_reader=True,legacy_table_schema=False,collection_snapshot=None):
        require_phase(phase,db,self.assets,project)
        if progress is not None:progress()
        reader=ResearchSourceReader(self.assets)
        found=self.require(db,'research_finding_versions',project,request.finding_version_id)
        # One complete validation of this binding already checks the finding's
        # exact source closure. Pin the row read above, then only format its view.
        material = {}
        selection = dict(source_kind='research_finding_version', source_id=found['id'], sha256=found['content_sha256'])
        binding = reader._read_source_in_phase(project, selection, db=db, phase=phase, progress=progress, export=material)
        if collection_snapshot is not None:
            from app.domain.report_collections.contracts import verify_collection_contents
            verify_collection_contents(collection_snapshot, material.get('collection_snapshot'))
        verified=self.verify_content(found)
        if binding.content!=verified:raise invalid()
        finding=ResearchFindingService.format_view(found,verified)
        if len(finding['content']['claims'])>100:raise invalid('research_export_limit_exceeded',422)
        figures=[];images=[];files=[];bindings=[binding]
        from .report_tables import source_closure
        native=[source for source in source_closure(finding['content']['sources']) if source['source_kind']=='bio_report_context']
        native_material=None
        statistics_material=None
        if native:
            if len(native)!=1 or len(finding['content']['sources'])!=1 or finding['content']['sources'][0]['source_kind']!='bio_report_context' or request.figure_version_ids:
                raise invalid('research_source_conflict',422)
            native_material = material
            if native_material.get('language') != request.language:
                raise invalid('research_source_conflict',422)
            figures=native_material['figures'];images=native_material['images'];files=native_material['files']
        statistics=[source for source in source_closure(finding['content']['sources']) if source['source_kind']=='statistics_report_context']
        if statistics:
            if (len(statistics)!=1 or len(finding['content']['sources'])!=1
                    or finding['content']['sources'][0]['source_kind']!='statistics_report_context' or request.figure_version_ids):
                raise invalid('research_source_conflict',422)
            from app.domain.statistics_reader_reports.service import StatisticsReaderReportService
            statistics_service=StatisticsReaderReportService(self.assets)
            statistics_id=statistics[0]['source_id']
            statistics_material = material
            if statistics_material.get('language') != request.language:
                raise invalid('research_source_conflict',422)
            if statistics_material.get('summary_only') and (
                    not attach_reader or request.reader_narrative_id or request.root_id
                    or request.title != statistics_material['title']
                    or not statistics_service.prepared_finding(db,project,statistics_id,request.finding_version_id)):
                raise invalid('research_source_conflict',422)
            figures=statistics_material['figures'];images=statistics_material['images'];files=statistics_material['files']
        for index,identifier in enumerate(request.figure_version_ids,1):
            svc=ResearchFigureService(self.assets);view=svc._get_in_phase(db,project,identifier,phase=phase,progress=progress)
            if view['task']['status']!='succeeded':raise invalid('research_source_incomplete',422)
            source=reader._read_source_in_phase(project,dict(source_kind='research_figure_version',source_id=identifier),db=db,phase=phase,progress=progress);bindings.append(source)
            fixed=dict(id=identifier,config=view['config'],manifest_sha256=view['manifest_sha256'])
            figures.append(fixed);selected=None;selected_member=None
            for member in view['members']:
                if progress is not None:progress()
                # get() has just checked the complete fixed source closure and
                # member manifest. Re-read each exact member's own bytes once;
                # do not rescan the upstream raw matrices for every format.
                saved=self.require(db,'research_figure_members',project,member['id'])
                if saved['figure_version_id']!=identifier:raise invalid()
                obj=scoped_object(db,project,self.store.user_id,saved['storage_object_id'])
                if any(obj[k]!=member[k] or saved[k]!=member[k] for k in ('sha256','size_bytes')):raise invalid()
                raw=ResearchObjects(self.assets.directory).read(obj)
                if progress is not None:progress()
                if legacy_content or member['format']!='pdf':
                    files.append(dict(name=f'figures/figure_{index:02d}/'+member['key']+'.'+member['format'],raw=raw))
                priority={'png':0,'tiff':1,'svg':2,'pdf':3}
                if member['role']=='figure' and member['format'] in priority and (selected_member is None or priority[member['format']]<priority[selected_member['format']]):
                    selected=raw;selected_member=member
            if selected is None:raise invalid('research_source_unsupported',422)
            fixed['document_image']={k:selected_member[k] for k in ('key','format','sha256')}
            # The figure service has revalidated the task's caption facts
            # against their sources. Only forward manifest facts that match it.
            caption_facts=view['manifest'].get('caption_facts',[])
            task=self.store.require_task(db,view['task_id'])
            if caption_facts!=task['input_snapshot']['caption_facts']:raise invalid()
            images.append(dict(config=view['config'],raw=selected,format=selected_member['format'],caption_facts=caption_facts))
        from .statistics_package import statistics_reproduction_files
        if statistics_material is None:
            files.extend(statistics_reproduction_files(finding['content']['sources']))
        if statistics_material is not None:
            tables,table_raws=statistics_material['tables'],statistics_material['table_raws']
        elif native_material is None:
            tables,table_raws=_collect_tables_in_phase(reader,db,project,finding['content']['sources'],phase=phase,progress=progress,
                                                      legacy_table_schema=legacy_table_schema)
        else:
            tables,table_raws=native_material['tables'],native_material['table_raws']
        pdf=None
        if frozen_pdf_id:
            if progress is not None:progress()
            if not request.root_id:raise invalid('research_source_conflict',422)
            from app.domain.pdf_exports.service import PdfExportService
            service=PdfExportService(self.assets);row=service.row(db,project,frozen_pdf_id)
            member=db.execute('SELECT m.*,v.root_id,v.finding_version_id,v.content_json FROM research_report_members m JOIN research_report_versions v ON v.id=m.report_version_id WHERE m.id=%s AND m.project_id=%s',(row['source_id'],project)).fetchone()
            if (row['source_kind']!='research_report' or not member or member['root_id']!=request.root_id or member['finding_version_id']!=request.finding_version_id
                or [f['id'] for f in member['content_json']['figures']]!=request.figure_version_ids or member['content_json']['title']!=request.title
                or member['content_json']['language']!=request.language):raise invalid()
            metadata,raw=service.download(project,frozen_pdf_id,progress=progress)
            pdf=dict(id=row['id'],source_id=row['source_id'],sha256=metadata['sha256'],source_report_version_id=member['report_version_id'])
            files.append(dict(name='analysis.pdf',raw=raw))
        content=dict(schema_version=1,method_presentation_version=METHOD_PRESENTATION_VERSION,title=request.title,language=request.language,finding=finding,figures=figures,tables=tables,
            real_model_calls=0)
        # Historical content kept this key even when no PDF was selected.
        # Preserve it only when replaying the original frozen output policy.
        if legacy_content:content['included_pdf']=pdf
        content=json.loads(json.dumps(content,default=lambda value:value.isoformat()))
        if attach_reader and request.reader_narrative_id:
            from app.domain.reader_reports.service import ReaderReportService
            record=ReaderReportService(self.assets).record_for(db,project,request.reader_narrative_id,content)
            content['reader_report']=record
        elif (attach_reader and statistics_material is not None
              and statistics_service.prepared_finding(db,project,statistics_id,request.finding_version_id)):
            from app.domain.statistics_reader_reports.materials import local_reader_record
            record=local_reader_record(content,statistics_material)
            if record is not None:
                content['reader_report']=record
        if progress is not None:progress()
        payload=dict(snapshot=content,tables=tables,table_raws=table_raws,figures=images,package_files=files)
        if not attach_reader and statistics_material and statistics_material.get('paired_readings'):
            payload['statistics_pairs']=statistics_material['paired_readings']
        return content,bindings,payload

    def create(self, project, request, key, root_id=None):
        identifier, status = self.enqueue_report(project, request, key, root_id)
        return self.get(project, identifier), status

    def enqueue_report(self, project, request, key, root_id=None, *, connection=None):
        """Admit a local export inside either the HTTP or narrative publication transaction."""
        require_key(key)
        request=ResearchReportRequest.model_validate(request.model_dump(mode='json') if isinstance(request,ResearchReportRequest) else request)
        body=request.model_dump(mode='json')
        if body['reader_narrative_id'] is None:
            # A previously accepted request key must still match its saved digest.
            body.pop('reader_narrative_id')
        sha=digest(body)
        if root_id and root_id!=request.root_id:raise invalid('research_revision_conflict')
        transaction = nullcontext(connection) if connection is not None else self.store.connection(write=True)
        with transaction as db:
            self.lock(db,project,'report:'+str(request.root_id or key))
            replay=db.execute('SELECT * FROM research_report_versions WHERE project_id=%s AND user_id=%s AND request_key=%s',(project,self.store.user_id,key)).fetchone()
            if not replay:
                receipt=read_receipt(db,user_id=self.store.user_id,project_id=project,kind='research_report',key=key,request_digest=sha)
                if receipt:
                    replay=target(db,user_id=self.store.user_id,project_id=project,kind='research_report',target_id=receipt['target_id'])
                    replay['request_digest']=receipt['request_digest']
            if replay:
                if replay['request_digest']!=sha:raise invalid('research_idempotency_conflict')
                identifier=replay['id'];status=200
            else:
                if not request.reader_narrative_id:
                    fixed=db.execute("""SELECT 1 FROM statistics_report_context_requests
                        WHERE project_id=%s AND user_id=%s AND finding_version_id=%s LIMIT 1""",
                        (project,self.store.user_id,request.finding_version_id)).fetchone()
                    if not fixed:
                        raise narrative_required(request.language)
                parent=None;revision=1;same_head_request=False
                if request.root_id:
                    parent=db.execute('SELECT * FROM research_report_versions WHERE root_id=%s AND project_id=%s AND user_id=%s ORDER BY revision DESC LIMIT 1',(request.root_id,project,self.store.user_id)).fetchone()
                    if not parent:raise invalid('research_source_not_found',404)
                    if parent['revision']!=request.expected_revision:
                        # A restored native export keeps its original version request.
                        # Only its own prior attempt may have advanced the head.
                        same_head_request=parent['revision']>request.expected_revision and parent['request_digest']==sha
                        if not same_head_request:raise invalid('research_revision_conflict')
                    revision=parent['revision']+1
                content,bindings,_=self.freeze(db,project,request)
                if same_head_request:
                    sources=content['finding']['content']['sources']
                    if len(sources)!=1 or sources[0]['source_kind']!='bio_report_context':raise invalid('research_revision_conflict')
                if not request.reader_narrative_id and content.get('reader_report',{}).get('origin') not in (
                        'saved_explanation_reuse', 'statistics_summary'):
                    raise narrative_required(request.language)
                identifier=identity(project,'report',key);task_id=identity(project,'report-task',key);moment=now()
                snapshot=dict(schema_version=1,kind='research_report',workflow_version='research_report_v1',project_id=project,report_version_id=identifier,renderer_identity=report_renderer_identity(content),
                    request=body,output_policy=OUTPUT_POLICY,content_sha256=digest(content),source_file_ids=sorted({f for s in bindings for f in s.source_file_ids}),
                    output_language=request.language,real_model_calls=False,real_network_calls=False)
                signature=dict(content_sha256=snapshot['content_sha256'],renderer_identity=snapshot['renderer_identity'],output_policy=OUTPUT_POLICY)
                self.lock(db,project,'report-content:'+digest(signature))
                reused=self._reusable_report(db,project,request,snapshot,parent)
                if reused:
                    bind_receipt(db,user_id=self.store.user_id,project_id=project,kind='research_report',key=key,request_digest=sha,target_id=reused['id'])
                    identifier=reused['id'];status=200
                else:
                    if same_head_request and self.store.require_task(db,parent['task_id'])['status'] not in ('failed','cancelled'):
                        raise invalid('research_revision_conflict')
                    task=dict(id=task_id,project_id=project,user_id=self.store.user_id,task_type='research_report',idempotency_key='research_report:'+task_id,
                        input_digest=digest(snapshot),input_snapshot=snapshot,workflow_version='research_report_v1',status='queued',phase='export',revision=1,current_attempt=0,reason_code=None,created_at=moment,updated_at=moment)
                    self.store.insert_task(db,task,validated_file_ids=snapshot['source_file_ids'])
                    insert(db,'research_report_versions',{**base(identifier,project,self.store.user_id),'root_id':request.root_id or identifier,'revision':revision,
                        'parent_id':parent['id'] if parent else None,'finding_version_id':request.finding_version_id,'task_id':task_id,'language':request.language,
                        'content_json':content,'content_sha256':digest(content),'manifest_object_id':None,'manifest_sha256':None,'request_key':key,'request_digest':sha})
                    for source in bindings:self.bind(db,project,'report',identifier,source)
                    append_checkpoint(db,task,'check','check',dict(input_version=input_version(task),stage='report'))
                    self.store.append_event(db,task,'created');self.store.enqueue(db,task);status=201
        return identifier, status

    def _reusable_report(self,db,project,request,snapshot,parent):
        rows=db.execute("""SELECT r.* FROM research_report_versions r JOIN tasks t ON t.id=r.task_id
            WHERE r.project_id=%s AND r.user_id=%s AND r.finding_version_id=%s
            AND t.status IN ('queued','running','succeeded') ORDER BY r.created_at DESC,r.id""",(project,self.store.user_id,request.finding_version_id)).fetchall()
        for row in rows:
            # An explicit root edit first passed CAS and can only reuse its head.
            # Reusing an ancestor would silently discard a newer report edit.
            if parent and row['id']!=parent['id']:continue
            task=self.store.require_task(db,row['task_id']);saved=task['input_snapshot']
            if any(saved.get(k)!=snapshot[k] for k in ('renderer_identity','output_policy','content_sha256','source_file_ids','output_language')):continue
            self.require_sources(db,task)
            if task['status']=='succeeded':
                if not row['manifest_object_id']:raise invalid()
                self.checked_members(db,project,row)
            return dict(row)

    def require_sources(self,db,task,*,progress=None):
        with VerificationPhase(db,self.assets,task['project_id']) as phase:
            return self._require_sources_in_phase(db,task,phase=phase,progress=progress)

    @phase_guard
    def _require_sources_in_phase(self,db,task,*,phase,progress=None):
        require_phase(phase,db,self.assets,task['project_id'])
        input_version(task);snapshot=task['input_snapshot'];row=self.require(db,'research_report_versions',task['project_id'],snapshot['report_version_id'])
        from .report_renderer import frozen_report_renderer,is_legacy_renderer
        renderer=snapshot.get('renderer_identity');frozen_report_renderer(renderer)
        legacy_renderer=is_legacy_renderer(renderer)
        if row['task_id']!=task['id'] or digest(row['content_json'])!=row['content_sha256'] or row['content_sha256']!=snapshot['content_sha256']:raise invalid()
        from .contracts import FrozenResearchReportRequest
        request=FrozenResearchReportRequest.model_validate(snapshot['request'])
        policy=snapshot.get('output_policy')
        if policy not in (None,OUTPUT_POLICY) or (policy==OUTPUT_POLICY and request.include_pdf_id is not None):raise invalid()
        content,_,payload=self._freeze_in_phase(db,task['project_id'],request,phase=phase,progress=progress,
            frozen_pdf_id=request.include_pdf_id,legacy_content=policy is None,
            attach_reader=not legacy_renderer,legacy_table_schema=legacy_renderer)
        if content!=row['content_json']:raise invalid()
        return payload

    def checked_members(self,db,project,row,*,progress=None,read_member_bytes=True):
        import json
        objects=ResearchObjects(self.assets.directory);obj=scoped_object(db,project,self.store.user_id,row['manifest_object_id'])
        if obj['sha256']!=row['manifest_sha256']:raise invalid()
        manifest=json.loads(objects.read(obj));expected={m['id']:m for m in manifest['members']};members=[]
        for member in db.execute('SELECT * FROM research_report_members WHERE report_version_id=%s AND project_id=%s AND user_id=%s ORDER BY key',(row['id'],project,self.store.user_id)):
            if progress is not None:progress()
            obj=scoped_object(db,project,self.store.user_id,member['storage_object_id']);match=expected.get(member['id'])
            if not match or any(member[k]!=match[k] for k in ('key','role','format','sha256','size_bytes')) or any(obj[k]!=member[k] for k in ('sha256','size_bytes')):raise invalid()
            if read_member_bytes:objects.read(obj)
            members.append({k:member[k] for k in ('id','key','role','format','sha256','size_bytes','properties_json')})
            if progress is not None:progress()
        if {m['id'] for m in members}!=set(expected):raise invalid()
        return manifest,members

    def get(self,project,identifier):
        with self.store.connection() as db:
            row=self.require(db,'research_report_versions',project,identifier);self.verify_content(row);task=self.store.require_task(db,row['task_id'])
            manifest=None;members=[]
            if row['manifest_object_id']:
                if task['status']!='succeeded':raise invalid()
                ResearchSourceReader(self.assets,allow_stale_labels=True).read_source(project,dict(source_kind='research_report_version',source_id=identifier),db=db)
                manifest,members=self.checked_members(db,project,row)
                for member in members:member['download_url']=f'/api/v1/projects/{project}/research-reports/{identifier}/members/{member["id"]}/download'
            return dict(id=identifier,root_id=row['root_id'],revision=row['revision'],parent_id=row['parent_id'],content=row['content_json'],sha256=row['content_sha256'],
                manifest=manifest,manifest_sha256=row['manifest_sha256'],members=members,task_id=row['task_id'],task=self.store.public_task(task))

    def list(self,project,page=1):
        with self.store.connection() as db:
            self.store.require_project(db,project)
            rows=db.execute('SELECT * FROM research_report_versions WHERE project_id=%s AND user_id=%s ORDER BY created_at DESC,id LIMIT 20 OFFSET %s',(project,self.store.user_id,(page-1)*20)).fetchall()
            total=db.execute('SELECT count(*) AS n FROM research_report_versions WHERE project_id=%s AND user_id=%s',(project,self.store.user_id)).fetchone()['n']
            items=[]
            for row in rows:
                # A catalog describes saved reports. Opening a report or download
                # still verifies its full source closure and artifact bytes.
                self.verify_content(row);task=self.store.require_task(db,row['task_id'])
                manifest=None;members=[]
                if row['manifest_object_id']:
                    if task['status']!='succeeded':raise invalid()
                    manifest,members=self.checked_members(db,project,row,read_member_bytes=False)
                    for member in members:member['download_url']=f'/api/v1/projects/{project}/research-reports/{row["id"]}/members/{member["id"]}/download'
                items.append(dict(id=row['id'],root_id=row['root_id'],revision=row['revision'],parent_id=row['parent_id'],
                    content=row['content_json'],sha256=row['content_sha256'],manifest=manifest,manifest_sha256=row['manifest_sha256'],
                    members=members,task_id=row['task_id'],task=self.store.public_task(task)))
        return dict(items=items,total=total,page=page,page_size=20)

    def member(self,project,identifier,member_id,*,progress=None):
        with self.store.connection() as db:
            with VerificationPhase(db,self.assets,project) as phase:
                return self._member_in_phase(db,project,identifier,member_id,phase=phase,progress=progress)

    @phase_guard
    def _member_in_phase(self,db,project,identifier,member_id,*,phase,progress=None):
        require_phase(phase,db,self.assets,project)
        row=self.require(db,'research_report_versions',project,identifier)
        if not row['manifest_object_id'] or self.store.require_task(db,row['task_id'])['status']!='succeeded':raise invalid('research_source_incomplete',422)
        ResearchSourceReader(self.assets,allow_stale_labels=True)._read_source_in_phase(project,dict(source_kind='research_report_version',source_id=identifier),db=db,phase=phase,progress=progress)
        _,members=self.checked_members(db,project,row,progress=progress)
        member=next((m for m in members if m['id']==member_id),None)
        if not member:raise invalid('research_source_not_found',404)
        original=self.require(db,'research_report_members',project,member_id)
        obj=scoped_object(db,project,self.store.user_id,original['storage_object_id'])
        return dict(member,filename=member['key']+'.'+member['format']),ResearchObjects(self.assets.directory).read(obj)


    def publish(self,db,task,checkpoint,moment,prepared,*,progress):
        from app.domain.bioinformatics.analysis_service import finish
        identifier=task['input_snapshot']['report_version_id']
        self.publish_members(db,task,identifier,prepared,progress=progress)
        checkpoint=dict(checkpoint,state_json={**checkpoint['state_json'],'stage':'published'})
        progress();return finish(db,task,checkpoint,moment,'result_research_report_version_id',identifier)

    def publish_members(self,db,task,identifier,prepared,*,progress):
        row=self.require(db,'research_report_versions',task['project_id'],identifier)
        if row['manifest_object_id']:raise invalid()
        manifest=object_by_key(db,task['project_id'],task['user_id'],prepared['manifest_ref'])
        for member in prepared['members']:
            progress();obj=object_by_key(db,task['project_id'],task['user_id'],member)
            insert(db,'research_report_members',{**base(member['id'],task['project_id'],task['user_id']),'report_version_id':identifier,
                **{k:member[k] for k in ('key','role','format','sha256','size_bytes')},'storage_object_id':obj['id'],'properties_json':member.get('properties',{})})
        db.execute('UPDATE research_report_versions SET manifest_object_id=%s,manifest_sha256=%s WHERE id=%s AND manifest_object_id IS NULL',(manifest['id'],manifest['sha256'],identifier))
