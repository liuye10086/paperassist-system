"""The selected-document text contract uses local frozen sources only."""
import json
from io import BytesIO

from docx import Document
import pytest

from app.adapters.docx_parser import DOCX_SETTINGS, parse_docx
from app.core.errors import error_detail
from app.core.exceptions import StorageError
from app.domain.manuscript_writing.bundle import build_bundle, validate_bundle
from app.domain.manuscript_writing.frozen import contract, validate_wire
from app.domain.manuscript_writing.live_contracts import preview_data
from app.domain.parsed_evidence.documents import docx_items
from tests.domain.test_school_writing_live import material as school_material
from tests.domain.test_writing_w1 import base as sci_base, request as sci_request


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


def materials(school=False):
    if school:
        base, request, _ = school_material()
    else:
        base, request = sci_base(), sci_request()
    base['sources'].extend([
        dict(id='selected', kind='document_version', role='methods', content=dict(items=[
            dict(kind='text', text='A frozen paragraph.', location={'path': '/private/location'}),
            dict(kind='image', text='PRIVATE IMAGE LABEL', preview_url='/internal/image'),
            dict(kind='text', text='Another paragraph.', uncertainties=['reading_order_candidate']),
            dict(kind='text', text='PRIVATE UNREADABLE', review_action='unreadable'),
        ])),
        dict(id='other', kind='document_version', role='methods', content=dict(items=[
            dict(kind='text', text='PRIVATE UNSELECTED')])),
    ])
    request['selected_source_ids'] = ['selected']
    return base, request, contract(schema_version=request['schema_version'])


@pytest.mark.parametrize('school', [True, False])
def test_selected_document_text_is_opt_in_and_replays_for_both_writing_protocols(school):
    base, old_request, frozen = materials(school)
    assert preview_data(old_request) == old_request
    old = build_bundle(base, old_request, execution_contract=frozen)
    assert 'A frozen paragraph.' not in old['wire_json']
    validate_bundle(dict(old, base_snapshot=base, request_json=old_request))
    request = preview_data(dict(old_request, document_context_version='selected-text-v1'))
    bundle = build_bundle(base, request, execution_contract=frozen)
    wire = json.loads(bundle['wire_json'])
    entry, = json.loads(wire['input'])['sources']
    assert entry['document_excerpt'] == 'A frozen paragraph.\nAnother paragraph.'
    assert entry['document_excerpt_truncated'] is False
    assert entry['document_excerpt_scope'] == 'user_provided_context'
    assert entry['facts'] == []
    assert 'PRIVATE' not in wire['input'] and '/private/location' not in wire['input']
    assert bundle['wire_sha256'] != old['wire_sha256']
    validate_wire(bundle['wire_json'], frozen)
    validate_bundle(dict(bundle, base_snapshot=base, request_json=request))


def test_document_excerpt_is_bounded_and_marked_before_authorization():
    base, request, frozen = materials()
    base['sources'][0]['content']['items'] = [dict(kind='text', text='文' * 16000)]
    request = preview_data(dict(request, document_context_version='selected-text-v1'))
    bundle = build_bundle(base, request, execution_contract=frozen)
    source, = json.loads(json.loads(bundle['wire_json'])['input'])['sources']
    assert source['document_excerpt'] == '文' * 12000
    assert source['document_excerpt_truncated'] is True


@pytest.mark.parametrize('school', [True, False])
@pytest.mark.parametrize('blocked,reason', [
    ('https://example.org/research-data', 'unsupported_link'),
    ('/private/lab/note', 'local_path'),
    ('sk-not-a-real-key-001', 'credential'),
])
def test_document_excerpt_reports_safe_location_before_freezing(school, blocked, reason):
    base, request, frozen = materials(school)
    source = next(source for source in base['sources'] if source['id'] == 'selected')
    source['content']['source'] = {'filename': '研究资料.docx'}
    source['content']['items'].append(dict(kind='text', text=f'出处 {blocked}',
        location={'label':'正文段落 7', 'part':'word/document.xml', 'path':'/private/structure'}))
    request = preview_data(dict(request, document_context_version='selected-text-v1'))
    with pytest.raises(StorageError) as error:
        build_bundle(base, request, execution_contract=frozen)
    exc = error.value
    assert exc.code == 'manuscript_writing_material_blocked'
    detail = error_detail(exc.code, exc.message, exc.params)
    assert detail['params'] == dict(file='研究资料.docx', location='document_paragraph', position=7, reason=reason)
    public = json.dumps(detail, ensure_ascii=False)
    assert blocked not in public and '/private/structure' not in public


def test_document_excerpt_still_checks_across_joined_items_and_hides_unsafe_filename():
    base, request, frozen = materials()
    source = base['sources'][0]
    source['content']['source'] = {'filename': 'sk-not-a-real-key-001.docx'}
    source['content']['items'].extend([
        dict(kind='text', text='Bearer'),
        dict(kind='text', text='not-a-real-token'),
    ])
    request = preview_data(dict(request, document_context_version='selected-text-v1'))
    with pytest.raises(StorageError) as error:
        build_bundle(base, request, execution_contract=frozen)
    exc = error.value
    assert error_detail(exc.code, exc.message, exc.params)['params'] == dict(
        location='document_item', position=5, reason='credential')


def test_document_excerpt_locates_table_text_by_preview_item():
    base, request, frozen = materials()
    document = Document()
    document.add_paragraph('A study paragraph.')
    document.add_table(rows=1, cols=1).cell(0, 0).text = 'https://example.org/research-data'
    raw = BytesIO()
    document.save(raw)
    filename = '表内资料.docx'
    parsed = parse_docx(raw.getvalue(), filename, DOCX_SETTINGS).document
    items = [item.model_dump(mode='json') for item in docx_items(parsed, '')]
    source = next(source for source in base['sources'] if source['id'] == 'selected')
    source['content'] = dict(source={'filename':filename}, items=items)
    with pytest.raises(StorageError) as error:
        build_bundle(base, dict(request, document_context_version='selected-text-v1'), execution_contract=frozen)
    exc = error.value
    assert error_detail(exc.code, exc.message, exc.params)['params'] == dict(
        file=filename, location='document_item', position=4, reason='unsupported_link')


def test_blocked_writing_instructions_show_the_field_without_echoing_value():
    base, request, frozen = materials()
    with pytest.raises(StorageError) as error:
        build_bundle(base, dict(request, instructions='see C:\\private\\notes.txt'), execution_contract=frozen)
    exc = error.value
    assert error_detail(exc.code, exc.message, exc.params)['params'] == dict(
        location='instructions', reason='local_path')


@pytest.mark.parametrize('school', [True, False])
def test_blocked_figure_caption_identifies_its_field_and_number(school):
    base, request, frozen = materials(school)
    base['results_groups'] = [dict(id='evidence', title='Results', paragraphs=[], tables=[], figures=[
        dict(id='figure-4', number=4, source_ids=['selected'], title='Distribution', panels=[],
             caption='Data source https://example.org/research-data'),
    ])]
    with pytest.raises(StorageError) as error:
        build_bundle(base, request, execution_contract=frozen)
    exc = error.value
    assert error_detail(exc.code, exc.message, exc.params)['params'] == dict(
        location='figure_caption', position=4, reason='unsupported_link')


def test_material_error_param_contract_drops_untrusted_values():
    detail = error_detail('manuscript_writing_material_blocked', 'blocked', dict(
        file='/local/private.docx', location='raw_xpath', position=True, reason='PRIVATE', fragment='raw text'))
    assert detail['params'] == {}


def test_only_the_readable_selected_external_items_are_projected():
    base, request, frozen = materials()
    base['sources'][0].update(kind='external_evidence_version', content=dict(
        user_note='PRIVATE DECLARATION', items=[
            dict(kind='text', text='Selected passage.'),
            dict(kind='cell', value=dict(kind='text', typed='selected cell')),
            dict(kind='text', text='PRIVATE UNREADABLE', uncertainties=['unreadable']),
        ]))
    request = preview_data(dict(request, document_context_version='selected-text-v1'))
    bundle = build_bundle(base, request, execution_contract=frozen)
    source, = json.loads(json.loads(bundle['wire_json'])['input'])['sources']
    assert source['document_excerpt'] == 'Selected passage.\nselected cell'
    assert 'PRIVATE' not in bundle['wire_json']
