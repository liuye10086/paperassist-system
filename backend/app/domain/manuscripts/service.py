"""Immutable draft versions plus task-backed publication and local export intents."""
from datetime import datetime,timezone
from contextlib import nullcontext
from copy import deepcopy
from hashlib import sha256
from pathlib import Path
from uuid import uuid4
from psycopg.types.json import Jsonb
from app.adapters.task_store import TaskStore,source_conflict
from app.core.exceptions import StorageError
from app.domain.dataset_preparation.service import require_key
from app.domain.literature.service import digest
from app.domain.literature_citations.service import LiteratureCitationService
from .contracts import ManuscriptRequest,METHOD_FIELDS,WORKFLOW,ExportRequest,SchoolExportOptions,require_identified
from .draft import freeze
from .sources import changes, customer_can_use_analysis, read_source, require_visible_snapshot
from .thesis_outline import GENERAL_OUTLINE

def now(): return datetime.now(timezone.utc)
def missing(): return StorageError('manuscript_not_found','事实稿或版本不存在。',404)

class ManuscriptService:
    def __init__(self,assets):
        self.assets=assets;self.store=TaskStore(assets.owner_id,assets.db_config)
        self.citations=LiteratureCitationService(assets)
        self.directory=Path(assets.directory)/'manuscript_exports'

    def require_project(self,db,project):
        value=self.store.require_project(db,project)
        return value

    def config(self,project,*,for_writing=False):
        with self.store.connection() as db:
            value=self.require_project(db,project)
            from .school_binding import readiness, writing_readiness
            from .paper_plan import current_plan
            thesis = None
            if value['project_type'] == 'thesis':
                thesis = writing_readiness(self, db, value) if for_writing else readiness(self, db, project)
            plan=current_plan(self,db,value,thesis)
            if for_writing:
                from app.domain.admin_configuration.bindings import resolve
                from app.domain.manuscript_writing.policy import call_estimate
                estimate = call_estimate(resolve(db), sci_initial=self.assets.customer and value['project_type']=='sci')
        config=dict(project_id=project,project_type=value['project_type'],thesis=thesis,workflow_version=WORKFLOW,real_model_calls=False,output_languages=['zh-CN','en'])
        if for_writing:
            config['writing_call_estimate_micro_usd'] = estimate
        if plan is not None:
            config['paper_plan']=plan
        return config

    def candidates(self,project):
        items=[]
        with self.store.connection() as db:
            self.require_project(db,project)
            kinds = " AND file_type IN ('docx','xlsx','png','jpeg','tiff')" if self.assets.customer else ''
            files=db.execute('SELECT * FROM files WHERE project_id=%s'+self.assets.material_filter+kinds+' ORDER BY uploaded_at DESC,id',(project,)).fetchall()
            include_analysis = customer_can_use_analysis(db, self.assets, project)
            for file in files:
                prefix=f'/api/v1/projects/{project}/files/{file["id"]}'
                def item(kind,identity,label,version=None,roles=None,url=None):
                    items.append(dict(kind=kind,id=identity,file_id=file['id'],label=label,version=version,
                        allowed_roles=roles or ['methods','user_results','literature','image_observation'],download_url=url or prefix+'/download'))
                item('original',file['id'],file['filename'],roles=['methods','user_results','literature']+(['image_observation'] if file['file_type'] in ('png','jpeg','tiff') else []))
                for kind,table in (('document_version','file_parse_results'),('ocr_review_version','ocr_review_versions')):
                    if self.assets.customer and (kind=='ocr_review_version' or file['file_type'] not in ('docx','xlsx')):
                        continue
                    rows=db.execute('SELECT v.id,v.version FROM '+table+" v JOIN tasks t ON t.id=v.task_id WHERE v.file_id=%s AND t.user_id=%s AND t.project_id=%s AND t.status='succeeded' ORDER BY v.version DESC",(file['id'],self.store.user_id,project)).fetchall()
                    for row in rows:
                        roles=['methods','user_results','literature'] if file['file_type']=='xlsx' else None
                        item(kind,row['id'],file['filename']+' — '+('文档解析 / Parsed document' if kind=='document_version' else '人工核对 / Human reviewed')+' v'+str(row['version']),row['version'],roles)
                for row in db.execute("SELECT id,snapshot_json->>'title' AS title,version FROM external_evidence_versions WHERE file_id=%s AND project_id=%s AND user_id=%s ORDER BY version DESC",(file['id'],project,self.store.user_id)).fetchall(): item('external_evidence_version',row['id'],row['title'],row['version'])
                if include_analysis:
                    for row in db.execute('SELECT id,setup_revision,engine_version FROM analysis_runs WHERE file_id=%s ORDER BY completed_at DESC,id',(file['id'],)).fetchall():
                        item('analysis_run',row['id'],file['filename']+' — 统计结果 / Statistical result v'+str(row['setup_revision']),row['setup_revision'],['computed_results'],prefix+'/analysis-runs/'+row['id'])
                    for row in db.execute('SELECT f.id,f.figure_json FROM figures f JOIN analysis_runs a ON a.id=f.analysis_run_id WHERE a.file_id=%s ORDER BY f.id',(file['id'],)).fetchall():
                        import json
                        figure=json.loads(row['figure_json']);item('figure',row['id'],figure['title'],roles=['image_observation'])
                    for row in db.execute('SELECT r.id,r.report_json FROM reports r JOIN analysis_runs a ON a.id=r.analysis_run_id WHERE a.file_id=%s ORDER BY r.id',(file['id'],)).fetchall():
                        import json
                        report=json.loads(row['report_json'])
                        item('analysis_report',row['id'],report['filename'],report['setup_revision'],['user_results'],prefix+'/analysis-runs/'+report['analysis_run_id']+'/report/'+row['id']+'/download')
                    for row in db.execute("SELECT r.id,r.report_json,r.input_json,v.collection_id FROM collection_reports r JOIN report_collection_versions v ON v.id=r.version_id JOIN report_collections c ON c.id=v.collection_id WHERE c.project_id=%s AND r.input_json->'items'->0->'result'->>'file_id'=%s ORDER BY r.id",(project,file['id'])).fetchall():
                        try:
                            require_visible_snapshot(self.assets, db, project, row['input_json'])
                        except StorageError as exc:
                            if exc.code != 'manuscript_source_not_visible':
                                raise
                            continue
                        report=row['report_json']
                        item('collection_report',row['id'],report['filename'],report['export_revision'],['user_results'],f"/api/v1/projects/{project}/report-collections/{row['collection_id']}/reports/{row['id']}/download")
                for row in db.execute('SELECT id,figure_id,replacement_file_id,snapshot_json FROM manuscript_figure_language_versions WHERE file_id=%s AND project_id=%s AND user_id=%s ORDER BY created_at,id',(file['id'],project,self.store.user_id)).fetchall():
                    if row['figure_id'] and not include_analysis: continue
                    if row['replacement_file_id']:
                        try: require_visible_snapshot(self.assets,db,project,{'file_id':row['replacement_file_id']})
                        except StorageError as exc:
                            if exc.code!='manuscript_source_not_visible': raise
                            continue
                    figure=row['snapshot_json']
                    item('figure_language_version',row['id'],figure['title']+' ['+figure['output_language']+']',roles=['image_observation'],
                        url=f"/api/v1/projects/{project}/manuscript-figure-language-versions/{row['id']}/download")
            drafts=[]
            for root in self.citations.rows(db,'literature_citation_drafts',project):
                try: _,row=self.citations.draft_row(db,project,root['id'])
                except StorageError as exc:
                    if exc.code!='manuscript_source_not_visible': raise
                    continue
                snap=row['snapshot_json']
                drafts.append(dict(id=root['id'],revision=row['revision'],title=snap['title'],usable=not bool(self.citations.current_changes(db,project,snap))))
        config=self.config(project,for_writing=True)
        excluded=set((config['thesis'] or {}).get('template_source_file_ids',[]))
        result=dict(items=[s for s in items if s['file_id'] not in excluded],citation_drafts=drafts,methods_fields=list(METHOD_FIELDS),project_type=config['project_type'],thesis=config['thesis'])
        result['writing_call_estimate_micro_usd'] = config['writing_call_estimate_micro_usd']
        if 'paper_plan' in config:
            result['paper_plan']=config['paper_plan']
        return result

    def preview(self,project,request):
        request=ManuscriptRequest.model_validate(request) if isinstance(request,dict) else request
        with self.store.connection() as db:
            value=self.require_project(db,project)
            return self.freeze_request(db,value,request)

    def writing_materials(self,project,identity,revision):
        """Read-only material projection; it grants no execution permission."""
        from .sources import require_unchanged_writing_sources
        from .writing_materials import project_materials
        with self.store.connection() as db:
            version=self.version(db,project,identity,revision)
            if self.store.require_task(db,version['task_id'])['status']!='succeeded':raise source_conflict()
            snapshot=version['snapshot_json']
            require_unchanged_writing_sources(self, project, snapshot)
        materials=project_materials(snapshot)
        return dict(scope='writing_material_preview',can_execute=False,version_id=version['id'],revision=revision,
            materials=materials,materials_sha256=digest(materials),source_changes=self.source_changes(project,snapshot))

    def freeze_school_context(self,project,request,**options):
        from .school_binding import freeze_context
        return freeze_context(self,project,request,**options)

    def freeze_request(self,db,value,request):
        if (value['project_type']=='thesis') != (request.thesis is not None):
            raise StorageError('task_input_invalid','毕业论文须选择学校配置，SCI不得混用学校配置。',422)
        project=value['id']
        if not request.paper_plan_token:
            return freeze(self,project,request)
        from .paper_plan import require_current_plan
        from .school_binding import writing_readiness
        school=writing_readiness(self,db,value,request.output_language) if request.thesis else None
        plan=require_current_plan(self,db,value,request,school)
        return freeze(self,project,request,paper_plan=plan)

    def source_changes(self,project,snapshot):
        from .school_binding import current_changes
        return changes(self,project,snapshot)+current_changes(self,project,snapshot)

    def root(self,db,project,identity):
        self.require_project(db,project)
        row=db.execute('SELECT * FROM manuscripts WHERE id=%s AND project_id=%s AND user_id=%s',(identity,project,self.store.user_id)).fetchone()
        if not row: raise missing()
        if digest(row['request_json'])!=row['request_digest']: raise source_conflict()
        return row

    def version(self,db,project,identity,revision):
        self.root(db,project,identity)
        row=db.execute('SELECT * FROM manuscript_versions WHERE manuscript_id=%s AND revision=%s AND project_id=%s AND user_id=%s',(identity,revision,project,self.store.user_id)).fetchone()
        if not row: raise missing()
        self.validate_version(db,row)
        return row

    def require_visible_version(self, db, row):
        require_visible_snapshot(self.assets, db, row['project_id'], row['snapshot_json'])

    def validate_version(self,db,row):
        self.require_visible_version(db, row)
        snap=row['snapshot_json']
        if row['request_json'].get('kind')=='research_results_methods':
            from .research_sources import validate_version
            return validate_version(self,db,row)
        from .school_binding import validate_frozen
        validate_frozen(self,db,row)
        if digest(snap)!=row['snapshot_sha256'] or digest(row['request_json'])!=row['request_digest']: raise source_conflict()
        request=ManuscriptRequest.model_validate(row['request_json'])
        if snap.get('analysis_handoff_run_ids',[])!=request.analysis_handoff_run_ids:raise source_conflict()
        if snap['title']!=request.title or snap['output_language']!=request.output_language or request.expected_revision!=row['revision']-1: raise source_conflict()
        selections=[s.model_dump() for s in request.sources]
        plan=snap.get('paper_plan')
        if bool(request.paper_plan_token)!=bool(plan):raise source_conflict()
        from .paper_plan import placed_figures, planned_selections
        from .research_sources import KINDS, valid_bindings

        planned_research_figures = [(image['figure_id'], image['sha256']) for image in placed_figures(plan or {})
                                    if image['source_kind'] == 'research_figure_version']
        research_sources = [source for source in snap['sources'] if source['kind'] in KINDS]
        if ([(source['id'], source['sha256']) for source in research_sources] != planned_research_figures
                or any(source['kind'] != 'research_figure_version' or source['role'] != 'image_observation'
                       for source in research_sources)
                or research_sources and not valid_bindings(db, row, research_sources)):
            raise source_conflict()
        file_sources = [source for source in snap['sources'] if source['kind'] not in KINDS]
        actual=[{k:s[k] for k in ('kind','id','file_id','role')} for s in file_sources]
        if plan:
            planned=planned_selections(plan)
            planned_ids={item['id'] for item in planned}
            if [source for source in actual if source['id'] in planned_ids]!=planned:raise source_conflict()
            actual=[source for source in actual if source['id'] not in planned_ids]
        if actual!=selections:raise source_conflict()
        if request.citation_draft and (not snap.get('citation_snapshot') or any(snap['citation_snapshot'][k]!=v for k,v in (('draft_id',request.citation_draft.id),('revision',request.citation_draft.revision)))): raise source_conflict()
        # Historical output is sealed by independent snapshot/request/source/task
        # hashes. Never regenerate it using a future wording/formatting function.
        if (snap.get('schema_version')!=1 or type(snap.get('schema_version')) is not int
            or not isinstance(snap.get('notice'),str)
            or any(not isinstance(snap.get(k),list) for k in ('methods','results_groups','references','issues','sources'))): raise source_conflict()
        for paragraph in [*snap['methods'],*[p for group in snap['results_groups'] for p in group.get('paragraphs',[])]]:
            if (not isinstance(paragraph,dict) or not isinstance(paragraph.get('id'),str) or not isinstance(paragraph.get('text'),str)
                or paragraph.get('origin') not in ('user_provided','computed_result','literature','image_observation')
                or not isinstance(paragraph.get('source_ids'),list) or not isinstance(paragraph.get('citations'),list)): raise source_conflict()
        if snap.get('illustration_check_version') is not None:
            from .illustrations import check_bindings
            if snap['illustration_check_version']!=1 or check_bindings(snap['results_groups'],snap['output_language']): raise source_conflict()
        provenance=snap.get('writing_provenance')
        written=self.is_written_version(row)
        if written:
            from app.domain.manuscript_writing.context import validate_candidate
            writing=db.execute('SELECT * FROM manuscript_writing_requests WHERE task_id=%s AND manuscript_id=%s AND project_id=%s AND user_id=%s',(provenance.get('request_id'),row['manuscript_id'],row['project_id'],row['user_id'])).fetchone()
            if not writing: raise source_conflict()
            if provenance.get('schema_version')==2:
                from app.domain.manuscript_writing.live_publish import validate_published
                validate_published(self,db,row,writing)
            else:
                if writing['published_revision']!=row['revision'] or writing['candidate_json']!=snap or writing['base_version_id']!=row['parent_version_id']: raise source_conflict()
                try: validate_candidate(snap,writing['input_snapshot'])
                except (ValueError,TypeError,KeyError) as exc: raise source_conflict() from exc
        elif self.is_school_change_version(row):
            from .school_changes import validate_school_change_version
            validate_school_change_version(self,db,row)
        elif snap.get('user_return_provenance') is not None:
            from app.domain.review_rounds.returns import validate_user_return_version
            validate_user_return_version(self,db,row)
        elif snap.get('review_revision_provenance') is not None:
            from app.domain.review_rounds.revisions import validate_revised_version
            validate_revised_version(self,db,row)
        elif snap.get('journal_adaptation_provenance') is not None:
            from app.domain.journals.adaptation_service import validate_adapted_version
            validate_adapted_version(self,db,row)
        elif snap.get('school_change_provenance') is not None:
            raise source_conflict()
        elif snap.get('review_provenance') is not None:
            from app.domain.manuscript_review.service import validate_review_version
            validate_review_version(self,db,row)
        elif provenance is not None: raise source_conflict()
        producer=db.execute('SELECT * FROM tasks WHERE id=%s',(row['task_id'],)).fetchone()
        if (not producer or producer['task_type']!='manuscript_draft' or producer['project_id']!=row['project_id'] or producer['user_id']!=row['user_id']
            or producer['input_digest']!=digest(producer['input_snapshot']) or producer['input_snapshot'].get('snapshot_sha256')!=row['snapshot_sha256']
            or producer['input_snapshot'].get('manuscript_version_id')!=row['id']): raise source_conflict()
        if snap['project_id']!=row['project_id'] or snap['workflow_version']!=WORKFLOW: raise source_conflict()
        source_rows=db.execute('SELECT * FROM manuscript_sources WHERE version_id=%s',(row['id'],)).fetchall()
        by_id={s['source_id']:s for s in source_rows}
        if len(by_id)!=len(file_sources): raise source_conflict()
        for source in file_sources:
            bound=by_id.get(source['id'])
            if not bound or bound['source_json']!=source or bound['sha256']!=digest(source) or any(bound[k]!=source[v] for k,v in (('kind','kind'),('file_id','file_id'),('role','role'))): raise source_conflict()
        parent=db.execute('SELECT revision FROM manuscript_versions WHERE id=%s AND manuscript_id=%s',(row['parent_version_id'],row['manuscript_id'])).fetchone() if row['parent_version_id'] else None
        branching=not written and any(snap.get(key) for key in ('school_change_provenance','journal_adaptation_provenance','review_revision_provenance','user_return_provenance'))
        if row['revision']>1 and (not parent or (not 1<=parent['revision']<row['revision'] if branching else parent['revision']!=row['revision']-1)): raise source_conflict()
        expected=[]
        citation=snap.get('citation_snapshot')
        if citation:
            original=db.execute('SELECT snapshot_json,snapshot_sha256 FROM literature_citation_versions WHERE id=%s AND project_id=%s AND user_id=%s',(citation['version_id'],row['project_id'],row['user_id'])).fetchone()
            if not original or original['snapshot_json']!=citation or original['snapshot_sha256']!=digest(citation): raise source_conflict()
            for paragraph in citation['paragraphs']:
                for fragment in paragraph['fragments']:
                    if fragment['kind']=='claim':
                        for binding in fragment['bindings']: expected.append(('literature:'+paragraph['id'],fragment['claim_id'],fragment['claim_revision'],binding['review_id'],binding['metadata_version_id'],binding['project_reference_id'],binding))
        actual=db.execute('SELECT * FROM manuscript_citations WHERE version_id=%s',(row['id'],)).fetchall()
        actual=[(r['paragraph_id'],r['claim_id'],r['claim_revision'],r['review_id'],r['metadata_version_id'],r['project_reference_id'],r['binding_json']) for r in actual]
        if sorted(actual,key=str)!=sorted(expected,key=str): raise source_conflict()

    @staticmethod
    def is_school_change_version(row):
        change = row['snapshot_json'].get('school_change_provenance')
        return isinstance(change,dict) and bool(row['parent_version_id']) and change.get('base_version_id')==row['parent_version_id']

    @staticmethod
    def is_written_version(row):
        # A derived manuscript may carry an earlier version's provenance.
        writing=row['snapshot_json'].get('writing_provenance')
        return bool(writing and row['parent_version_id'] and writing.get('base_version_id')==row['parent_version_id'])

    def task(self,db,project,task_type,snapshot,key,*,validated_sources):
        timestamp=now()
        task=dict(id=str(uuid4()),project_id=project,user_id=self.store.user_id,task_type=task_type,
            idempotency_key=key,input_digest=digest(snapshot),input_snapshot=snapshot,workflow_version=WORKFLOW,
            status='queued',phase='write' if task_type=='manuscript_draft' else 'export',revision=1,current_attempt=0,
            reason_code=None,created_at=timestamp,updated_at=timestamp)
        # Version/source rows are written later in this same transaction. Use
        # the already validated frozen sources only for this first admission.
        from .research_sources import file_ids as source_file_ids
        file_ids=tuple(source_file_ids(validated_sources))
        self.store.insert_task(db,task,validated_file_ids=file_ids)
        self.store.append_event(db,task,'created')
        self.store.enqueue(db,task,validated_file_ids=file_ids)
        return task

    def _reject_duplicate_customer_manuscript(self,db,value):
        """D2: a customer paper project keeps one manuscript; later drafts are its versions.
        Runs under the project row lock taken by create(). Research candidate publication
        inserts its root directly and stays exempt."""
        if not self.assets.customer or value['project_type'] not in ('sci','thesis'): return
        if db.execute('SELECT 1 FROM manuscripts WHERE project_id=%s AND user_id=%s LIMIT 1',(value['id'],self.store.user_id)).fetchone():
            raise StorageError('manuscript_exists','这个项目已经有稿件。请覆盖之前的写作材料。',409)

    def create(self,project,request,key,identity=None):
        require_key(key);request=ManuscriptRequest.model_validate(request) if isinstance(request,dict) else request
        body=request.model_dump(mode='json')
        if request.thesis is None: body.pop('thesis',None)
        if not request.analysis_handoff_run_ids:body.pop('analysis_handoff_run_ids',None)
        hashed=digest(body)
        with self.store.connection(write=True) as db:
            value=self.require_project(db,project)
            db.execute('SELECT id FROM projects WHERE id=%s FOR UPDATE',(project,)).fetchone()
            if identity:
                root=self.root(db,project,identity)
                replay=db.execute('SELECT * FROM manuscript_versions WHERE manuscript_id=%s AND idempotency_key=%s',(identity,key)).fetchone()
            else:
                replay=db.execute('SELECT * FROM manuscripts WHERE project_id=%s AND user_id=%s AND idempotency_key=%s',(project,self.store.user_id,key)).fetchone()
            if replay:
                if replay['request_digest']!=hashed: raise StorageError('task_idempotency_conflict','请求标识已用于不同输入。',409)
                identity=replay['manuscript_id'] if identity else replay['id'];status=200
            else:
                if not identity: self._reject_duplicate_customer_manuscript(db,value)
                revision=root['current_revision']+1 if identity else 1
                if request.expected_revision!=(revision-1): raise StorageError('manuscript_revision_conflict','事实稿已有新版本，请刷新。',409)
                base=self.version(db,project,identity,revision-1) if identity else None
                if base and base['snapshot_json'].get('paper_plan') and not request.paper_plan_token:
                    raise StorageError('task_input_invalid','请在已保存稿件中复核正文，或从当前项目需求另建事实稿。',422)
                parent=base['id'] if base else None
                snapshot=self.freeze_request(db,value,request);timestamp=now()
                if not identity:
                    identity=str(uuid4())
                    db.execute('''INSERT INTO manuscripts(id,project_id,user_id,idempotency_key,request_json,request_digest,current_revision,title,created_at,updated_at)
                        VALUES (%s,%s,%s,%s,%s,%s,1,%s,%s,%s)''',(identity,project,self.store.user_id,key,Jsonb(body),hashed,request.title,timestamp,timestamp))
                version_id=str(uuid4())
                task_snapshot=dict(project_id=project,manuscript_id=identity,manuscript_version_id=version_id,revision=revision,
                    output_language=request.output_language,workflow_version=WORKFLOW,snapshot_sha256=digest(snapshot))
                task=self.task(db,project,'manuscript_draft',task_snapshot,'manuscript:'+version_id,validated_sources=snapshot['sources'])
                confirmation_id = request.thesis.confirmation_id if request.thesis else None
                if confirmation_id == GENERAL_OUTLINE:
                    confirmation_id = None
                if confirmation_id:
                    from app.domain.admin_configuration.rule_consumption import inherit_task
                    inherit_task(db,task,confirmation_id=confirmation_id)
                db.execute('''INSERT INTO manuscript_versions(id,project_id,user_id,idempotency_key,request_json,request_digest,manuscript_id,revision,parent_version_id,task_id,snapshot_json,snapshot_sha256,created_at,school_confirmation_id)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)''',(version_id,project,self.store.user_id,key,Jsonb(body),hashed,identity,revision,parent,task['id'],Jsonb(snapshot),digest(snapshot),timestamp,confirmation_id))
                from .research_sources import KINDS, bind

                for source in snapshot['sources']:
                    if source['kind'] in KINDS:
                        bind(db, project, self.store.user_id, version_id, source)
                        continue
                    foreign={'document_version':'document_version_id','ocr_review_version':'ocr_review_version_id','external_evidence_version':'external_evidence_version_id','analysis_run':'analysis_run_id','figure':'figure_id','figure_language_version':'figure_language_version_id','analysis_report':'analysis_report_id','collection_report':'collection_report_id'}.get(source['kind'])
                    fields=dict(id=str(uuid4()),version_id=version_id,file_id=source['file_id'],kind=source['kind'],source_id=source['id'],role=source['role'],source_json=Jsonb(source),sha256=digest(source))
                    if foreign: fields[foreign]=source['id']
                    db.execute('INSERT INTO manuscript_sources('+','.join(fields)+') VALUES ('+','.join(['%s']*len(fields))+')',tuple(fields.values()))
                citation=snapshot['citation_snapshot']
                if citation:
                    for paragraph in citation['paragraphs']:
                        for fragment in paragraph['fragments']:
                            if fragment['kind']!='claim': continue
                            for binding in fragment['bindings']:
                                db.execute('''INSERT INTO manuscript_citations(id,version_id,citation_version_id,paragraph_id,claim_id,claim_revision,review_id,metadata_version_id,project_reference_id,binding_json)
                                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)''',(str(uuid4()),version_id,citation['version_id'],'literature:'+paragraph['id'],fragment['claim_id'],fragment['claim_revision'],binding['review_id'],binding['metadata_version_id'],binding['project_reference_id'],Jsonb(binding)))
                if revision>1: db.execute('UPDATE manuscripts SET current_revision=%s,title=%s,updated_at=%s WHERE id=%s',(revision,request.title,timestamp,identity))
                status=201
        return self.get(project,identity),status

    def publish_journal_adaptation(self,db,base,candidate,adaptation):
        """Narrow publication capability: exact display delta and verified provenance."""
        from app.domain.journals.display import apply,DISPLAY_VERSION
        frozen=adaptation['snapshot_json'];project=base['project_id'];identity=base['manuscript_id']
        db.execute('SELECT id FROM manuscripts WHERE id=%s FOR UPDATE',(identity,)).fetchone()
        root=self.root(db,project,identity)
        if root['current_revision']!=frozen['expected_current_revision']:raise StorageError('manuscript_revision_conflict','稿件已有新版本，请刷新后重新采用固定父稿。',409)
        if base['id']!=adaptation['manuscript_version_id'] or self.version(db,project,identity,base['revision'])!=base:raise source_conflict()
        self.verify_task(db,self.store.require_task(db,base['task_id']),current=True)
        actions=[a for a in frozen['preview']['actions'] if a['id'] in frozen['selected_action_ids']]
        expected=apply(base['snapshot_json'],actions)
        expected['journal_adaptation_provenance']=dict(adaptation_id=adaptation['id'],base_version_id=base['id'],input_sha256=adaptation['snapshot_sha256'],display_version=DISPLAY_VERSION,synthetic=frozen['synthetic'])
        if candidate!=expected:raise source_conflict()
        revision=root['current_revision']+1;version_id=str(uuid4());timestamp=now()
        body=dict(base['request_json'],expected_revision=revision-1)
        producer=self.task(db,project,'manuscript_draft',dict(project_id=project,manuscript_id=identity,manuscript_version_id=version_id,revision=revision,output_language=candidate['output_language'],workflow_version=WORKFLOW,snapshot_sha256=digest(candidate)),'manuscript:'+version_id,validated_sources=candidate['sources'])
        from app.domain.admin_configuration.rule_consumption import inherit_task
        inherit_task(db,producer,parent_task=adaptation['task_id'])
        fields=dict(id=version_id,project_id=project,user_id=self.store.user_id,idempotency_key='journal:'+adaptation['id'],request_json=Jsonb(body),request_digest=digest(body),manuscript_id=identity,revision=revision,parent_version_id=base['id'],task_id=producer['id'],snapshot_json=Jsonb(candidate),snapshot_sha256=digest(candidate),created_at=timestamp,school_confirmation_id=None)
        db.execute('INSERT INTO manuscript_versions('+','.join(fields)+') VALUES ('+','.join(['%s']*len(fields))+')',tuple(fields.values()))
        for table in ('manuscript_sources','manuscript_citations','manuscript_research_sources'):
            for original in db.execute('SELECT * FROM '+table+' WHERE version_id=%s',(base['id'],)).fetchall():
                values=dict(original);values.update(id=str(uuid4()),version_id=version_id)
                values={k:Jsonb(v) if isinstance(v,(dict,list)) else v for k,v in values.items()}
                db.execute('INSERT INTO '+table+'('+','.join(values)+') VALUES ('+','.join(['%s']*len(values))+')',tuple(values.values()))
        db.execute('UPDATE manuscripts SET current_revision=%s,title=%s,updated_at=%s WHERE id=%s',(revision,candidate['title'],timestamp,identity))
        return dict(manuscript_id=identity,version_id=version_id,revision=revision,parent_version_id=base['id'],task_id=producer['id'])

    def publish_review_revision(self,db,base,candidate,adaptation):
        """Narrow fixed-plan publication; old parent is allowed only for this provenance."""
        frozen=adaptation['snapshot_json'];project=base['project_id'];identity=base['manuscript_id']
        db.execute('SELECT id FROM manuscripts WHERE id=%s FOR UPDATE',(identity,)).fetchone()
        root=self.root(db,project,identity)
        if root['current_revision']!=frozen['expected_current_revision']:raise StorageError('manuscript_revision_conflict','稿件已有新版本，请刷新后重新采用固定父稿。',409)
        from app.domain.review_rounds.revisions import RevisionService
        from .research_sources import KINDS,bind
        reviews=RevisionService(self.assets)
        if base['id']!=adaptation['manuscript_version_id'] or reviews.manuscript_row(db,project,identity,base['revision'])!=base:raise source_conflict()
        db.execute('SELECT id FROM review_rounds WHERE id=%s FOR UPDATE',(adaptation['round_id'],)).fetchone()
        _,expected,result=reviews.compute(db,adaptation)
        if not result['actual_changes'] or any(i['severity']=='error' for i in result['public_issues']):raise source_conflict()
        if candidate!=expected:raise source_conflict()
        self.verify_task(db,self.store.require_task(db,base['task_id']),current=True,_review_candidate=candidate)
        revision=root['current_revision']+1;version_id=str(uuid4());timestamp=now()
        body=dict(base['request_json'],expected_revision=revision-1)
        if body.get('kind')!='research_results_methods':
            from .paper_plan import planned_selections

            plan = candidate.get('paper_plan')
            planned_ids = {item['id'] for item in planned_selections(plan)} if plan else set()
            body['sources']=[{k:s[k] for k in ('kind','id','file_id','role')}
                             for s in candidate['sources'] if s['kind'] not in KINDS and s['id'] not in planned_ids]
        producer=self.task(db,project,'manuscript_draft',dict(project_id=project,manuscript_id=identity,manuscript_version_id=version_id,revision=revision,output_language=candidate['output_language'],workflow_version=WORKFLOW,snapshot_sha256=digest(candidate)),'manuscript:'+version_id,validated_sources=candidate['sources'])
        from app.domain.admin_configuration.rule_consumption import inherit_task
        inherit_task(db,producer,parent_task=adaptation['task_id'])
        fields=dict(id=version_id,project_id=project,user_id=self.store.user_id,idempotency_key='review-revision:'+adaptation['id'],request_json=Jsonb(body),request_digest=digest(body),manuscript_id=identity,revision=revision,parent_version_id=base['id'],task_id=producer['id'],snapshot_json=Jsonb(candidate),snapshot_sha256=digest(candidate),created_at=timestamp,school_confirmation_id=base.get('school_confirmation_id'))
        db.execute('INSERT INTO manuscript_versions('+','.join(fields)+') VALUES ('+','.join(['%s']*len(fields))+')',tuple(fields.values()))
        for source in candidate['sources']:
            if source['kind'] in KINDS:
                bind(db,project,self.store.user_id,version_id,source)
                continue
            foreign={'document_version':'document_version_id','ocr_review_version':'ocr_review_version_id','external_evidence_version':'external_evidence_version_id','analysis_run':'analysis_run_id','figure':'figure_id','figure_language_version':'figure_language_version_id','analysis_report':'analysis_report_id','collection_report':'collection_report_id'}.get(source['kind'])
            fields=dict(id=str(uuid4()),version_id=version_id,file_id=source['file_id'],kind=source['kind'],source_id=source['id'],role=source['role'],source_json=Jsonb(source),sha256=digest(source))
            if foreign:fields[foreign]=source['id']
            db.execute('INSERT INTO manuscript_sources('+','.join(fields)+') VALUES ('+','.join(['%s']*len(fields))+')',tuple(fields.values()))
        for table in ('manuscript_citations',):
            for original in db.execute('SELECT * FROM '+table+' WHERE version_id=%s',(base['id'],)).fetchall():
                values=dict(original);values.update(id=str(uuid4()),version_id=version_id)
                values={k:Jsonb(v) if isinstance(v,(dict,list)) else v for k,v in values.items()}
                db.execute('INSERT INTO '+table+'('+','.join(values)+') VALUES ('+','.join(['%s']*len(values))+')',tuple(values.values()))
        db.execute('UPDATE manuscripts SET current_revision=%s,title=%s,updated_at=%s WHERE id=%s',(revision,candidate['title'],timestamp,identity))
        return dict(manuscript_id=identity,version_id=version_id,revision=revision,parent_version_id=base['id'],task_id=producer['id'])

    def publish_user_return(self,db,base,candidate,record,adoption,key):
        """Publish exactly one verified return with a normal common producer."""
        from app.domain.review_rounds.returns import ReviewReturnService,add_provenance
        service=ReviewReturnService(self.assets)
        project=base['project_id'];identity=base['manuscript_id']
        db.execute('SELECT id FROM manuscripts WHERE id=%s FOR UPDATE',(identity,)).fetchone()
        root=self.root(db,project,identity)
        if root['current_revision']!=adoption['expected_current_revision']:
            raise StorageError('manuscript_revision_conflict','稿件已有新版本，请刷新。',409)
        fixed=service.return_row(db,project,record['id'],lock=True)
        if fixed['output_version_id'] or service.validate_return(db,fixed,current=True)!=base:
            raise source_conflict()
        expected,_,issues,preview=service.preview_data(db,fixed,adoption['mappings'])
        expected=add_provenance(expected,fixed,adoption,preview)
        if expected!=candidate or preview!=adoption['preview_sha256'] or any(i['severity']=='error' for i in issues):
            raise source_conflict()
        revision=root['current_revision']+1;version_id=str(uuid4());timestamp=now()
        body=dict(base['request_json'],expected_revision=revision-1)
        producer=self.task(db,project,'manuscript_draft',dict(project_id=project,manuscript_id=identity,manuscript_version_id=version_id,revision=revision,output_language=candidate['output_language'],workflow_version=WORKFLOW,snapshot_sha256=digest(candidate)),'manuscript:'+version_id,validated_sources=candidate['sources'])
        from app.domain.admin_configuration.rule_consumption import inherit_task
        inherit_task(db,producer,round_id=record['previous_round_id'])
        fields=dict(id=version_id,project_id=project,user_id=self.store.user_id,idempotency_key='review-return:'+record['id'],request_json=Jsonb(body),request_digest=digest(body),manuscript_id=identity,revision=revision,parent_version_id=base['id'],task_id=producer['id'],snapshot_json=Jsonb(candidate),snapshot_sha256=digest(candidate),created_at=timestamp,school_confirmation_id=base.get('school_confirmation_id'))
        db.execute('INSERT INTO manuscript_versions('+','.join(fields)+') VALUES ('+','.join(['%s']*len(fields))+')',tuple(fields.values()))
        for table in ('manuscript_sources','manuscript_citations','manuscript_research_sources'):
            for original in db.execute('SELECT * FROM '+table+' WHERE version_id=%s',(base['id'],)).fetchall():
                values=dict(original);values.update(id=str(uuid4()),version_id=version_id)
                values={k:Jsonb(v) if isinstance(v,(dict,list)) else v for k,v in values.items()}
                db.execute('INSERT INTO '+table+'('+','.join(values)+') VALUES ('+','.join(['%s']*len(values))+')',tuple(values.values()))
        db.execute('UPDATE manuscripts SET current_revision=%s,title=%s,updated_at=%s WHERE id=%s',(revision,candidate['title'],timestamp,identity))
        return dict(manuscript_id=identity,version_id=version_id,revision=revision,parent_version_id=base['id'],task_id=producer['id'])

    def version_view(self,db,row):
        self.validate_version(db,row)
        task=self.store.require_task(db,row['task_id'])
        status='published' if task['status']=='succeeded' else 'failed' if task['status']=='failed' else 'pending'
        return dict(id=row['id'],revision=row['revision'],parent_version_id=row['parent_version_id'],task_id=row['task_id'],status=status,
            created_at=row['created_at'].isoformat(),input=row['request_json'],snapshot=row['snapshot_json'],current_changes=self.source_changes(row['project_id'],row['snapshot_json']),
            exports=self.export_views(db,row))

    def get(self,project,identity,revision=None,*,connection=None):
        with (self.store.connection() if connection is None else nullcontext(connection)) as db:
            root=self.root(db,project,identity)
            if revision is not None: return self.version_view(db,self.version(db,project,identity,revision))
            versions=db.execute('SELECT * FROM manuscript_versions WHERE manuscript_id=%s ORDER BY revision DESC',(identity,)).fetchall()
            visible = []
            for row in versions:
                try:
                    visible.append(self.version_view(db, row))
                except StorageError as exc:
                    if exc.code != 'manuscript_source_not_visible':
                        raise
            result = {k:root[k] for k in ('id','project_id','title','current_revision','created_at','updated_at')} | dict(versions=visible)
            if self.assets.customer:
                if not visible:
                    raise missing()
                if visible[0]['revision'] != root['current_revision']:
                    result.update(title=visible[0]['snapshot']['title'], current_revision=visible[0]['revision'], updated_at=visible[0]['created_at'])
            return result

    def list(self,project):
        with self.store.connection() as db:
            self.require_project(db,project)
            ids=db.execute('SELECT id FROM manuscripts WHERE project_id=%s AND user_id=%s ORDER BY updated_at DESC,id',(project,self.store.user_id)).fetchall()
        items = []
        for row in ids:
            try:
                items.append(self.get(project, row['id']))
            except StorageError as exc:
                if not self.assets.customer or exc.code != 'manuscript_not_found':
                    raise
        return dict(items=items)

    def review_superseded_analyses(self,db,row,candidate=None):
        """Receipt-backed history may retain an explicitly superseded setup."""
        from app.domain.review_rounds.science import ScienceService
        snapshot=candidate if candidate is not None else row['snapshot_json']
        sources={s['id']:s for s in snapshot['sources']};allowed=set()
        science=ScienceService(self.assets)
        for provenance in snapshot.get('review_analysis_provenance',[]):
            adoption=science.science_row(db,row['project_id'],provenance['adoption_id'],'review_analysis_adoptions')
            science.validate_adoption(db,adoption)
            frozen=adoption['snapshot_json'];source=frozen['source']
            parent=db.execute('SELECT manuscript_id FROM manuscript_versions WHERE id=%s AND project_id=%s AND user_id=%s',(adoption['manuscript_version_id'],row['project_id'],row['user_id'])).fetchone()
            if (not parent or parent['manuscript_id']!=row['manuscript_id'] or sources.get(source['id'])!=source
                or provenance['source_id']!=source['id'] or provenance['source_sha256']!=source['sha256']
                or provenance['supersedes_source_ids']!=frozen['supersedes_source_ids']):raise source_conflict()
            allowed.update(frozen['supersedes_source_ids'])
        return allowed

    def verify_task(self,db,task,*,current=False,_review_candidate=None,read_versions=None,progress=None):
        snap=task['input_snapshot']
        if task['task_type']=='research_fact_draft':
            candidate=db.execute('SELECT * FROM research_manuscript_candidates WHERE task_id=%s AND project_id=%s AND user_id=%s',(task['id'],task['project_id'],self.store.user_id)).fetchone()
            if not candidate or not candidate['published_version_id']:raise source_conflict()
            row=db.execute('SELECT * FROM manuscript_versions WHERE id=%s',(candidate['published_version_id'],)).fetchone()
            self.validate_version(db,row)
            if current:
                from app.domain.research_results.candidates import ResearchCandidateService
                ResearchCandidateService(self.assets).require_sources(db,task,progress=progress)
            return row
        if task['task_type'] not in ('manuscript_draft','manuscript_docx') or task['workflow_version']!=WORKFLOW or digest(snap)!=task['input_digest'] or snap['project_id']!=task['project_id']: raise source_conflict()
        # Only a task-list read supplies this request-local dictionary. Reuse
        # full immutable-version verification within the same owner/transaction;
        # each task digest, version binding and exact export is still checked.
        key=('manuscript-version',id(db),self.store.user_id,task['project_id'],snap['manuscript_id'],snap['revision'])
        if current or read_versions is None or key not in read_versions:
            row=self.version(db,task['project_id'],snap['manuscript_id'],snap['revision'])
            if not current and read_versions is not None:read_versions[key]=row
        else:row=read_versions[key]
        if row['id']!=snap['manuscript_version_id'] or row['snapshot_sha256']!=snap['snapshot_sha256'] or row['snapshot_json']['output_language']!=snap['output_language']: raise source_conflict()
        if task['task_type']=='manuscript_draft' and row['task_id']!=task['id']: raise source_conflict()
        if task['task_type']=='manuscript_docx':
            export=db.execute('SELECT * FROM manuscript_exports WHERE id=%s AND version_id=%s AND task_id=%s',(snap['export_id'],row['id'],task['id'])).fetchone()
            if not export: raise source_conflict()
            self.verify_school_export(db,row,export,task,current=current,progress=progress)
            if snap.get('presentation'):
                from .presentation_export import verify
                row=dict(row)
                row['_presentation_context']=verify(self,db,row,task,current=current,progress=progress)
            published=db.execute("SELECT status FROM tasks WHERE id=%s",(row['task_id'],)).fetchone()
            if published['status']!='succeeded': raise StorageError('task_revision_conflict','事实稿尚未发布。',409)
        if current:
            written=self.is_written_version(row)
            school_change=not written and self.is_school_change_version(row)
            if task['task_type']=='manuscript_draft' and not written and not school_change and row['snapshot_json'].get('user_return_provenance'):
                from app.domain.review_rounds.returns import validate_user_return_version
                validate_user_return_version(self,db,row,current=True,_review_candidate=_review_candidate)
            if task['task_type']=='manuscript_draft' and school_change:
                from .school_changes import validate_school_change_version
                validate_school_change_version(self,db,row,current=True)
            if task['task_type']=='manuscript_draft' and not school_change and row['snapshot_json'].get('thesis_context'):
                changed=self.source_changes(row['project_id'],row['snapshot_json'])
                if changed:
                    superseded=self.review_superseded_analyses(db,row,_review_candidate)|set(row['snapshot_json'].get('analysis_handoff_run_ids',[]))
                    if any(c['kind']!='analysis_run' or c['id'] not in superseded or set(c['reasons'])!={'analysis_configuration_changed'} for c in changed):raise source_conflict()
            if task['task_type']=='manuscript_draft' and not written and row['snapshot_json'].get('review_provenance'):
                from app.domain.manuscript_review.service import ReviewService
                reviews=ReviewService(self.assets)
                review=reviews.row(db,task['project_id'],row['manuscript_id'],row['snapshot_json']['review_provenance']['review_id'])
                reviews.assert_source_state(db,review)
            # Configuration/newer versions are surfaced separately; frozen actual bytes remain usable.
            for source in row['snapshot_json']['sources']:
                if progress is not None:progress()
                from .research_sources import KINDS,read as read_research
                if source['kind'] in KINDS:
                    if read_research(self,task['project_id'],source,db,progress=progress)!=source:raise source_conflict()
                    if progress is not None:progress()
                    continue
                actual=read_source(self,task['project_id'],{k:source[k] for k in ('kind','id','file_id','role')})
                if actual!=source: raise source_conflict()
                if progress is not None:progress()
            if task['task_type']=='manuscript_draft' and row['snapshot_json'].get('citation_snapshot'):
                citation=row['snapshot_json']['citation_snapshot']
                _,original=self.citations.draft_row(db,task['project_id'],citation['draft_id'],citation['revision'])
                resolved=self.citations.resolve(db,task['project_id'],original['request_json'])
                if self.citations.current_changes(db,task['project_id'],citation) or any(citation[k]!=v for k,v in resolved.items()): raise source_conflict()
        return row

    def school_options(self,version,request):
        request=ExportRequest.model_validate(request) if isinstance(request,dict) else request
        request=request or ExportRequest()
        context=version['snapshot_json'].get('thesis_context')
        if not context:
            if 'school' in request.model_fields_set:
                raise StorageError('task_input_invalid','SCI导出不得携带学校配置。',422)
            return None
        sealed=version['snapshot_json'].get('writing_provenance',{}).get('school_export_options') if version['snapshot_json'].get('writing_provenance',{}).get('language_review_id') else None
        retained=version['snapshot_json'].get('research_school_export_defaults') if version['snapshot_json'].get('candidate_origin')=='system_fact_draft' else None
        review_layout=version['snapshot_json'].get('review_school_layout',{})
        defaults=sealed if sealed is not None else review_layout.get('options',retained)
        options=deepcopy(defaults) if defaults is not None and request.school is None else (request.school or SchoolExportOptions()).model_dump(mode='json')
        front=context['confirmation'].get('front_matter')
        if front is None:
            if options['field_values']:raise StorageError('task_input_invalid','旧学校确认不接受动态前置字段。',422)
            if context and version['snapshot_json'].get('writing_provenance',{}).get('school_content_version')!='school-live-v1':options.pop('field_values',None)
        else:
            if set(options['field_values'])-{f['id'] for f in front['fields']}:raise StorageError('task_input_invalid','动态值必须对应固定学校确认字段。',422)
            options['field_values']={key:options['field_values'][key] for key in sorted(options['field_values'])}
        chapters={c['id']:c for c in context['chapters']}
        for field,purposes in (('manual_chapters',('manual','acknowledgements')),('keywords',('abstract',))):
            if any(item['chapter_id'] not in chapters or chapters[item['chapter_id']]['purpose'] not in purposes for item in options[field]):
                raise StorageError('task_input_invalid','人工正文和关键词只能对应冻结版指定用途章节。',422)
            # Ordering is semantic only through fixed chapter identities.
            options[field].sort(key=lambda item:list(chapters).index(item['chapter_id']))
        if sealed is not None:
            from app.domain.manuscript_writing.school_language import validate_options_binding
            try:validate_options_binding(version['snapshot_json'],options)
            except ValueError as exc:raise StorageError('manuscript_writing_language_invalid','学校导出选项与语言审核产物不符，请重新生成清单并审核。',422) from exc
        return options

    def school_analysis(self,db,version,*,current=True):
        from app.domain.school_templates.service import SchoolTemplateService
        context=version['snapshot_json']['thesis_context']
        if context['confirmation_id'] == GENERAL_OUTLINE:
            raise StorageError('school_export_input_invalid', '通用提纲工作稿可直接下载。正式导出须先确认学校模板。', 422)
        if current and context.get('length_pending'):
            raise StorageError('school_export_input_invalid', '工作稿可直接下载。正式导出须先核对学校篇幅要求并重新生成。', 422)
        schools=SchoolTemplateService(self.assets)
        template=schools.row(db,version['project_id'],context['template_version_id'])
        sources,task=schools.require_current(db,template) if current else schools.validate(db,template)
        if (task['status']!='succeeded' or sources!=context['source_files']
            or template['analysis_sha256']!=context['confirmation']['analysis_sha256']
            or digest(template['analysis_json'])!=template['analysis_sha256']):raise source_conflict()
        return template['analysis_json']

    def compile_school_intent(self,db,version,options,*,submission_forms=None):
        from .school_export import compile_school_export,validate_school_export,reconcile_research_issues
        from app.domain.school_templates import bsu_gs501

        analysis=self.school_analysis(db,version)
        snapshot=version['snapshot_json']
        writing=snapshot.get('writing_provenance',{})
        # A previous exact-output language approval remains bound to its bytes.
        if submission_forms is None:
            submission_forms=not writing.get('language_review_id') or bsu_gs501.reviewed_submission_forms(writing.get('school_final_render'))
        plan=compile_school_export(snapshot,analysis,options,submission_forms=submission_forms)
        producer=self.store.require_task(db,version['task_id'])
        if producer['task_type']=='research_fact_draft':
            reconcile_research_issues(plan,version['snapshot_json'],producer['input_snapshot']['payload'])
        validate_school_export(plan,version['snapshot_json'],analysis)
        if plan.get('options')!=options:raise source_conflict()
        return dict(schema_version=1,request=dict(school=options),plan=plan)

    def verify_school_export(self,db,version,export,task,*,current=False,progress=None):
        intent=export.get('school_input_json');hashed=export.get('school_input_sha256')
        if task['input_digest']!=digest(task['input_snapshot']):raise source_conflict()
        if intent is None:
            if hashed is not None or 'school_input_sha256' in task['input_snapshot'] or version['snapshot_json'].get('thesis_context'):raise source_conflict()
            return None
        if (not version['snapshot_json'].get('thesis_context') or intent.get('schema_version')!=1
            or digest(intent)!=hashed or task['input_snapshot'].get('school_input_sha256')!=hashed):raise source_conflict()
        from .school_export import validate_school_export
        from pydantic import ValidationError
        try:
            options=self.school_options(version,ExportRequest.model_validate(intent['request']))
            if intent['request']!={'school':options} or intent['plan']['options']!=options:raise source_conflict()
            validate_school_export(intent['plan'],version['snapshot_json'])
        except (ValidationError,ValueError,KeyError,TypeError) as exc:raise source_conflict() from exc
        analysis=self.school_analysis(db,version,current=current)
        validate_school_export(intent['plan'],version['snapshot_json'],analysis)
        if intent['plan']['analysis_sha256']!=digest(analysis):raise source_conflict()
        if current:
            for source in version['snapshot_json']['sources']:
                if progress is not None:progress()
                from .research_sources import KINDS,read as read_research
                if source['kind'] in KINDS:
                    if read_research(self,version['project_id'],source,db,progress=progress)!=source:raise source_conflict()
                    if progress is not None:progress()
                    continue
                if read_source(self,version['project_id'],{k:source[k] for k in ('kind','id','file_id','role')})!=source:raise source_conflict()
                if progress is not None:progress()
        return intent

    def preview_export(self,project,identity,revision,request=None):
        request=ExportRequest.model_validate(request) if isinstance(request,dict) else request or ExportRequest()
        require_identified(request.review_mode)
        with self.store.connection() as db:
            version=self.version(db,project,identity,revision)
            from .presentation_export import resolve,school_request,preview_view,reviewed_school_submission_forms
            presentation=resolve(self,db,version,request)
            options=self.school_options(version,school_request(presentation,request))
            result=dict(schema_version=1)
            if options is not None:
                result['school']=self.compile_school_intent(db,version,options,
                    submission_forms=reviewed_school_submission_forms(db,presentation))['plan']
            if presentation is not None:
                result['presentation']=preview_view(presentation)
            if len(result)==1:raise StorageError('task_input_invalid','此预览需要学校或已保存的输出配置。',422)
            return result

    def export_renderer_version(self, db, project, manuscript, *, plain, school_change=False):
        from app.adapters.manuscript_docx import RENDERER_VERSION, customer_renderer_version

        revised = not school_change and (manuscript.get('review_revision_provenance') or manuscript.get('user_return_provenance'))
        if self.assets.customer and (revised or manuscript.get('thesis_context') or (
                plain and self.require_project(db, project)['project_type'] == 'sci')):
            return customer_renderer_version(manuscript)
        return RENDERER_VERSION

    def create_export(self,project,identity,revision,key,request=None):
        require_key(key)
        request=ExportRequest.model_validate(request) if isinstance(request,dict) else request or ExportRequest()
        require_identified(request.review_mode)
        with self.store.connection(write=True) as db:
            self.root(db,project,identity);db.execute('SELECT id FROM manuscripts WHERE id=%s FOR UPDATE',(identity,)).fetchone()
            version=self.version(db,project,identity,revision)
            from .presentation_export import resolve,school_request,seal,reviewed_school_submission_forms
            presentation=resolve(self,db,version,request)
            options=self.school_options(version,school_request(presentation,request))
            existing=db.execute('SELECT * FROM manuscript_exports WHERE version_id=%s AND idempotency_key=%s',(version['id'],key)).fetchone()
            if existing:
                sealed=existing.get('school_input_json')
                if (sealed is None)!=(options is None) or sealed is not None and sealed['request']!={'school':options}:
                    raise StorageError('task_idempotency_conflict','请求标识已用于不同导出输入。',409)
                old=self.store.require_task(db,existing['task_id'])['input_snapshot'].get('presentation')
                if (old['binding'] if old else None)!=(presentation['binding'] if presentation else None):
                    raise StorageError('task_idempotency_conflict','请求标识已用于不同语言输出。',409)
                export_id=existing['id'];status=200
            else:
                if self.store.require_task(db,version['task_id'])['status']!='succeeded': raise StorageError('task_revision_conflict','请等待事实稿发布后导出。',409)
                context=version['snapshot_json'].get('thesis_context')
                if context:
                    # After the project adopts another template, an older version must be
                    # migrated before a new Word is made; existing downloads stay untouched.
                    bound=db.execute('SELECT bound_confirmation_id FROM thesis_profiles WHERE project_id=%s AND user_id=%s',
                                     (project,self.store.user_id)).fetchone()
                    if not bound or bound['bound_confirmation_id']!=context['confirmation_id']:raise source_conflict()
                intent=self.compile_school_intent(db,version,options,
                    submission_forms=reviewed_school_submission_forms(db,presentation)) if options is not None else None
                if intent is not None and not intent['plan']['report']['can_export']:
                    raise StorageError('task_input_invalid','学校导出存在必须修正的问题，请检查预览。',422)
                export_id=str(uuid4());snapshot=dict(project_id=project,manuscript_id=identity,manuscript_version_id=version['id'],revision=revision,
                    output_language=version['snapshot_json']['output_language'],workflow_version=WORKFLOW,snapshot_sha256=version['snapshot_sha256'],export_id=export_id)
                from app.adapters.manuscript_docx import RENDERER_VERSION

                renderer_version = self.export_renderer_version(db, project, version['snapshot_json'],
                    plain=presentation is None and intent is None,school_change=self.is_school_change_version(version))
                if renderer_version != RENDERER_VERSION:
                    snapshot['renderer_version'] = renderer_version
                if intent is not None:snapshot['school_input_sha256']=digest(intent)
                if presentation is not None:snapshot['presentation']=seal(self,db,presentation)
                task=self.task(db,project,'manuscript_docx',snapshot,'manuscript-export:'+export_id,validated_sources=version['snapshot_json']['sources'])
                from app.domain.admin_configuration.rule_consumption import inherit_task
                inherit_task(db,task,parent_task=version['task_id'])
                db.execute('INSERT INTO manuscript_exports(id,version_id,task_id,idempotency_key,created_at,school_input_json,school_input_sha256) VALUES (%s,%s,%s,%s,%s,%s,%s)',
                    (export_id,version['id'],task['id'],key,now(),Jsonb(intent) if intent is not None else None,digest(intent) if intent is not None else None));status=201
            return self.export_view(db,version,export_id),status

    def export_view(self,db,version,export_id):
        row=db.execute('SELECT * FROM manuscript_exports WHERE id=%s AND version_id=%s',(export_id,version['id'])).fetchone()
        if not row: raise missing()
        task=self.store.require_task(db,row['task_id']);metadata=row['metadata_json'] or {}
        intent=self.verify_school_export(db,version,row,task)
        school={}
        if intent is not None:
            saved=metadata.get('school')
            if task['status']=='succeeded' and (not saved or saved.get('plan')!=intent['plan'] or saved.get('report')!=intent['plan']['report']):raise source_conflict()
            if saved and saved.get('field_update',{}).get('status')!=('updated' if intent['plan']['toc']['enabled'] else 'not_requested'):raise source_conflict()
            school['school']=saved or dict(plan=intent['plan'],report=intent['plan']['report'],field_update=dict(status='pending'))
        if task['input_snapshot'].get('presentation'):
            from .presentation_export import verify,public_view
            context=verify(self,db,version,task)
            if task['status']=='succeeded' and 'presentation' not in metadata:raise source_conflict()
            school['presentation']=public_view(context,metadata)
        return dict(id=row['id'],version_id=row['version_id'],task_id=row['task_id'],status=task['status'],error_code=task.get('error_code'),
            filename=metadata.get('filename'),sha256=metadata.get('sha256'),size_bytes=metadata.get('size_bytes'),created_at=row['created_at'],
            download_url=f"/api/v1/projects/{version['project_id']}/manuscripts/{version['manuscript_id']}/exports/{export_id}/download" if metadata and task['status']=='succeeded' else None,**school)

    def export_views(self,db,version):
        rows=db.execute('SELECT id FROM manuscript_exports WHERE version_id=%s ORDER BY created_at DESC,id',(version['id'],)).fetchall()
        items=[]
        for row in rows:
            try:items.append(self.export_view(db,version,row['id']))
            except StorageError as exc:
                if exc.code!='manuscript_source_not_visible':raise
        return items

    def exports(self,project,identity,revision):
        with self.store.connection() as db:
            version=self.version(db,project,identity,revision)
            return dict(items=self.export_views(db,version))

    def export(self,project,identity,export_id,download=False):
        with self.store.connection() as db:
            self.root(db,project,identity)
            version=db.execute('SELECT v.* FROM manuscript_versions v JOIN manuscript_exports e ON e.version_id=v.id WHERE e.id=%s AND v.manuscript_id=%s',(export_id,identity)).fetchone()
            if not version: raise missing()
            self.validate_version(db,version);view=self.export_view(db,version,export_id)
            if not download: return view
            row=db.execute('SELECT * FROM manuscript_exports WHERE id=%s',(export_id,)).fetchone()
            task=self.store.require_task(db,row['task_id'])
            # Download the sealed version using its frozen sources and export receipt.
            self.verify_task(db,task)
            metadata=row['metadata_json']
            if not metadata or task['status']!='succeeded': raise StorageError('task_revision_conflict','导出尚未成功。',409)
            if metadata.get('input_sha256')!=version['snapshot_sha256']: raise source_conflict()
        try: raw=(self.directory/(export_id+'.docx')).read_bytes()
        except FileNotFoundError as exc: raise StorageError('report_missing','导出文件缺失。',410) from exc
        if len(raw)!=metadata['size_bytes'] or sha256(raw).hexdigest()!=metadata['sha256']: raise StorageError('report_changed','导出文件内容已变化。',409)
        return metadata,raw

    def recover(self,project,identity):
        from .execution import retry_in_transaction
        count=0;skipped=[]
        with self.store.connection(write=True) as db:
            self.root(db,project,identity)
            db.execute('SELECT id FROM manuscripts WHERE id=%s FOR UPDATE',(identity,)).fetchone()
            rows=db.execute("SELECT t.* FROM tasks t WHERE t.project_id=%s AND t.user_id=%s AND t.task_type IN ('manuscript_draft','manuscript_docx') AND t.status='failed' AND t.input_snapshot->>'manuscript_id'=%s ORDER BY t.created_at,t.id",(project,self.store.user_id,identity)).fetchall()
            for task in rows:
                if count>=20: break
                try:
                    retry_in_transaction(self.store,db,dict(task),task['revision'],assets=self.assets);count+=1
                except StorageError as exc:
                    if exc.status not in (404,409,410,422): raise
                    skipped.append(dict(task_id=task['id'],error_code=exc.code))
        return dict(requeued=count,skipped=skipped)

def input_version(task):
    return dict(kind='manuscript',manuscript_version_id=task['input_snapshot']['manuscript_version_id'],output_language=task['input_snapshot']['output_language'],workflow_version=WORKFLOW)
