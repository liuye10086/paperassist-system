"""A separately selected result file must carry the actual paired measurements into the school draft."""
from decimal import Decimal
from io import BytesIO
import json

from docx import Document
import pytest

from app.adapters.docx_parser import parse_docx
from app.domain.tasks.file_parse_execution import run_parse_file_task
from tests.api.test_analysis import client  # noqa: F401
from tests.api.test_file_batches import register
from tests.api.test_school_writing_live import prepared
from tests.integration.test_customer_sci_to_word import create_fact, request


@pytest.mark.parametrize('kind', ['original', 'document_version'])
def test_school_preview_includes_b07_paired_cells_with_source_and_units(client, kind):
    project, _, previous, _ = prepared(client, True)
    document = Document()
    columns = ['Replica', 'Manual (mm)', 'Digital (mm)', 'Manual minus digital (mm)']
    table = document.add_table(rows=1, cols=len(columns))
    for cell, value in zip(table.rows[0].cells, columns, strict=True):
        cell.text = value
    differences = ['.05', '.07', '.08', '.09', '.10', '.11', '.13', '.14', '.15', '.16', '.17', '.19']
    rows = []
    for index, difference in enumerate(differences):
        digital = Decimal('7.50') + Decimal('0.10') * index
        delta = Decimal(difference)
        row = [f'R{index + 1:02d}', f'{digital + delta:.2f}', f'{digital:.2f}', f'{delta:+.3f}']
        rows.append(row)
        for cell, value in zip(table.add_row().cells, row, strict=True):
            cell.text = value
    raw = BytesIO()
    document.save(raw)
    filename = 'synthetic-paired-widths.docx'
    uploads, batch, item, material = register(client, {'id': project.rsplit('/', 1)[-1]}, raw.getvalue(), filename, key='widths')
    uploaded = request(client, 'POST', f"{uploads}/{batch['id']}/items/{item['client_id']}", status=202,
                       files={'file': (filename, material)})
    task = uploaded['task']
    assert run_parse_file_task(task['id'], task['revision'], parser=parse_docx)['status'] == 'succeeded'
    file_id = uploaded['file_id']
    source_id = (request(client, 'GET', f'{project}/files/{file_id}/document-versions')['items'][0]['id']
                 if kind == 'document_version' else file_id)
    thesis = previous['versions'][0]['input']['thesis']
    for chapter in thesis['chapter_mappings']:
        if chapter['purpose'] == 'results':
            chapter['result_group_ids'] = ['reported-result']
    root, _ = create_fact(client, project, dict(title='测量比较', output_language='zh-CN', thesis=thesis,
        sources=[dict(kind=kind, id=source_id, file_id=file_id, role='user_results')],
        reported_result=dict(text='12 对测量的平均差为 +0.120 mm。', source_ids=[source_id])))
    body = dict(schema_version=3, base_revision=1, mode='full_draft', output_language='zh-CN',
                document_context_version='selected-text-v1', selected_source_ids=[source_id], selected_evidence_ids=[])
    bundle = request(client, 'POST', root + '/writing-previews', status=201, key='paired', json=body)
    payload = json.loads(json.loads(bundle['wire_json'])['input'])
    source, = payload['sources']
    assert source['result_tables'] == [dict(columns=columns, rows=rows)]
    assert bundle['local_manifest']['sources'][source['alias']] == source_id
    values, = [row for row in payload['numeric_context'] if row.get('origin') == 'source_table']
    assert values['source_aliases'] == [source['alias']]
    assert values['alias'] in next(ch for ch in payload['chapters'] if ch['purpose'] == 'results')['allowed_context_aliases']
    assert {f['fact_path']: f['value'] for f in values['values']} == {
        f'/rows/{r}/{c}': row[c].removeprefix('+') for r, row in enumerate(rows) for c in (1, 2, 3)}
    assert 'synthetic-paired-widths' not in bundle['wire_json'] and source_id not in bundle['wire_json']
    unselected = request(client, 'POST', root + '/writing-previews', status=201, key='omit',
                         json=dict(body, selected_source_ids=[]))
    assert 'Manual minus digital (mm)' not in unselected['wire_json']
    assert 'source_table' not in unselected['wire_json']
