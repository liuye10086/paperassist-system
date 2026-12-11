from types import SimpleNamespace
import json

import pytest

from app.core.errors import error_detail
from app.core.exceptions import StorageError
from app.domain.manuscript_writing.authorization import LiveWritingService


def snapshot():
    # The historical B08 selection: a protocol and its schematic illustration.
    chapters = [
        ('ab', '摘要', 'abstract'), ('en', 'Abstract', 'abstract'),
        ('meth', '研究设计', 'materials_and_methods'), ('res', '结果', 'results'),
        ('disc', '讨论', 'discussion'), ('con', '结论', 'conclusion'),
    ]
    return dict(thesis_context=dict(chapters=[
        dict(id=identity, title=title, purpose=purpose,
             result_group_ids=['diagram'] if purpose == 'results' else [])
        for identity, title, purpose in chapters
    ]), sources=[
        dict(id='protocol', kind='document_version', role='methods',
             content={'items': [dict(kind='text', text='计划整理8条示例记录。')]}),
        dict(id='figure', kind='figure_language_version', role='image_observation', content={}),
    ], results_groups=[dict(id='diagram', tables=[], figures=[dict(source_ids=['figure'])],
        paragraphs=[dict(id='illustrations:diagram', origin='image_observation', source_ids=['figure'])])])


def check(base, sources, evidence=(), **extra):
    service = SimpleNamespace(manuscripts=SimpleNamespace(assets=SimpleNamespace(customer=True)))
    request = dict(schema_version=3, mode='full_draft', selected_source_ids=sources,
                   document_context_version='selected-text-v1', selected_evidence_ids=list(evidence)) | extra
    LiveWritingService.require_customer_writing_input(service, None, 'project', request, base)


def test_plan_schematic_and_protocol_reference_do_not_supply_observed_results():
    base = snapshot()
    with pytest.raises(StorageError) as raised:
        check(base, ['protocol', 'figure'], ['protocol-paper'])
    error = raised.value
    assert (error.status, error.code) == (422, 'thesis_draft_materials_required')
    assert error_detail(error.code, error.message, error.params)['params'] == dict(
        missing=['study_results'], chapters=['摘要', 'Abstract', '结果', '讨论', '结论'])

    base['sources'].append(dict(id='observations', kind='document_version', role='user_results',
        content=dict(items=[dict(kind='text', text='逐项核验后，记录甲缺页，乙保留了原图。')])))
    with pytest.raises(StorageError):
        check(base, ['protocol', 'figure'])
    check(base, ['protocol', 'figure', 'observations'])
    base['sources'][0]['role'] = 'user_results'
    with pytest.raises(StorageError):
        check(base, ['protocol', 'figure'])
    base['sources'][0]['content']['items'][0]['text'] = '实际结果尚未提供。'
    with pytest.raises(StorageError):
        check(base, ['protocol'])
    base['sources'][0]['content']['items'][0]['text'] = '计划核验所有记录。实际核验后发现原件缺页。'
    check(base, ['protocol'])


def test_selected_observation_table_can_supply_qualitative_results():
    from io import BytesIO
    from docx import Document
    from app.adapters.docx_parser import parse_docx
    from app.domain.documents.contracts import DOCX_SETTINGS
    from app.domain.parsed_evidence.documents import docx_items

    base = snapshot()
    doc = Document()
    doc.add_paragraph('表1 核验记录')
    grid = doc.add_table(rows=3, cols=2)
    for row, values in zip(grid.rows, [('记录', '核验结果'), ('甲', ''), ('乙', '')]):
        for cell, value in zip(row.cells, values):
            cell.text = value
    raw = BytesIO()
    doc.save(raw)
    parsed = parse_docx(raw.getvalue(), 'records.docx', DOCX_SETTINGS).document
    items = [item.model_dump() for item in docx_items(parsed, 'images')]
    assert {'text', 'table', 'cell'} <= {item['kind'] for item in items}
    base['sources'].append(dict(id='records', kind='document_version', role='user_results', content={'items': items}))
    table = dict(columns=['记录', '核验结果'], rows=[['甲', '完整'], ['乙', '缺页']])
    base['thesis_result_tables'] = {'records': [table]}
    check(base, ['records'])
    for incomplete in ([['', '']], [['甲', ''], ['乙', '']]):
        base['thesis_result_tables']['records'] = [table | dict(rows=incomplete)]
        with pytest.raises(StorageError):
            check(base, ['records'])
    with pytest.raises(StorageError):
        check(base, ['protocol'])
    base.pop('thesis_result_tables')
    base['results_groups'][0]['tables'] = [table | dict(source_ids=['records'])]
    check(base, ['records'])


@pytest.mark.parametrize(('heading', 'value', 'observed'), [
    ('结果', '待核验', False), ('结果', '待填', False), ('核验计划', '计划核验', False),
    ('Planned measurement', '10', False), ('Outcome', 'Pending verification', False),
    ('结果', '未知', False), ('结果', '未明确', False), ('结果', '不确定', False),
    ('Outcome', 'Unknown', False), ('Outcome', 'N/A', False), ('结果', '—', False),
    ('核验结果', '0', True), ('核验结果', '阴性', True), ('核验结果', '未检出目标信号', True),
    ('Outcome', 'Not detected', True), ('观察记录', '原件右侧缺页', True), ('结果', '测量不确定度为0.2 mm', True),
])
def test_result_tables_distinguish_pending_work_from_actual_findings(heading, value, observed):
    base = snapshot()
    base['sources'].append(dict(id='records', kind='original', role='user_results', content={}))
    base['thesis_result_tables'] = {'records': [dict(columns=['编号', heading], rows=[['R1', value], ['R2', value]])]}
    if observed:
        check(base, ['records'])
    else:
        with pytest.raises(StorageError, match='补齐'):
            check(base, ['records'])


@pytest.mark.parametrize(('report', 'observed'), [
    ('暂无结果', False), ('未找到可用的测量数据', False), ('Results are pending.', False),
    ('不确定。', False), ('未知\n未明确。', False), ('Unknown.', False),
    ('重复测量的扩展不确定度为0.2 mm。', True),
    ('R1：未检出目标信号；R2：待核验。', True), ('The assay was negative.', True),
])
def test_author_report_distinguishes_missing_material_from_negative_results(report, observed):
    base = snapshot()
    base['sources'].append(dict(id='records', kind='original', role='user_results', content={}))
    base['results_groups'][0]['paragraphs'].append(dict(id='results:reported', origin='user_provided',
        text='用户报告的结果 · ' + report, source_ids=['records']))
    if observed:
        check(base, ['records'])
    else:
        with pytest.raises(StorageError, match='补齐'):
            check(base, ['records'])


@pytest.mark.parametrize('replication_groups', [['replication'], []])
def test_two_result_chapters_are_checked_against_their_own_groups(replication_groups):
    from app.domain.manuscript_writing.school_materials import work_draft_status

    base = snapshot()
    result = base['thesis_context']['chapters'][3]
    result['result_group_ids'] = ['measurement']
    base['thesis_context']['chapters'].insert(4, result | dict(
        id='replication', title='重复测量', result_group_ids=replication_groups))
    base['sources'].append(dict(id='run', kind='analysis_run', role='computed_results', content={}))
    base['results_groups'].extend([
        dict(id='measurement', paragraphs=[
            dict(id='results:run', origin='computed_result', source_ids=['run'])], tables=[], figures=[]),
        dict(id='replication', paragraphs=[], tables=[], figures=[]),
        dict(id='unused', paragraphs=[
            dict(id='results:reported', origin='user_provided', text='观察到组间差异。', source_ids=['run'])], tables=[], figures=[]),
    ])
    if replication_groups:
        with pytest.raises(StorageError) as raised:
            check(base, ['run'])
        assert raised.value.params['chapters'] == ['摘要', 'Abstract', '重复测量', '讨论', '结论']
    base['thesis_context']['confirmation_id'] = 'school'
    work = work_draft_status(base, dict(work_draft=True, selected_source_ids=['run'], selected_evidence_ids=[]))
    assert 'replication' in work['deferred_chapter_ids']
    assert result['id'] not in work['deferred_chapter_ids']


def test_thesis_work_draft_keeps_general_background_but_defers_the_literature_review():
    from app.domain.manuscript_writing.school_materials import work_draft_status

    base = snapshot()
    base['thesis_context'].update(confirmation_id='school', thesis_type='review')
    base['thesis_context']['chapters'].extend([
        dict(id='intro', title='绪论', purpose='introduction'),
        dict(id='review-zh', title='2 文献综述', purpose='introduction'),
        dict(id='review-en', title='3 Literature Review', purpose='introduction'),
    ])
    work = work_draft_status(base, dict(work_draft=True, selected_evidence_ids=[]))
    assert {'review-zh', 'review-en'} <= set(work['deferred_chapter_ids'])
    assert 'intro' not in work['deferred_chapter_ids']


@pytest.mark.parametrize('evidence, missing', [([], ['references']), (['verified'], [])])
def test_general_work_draft_discloses_unselected_references_without_blocking(evidence, missing):
    from app.domain.manuscript_writing.school_materials import work_draft_status
    from app.domain.manuscripts.thesis_outline import GENERAL_OUTLINE

    base = snapshot()
    base['thesis_context'].update(confirmation_id=GENERAL_OUTLINE, thesis_type='design')
    request = dict(work_draft=True, selected_source_ids=[], selected_evidence_ids=evidence)
    assert work_draft_status(base, request) == dict(outline='general', missing=missing, deferred_chapter_ids=[])
    base['thesis_context']['confirmation_id'] = 'school'
    assert work_draft_status(base, request) is None


def test_thesis_work_draft_with_only_deferred_chapters_reports_what_is_needed():
    from app.domain.manuscript_writing.school_live import layout
    from tests.domain.test_school_writing_live import material

    base, request, _ = material()
    chapter = next(c for c in base['sections'] if c['purpose'] == 'results')
    base['sections'] = [chapter]
    base['thesis_context']['chapters'] = [{key: chapter[key] for key in
        ('id', 'title', 'level', 'purpose', 'output_language', 'result_group_ids')}]
    base['thesis_context']['confirmation']['chapters'] = [{key: chapter[key] for key in ('id', 'title', 'level')}]
    work = dict(deferred_chapter_ids=[chapter['id']])
    with pytest.raises(StorageError) as raised:
        layout(base, request, work)
    assert raised.value.code == 'thesis_work_draft_no_writable_chapter'


def test_study_results_are_required_only_for_empirical_initial_drafts():
    base = snapshot()
    base['thesis_context']['thesis_type'] = 'review'
    check(base, [], ['verified-review-excerpt'])
    with pytest.raises(StorageError) as raised:
        check(base, ['figure'])
    assert raised.value.params['missing'] == ['review_evidence']
    base['thesis_context']['thesis_type'] = 'design'
    check(base, ['protocol'])
    base['thesis_context']['thesis_type'] = 'empirical'
    check(base, [], revision_of_request_id='old-complete-draft')
    base['thesis_context']['chapters'] = [dict(id='method', title='研究方法', purpose='materials_and_methods')]
    check(base, ['protocol'])


def test_current_school_draft_instructions_keep_material_requests_out_of_the_manuscript():
    from app.domain.manuscript_writing.bundle import build_bundle, validate_bundle
    from app.domain.manuscript_writing.frozen import contract
    from tests.domain.test_school_writing_live import material

    base, request, _ = material()
    base['thesis_context']['thesis_type'] = 'empirical'
    frozen = contract(schema_version=3)
    legacy = build_bundle(base, request, execution_contract=frozen)
    assert 'Preserve missing facts explicitly.' in json.loads(legacy['wire_json'])['instructions']
    validate_bundle(dict(legacy, base_snapshot=base, request_json=request))
    current = build_bundle(base, request, execution_contract=contract(schema_version=3, school_draft_evidence_version=1))
    instructions = json.loads(current['wire_json'])['instructions']
    assert 'Preserve missing facts explicitly.' not in instructions
    assert 'Do not put material requests or search status in the manuscript.' in instructions
    validate_bundle(dict(current, base_snapshot=base, request_json=request))


def test_standalone_observations_can_be_cited_in_the_school_result_chapter():
    from app.domain.manuscript_writing.bundle import build_bundle, validate_bundle
    from app.domain.manuscript_writing.frozen import contract
    from tests.domain.test_school_writing_live import material

    base, request, _ = material()
    source_id = 'independent-record'
    text = '逐份核验显示，记录乙缺少原始测量页。'
    base['sources'].append(dict(kind='document_version', role='user_results', id=source_id,
                                content={'items': [dict(kind='text', text=text)]}))
    request['selected_source_ids'].append(source_id)
    request['document_context_version'] = 'selected-text-v1'
    saved = build_bundle(base, request, execution_contract=contract(schema_version=3, school_draft_evidence_version=1))
    assert 'school_result_sources' not in saved['local_manifest']
    validate_bundle(dict(saved, base_snapshot=base, request_json=request))
    bundle = build_bundle(base, request, execution_contract=contract(schema_version=3, school_draft_evidence_version=2))
    manifest = bundle['local_manifest']
    alias = next(a for a, i in manifest['sources'].items() if i == source_id)
    wire = json.loads(json.loads(bundle['wire_json'])['input'])
    assert next(s for s in wire['sources'] if s['alias'] == alias)['document_excerpt'] == text
    assert alias in next(c for c in wire['chapters'] if c['purpose'] == 'results')['allowed_source_aliases']
    validate_bundle(dict(bundle, base_snapshot=base, request_json=request))
