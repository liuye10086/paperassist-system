"""R3-only labels preserve source locators and survive a standalone ZIP rebuild."""
from copy import deepcopy
from io import BytesIO
import json
from pathlib import Path
import subprocess
import sys
from zipfile import ZipFile

import pytest


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


def test_statistics_method_only_drops_exact_repetition_with_trailing_whitespace():
    from app.domain.statistics_reader_reports.render_labels import _document_snapshot

    source = dict(source_kind='analysis_run')
    performed = dict(source=source, description='Two-sided paired t test. ')
    other = dict(source=source, description='Two-sided independent t test.')
    content = dict(sources=[{}], methods=[performed,other])
    record = dict(origin='statistics_summary', narrative=dict(methods_summary='Analysis 1. Two-sided paired t test.'))
    snapshot = dict(finding=dict(content=content), reader_report=record)
    assert _document_snapshot(snapshot)['finding']['content']['methods'] == [other]
    assert content['methods'] == [performed,other]


@pytest.mark.parametrize('language,heading,unit', [
    ('zh-CN', '图件与图注', '无量纲'), ('en', 'Figures and captions', 'Dimensionless'),
])
def test_statistics_caption_spacing_preserves_figure_and_following_notes(language, heading, unit):
    from docx import Document
    from docx.shared import Mm, Pt
    from PIL import Image
    from app.domain.statistics_reader_reports.render_labels import _statistics_word

    doc = Document()
    doc.add_paragraph('Source values')
    doc.add_table(3,4)
    doc.add_heading(heading,1)
    png = BytesIO()
    Image.new('RGB',(320,200),'white').save(png,format='PNG')
    doc.add_picture(png,width=Mm(120))
    doc.add_paragraph('Figure 1. Two groups')
    doc.add_paragraph('Descriptive only.')
    doc.add_heading('Notes',1)
    doc.add_paragraph('Independent note')
    buffer = BytesIO()
    doc.save(buffer)
    facts = [dict(locator=dict(field_path=path),comparison='pearson') for path in
             ('statistics.p_value.value','statistics.coefficient')]
    output = _statistics_word(buffer.getvalue(), dict(language=language), facts)
    rendered = Document(BytesIO(output))
    assert all(row.cells[2].text == unit for row in rendered.tables[0].rows[1:])
    assert [p.text for p in rendered.paragraphs] == [p.text for p in doc.paragraphs]
    assert rendered.inline_shapes[0].width == Mm(120)
    assert rendered.paragraphs[2].paragraph_format.line_spacing == 1.0
    for paragraph in rendered.paragraphs[3:5]:
        assert paragraph.paragraph_format.space_after == Pt(2)
        assert paragraph.runs[0].font.size == Pt(9)
    assert rendered.paragraphs[-1].runs[0].font.size is None
    with ZipFile(BytesIO(output)) as package:
        assert package.read('word/media/image1.png') == png.getvalue()


@pytest.mark.parametrize('version', [2, 3])
def test_statistics_word_leads_with_the_answer_from_new_contexts(version):
    from docx import Document
    from app.adapters.research_report_docx import build_report
    from tests.domain.test_research_reports import sample
    from tests.helpers.research_report import sample_reader_record

    snapshot = sample()
    source = snapshot['finding']['content']['sources'][0]
    source.update(source_kind='statistics_report_context', content={})
    if version == 3:
        source['content']['report_question'] = None
    snapshot['reader_report'] = sample_reader_record(snapshot)
    answer = 'A 组平均值低 2.8，见分析01 统计结果。'
    snapshot['reader_report']['narrative']['abstract'] = answer
    paras = [p.text for p in Document(BytesIO(build_report(snapshot, []))).paragraphs]
    if version == 3:
        assert paras[1:3] == ['摘要', answer]
    else:
        assert '本解读依据' in paras[1] and paras[2:4] == ['摘要', answer]


@pytest.mark.parametrize('version',[4,5])
def test_table_linked_statistics_shows_actual_review_items_without_empty_review_sections(version):
    from docx import Document
    from app.adapters.research_report_docx import build_report
    from app.domain.reader_reports.content import make_material, validate_output
    from tests.domain.test_reader_report_content import output
    from tests.domain.test_research_reports import sample

    snapshot = sample()
    finding = snapshot['finding']['content']
    source = finding['sources'][0]
    source.update(source_kind='statistics_report_context',
                  content={'report_question':None, 'statistics_findings':{}})
    if version == 5:
        source['content']['source_linked_tables'] = True
    material = make_material(snapshot, [])
    snapshot['reader_report'] = validate_output(output(0), material)
    def paragraphs():
        return [p.text for p in Document(BytesIO(build_report(snapshot, []))).paragraphs]
    empty = paragraphs()
    assert ('已采纳的研究发现' in empty) == (version == 4)
    assert ('冲突与待复核内容' in empty) == (version == 4)
    finding['conflicts'] = [dict(fact_ids=['fact1'], decision='unresolved', note='两张表的单位不一致', basis='原表核对')]
    finding['claims'] = [dict(statement='核实样本配对', review_decision='pending')]
    with_items = '\n'.join(paragraphs())
    assert all(x in with_items for x in ('冲突与待复核内容','两张表的单位不一致','核实样本配对'))


@pytest.mark.parametrize('base,wrapper', [
    ('46b6973bfb6749531f6ef370a32264c06d4509d58fb82ac0538715690501d6b2', 'b5f6adfba1b3119c0d67e7d0801aad22b7ddb25a5cfdb825e1cda291e42dfd63'),
    ('e17c87ed30f689340a9b1e1468833407ee265e5944071f9a9781140396b6a63c', '5e56529c3c1d843ad08336374d18eeae0aac4b8a274f163b9630dac3df86dba9'),
    ('18e50372773316cbecb59708e29bd692a76376489ad9be83d6d02f69d5a4756c', 'b5f6adfba1b3119c0d67e7d0801aad22b7ddb25a5cfdb825e1cda291e42dfd63'),
    ('21043c4c527421bbc709c3a7d116880d7344f40ac602a565cf520beb8671e742', '5e56529c3c1d843ad08336374d18eeae0aac4b8a274f163b9630dac3df86dba9'),
    ('ec81c24e6a1923650da64356b59e57614892d7b4872f7b79314ef4cfbd36f864', 'b5f6adfba1b3119c0d67e7d0801aad22b7ddb25a5cfdb825e1cda291e42dfd63'),
    ('1919d9853a835a73306dc0c12c6ac9cb18cdcaa2e930ddf3e7d6f9915d472fda', '5e56529c3c1d843ad08336374d18eeae0aac4b8a274f163b9630dac3df86dba9'),
])
def test_previous_plain_and_statistics_renderer_can_resume(base, wrapper):
    from app.adapters.research_report_render import renderer_identity
    from app.domain.research_results.report_renderer import is_archived_renderer, frozen_report_renderer
    previous = {**renderer_identity(), 'code_digest': base}
    for identity in (previous, dict(renderer_version='statistics_reader_render_v1', base=previous, adapter_sha256=wrapper)):
        assert is_archived_renderer(identity)
        assert callable(frozen_report_renderer(identity))


def test_frozen_base_keeps_its_renderer_and_checks_current_base_bytes(monkeypatch):
    from app.adapters import research_report_render as base
    from app.domain.statistics_reader_reports.render import frozen_renderer_identity,renderer_identity
    saved=base.renderer_identity()
    assert frozen_renderer_identity(saved)==saved
    assert frozen_renderer_identity(renderer_identity())==renderer_identity()
    changed={**saved,'code_digest':'f'*64}
    monkeypatch.setattr(base,'renderer_identity',lambda:changed)
    assert frozen_renderer_identity(saved)==changed


def test_changed_statistics_adapter_cannot_execute_an_old_frozen_task(monkeypatch):
    from app.domain.statistics_reader_reports.legacy_exports import StatisticsLegacyReportService
    from app.domain.statistics_reader_reports.render import renderer_identity
    from app.core.exceptions import StorageError
    service=object.__new__(StatisticsLegacyReportService)
    monkeypatch.setattr(service,'association',lambda *args:None)
    old={**renderer_identity(),'adapter_sha256':'0'*64}
    with pytest.raises(StorageError):
        service.require_sources(None,{'input_snapshot':{'reader_export':{'renderer_identity':old}}})


@pytest.mark.parametrize('en',(False,True))
def test_statistics_location_terms_use_the_existing_table_dictionary(en):
    from app.domain.statistics_reader_reports.render_labels import labels
    terms=labels()
    assert terms['check'][en]==('Quality checks' if en else '质量与可用性')
    assert terms['excluded_count'][en]==('Excluded count' if en else '排除计数')
    assert terms['overall'][en]==('Overall summary' if en else '总体摘要')
    assert terms['mean'][en]==('Mean' if en else '均值')


def test_statistics_labels_forward_explicit_units_to_shared_fact_locations(monkeypatch):
    from app.adapters import research_report_docx as document, research_results_xlsx as workbook
    from app.domain.statistics_reader_reports import render_labels

    # Production installs into a dedicated process. Restore the same module
    # attributes after this in-process check on Windows as well as Linux.
    for module, name in ((document, 'location_label'), (document, 'reader_fact_index'),
                         (document, 'build_report'), (workbook, 'WRAPPED_SHEETS'),
                         (workbook, 'reader_fact_index'), (workbook, 'build_workbook')):
        monkeypatch.setattr(module, name, getattr(module, name))
    render_labels.install(document, render_labels.labels(), workbook)
    native = ('bio_processed_dataset_version', 'stored', 'a' * 64)
    finding = dict(facts=[dict(id='cutoff', source_kind=native[0], source_id=native[1], source_sha256=native[2],
                               locator={'field_path':'params.min_gene_spots'})], sources=[])
    _, _, locations = document.reader_fact_index(finding, False, observation_levels={native:'cell'})
    assert locations['cutoff'] == '每个基因的最少检出细胞数'
    assert document.location_label('min_gene_spots', True, observation_level='spot') == 'Minimum expressing spots'
    assert document.location_label('excluded_count', True) == 'Excluded count'


@pytest.mark.skipif(sys.platform!='linux',reason='Production statistics renderer requires Linux isolation')
@pytest.mark.parametrize('language',('zh-CN','en'))
def test_docx_xlsx_and_offline_rebuild_use_identical_readable_fact_locations(tmp_path,language):
    from tests.domain.test_research_reports import sample
    from app.adapters.research_report_render import stage_report_payload,renderer_identity as base_identity
    from app.domain.statistics_reader_reports.render import execute_statistics_report,renderer_identity
    from docx import Document
    from openpyxl import load_workbook
    snapshot=sample();snapshot.update(language=language,tables=[])
    fact=snapshot['finding']['content']['facts'][0]
    snapshot['finding']['content']['facts']=[dict(fact,id='excluded',raw_value=0,display_value='0',locator={'kind':'field','field_path':'check.excluded_count'}),
        dict(fact,id='mean',raw_value=1.25,display_value='1.25',locator={'kind':'field','field_path':'overall.mean'})]
    original=deepcopy(snapshot)
    output=tmp_path/'output';output.mkdir()
    staged=tmp_path/'stage';staged.mkdir()
    payload=stage_report_payload(dict(snapshot=snapshot,tables=[],table_raws=[],figures=[],package_files=[]),staged)
    result=execute_statistics_report(payload,output)
    assert result['manifest']['renderer_identity']==renderer_identity()!=base_identity()
    members={m['role']:Path(m['path']).read_bytes() for m in result['outputs']}
    def values(docx,xlsx):
        doc=Document(BytesIO(docx));text='\n'.join(c.text for t in doc.tables for r in t.rows for c in r.cells)
        book=load_workbook(BytesIO(xlsx),data_only=False)
        ws=book['Facts'];facts=list(ws.values)
        assert ws['F2'].alignment.wrap_text and ws['G2'].alignment.wrap_text
        assert ws.row_dimensions[2].height>21
        book.close()
        expected=('Quality checks / Excluded count','Overall summary / Mean') if language=='en' else ('质量与可用性 / 排除计数','总体摘要 / 均值')
        for label in expected:
            assert label in text and label in str(facts)
        assert 'check / excluded count' not in text and 'overall / mean' not in text
        return text,facts
    before=values(members['docx'],members['xlsx'])
    root=tmp_path/'package';root.mkdir()
    with ZipFile(BytesIO(members['zip'])) as package:
        assert json.loads(package.read('report_snapshot.json'))==original
        package.extractall(root)
    subprocess.run([sys.executable,str(root/'verify_package.py')],check=True,capture_output=True)
    subprocess.run([sys.executable,str(root/'rebuild_report.py')],check=True,capture_output=True)
    assert values((root/'rebuilt/analysis.docx').read_bytes(),(root/'rebuilt/results.xlsx').read_bytes())==before
    assert snapshot==original


@pytest.mark.skipif(sys.platform!='linux',reason='Production statistics renderer requires Linux isolation')
@pytest.mark.parametrize('language',('zh-CN','en'))
@pytest.mark.parametrize('order',(('run-a','run-b'),('run-b','run-a')))
def test_word_source_numbers_follow_exact_frozen_sources_not_values_or_figures(tmp_path,language,order):
    import hashlib
    from PIL import Image
    from docx import Document
    from openpyxl import load_workbook
    from tests.domain.test_research_reports import sample
    from app.adapters.research_report_render import stage_report_payload
    from app.domain.statistics_reader_reports.render import execute_statistics_report
    snapshot=sample();snapshot.update(language=language,tables=[])
    finding=snapshot['finding']['content'];seed=finding['facts'][0]
    shas={'run-a':'a'*64,'run-b':'b'*64};numbers={key:i for i,key in enumerate(order,1)}
    titles={key:(f'Run {i} · Pearson correlation' if language=='en' else f'分析 {i} · Pearson 相关分析') for key,i in numbers.items()}
    finding['sources']=[dict(source_kind='analysis_run',source_id=key,sha256=shas[key],title=titles[key]) for key in order]
    # Fact order deliberately differs from frozen source order. Same locators
    # have both equal and unequal values; neither can establish provenance.
    facts=[]
    for key in reversed(order):
        for field,value in [('check.excluded_count',1),('overall.mean',10 if key=='run-a' else 20)]:
            facts.append(dict(seed,id=key+field,source_kind='analysis_run',source_id=key,source_sha256=shas[key],
                locator=dict(kind='field',field_path=field),raw_value=value,display_value=str(value)))
    for name,change in [('wrong-sha',{'source_sha256':'c'*64}),('wrong-id',{'source_id':'missing'}),
                        ('wrong-kind',{'source_kind':'original_file'})]:
        facts.append({**facts[0],**change,'id':name})
    finding['facts']=facts
    image=BytesIO();Image.new('RGB',(20,10),'white').save(image,'PNG');png=image.getvalue()
    figures=[];files=[]
    # Two selected figures from one result must not allocate another analysis
    # number or shift the second result to Analysis 3.
    for i,key in enumerate((order[0],order[0],order[1]),1):
        config=dict(title=f'{titles[key]} / {i}',caption='',width_mm=85,language=language,figure_language=language)
        snapshot['figures'].append(dict(id=f'figure-{i}',config=config,manifest_sha256=hashlib.sha256(png).hexdigest(),
            document_image=dict(key='figure',format='png',sha256=hashlib.sha256(png).hexdigest())))
        figures.append(dict(config=config,format='png',raw=png))
        files.append(dict(name=f'figures/figure_{i:02d}/figure.png',raw=png))
    original=deepcopy(snapshot)
    stage=tmp_path/'stage';stage.mkdir();output=tmp_path/'output';output.mkdir()
    payload=stage_report_payload(dict(snapshot=snapshot,tables=[],table_raws=[],figures=figures,package_files=files),stage)
    result=execute_statistics_report(payload,output)
    members={m['role']:Path(m['path']).read_bytes() for m in result['outputs']}
    locations={'check.excluded_count':('质量与可用性 / 排除计数','Quality checks / Excluded count'),
               'overall.mean':('总体摘要 / 均值','Overall summary / Mean')}
    def values(docx,xlsx):
        doc=Document(BytesIO(docx));header='Location' if language=='en' else '来源位置'
        table=next(t for t in doc.tables if t.cell(0,0).text==header)
        rows=[[c.text for c in row.cells] for row in table.rows[1:]]
        assert len(rows)==len(facts)
        for fact,row in zip(facts,rows,strict=True):
            label=locations[fact['locator']['field_path']][language=='en']
            if not fact['id'].startswith('wrong-'):
                prefix=('Analysis ' if language=='en' else '分析 ')+str(numbers[fact['source_id']])
                label=prefix+' / '+label
            assert row[0]==label
            assert row[1]==str(fact['raw_value'])
        book=load_workbook(BytesIO(xlsx),data_only=False)
        ws=book['Facts'];sheet=list(ws.values)
        assert ws.column_dimensions['F'].width==22 and ws.column_dimensions['G'].width==22
        assert all(ws.cell(i,c).alignment.wrap_text for i in range(2,len(facts)+2) for c in (6,7))
        assert all(ws.row_dimensions[i].height>21 for i in range(2,len(facts)+2))
        book.close()
        for fact,row in zip(facts,sheet[1:],strict=True):
            assert row[-1]==locations[fact['locator']['field_path']][language=='en']
            if not fact['id'].startswith('wrong-'):assert row[-2]==titles[fact['source_id']]
        return rows,sheet
    before=values(members['docx'],members['xlsx'])
    root=tmp_path/'package';root.mkdir()
    with ZipFile(BytesIO(members['zip'])) as package:
        assert json.loads(package.read('report_snapshot.json'))==original
        package.extractall(root)
    subprocess.run([sys.executable,str(root/'verify_package.py')],check=True,capture_output=True)
    subprocess.run([sys.executable,str(root/'rebuild_report.py')],check=True,capture_output=True)
    assert values((root/'rebuilt/analysis.docx').read_bytes(),(root/'rebuilt/results.xlsx').read_bytes())==before
    assert snapshot==original
