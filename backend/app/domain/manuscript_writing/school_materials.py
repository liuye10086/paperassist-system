"""Check the selected evidence before starting a customer thesis draft."""
import re

from app.core.exceptions import StorageError
from app.domain.manuscripts.research_sources import KINDS as RESEARCH_SOURCES, numeric as research_numeric
from app.domain.manuscripts.thesis_outline import GENERAL_OUTLINE
from .bundle import document_excerpt


# An explicitly prospective passage stays a plan even if uploaded as results.
# Where a record contains both plans and outcomes, evaluate its clauses separately.
UNOBSERVED = re.compile(
    r'计划(?:书|于|将|对|用|收集|记录|测量|整理|核验|分析|开展|招募|比较)|拟(?:于|将|对|用|收集|整理|核验|分析)|'
    r'预计|将(?:会|对|收集|整理|核验|分析)|(?:结果|数据|记录)(?:尚未|待)(?:提供|获得|收集|核验)|'
    r'待(?:核验|核实|填写?|补充|测量|检测)|(?:暂无|尚无|未找到|未提供)(?:可用的?)?(?:实际|测量)?(?:数据|结果)|'
    r'\b(?:plans? to|planned to|will|intend(?:s|ed)? to|proposed study|protocol|pending|TBD|'
    r'awaiting (?:verification|measurement|results?)|to be (?:verified|filled in)|(?:results?|data) (?:are )?not available)\b', re.I)
OBSERVED = re.compile(r'实际|观察到|测得|检出|阴性|阳性|发现|显示|已完成|完成了|核验后|结果为|'
                      r'\b(?:observed|measured|found|recorded|showed|completed|negative|positive|not detected)\b', re.I)
RECORD_ID = re.compile(r'序号|编号|记录|(?:记录|样本|受试者)(?:编号|号|\s*ID)|ID|(?:record|sample|subject)\s*ID', re.I)
PLAN_COLUMN = re.compile(r'计划$|^(?:计划|预计)(?:值|数|日期|时间)|\b(?:planned|scheduled|plan)\b', re.I)
TABLE_PATH = re.compile(r'/(?:[\w.-]+:)?(?:tbl|tc)(?:\[|/|$)')
EMPTY_RESULT_VALUES = frozenset(('', '未知', '未明确', '不确定', 'unknown', 'n/a', '—', '-'))
LITERATURE_HEADING = re.compile(
    r'文献(?:综述|回顾|述评)|研究(?:现状|述评)|\bliterature\s+(?:review|survey)\b|\brelated work\b', re.I)


def _has_report(text):
    text = text.removeprefix('用户报告的结果 · ').removeprefix('User-reported results · ')
    clauses = [clause for clause in re.split(r'[。！？；，;\n]|(?<=[.!?])\s+|,\s+', text)
               if clause.strip().rstrip('.!?').casefold() not in EMPTY_RESULT_VALUES]
    if not clauses:
        return False
    if not UNOBSERVED.search(text):
        return True
    return any(OBSERVED.search(clause) and not UNOBSERVED.search(clause) for clause in clauses)


def _has_table_records(table):
    data_columns = [i for i, heading in enumerate(table['columns'])
                    if not RECORD_ID.fullmatch(heading.strip()) and not PLAN_COLUMN.search(heading.strip())]
    return any(_has_report(row[i]) for row in table['rows'] for i in data_columns)


def _outside_table(item):
    location = item.get('location') or {}
    caption = {'caption_unlinked', 'caption_association_candidate'}.intersection(item.get('uncertainties', ()))
    return not caption and not location.get('container_id') and not TABLE_PATH.search(location.get('path') or '')


def selected_result_sources(snapshot, request):
    """Only include study evidence the writer can actually read in its selected sources."""
    selected = set(request['selected_source_ids'])
    tables = snapshot.get('thesis_result_tables', {})
    readable_results = set()
    for source in snapshot['sources']:
        identity = source['id']
        if identity not in selected:
            continue
        if source['kind'] in RESEARCH_SOURCES and next(research_numeric(source), None):
            readable_results.add(identity)
        if source['role'] != 'user_results':
            continue
        excerpt = (document_excerpt(source, include_item=_outside_table).get('document_excerpt', '')
                   if request.get('document_context_version') else '')
        if any(_has_table_records(table) for table in tables.get(identity, ())) or _has_report(excerpt):
            readable_results.add(identity)
    return readable_results


def _missing_result_chapters(snapshot, request, chapters, *, check_unassigned):
    selected = set(request['selected_source_ids'])
    readable_results = selected_result_sources(snapshot, request)
    supported_groups = set()
    grouped_sources = set()
    for group in snapshot['results_groups']:
        for item in (*group['tables'], *group['paragraphs']):
            ids = set(item['source_ids'])
            grouped_sources.update(ids)
            result = ('rows' in item and _has_table_records(item) or item.get('origin') == 'computed_result'
                      or item.get('id') == 'results:reported' and _has_report(item['text'])
                      or ids & readable_results)
            if ids and ids <= selected and result:
                supported_groups.add(group['id'])

    # A standalone result file is available across chapters. A result assigned
    # to one chapter cannot satisfy another chapter's explicit group selection.
    independent = readable_results - grouped_sources
    result_chapters = [chapter for chapter in chapters if chapter['purpose'] == 'results']
    if independent or supported_groups:
        # An unassigned original result can supply the sole result chapter.
        if len(result_chapters) == 1 and independent:
            return None
        missing = [chapter['id'] for chapter in result_chapters
                   if (not supported_groups.intersection(chapter['result_group_ids']) if chapter['result_group_ids']
                       else check_unassigned and len(result_chapters) > 1 and not independent)]
        return missing or None
    return [chapter['id'] for chapter in result_chapters]


def initial_material_gap(snapshot, request, *, check_unassigned=False):
    school = snapshot['thesis_context']
    thesis_type = school.get('thesis_type', 'empirical')
    chapters = school['chapters']
    if thesis_type == 'design':
        return
    if thesis_type == 'review':
        if request['selected_evidence_ids']:
            return
        missing = 'review_evidence'
        affected = [chapter for chapter in chapters
                    if chapter['purpose'] in ('abstract', 'introduction', 'results', 'discussion', 'conclusion')]
    else:
        missing_results = _missing_result_chapters(snapshot, request, chapters, check_unassigned=check_unassigned)
        if missing_results is None:
            return
        missing = 'study_results'
        affected = [chapter for chapter in chapters if chapter['id'] in missing_results
                    or chapter['purpose'] in ('abstract', 'discussion', 'conclusion')]
    if affected:
        return missing, affected


def require_initial_materials(snapshot, request):
    if request['mode'] != 'full_draft' or request.get('revision_of_request_id') or request.get('work_draft'):
        return
    if gap := initial_material_gap(snapshot, request):
        missing, affected = gap
        raise StorageError('thesis_draft_materials_required', '请补齐支撑主要结论的材料，再生成毕业论文初稿。', 422,
                           params=dict(missing=[missing], chapters=list(dict.fromkeys(c['title'] for c in affected))))


def work_draft_status(snapshot, request):
    school = snapshot['thesis_context']
    general = school['confirmation_id'] == GENERAL_OUTLINE
    if not (general or school.get('length_pending') or request.get('work_draft')):
        return
    gap = initial_material_gap(snapshot, request, check_unassigned=True)
    missing, affected = ([gap[0]], gap[1]) if gap else ([], [])
    if school.get('length_pending'):
        missing.append('length_requirement')
    if general or missing:
        if not request['selected_evidence_ids'] and 'review_evidence' not in missing:
            missing.append('references')
        return dict(outline='general' if general else 'school', missing=missing,
                    deferred_chapter_ids=[c['id'] for c in affected
                                          if c['purpose'] != 'introduction' or LITERATURE_HEADING.search(c['title'])])
