"""Read the actual existing owner-scoped material; never trust client payloads."""
import json
from app.adapters.task_store import source_conflict
from app.core.exceptions import StorageError
from app.domain.external_evidence.service import ExternalEvidenceService
from app.domain.files import require_file
from app.domain.literature.service import digest


def customer_can_use_analysis(db, assets, project):
    # Old statistical records do not identify the analyst who produced them.
    # Assigned projects share only published deliveries; their Word/figures may be uploaded as customer sources.
    return not assets.customer or db.execute('SELECT 1 FROM project_assignments WHERE project_id=%s', (project,)).fetchone() is None


def require_visible_snapshot(assets, db, project, snapshot):
    if not assets.customer:
        return
    from app.domain.file_lifecycle.references import file_ids
    from .research_sources import file_ids as research_file_ids

    identifiers = file_ids(snapshot)
    identifiers.update(research_file_ids([source for source in snapshot.get('sources', ()) if isinstance(source, dict)]))
    if identifiers:
        visible = db.execute('''SELECT count(*) AS n FROM files WHERE project_id=%s AND id=ANY(%s)'''
                             + assets.material_filter, (project, sorted(identifiers))).fetchone()['n']
        if visible != len(identifiers):
            raise StorageError('manuscript_source_not_visible', '关联材料不可访问。', 404)
    context = snapshot.get('thesis_context')
    if context and context.get('template_version_id'):
        from app.domain.school_templates.service import SchoolTemplateService

        SchoolTemplateService(assets).require_visible_sources(db, project, context['template_version_id'])


def _source_file(service, project, kind, file_id, *, allow_customer_pdf=False):
    with service.store.connection() as db:
        service.store.require_project(db,project)
        if kind in ('analysis_run', 'figure', 'analysis_report', 'collection_report') and not customer_can_use_analysis(db, service.assets, project):
            raise StorageError('manuscript_source_not_visible', '请使用已发布的分析交付作为论文资料。', 404)
        if service.assets.customer:
            file = dict(require_file(db, project, file_id, material_filter=service.assets.material_filter))
            customer_types=('docx','xlsx','png','jpeg')
            if kind in ('original','figure_language_version'): customer_types+=('tiff',)
            if allow_customer_pdf and kind=='document_version': customer_types+=('pdf',)
            if file['file_type'] not in customer_types:
                raise StorageError('unsupported_file_type', '论文资料支持 Word、Excel 和图片。', 422)
        else:
            file = db.execute('SELECT * FROM files WHERE id=%s AND project_id=%s', (file_id, project)).fetchone()
            if not file:
                raise source_conflict()
            file = dict(file)
    # These evidence readers verify the original themselves. Other source kinds
    # still need the original-file check here, with no cache across calls.
    if kind not in ('original','document_version','ocr_review_version','external_evidence_version'):
        service.assets.original(file)
    return file


def _analysis_source(project, selected, file, result):
    language = result.get('analysis_context', {}).get('plan', {}).get('research_request', {}).get('output_language')
    name = result.get('numeric_name') or ('Statistical result' if language == 'en' else '统计结果')
    download = f"/api/v1/projects/{project}/files/{selected['file_id']}/analysis-runs/{selected['id']}"
    return dict(**selected, label=file['filename'] + ' — ' + name, sha256=digest(result),
                download_url=download, content=result)


def _figure_source(project, selected, figure):
    download = (f"/api/v1/projects/{project}/files/{selected['file_id']}/analysis-runs/"
                f"{figure['analysis_run_id']}/figures/{selected['id']}/download")
    return dict(**selected, label=figure['title'], sha256=figure['sha256'], download_url=download, content=figure)


def adopted_figure_sources(service, project, file_id, figure_id):
    """Both references share one access rule and one verified workbench bundle."""
    from app.adapters.figure_workbench_store import read_bundle

    file = _source_file(service, project, 'figure', file_id)
    bundle = read_bundle(service.assets, project, figure_id)
    result = bundle['result']
    if result['file_id'] != file_id:
        raise source_conflict()
    image = dict(kind='figure', id=figure_id, file_id=file_id, role='image_observation')
    analysis = dict(kind='analysis_run', id=result['id'], file_id=file_id, role='computed_results')
    return _figure_source(project, image, bundle['figure']), _analysis_source(project, analysis, file, result)


def read_source(service,project,selection,*,allow_customer_pdf=False):
    selected=selection.model_dump() if hasattr(selection,'model_dump') else selection
    kind,identity,file_id=selected['kind'],selected['id'],selected['file_id']
    file = _source_file(service, project, kind, file_id, allow_customer_pdf=allow_customer_pdf)
    download=f'/api/v1/projects/{project}/files/{file_id}/download'
    label=file['filename'];content={};sha=file['sha256']
    if kind=='document_version' and file['file_type']=='xlsx':
        from .workbook_source import read_workbook_source
        content,sha=read_workbook_source(service,project,file,identity)
    elif kind in ('original','document_version','ocr_review_version'):
        if kind=='original' and identity!=file_id: raise source_conflict()
        source,items,row,document=ExternalEvidenceService(service.assets)._source(project,file_id,kind,None if kind=='original' else identity,allow_customer_pdf=allow_customer_pdf)
        content=dict(source=source,items=items);sha=source['sha256']
        download=source['object_download_url'] or source['original_download_url']
        if kind=='document_version':
            from app.domain.documents.service import DocumentService
            documents=DocumentService(service.assets)
            images=[]
            for image in getattr(document,'images',[]):
                if image.mime not in ('image/png','image/jpeg'): continue
                documents.objects()._image_from_document(row['result_json'],image.id,document)
                associations=[a for item in items if item.get('image_id')==image.id for a in item.get('associations',[])]
                images.append(dict(id=image.id,sha256=image.sha256,caption_candidates=[a['caption_text'] for a in associations],
                    preview_url=f'/api/v1/projects/{project}/files/{file_id}/document-versions/{identity}/images/{image.id}'))
            content['images']=images
    elif kind=='external_evidence_version':
        content=ExternalEvidenceService(service.assets).get(project,identity)
        if content['file_id']!=file_id: raise source_conflict()
        sha=content['sha256'];label=content['title']
        download=content['source']['object_download_url'] or content['source']['original_download_url']
    elif kind=='collection_report':
        from .collection_selection import report_source
        content=report_source(service,project,file_id,identity)
        report=content['report'];sha=report['sha256'];label=report['filename']
        download=f'/api/v1/projects/{project}/report-collections/{content["collection_id"]}/reports/{identity}/download'
    elif kind=='analysis_report':
        from .analysis_selection import report_source
        content=report_source(service,project,file_id,identity)
        report=content['report'];sha=report['sha256'];label=report['filename']
        download=f'/api/v1/projects/{project}/files/{file_id}/analysis-runs/{report["analysis_run_id"]}/report/{identity}/download'
    elif kind=='analysis_run':
        content=service.assets.analysis_result_by_id(project,file_id,identity)
        return _analysis_source(project, selected, file, content)
    elif kind=='figure_language_version':
        from .figure_language import FigureLanguageService
        versions=FigureLanguageService(service.assets)
        with service.store.connection() as db: row=versions.row(db,project,identity)
        if row['file_id']!=file_id: raise source_conflict()
        content=row['snapshot_json'];sha=content['sha256'];label=content['title']
        download=versions.view(row)['download_url']
    elif kind=='figure':
        from app.adapters.figure_workbench_store import read_bundle
        with service.store.connection() as db:
            row=db.execute('SELECT f.* FROM figures f JOIN analysis_runs a ON a.id=f.analysis_run_id WHERE f.id=%s AND a.file_id=%s',(identity,file_id)).fetchone()
        if not row: raise source_conflict()
        if row['figure_config_version_id']:
            bundle=read_bundle(service.assets,project,identity)
            content=bundle['figure']
        else:
            content=json.loads(row['figure_json'])
            result=service.assets.analysis_result_by_id(project,file_id,row['analysis_run_id'])
            if content['analysis_run_id']!=result['id']: raise source_conflict()
            service.assets.figure_png(content)
        return _figure_source(project, selected, content)
    else: raise StorageError('task_input_invalid','不支持的资料类型。',422)
    return dict(**selected,label=label,sha256=sha,download_url=download,content=content)


def changes(service,project,snapshot,*,current_sources=None):
    changed=[]
    for frozen in snapshot['sources']:
        from .research_sources import KINDS,changes as research_changes
        if frozen['kind'] in KINDS:
            changed.extend(research_changes(service,project,frozen));continue
        reasons=[]
        try:
            selection={k:frozen[k] for k in ('kind','id','file_id','role')}
            identity=(project,*(selection[k] for k in ('kind','id','file_id','role')))
            # The task list owns this dictionary for one request only. Every
            # frozen snapshot is still compared and current-version checks run.
            if current_sources is None or identity not in current_sources:
                current=read_source(service,project,selection)
                if current_sources is not None: current_sources[identity]=current
            else: current=current_sources[identity]
            if current!=frozen: reasons.append('source_changed')
            with service.store.connection() as db:
                if frozen['kind']=='analysis_run':
                    setup=db.execute('SELECT revision FROM analysis_setups WHERE file_id=%s',(frozen['file_id'],)).fetchone()
                    if not setup or setup['revision']!=frozen['content']['setup_revision']: reasons.append('analysis_configuration_changed')
                elif frozen['kind'] in ('document_version','ocr_review_version'):
                    table='file_parse_results' if frozen['kind']=='document_version' else 'ocr_review_versions'
                    newer=db.execute('SELECT 1 FROM '+table+' WHERE file_id=%s AND version>%s',(frozen['file_id'],frozen['content']['source']['version'])).fetchone()
                    if newer: reasons.append('newer_source_version')
                elif frozen['kind']=='external_evidence_version':
                    if db.execute('SELECT 1 FROM external_evidence_versions WHERE previous_version_id=%s',(frozen['id'],)).fetchone(): reasons.append('newer_source_version')
        except StorageError as exc:
            if exc.code in ('storage_unavailable','database_configuration'): raise
            reasons.append('source_unavailable_or_changed')
        if reasons: changed.append(dict(kind=frozen['kind'],id=frozen['id'],reasons=reasons))
    citation=snapshot.get('citation_snapshot')
    if citation:
        with service.store.connection() as db:
            reasons=service.citations.current_changes(db,project,citation)
            root=db.execute('SELECT revision FROM literature_citation_drafts WHERE id=%s',(citation['draft_id'],)).fetchone()
        if reasons or not root or root['revision']!=citation['revision']:
            changed.append(dict(kind='citation_draft',id=citation['draft_id'],reasons=['citation_current_changed']))
    return changed


def writing_changes(service,project,snapshot):
    """Explicit historical intent accepts only a later setup, never changed bytes."""
    selected={s['id'] for s in snapshot.get('sources',[]) if s['kind']=='analysis_run'}
    allowed=set(snapshot.get('analysis_handoff_run_ids',[]))&selected
    return [c for c in service.source_changes(project,snapshot)
        if not (c['kind'].startswith('research_') and c['reasons']==['newer_source_version'])
        if not (c['kind']=='analysis_run' and c['id'] in allowed and c['reasons']==['analysis_configuration_changed'])]


def require_unchanged_writing_sources(service, project, snapshot):
    changed = writing_changes(service, project, snapshot)
    if any(c['kind'] == 'school_configuration' and 'school_confirmation_changed' in c['reasons'] for c in changed):
        raise StorageError('thesis_template_changed', '学校模板绑定已变化，请核对当前模板和章节。', 409)
    if changed:
        raise source_conflict()
