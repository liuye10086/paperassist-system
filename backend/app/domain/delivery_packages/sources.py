"""Read exact existing outputs. No render, conversion, download or model calls."""
from hashlib import sha256
from pathlib import Path
import io,json,re
from app.adapters.research_results_store import invalid
from app.adapters.research_objects import ResearchObjects
from app.adapters.bio_analysis_store import scoped_object
from app.core.exceptions import StorageError
from app.domain.source_byte_verification import VerificationPhase
from app.domain.research_results.sources import ResearchSourceReader
from app.domain.bioinformatics.contracts import digest
from .contracts import MAX_DELIVERY_BYTES
from .native_artifacts import artifact_provenance
from .reader_files import analysis_member_filenames, research_member_filename, safe_filename, summary_title
from .report_figures import read_report_figures, report_figure_candidates
from .report_sources import conflicting_report, reader_report_analysis, statistics_report_datasets


_NOTICE_KEYS=frozenset(('limitations','warnings','gaps','conflicts','quality','license','restrictions','distribution','redistribution','scope','caption','panel_order','panel_labels','text_verification','font_verification','semantic_verification','language_review','blind','checks','verification_status','strength','review_decision','observation_level'))

def inherited_notices(value,path='$'):
    """Copy explicit source declarations, never reinterpret them as biological proof."""
    notices=[]
    if isinstance(value,dict):
        for key,item in value.items():
            child=path+'.'+key
            if key in _NOTICE_KEYS and item not in (None,'',[],{}):notices.append(dict(path=child,value=item))
            else:notices.extend(inherited_notices(item,child))
    elif isinstance(value,list):
        for index,item in enumerate(value):notices.extend(inherited_notices(item,path+'['+str(index)+']'))
    return notices


def unresolved_notices(notices):
    def pending(value):
        if isinstance(value,str):return value.lower() in ('pending','unknown','unverified','not_reviewed','unresolved','needs_evidence','conflict','failed') or value.lower().startswith(('pending_','unverified_','unknown_'))
        if isinstance(value,dict):return any(pending(v) for v in value.values())
        if isinstance(value,list):return any(pending(v) for v in value)
        return False
    return any(n['path'].endswith('.gaps') or pending(n['value']) for n in notices)


def image_properties(raw,format):
    props=dict(format=format,dpi_declared=None,dpi_measured=None,physical_size_mm=None,text_verification='unknown',font_verification='unverified',semantic_verification='unverified')
    if format in ('png','tiff','jpg','jpeg'):
        from PIL import Image
        with Image.open(io.BytesIO(raw)) as image:
            props['pixels']=list(image.size);dpi=image.info.get('dpi')
            if dpi and all(isinstance(x,(int,float)) and x>0 for x in dpi):
                props['dpi_measured']=list(dpi);props['physical_size_mm']=[round(image.size[i]/dpi[i]*25.4,4) for i in (0,1)]
    elif format=='svg':
        import xml.etree.ElementTree as ET
        if b'<!DOCTYPE' in raw.upper() or b'<!ENTITY' in raw.upper():raise invalid()
        tree=ET.fromstring(raw);props['vector_dimensions']={k:tree.attrib.get(k) for k in ('width','height','viewBox')}
        props['contains_raster']=any(e.tag.rsplit('}',1)[-1]=='image' for e in tree.iter())
    elif format=='pdf':
        import pdfplumber
        with pdfplumber.open(io.BytesIO(raw)) as reader:
            props['page_sizes_mm']=[[round(float(p.width)*25.4/72,4),round(float(p.height)*25.4/72,4)] for p in reader.pages]
            props['contains_raster']=any(bool(p.images) for p in reader.pages)
    return props


def require_document_delivery(service,db,project,delivery_id,manuscript_id):
    """Resolve legacy SCI/thesis through the existing context, without rewriting it."""
    from app.domain.manuscripts.delivery_context import resolve_document_context
    context=resolve_document_context(db,project,service.store.user_id,manuscript_id=manuscript_id,active=False)
    resolved=context['delivery_id']
    if resolved is None:
        kind={'sci':'sci_draft','thesis':'thesis_draft'}[context['document_kind']]
        mapped=db.execute('SELECT id FROM research_deliveries WHERE project_id=%s AND kind=%s',(project,kind)).fetchone()
        resolved=mapped['id'] if mapped else None
    if resolved!=delivery_id:raise invalid()
    return context


_MEMBER_FAILURES = {
    'file_changed': 'delivery_member_file_changed',
    'figure_changed': 'delivery_member_file_changed',
    'report_changed': 'delivery_member_file_changed',
    'file_missing': 'delivery_member_source_missing',
    'figure_missing': 'delivery_member_source_missing',
    'report_missing': 'delivery_member_source_missing',
    'research_source_not_found': 'delivery_member_source_missing',
    'bio_version_not_found': 'delivery_member_source_missing',
    'bio_processed_not_found': 'delivery_member_source_missing',
    'bio_figure_not_found': 'delivery_member_source_missing',
    'bio_member_not_found': 'delivery_member_source_missing',
    'external_evidence_not_found': 'delivery_member_source_missing',
    'research_source_incomplete': 'delivery_member_source_incomplete',
    'bio_result_not_ready': 'delivery_member_source_incomplete',
    'research_source_conflict': 'delivery_member_source_conflict',
    'research_locator_invalid': 'delivery_member_source_conflict',
    'bio_input_integrity_changed': 'delivery_member_source_conflict',
    'bio_source_conflict': 'delivery_member_source_conflict',
    'bio_insight_source_conflict': 'delivery_member_source_conflict',
    'source_conflict': 'delivery_member_source_conflict',
    'task_source_conflict': 'delivery_member_source_conflict',
    'report_source_conflict': 'delivery_member_source_conflict',
    'report_source_changed': 'delivery_member_source_conflict',
}


def _selection_filename(service, db, project, selection, position):
    fallback = f'#{position + 1}'
    if selection.kind == 'file':
        row = db.execute('SELECT filename FROM files WHERE id=%s AND project_id=%s',
                         (selection.file_id, project)).fetchone()
        return safe_filename(row['filename'], fallback) if row else fallback
    if selection.kind == 'research_report_figure':
        row = db.execute('SELECT content_json FROM research_report_versions WHERE id=%s AND project_id=%s AND user_id=%s',
                         (selection.version_id, project, service.store.user_id)).fetchone()
        if row:
            return next((f['name'] for f in report_figure_candidates(row['content_json'])
                         if f['id'] == selection.member_id), fallback)
    if selection.kind in ('research_report_member', 'research_figure_member'):
        family, config = ('report', 'content_json') if selection.kind == 'research_report_member' else ('figure', 'config_json')
        row = db.execute(f"""SELECT m.format,v.{config}->>'title' AS title FROM research_{family}_members m
            JOIN research_{family}_versions v ON v.id=m.{family}_version_id
            WHERE m.id=%s AND v.id=%s AND m.project_id=%s AND m.user_id=%s""",
            (selection.member_id, selection.version_id, project, service.store.user_id)).fetchone()
        if row:
            return research_member_filename(selection.kind, row['format'], row['title'])
    return fallback


def _read_selected_research_member(service, obj, *, analysis_delivery):
    objects = ResearchObjects(service.assets.directory)
    if analysis_delivery:
        # Keep an invalid storage location distinct from a byte mismatch.
        objects.path(obj['object_key'])
    try:
        return objects.read(obj)
    except StorageError as error:
        if analysis_delivery and error.code == 'bio_source_conflict':
            if isinstance(error.__cause__, FileNotFoundError):
                raise StorageError('file_missing', '已保存的交付文件缺失。', 410) from error
            if error.__cause__ is None:
                raise StorageError('file_changed', '交付文件内容与保存时不一致。', 409) from error
        raise


def _report_originals(service, obj, content, wanted):
    figures = {f['id']: f for f in report_figure_candidates(content) if f['id'] in wanted}
    if not figures:
        return {}
    archive = _read_selected_research_member(service, obj, analysis_delivery=True)
    return {key: (figures[key], raw) for key, raw in read_report_figures(archive, figures.values()).items()}


def _require_same_analysis(service, db, project, delivery, mode, findings, members):
    if len(findings) <= 1:
        return
    if delivery.get('kind') != 'analysis' or mode != 'complete':
        raise invalid()
    # Legacy manuscript and PDF bindings retain their exact finding rules.
    compare_reader_reports = all(m['selection']['kind'] not in ('manuscript_export', 'pdf_export') for m in members)
    (reference, position), *other_findings = findings.items()
    owner = service.store.user_id
    fixed = reader_report_analysis(db, project, owner, reference) if compare_reader_reports else None
    if fixed is not None:
        analyses = {reference: fixed}
        analyses.update((finding, reader_report_analysis(db, project, owner, finding)) for finding, _ in other_findings)
        reports_only = all(m['selection']['kind'] in ('research_report_member', 'research_report_figure') for m in members)
        conflict = conflicting_report(analyses, allow_complementary=reports_only)
    else:
        datasets = statistics_report_datasets(db, project, owner, members)
        conflict = next(((reference, finding) for finding, _ in other_findings
                         if not datasets.get(reference) or datasets.get(finding) != datasets[reference]), None)
    if conflict is not None:
        position, other = (findings[finding] for finding in conflict)
        names = analysis_member_filenames(db, project, members)
        filename = names[members[position]['id']]
        if position == other:
            raise StorageError('delivery_member_source_conflict', '该图件关联了不同的分析来源。', 409,
                               params={'file': filename})
        raise StorageError('delivery_source_mismatch', '所选成果关联的分析来源不一致。', 409,
                           params={'file': filename, 'other_file': names[members[other]['id']]})


def _check_delivery_size(size):
    if size > MAX_DELIVERY_BYTES:
        raise invalid('research_export_limit_exceeded', 422)
    return size


def resolve_members(service, db, project, delivery, selections, mode, progress=None, *,
                    frozen_members=None, keep_bytes=True):
    members=[];raws=[];source_files=set();validated={};seen=set();total=0
    report_images = {}
    frozen_by_id={m['id']:m for m in frozen_members or []}
    report_ids=set();findings={}
    analysis_delivery = delivery.get('kind') == 'analysis'
    selection = None
    try:
        with VerificationPhase(db,service.assets,project) as phase:
            for position, selection in enumerate(selections):
                if progress:progress()
                value=selection.model_dump(mode='json',exclude_none=True);kind=selection.kind;proof={};review='identified';language=None;presentation=None;format=None
                native_name = None
                frozen=frozen_by_id.get(digest(value)[:24])
                if frozen_members is not None and frozen is None:raise invalid()
                frozen_proof=frozen['source_metadata'] if frozen is not None else None
                if kind in ('research_report_member','research_report_figure','research_figure_member'):
                    family='figure' if kind=='research_figure_member' else 'report';token=(family,selection.version_id)
                    table='research_'+family+'_members'
                    if kind == 'research_report_figure':
                        if not analysis_delivery:raise invalid('research_source_unsupported',422)
                        row = db.execute("""SELECT * FROM research_report_members WHERE report_version_id=%s
                            AND project_id=%s AND user_id=%s AND role='zip' AND format='zip'""",
                            (selection.version_id,project,service.store.user_id)).fetchone()
                    else:
                        row=db.execute('SELECT * FROM '+table+' WHERE id=%s AND project_id=%s AND user_id=%s',(selection.member_id,project,service.store.user_id)).fetchone()
                    if not row or row[family+'_version_id']!=selection.version_id:raise invalid('research_source_not_found',404)
                    if frozen is None and row['format']=='pdf':raise invalid('research_source_unsupported',422)
                    obj=scoped_object(db,project,service.store.user_id,row['storage_object_id'])
                    if any(obj[k]!=row[k] for k in ('sha256','size_bytes')):raise invalid()
                    if kind != 'research_report_figure':
                        _check_delivery_size(total + obj['size_bytes'])
                        raw = _read_selected_research_member(service, obj, analysis_delivery=analysis_delivery)
                    if token not in validated:
                        # A published report reads its pinned annotation lineage,
                        # including versions no longer current for new analysis.
                        reader=ResearchSourceReader(service.assets,allow_stale_labels=family=='report')
                        bound=reader._read_source_in_phase(project,dict(source_kind='research_'+family+'_version',source_id=selection.version_id),db=db,phase=phase,progress=progress)
                        validated[token]=bound;source_files.update(bound.source_file_ids)
                    bound=validated[token]
                    format=row['format'];proof=dict(source_version_sha256=bound.sha256,properties=row['properties_json'],source_notices=inherited_notices(bound.content),source_identity=dict(kind='research_'+family+'_version',id=selection.version_id,sha256=bound.sha256))
                    if family=='report':
                        proof['finding_version_id']=bound.content.get('finding',{}).get('id')
                        reader = bound.content.get('reader_report') or {}
                        if analysis_delivery and reader.get('origin') == 'statistics_summary':
                            if frozen_proof is None:
                                method = bound.content['finding']['content']['methods'][0]['title']
                                proof['statistics_summary_title'] = summary_title(
                                    bound.content['title'], method, reader['sources'][0]['setup_revision'])
                            elif 'statistics_summary_title' in frozen_proof:
                                proof['statistics_summary_title'] = frozen_proof['statistics_summary_title']
                        report_ids.add(selection.version_id);findings.setdefault(proof['finding_version_id'], position)
                    language=bound.content.get('language',bound.content.get('config',{}).get('language'));filename=row['key']+'.'+format
                    if kind == 'research_report_figure':
                        if selection.version_id not in report_images:
                            wanted = {s.member_id for s in selections if s.kind == kind and s.version_id == selection.version_id}
                            report_images[selection.version_id] = _report_originals(service, obj, bound.content, wanted)
                        image = report_images[selection.version_id].get(selection.member_id)
                        if image is None:raise invalid('research_source_not_found',404)
                        figure, raw = image
                        format = figure['format']
                        proof.update(properties={}, figure_number=figure['figure_number'],
                                     figure_filename=frozen_proof['figure_filename'] if frozen_proof else figure['name'])
                    if family=='figure':
                        fixed=db.execute('SELECT root_id FROM research_figure_versions WHERE id=%s AND project_id=%s AND user_id=%s',(selection.version_id,project,service.store.user_id)).fetchone()
                        proof['scientific_figure_identity']=fixed['root_id']
                        proof['panel_order']=[p.get('label',p.get('id')) for p in bound.content.get('config',{}).get('panels',[])]
                        proof['dpi_declared']=bound.content.get('config',{}).get('dpi')
                        scientific=[]
                        for ref in db.execute("SELECT source_kind,source_id,source_sha256 FROM research_source_bindings WHERE figure_version_id=%s AND project_id=%s AND user_id=%s AND source_kind IN ('research_report_version','research_finding_version') ORDER BY source_kind,source_id",(selection.version_id,project,service.store.user_id)):
                            scientific.append(dict(ref))
                            if ref['source_kind']=='research_finding_version':findings.setdefault(ref['source_id'], position)
                            else:
                                fixed_report=db.execute('SELECT finding_version_id FROM research_report_versions WHERE id=%s AND project_id=%s AND user_id=%s',(ref['source_id'],project,service.store.user_id)).fetchone()
                                if not fixed_report:raise invalid()
                                report_ids.add(ref['source_id']);findings.setdefault(fixed_report['finding_version_id'], position)
                        proof['scientific_bindings']=scientific
                        proof['scientific_binding_status']='fixed' if scientific else 'unverified'
                    if format=='zip':
                        from app.domain.research_results.report_package import verify_package
                        inner=verify_package(raw)
                        import zipfile
                        with zipfile.ZipFile(io.BytesIO(raw)) as archive:proof['inner_manifest_sha256']=sha256(archive.read('manifest.json')).hexdigest()
                        proof['inner_members']=inner['members']
                    directory='reports' if family=='report' and kind!='research_report_figure' else 'figures'
                elif kind=='manuscript_export':
                    from app.domain.manuscripts.service import ManuscriptService
                    require_document_delivery(service,db,project,delivery['id'],selection.manuscript_id)
                    row=db.execute('SELECT e.*,v.snapshot_json,v.manuscript_id FROM manuscript_exports e JOIN manuscript_versions v ON v.id=e.version_id WHERE e.id=%s AND v.project_id=%s AND v.user_id=%s',(selection.export_id,project,service.store.user_id)).fetchone()
                    if not row or row['version_id']!=selection.version_id or row['manuscript_id']!=selection.manuscript_id:raise invalid('research_source_not_found',404)
                    meta,raw=ManuscriptService(service.assets).export(project,selection.manuscript_id,selection.export_id,True)
                    task=service.store.require_task(db,row['task_id']);presentation=task['input_snapshot'].get('presentation',{}).get('binding');review=presentation.get('review_mode','identified') if presentation else 'identified';language=presentation.get('language_view') if presentation else row['snapshot_json']['output_language']
                    from app.domain.file_lifecycle.references import file_ids
                    source_files.update(file_ids(row['snapshot_json']));proof=dict(presentation=meta.get('presentation'),manuscript_version_id=row['version_id'],source_notices=inherited_notices(row['snapshot_json'])+inherited_notices(meta.get('presentation',{})));format='docx';filename=meta['filename'];directory='manuscripts'
                elif kind=='pdf_export':
                    # Only exact frozen snapshots may read retired PDF exports.
                    if frozen is None:raise invalid('research_source_unsupported',422)
                    from app.domain.pdf_exports.service import PdfExportService
                    svc=PdfExportService(service.assets);row=svc.row(db,project,selection.export_id);meta,raw=svc.download(project,selection.export_id,progress=progress)
                    if row['source_kind']=='manuscript_export':
                        doc=db.execute('SELECT e.*,v.manuscript_id FROM manuscript_exports e JOIN manuscript_versions v ON v.id=e.version_id WHERE e.id=%s AND v.project_id=%s AND v.user_id=%s',(row['source_id'],project,service.store.user_id)).fetchone()
                        if not doc:raise invalid()
                        require_document_delivery(service,db,project,delivery['id'],doc['manuscript_id'])
                        binding=service.store.require_task(db,doc['task_id'])['input_snapshot'].get('presentation',{}).get('binding');presentation=binding;review=binding.get('review_mode','identified') if binding else 'identified';language=binding.get('language_view') if binding else None
                    elif row['source_kind']!='research_report':raise invalid('research_source_unsupported',422)
                    report=None
                    if row['source_kind']=='research_report':
                        report=db.execute("SELECT v.* FROM research_report_members m JOIN research_report_versions v ON v.id=m.report_version_id WHERE m.id=%s AND m.project_id=%s AND m.user_id=%s AND m.role='docx' AND m.format='docx'",(row['source_id'],project,service.store.user_id)).fetchone()
                        source_version=row['input_json']['source']['version']
                        if (not report or source_version['id']!=report['id'] or digest(report['content_json'])!=report['content_sha256'] or report['content_json'].get('finding',{}).get('id')!=report['finding_version_id'] or service.store.require_task(db,report['task_id'])['status']!='succeeded'):raise invalid()
                        report_ids.add(report['id']);findings.setdefault(report['finding_version_id'], position)
                    from app.domain.file_lifecycle.references import file_ids
                    source_files.update(file_ids(row['input_json']));proof=dict(pdf_source_kind=row['source_kind'],pdf_source_id=row['source_id'],pdf_source_sha256=row['source_sha256'],source_notices=inherited_notices(row['input_json'])+inherited_notices(meta.get('presentation',{})));format='pdf';filename=meta['filename'];directory='manuscripts' if row['source_kind']=='manuscript_export' else 'reports'
                    if report is not None:
                        proof.update(report_version_id=report['id'],finding_version_id=report['finding_version_id'])
                        proof['source_notices']+=inherited_notices(report['content_json'])
                else:
                    row=db.execute('SELECT * FROM files WHERE project_id=%s AND id=%s',(project,selection.file_id)).fetchone()
                    if not row:raise invalid('research_source_not_found',404)
                    _check_delivery_size(total + row['size_bytes'])
                    row=dict(row);raw=service.assets.original(row);source_files.add(row['id']);format=Path(row['filename']).suffix.lstrip('.').lower() or 'bin';filename=row['filename'];directory='materials';proof=dict(distribution='user_selected_existing_upload',license='no_new_license_granted',source_notices=[])
                    native = artifact_provenance(db, project, row)
                    if native is not None:
                        source_files.update(native['source_file_ids'])
                        proof.update(distribution='user_selected_analysis_artifact', analysis_artifact=native,
                                     source_notices=inherited_notices(native))
                        language = native['language']
                        directory = 'reports' if format == 'docx' else 'figures'
                        # Preserve legacy archive paths. New reader filenames can contain
                        # spaces and Chinese characters; they are not storage paths.
                        stem = Path(filename).stem
                        native_name = stem if re.fullmatch(r'[a-z0-9-]+', stem) else None
                    from app.domain.external_evidence.service import validate_evidence_row
                    if frozen_proof is None:
                        evidence_rows=list(db.execute('SELECT * FROM external_evidence_versions WHERE file_id=%s AND project_id=%s AND user_id=%s ORDER BY version,id',(row['id'],project,service.store.user_id)))
                        references=[dict(id=e['id'],sha256=e['sha256']) for e in evidence_rows]
                        proof['evidence_versions']=references
                    else:
                        references=frozen_proof['evidence_versions']
                        proof['evidence_versions']=references
                        evidence_rows=[]
                        for ref in references:
                            fixed_evidence=db.execute('SELECT * FROM external_evidence_versions WHERE id=%s AND file_id=%s AND project_id=%s AND user_id=%s',(ref['id'],row['id'],project,service.store.user_id)).fetchone()
                            if not fixed_evidence or fixed_evidence['sha256']!=ref['sha256']:raise invalid()
                            evidence_rows.append(fixed_evidence)
                    for evidence in evidence_rows:
                        validate_evidence_row(db,evidence)
                        proof['source_notices'].append(dict(path='external_evidence:'+evidence['id'],value=dict(version=evidence['version'],sha256=evidence['sha256'],declarations=inherited_notices(evidence['snapshot_json']))))
                # Historical blind exports never enter a complete delivery.
                if mode=='complete' and review=='blind':raise invalid()
                total = _check_delivery_size(total + len(raw))
                actual = sha256(raw).hexdigest()
                token=(kind,selection.member_id or selection.export_id or selection.file_id)
                if kind == 'research_report_figure':
                    token = (kind, selection.version_id, selection.member_id)
                if token in seen:
                    if analysis_delivery:
                        raise StorageError('delivery_member_duplicate', '同一文件被重复选入交付。', 409,
                                           params={'file': _selection_filename(service, db, project, selection, position)})
                    raise invalid()
                seen.add(token);identifier=digest(value)[:24]
                # Generated safe names keep internal filenames and owner identities out of the package.
                name=directory+'/'+(native_name+'-' if native_name else '')+identifier+'.'+format
                properties=image_properties(raw,format) if format in ('png','tiff','jpg','jpeg','svg','pdf') else {}
                if properties:
                    properties['dpi_declared']=proof.get('dpi_declared')
                    properties['source_declarations']=proof.get('properties',{});properties['figure_mapping']=value.get('figure_mapping');properties['mapping_status']='confirmed_by_current_user' if selection.figure_mapping and selection.figure_mapping.confirmed else 'pending_verification'
                proof['source_quality_unresolved']=unresolved_notices(proof.get('source_notices',[]))
                members.append(dict(id=identifier,selection=value,name=name,format=format,sha256=actual,size_bytes=len(raw),language=language,review_mode=review,presentation=presentation,source_metadata=proof,image=properties))
                if keep_bytes:
                    raws.append(raw)
                del raw
    except StorageError as error:
        code = _MEMBER_FAILURES.get(error.code)
        if analysis_delivery and selection is not None and code is not None:
            filename = _selection_filename(service, db, project, selection, position)
            raise StorageError(code, error.message, error.status, params={'file': filename}) from error
        raise
    # A PDF cannot silently substitute a different language/review output for the DOCX in this snapshot.
    doc_ids={m['selection'].get('export_id') for m in members if m['selection']['kind']=='manuscript_export'}
    for member in members:
        proof=member['source_metadata']
        if doc_ids and proof.get('pdf_source_kind')=='manuscript_export' and proof['pdf_source_id'] not in doc_ids:raise invalid()
    findings.pop(None, None)
    _require_same_analysis(service, db, project, delivery, mode, findings, members)
    for member in members:
        if member['selection']['kind']=='manuscript_export':
            refs=db.execute("SELECT source_kind,source_id FROM manuscript_research_sources WHERE version_id=%s AND project_id=%s AND user_id=%s",(member['selection']['version_id'],project,service.store.user_id)).fetchall()
            fixed_reports={r['source_id'] for r in refs if r['source_kind']=='research_report_version'}
            fixed_findings={r['source_id'] for r in refs if r['source_kind']=='research_finding_version'}
            if fixed_reports and report_ids and not report_ids<=fixed_reports:raise invalid()
            if fixed_findings and findings and not findings.keys()<=fixed_findings:raise invalid()
    return members,raws,sorted(source_files)
