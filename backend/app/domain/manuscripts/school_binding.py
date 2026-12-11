"""Resolve school bindings separately from research sources and historical content."""
from copy import deepcopy
from app.adapters.task_store import source_conflict
from app.core.exceptions import StorageError
from app.domain.literature.service import digest
from app.domain.school_templates.front_matter import content_purposes, validate_content_purposes
from app.domain.school_templates.service import SchoolTemplateService
from app.domain.school_templates.thesis_length import length_policy, length_state
from .contracts import SCHOOL_PURPOSES
from .thesis_outline import GENERAL_OUTLINE, general_confirmation


LENGTH_CONFLICTS = {'thesis_school_length_conflict', 'thesis_length_conflict'}


def readiness(service,db,project,language=None):
    schools=SchoolTemplateService(service.assets)
    profile=schools.profile_view(db,project,include_requirements=True)
    requirements=profile.pop('requirements_json', None) or {}
    result=dict(ready=False,blocking_reasons=[],profile=profile,confirmation_id=profile['bound_confirmation_id'],
                chapters=[],purposes=list(SCHOOL_PURPOSES),template_source_file_ids=[],template_source_filenames=[],protected_chapter_purposes={},
                thesis_type=requirements.get('thesis_type','empirical'))
    if not profile['bound_confirmation_id']:
        result['blocking_reasons'].append('school_template_not_bound')
        return result
    saved=db.execute('SELECT * FROM school_template_confirmations WHERE id=%s AND project_id=%s AND user_id=%s',(profile['bound_confirmation_id'],project,service.store.user_id)).fetchone()
    if not saved:
        result['blocking_reasons'].append('school_confirmation_unavailable')
        return result
    row=schools.row(db,project,saved['template_version_id'])
    sources,task=schools.validate(db,row);confirmation=schools.confirmation(db,row)
    language = language or service.require_project(db, project)['default_output_language']
    length = length_state(profile, language, requirements, length_policy(confirmation, row['analysis_json']))
    result['length_target'] = length['length_target']
    if length['length_conflict']:
        result['blocking_reasons'].append(length['length_conflict_code'])
    result['chapters']=confirmation['chapters']
    result['protected_chapter_purposes']=content_purposes(confirmation.get('front_matter'))
    result['template_source_file_ids']=[s['file_id'] for s in sources if s['role'] in ('template','supplement')]
    result['template_source_filenames']=[s['filename'] for s in sources if s['role'] in ('template','supplement')]
    if task['status']!='succeeded':result['blocking_reasons'].append('school_template_not_ready')
    if schools.current_changes(db,row,sources):result['blocking_reasons'].append('school_template_source_changed')
    result['ready']=not result['blocking_reasons']
    return result


def writing_readiness(service, db, project, language=None):
    language = language or project['default_output_language']
    state = readiness(service, db, project['id'], language)
    if state['ready'] or not service.assets.customer or project['project_type'] != 'thesis':
        return state
    if set(state['blocking_reasons']) <= LENGTH_CONFLICTS:
        return dict(state, ready=True, blocking_reasons=[], length_target=None, length_pending=True)
    # An uploaded school template or its supplementary rules are not research inputs.
    excluded = db.execute("""SELECT DISTINCT file_id FROM school_template_sources
        WHERE project_id=%s AND user_id=%s AND role IN ('template','supplement') ORDER BY file_id""",
        (project['id'], service.store.user_id)).fetchall()
    return dict(state, ready=True, blocking_reasons=[], confirmation_id=GENERAL_OUTLINE, length_target=None,
                chapters=general_confirmation(language)['chapters'], protected_chapter_purposes={},
                template_source_file_ids=[row['file_id'] for row in excluded], template_source_filenames=[])


def freeze_context(service,project,request,*,document_context=None,paper_plan=None):
    with service.store.connection() as db:
        project_row=service.require_project(db,project)
        if (document_context or {}).get('document_kind',project_row['project_type'])!='thesis' or request.thesis is None:
            raise StorageError('task_input_invalid','毕业论文必须选择固定学校确认版本及章节用途。',422)
        selected=request.thesis
        general = selected.confirmation_id == GENERAL_OUTLINE
        current = (writing_readiness(service, db, project_row, request.output_language)
                   if general or paper_plan is not None else readiness(service,db,project,request.output_language))
        if 'thesis_school_length_conflict' in current['blocking_reasons']:
            raise StorageError('thesis_school_length_conflict', '学校篇幅条款互相冲突，请核对并重新确认学校规范。', 422)
        if 'thesis_length_conflict' in current['blocking_reasons']:
            raise StorageError('thesis_length_conflict', '请先调整与学校要求冲突的篇幅目标。', 422)
        if not current['ready'] or current['confirmation_id']!=selected.confirmation_id or current['profile']['revision']!=selected.profile_revision:
            raise StorageError('task_source_conflict','学校配置未就绪或已变化，请重新确认。',409)
        if any(len(c['id'])>200 for c in current['chapters']):raise StorageError('task_input_invalid','学校章节标识最长200字符，请建立新的确认版本。',422)
        if [m.chapter_id for m in selected.chapter_mappings]!=[c['id'] for c in current['chapters']]:
            raise StorageError('task_input_invalid','章节用途必须按固定确认版完整对应。',422)
        if sum(m.purpose=='references' for m in selected.chapter_mappings)>1:raise StorageError('task_input_invalid','共用引用清单只能映射一个参考文献章节。',422)
        groups={g.id for g in request.results_groups};used=[];chapters=[]
        if paper_plan is not None:
            from .paper_plan import result_sections
            groups.update(section['id'] for section in result_sections(paper_plan))
            mappings={mapping.chapter_id: mapping for mapping in selected.chapter_mappings}
            for section in paper_plan['sections']:
                mapping=mappings[section['chapter_id']]
                if (mapping.purpose!=section['purpose'] or
                    section['purpose']=='results' and section['id'] not in mapping.result_group_ids):
                    raise StorageError('task_input_invalid','毕业论文需求的内容与图表须保留在对应的学校章节。',422)
        if request.reported_result:groups.add('reported-result')
        for chapter,mapping in zip(current['chapters'],selected.chapter_mappings):
            if (mapping.result_group_ids and mapping.purpose!='results') or not set(mapping.result_group_ids)<=groups:
                raise StorageError('task_input_invalid','结果组只能分配到结果用途章节。',422)
            used.extend(mapping.result_group_ids)
            chapters.append(dict(**chapter,purpose=mapping.purpose,output_language=request.output_language if mapping.output_language=='project' else mapping.output_language,result_group_ids=mapping.result_group_ids))
        if len(used)!=len(set(used)):raise StorageError('task_input_invalid','结果组不可重复分配。',422)
        if request.reported_result and 'reported-result' not in used:
            raise StorageError('task_input_invalid','用户报告的结果须分配到结果用途章节。',422)
        if any(s.file_id in current['template_source_file_ids'] for s in request.sources):
            raise StorageError('task_input_invalid','学校模板和补充规范不能作为研究事实来源。',422)
        if general:
            confirmation = general_confirmation(request.output_language)
            return dict(schema_version=1, profile=current['profile'], template_version_id=GENERAL_OUTLINE,
                        confirmation_id=GENERAL_OUTLINE, confirmation_sha256=digest(confirmation), confirmation=confirmation,
                        source_files=[], chapters=chapters, thesis_type=current['thesis_type'], length_target=None)
        saved=db.execute('SELECT * FROM school_template_confirmations WHERE id=%s AND project_id=%s AND user_id=%s',(selected.confirmation_id,project,service.store.user_id)).fetchone()
        schools=SchoolTemplateService(service.assets);row=schools.row(db,project,saved['template_version_id'])
        sources,_=schools.require_current(db,row);confirmation=schools.confirmation(db,row)
        try:validate_content_purposes(confirmation.get('front_matter'),chapters)
        except ValueError as exc:raise StorageError('task_input_invalid','前置内容要求须对应声明人工章节或致谢用途。',422) from exc
        return deepcopy(dict(schema_version=1,profile=current['profile'],template_version_id=row['id'],confirmation_id=saved['id'],confirmation_sha256=saved['snapshot_sha256'],confirmation=confirmation,source_files=sources,chapters=chapters,
                             thesis_type=current['thesis_type'],length_target=current['length_target'],
                             **({'length_pending': True} if current.get('length_pending') else {})))


def validate_frozen(service,db,row):
    context=row['snapshot_json'].get('thesis_context')
    if not context:
        if row.get('school_confirmation_id') is not None:raise source_conflict()
        return
    general = context['confirmation_id'] == GENERAL_OUTLINE
    if row.get('school_confirmation_id')!=(None if general else context['confirmation_id']):raise source_conflict()
    if general:
        confirmation = general_confirmation(row['snapshot_json']['output_language'])
        sources = []
    else:
        schools=SchoolTemplateService(service.assets)
        template=schools.row(db,row['project_id'],context['template_version_id'])
        sources,_=schools.validate(db,template);confirmation=schools.confirmation(db,template)
    if (confirmation!=context['confirmation'] or digest(confirmation)!=context['confirmation_sha256'] or sources!=context['source_files']):raise source_conflict()
    selected=row['request_json'].get('thesis')
    if not selected or selected['confirmation_id']!=context['confirmation_id'] or selected['profile_revision']!=context['profile']['revision']:raise source_conflict()
    expected=[dict(**chapter,purpose=mapping['purpose'],output_language=row['snapshot_json']['output_language'] if mapping['output_language']=='project' else mapping['output_language'],result_group_ids=mapping['result_group_ids']) for chapter,mapping in zip(confirmation['chapters'],selected['chapter_mappings'])]
    if (len(expected)!=len(confirmation['chapters']) or [m['chapter_id'] for m in selected['chapter_mappings']]!=[c['id'] for c in confirmation['chapters']] or context['chapters']!=expected):raise source_conflict()
    from .school import validate_chapters
    try:validate_chapters(context,{g['id'] for g in row['snapshot_json']['results_groups']})
    except (KeyError,TypeError,ValueError) as exc:raise source_conflict() from exc


def current_changes(service,project,snapshot):
    context=snapshot.get('thesis_context')
    if not context or context['confirmation_id'] == GENERAL_OUTLINE:return []
    with service.store.connection() as db:
        state=readiness(service,db,project)
    reasons=[]
    # The shared profile revision also advances when only writing requirements change.
    current_profile={key:value for key,value in state['profile'].items() if key!='revision'}
    fixed_profile={key:value for key,value in context['profile'].items() if key!='revision'}
    if current_profile!=fixed_profile:reasons.append('school_profile_changed')
    if state['confirmation_id']!=context['confirmation_id']:reasons.append('school_confirmation_changed')
    reasons.extend(reason for reason in state['blocking_reasons']
                   if not context.get('length_pending') or reason not in LENGTH_CONFLICTS)
    return [dict(kind='school_configuration',id=context['confirmation_id'],reasons=reasons)] if reasons else []
