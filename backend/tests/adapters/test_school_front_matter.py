"""Synthetic source-bound front matter; no real school/identity acceptance."""
from copy import deepcopy
from io import BytesIO
from os import environ
from pathlib import Path
import sys

import pytest
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.shared import Pt
from docx.oxml.ns import qn

from app.core.exceptions import StorageError
from app.domain.literature.service import digest
from tests.adapters.test_school_docx import fixture, plan, parts, text, NS


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


def synthetic(label='培养类型', size=18, alignment=WD_ALIGN_PARAGRAPH.CENTER):
    doc=Document();p=doc.add_paragraph(label+'：示例值不能作为本人信息')
    p.alignment=alignment;p.paragraph_format.space_after=Pt(8)
    p.add_run().font.size=Pt(size)
    p.runs[0].font.size=Pt(size)
    doc.add_heading('学位论文独创性声明',1)
    doc.add_paragraph('作者签名：示例签名')
    doc.add_heading('致谢',1)
    doc.add_paragraph('封面')
    stream=BytesIO();doc.save(stream)
    from app.adapters.school_template_parser import inspect_school_template
    return inspect_school_template(stream.getvalue(),'synthetic.docx')


def configured():
    value,analysis=fixture();parsed=synthetic()
    analysis['front_matter_sources']=parsed['front_matter_sources']
    source=analysis['front_matter_sources'][0]['id']
    signature=analysis['front_matter_sources'][2]['id']
    fm=dict(schema_version=1,cover_section_id='section-1',fields=[
        dict(id='degree',label='培养类型',kind='text',required=True,source_id=source,style_source_id=source,section_id='section-1',chapter_id=None),
        dict(id='signature',label='作者签名',kind='signature',required=True,source_id=signature,style_source_id=None,section_id='section-1',chapter_id='declaration')],
        content_requirements=[dict(id='declare',kind='declaration',required=True,chapter_id='declaration',source_id=signature)])
    value['thesis_context']['confirmation']['front_matter']=fm
    value['thesis_context']['confirmation']['analysis_sha256']=digest(analysis)
    value['thesis_context']['confirmation_sha256']=digest(value['thesis_context']['confirmation'])
    return value,analysis,fm


def test_two_synthetic_sources_retain_different_labels_and_styles_and_cover_is_incomplete():
    a=synthetic();b=synthetic('论文类别',14,WD_ALIGN_PARAGRAPH.RIGHT)
    assert a['front_matter_sources'][0]['suggested_label']=='培养类型'
    assert b['front_matter_sources'][0]['suggested_label']=='论文类别'
    assert a['front_matter_sources'][0]['style']['font_size_pt']==18
    assert b['front_matter_sources'][0]['style']['alignment']=='right'
    assert a['front_matter_sources'][0]['style_sources']['font_size_pt']['path']
    assert any(i['id']=='cover_rules' for i in a['missing'])


@pytest.mark.skipif(sys.platform!='linux',reason='Existing fenced parser requires Linux')
def test_existing_linux_isolation_returns_valid_front_source_contract():
    from app.adapters.school_template_process import inspect_school_template_isolated
    from app.adapters.school_template_parser import RESULT_KEYS
    doc=Document();doc.add_paragraph('Synthetic field: never copy example identity');doc.add_heading('Introduction',1)
    stream=BytesIO();doc.save(stream)
    result=inspect_school_template_isolated(stream.getvalue(),'synthetic.docx')
    assert set(result)==RESULT_KEYS
    assert result['front_matter_sources'][0]['suggested_label']=='Synthetic field'


def test_dynamic_required_values_and_signature_remain_missing_with_nonempty_declaration():
    value,analysis,_=configured();before=deepcopy((value,analysis))
    p=plan(value,analysis,manual_chapters=[dict(chapter_id='declaration',text='本人提供的声明正文')],field_values={'degree':'合成学位'})
    ids={i['id'] for i in p['report']['issues']}
    assert p['schema_version']==2
    assert 'school:field:signature' in ids and 'school:field:degree' not in ids
    assert not any(i.startswith('school:manual:') or i.startswith('school:keywords:') for i in ids)
    assert next(i for i in p['report']['issues'] if i['id']=='school:field:signature')['source_evidence']
    assert (value,analysis)==before
    from app.adapters.manuscript_docx import build_manuscript_docx
    from lxml import etree as E
    raw=build_manuscript_docx(value,{},school_plan=p)
    assert '培养类型：合成学位' in text(raw) and '作者签名：待填写' in text(raw)
    assert '示例签名' not in text(raw) and '示例值不能作为本人信息' not in text(raw)
    root=E.fromstring(parts(raw)['word/document.xml'])
    para=root.xpath('//w:body/w:p[w:r/w:t="培养类型：合成学位"]',namespaces=NS)[0]
    assert para.xpath('./w:pPr/w:jc/@w:val',namespaces=NS)==['center']
    assert para.xpath('./w:r/w:rPr/w:sz/@w:val',namespaces=NS)==['36']


@pytest.mark.parametrize('mutation',['source','style','section','chapter','duplicate','unknown_value'])
def test_unfrozen_references_and_unknown_values_are_rejected(mutation):
    value,analysis,fm=configured();options={}
    if mutation=='unknown_value':options['field_values']={'alien':'not accepted'}
    else:
        if mutation=='source':fm['fields'][0]['source_id']='invented'
        if mutation=='style':fm['fields'][0]['style_source_id']='invented'
        if mutation=='section':fm['fields'][0]['section_id']='invented'
        if mutation=='chapter':fm['content_requirements'][0]['chapter_id']='invented'
        if mutation=='duplicate':fm['fields'].append(deepcopy(fm['fields'][0]))
        value['thesis_context']['confirmation_sha256']=digest(value['thesis_context']['confirmation'])
    with pytest.raises((StorageError,ValueError)):plan(value,analysis,**options)


def test_empty_field_contract_does_not_invent_manual_fields_or_keyword_limits():
    value,analysis,fm=configured();fm['fields']=[];fm['content_requirements']=[]
    value['thesis_context']['confirmation_sha256']=digest(value['thesis_context']['confirmation'])
    p=plan(value,analysis)
    assert p['front_matter']['fields']==[]
    assert not any(i['id'].startswith(('school:manual:','school:keywords:','school:manual-chapter:')) for i in p['report']['issues'])


def test_second_template_changes_order_field_names_styles_and_cover_section():
    from app.adapters.manuscript_docx import build_manuscript_docx
    from lxml import etree as E
    value,analysis,fm=configured()
    other=synthetic('论文类别',14,WD_ALIGN_PARAGRAPH.RIGHT)
    analysis['front_matter_sources']=other['front_matter_sources']
    fm['cover_section_id']='section-2'
    fm['fields'][0].update(id='category',label='论文类别')
    fm['fields'].insert(0,dict(id='optional',label='可选联系字段',kind='text',required=False,source_id=fm['fields'][0]['source_id'],style_source_id=None,section_id='section-1',chapter_id=None))
    value['thesis_context']['confirmation']['analysis_sha256']=digest(analysis)
    value['thesis_context']['confirmation_sha256']=digest(value['thesis_context']['confirmation'])
    before=deepcopy(value)
    p=plan(value,analysis,field_values={'category':'合成类别','signature':'用户签名文字'})
    assert p['sections'][0]['id']=='section-2'
    assert not any(i['id']=='school:field:optional' for i in p['report']['issues'])
    raw=build_manuscript_docx(value,{},school_plan=p);content=text(raw)
    assert content.index('可选联系字段：待填写')<content.index('论文类别：合成类别')<content.index('作者签名：用户签名文字')
    root=E.fromstring(parts(raw)['word/document.xml'])
    para=root.xpath('//w:body/w:p[w:r/w:t="论文类别：合成类别"]',namespaces=NS)[0]
    assert para.xpath('./w:pPr/w:jc/@w:val',namespaces=NS)==['right']
    assert para.xpath('./w:r/w:rPr/w:sz/@w:val',namespaces=NS)==['28']
    assert value==before


def test_required_content_missing_and_signature_values_are_separate_checks():
    value,analysis,fm=configured()
    p=plan(value,analysis,field_values={'signature':'手工文字'})
    ids={i['id'] for i in p['report']['issues']}
    assert 'school:required-content:declare' in ids
    assert 'school:signature-review:signature' in ids and 'school:field:signature' not in ids
    fm['content_requirements'][0].update(kind='acknowledgements')
    value['thesis_context']['confirmation_sha256']=digest(value['thesis_context']['confirmation'])
    with pytest.raises(StorageError):plan(value,analysis)


def test_sealed_v2_plan_rejects_page_source_forgery():
    from app.domain.manuscripts.school_export import validate_school_export
    value,analysis,_=configured();p=plan(value,analysis)
    p['front_matter_sections']['section-1']['page']['width_cm']=99
    with pytest.raises(StorageError):validate_school_export(p,value,analysis)


def test_field_target_in_reference_chapter_is_rendered_after_references():
    from app.adapters.manuscript_docx import build_manuscript_docx
    value,analysis,fm=configured();fm['fields'][0]['chapter_id']='bibliography'
    value['thesis_context']['confirmation_sha256']=digest(value['thesis_context']['confirmation'])
    raw=build_manuscript_docx(value,{},school_plan=plan(value,analysis,field_values={'degree':'用户补充'}))
    assert '培养类型：用户补充' in text(raw)


def test_legacy_options_normalization_removes_only_new_empty_default():
    from app.domain.manuscripts.service import ManuscriptService
    value,_=fixture();version={'snapshot_json':value}
    old={'manual_fields':{'author':'','student_id':'','department':'','major':'','class_name':'','supervisor':'','submission_date':''},'manual_chapters':[],'english_title':'','keywords':[],'include_toc':True,'toc_depth':3}
    normalized=ManuscriptService.school_options(None,version,{'school':{}})
    assert normalized==old and 'field_values' not in normalized
    assert normalized['include_toc'] is True and normalized['toc_depth']==3 and 'author' in normalized['manual_fields']
    with pytest.raises(StorageError):ManuscriptService.school_options(None,version,{'school':{'field_values':{'x':'y'}}})


def test_school_options_accept_supplied_acknowledgements_but_not_body_overrides():
    from app.domain.manuscripts.service import ManuscriptService

    value, _ = fixture()
    value['thesis_context']['chapters'].extend([
        {'id': 'thanks', 'purpose': 'acknowledgements'},
        {'id': 'body', 'purpose': 'discussion'},
    ])
    version = {'snapshot_json': value}
    text_option = {'chapter_id': 'thanks', 'text': '感谢公开提供研究材料的各团队。'}
    payload = {'school': {'manual_chapters': [text_option]}}
    assert ManuscriptService.school_options(None, version, payload)['manual_chapters'] == [text_option]
    with pytest.raises(StorageError):
        ManuscriptService.school_options(None, version, {'school': {'manual_chapters': [text_option | {'chapter_id': 'body'}]}})


GS501_PROFILE = 'bsu-gs501-academic-masters-2026'
GS501_TEMPLATE_SHA = '1e9d38b307dbef8c3bf97b85ba5def70eaf7e2dba50cf25da978e007fc907059'


def bsu_material():
    value, analysis, front = configured()
    context = value['thesis_context']
    context['confirmation']['format_profile'] = GS501_PROFILE
    context['source_files'][0]['sha256'] = GS501_TEMPLATE_SHA
    value['output_language'] = 'zh-CN'
    for index, (identity, title, language) in enumerate((('abstract-zh', '摘  要', 'zh-CN'), ('abstract-en', 'ABSTRACT', 'en')), 1):
        chapter = dict(id=identity, title=title, purpose='abstract', output_language=language, level=1, result_group_ids=[])
        context['chapters'].insert(index, chapter)
        value['sections'].insert(index, dict(chapter, paragraphs=[dict(id=identity+':p1', text='English abstract text.' if language=='en' else '中文摘要正文。', citations=[])]))
        analysis['chapters'].append(dict(id=identity,title=title,level=1,source=dict(part='word/document.xml', path='/w:body/w:p[10]', text=title)))
    context['confirmation']['chapters'] = [{k: c[k] for k in ('id','title','level')} for c in context['chapters']]
    value['references'] = [dict(number=1,text='Journal reference.')]
    front['fields'][0].update(kind='identity', label='论文作者')
    committee = deepcopy(front['fields'][0])
    committee.update(id='committee', kind='text', label='答辩委员会', required=False, section_id='section-2')
    analysis['front_matter_sources'].append(dict(id='committee-source', section_id='section-2', suggested_label='答辩委员会', style={}, source=dict(part='word/document.xml', text='答辩委员会')))
    committee.update(source_id='committee-source', style_source_id=None)
    front['fields'].append(committee)
    context['confirmation']['analysis_sha256'] = digest(analysis)
    context['confirmation_sha256'] = digest(context['confirmation'])
    return value, analysis


def test_customer_gs501_toc_links_abstracts_directory_and_manual_back_matter_in_order():
    import json
    from lxml import etree as E
    from app.adapters.school_docx import build_school_docx

    value, analysis = bsu_material()
    context = value['thesis_context']
    for identity, title in [('appendix', '附  录'), ('cv', '个人简历')]:
        chapter = dict(id=identity, title=title, level=1, purpose='manual', output_language='zh-CN', result_group_ids=[])
        context['chapters'].append(chapter)
        value['sections'].append(dict(chapter, paragraphs=[]))
        analysis['chapters'].append(dict(id=identity, title=title, level=1,
            source=dict(part='word/document.xml', path='/w:body/w:p[90]', text=title)))
        context['confirmation']['chapters'].append(dict(id=identity, title=title, level=1))
    context['confirmation']['analysis_sha256'] = digest(analysis)
    context['confirmation_sha256'] = digest(context['confirmation'])
    raw = parts(build_school_docx(value, {}, plan(value, analysis), clean_copy=True))
    xml = E.fromstring(raw['word/document.xml'])
    targets = json.loads(E.fromstring(raw['customXml/paperassist-layout.xml']).text)['toc_targets']
    def title(target):
        p, = xml.xpath('//w:p[w:bookmarkStart[@w:name=$name]]', namespaces=NS, name=target['bookmark'])
        return ''.join(p.xpath('.//w:t/text()', namespaces=NS))
    titles = [title(target) for target in targets]
    front_titles = ['摘  要', 'ABSTRACT', '目录']
    assert [entry for entry in titles if entry in front_titles] == front_titles
    assert 'Declaration' not in titles
    assert titles[-2:] == ['附  录', '个人简历']


def test_gs501_customer_body_uses_portable_indent_and_line_height():
    from app.adapters.school_docx import build_school_docx

    value, analysis = bsu_material()
    confirmation = value['thesis_context']['confirmation']
    for rule in confirmation['rules']:
        if rule['category'] == 'body' and rule['id'].endswith('.line_spacing'):
            rule['value'] = '360'
        if rule['category'] == 'body' and rule['id'].endswith('.line_rule'):
            rule['value'] = 'auto'
    confirmation['rules'].append(dict(id='body.first_line_chars', category='body', value='200',
        source=dict(part='word/document.xml', path='/p/body', text='首行缩进两字符')))
    value['thesis_context']['confirmation_sha256'] = digest(confirmation)
    planned = plan(value, analysis)

    def paragraphs(clean_copy):
        raw = build_school_docx(value, {}, planned, clean_copy=clean_copy)
        return Document(BytesIO(raw)).paragraphs

    customer = paragraphs(True)
    zh = next(p for p in customer if p.text == '中文摘要正文。')
    english = next(p for p in customer if p.text == 'English abstract text.')
    style = zh.style.element.pPr
    assert style.spacing.get(qn('w:lineRule')) == 'atLeast'
    assert style.spacing.get(qn('w:line')) == '468'
    assert style.ind.get(qn('w:firstLineChars')) == '200'
    assert style.ind.get(qn('w:firstLine')) == '480'
    assert english.style.element.pPr.spacing.get(qn('w:lineRule')) == 'auto'
    assert next(p for p in customer if p.text == '中文摘要正文。').style != english.style

    legacy = next(p for p in paragraphs(False) if p.text == '中文摘要正文。')
    assert legacy.style.element.pPr.spacing.get(qn('w:lineRule')) == 'auto'
    assert planned['styles']['body']['line_rule'] == 'auto'


def test_gs501_format_uses_english_roles_and_live_section_headers():
    from app.adapters.school_docx import build_school_docx, final_school_source_map
    from lxml import etree as E

    value, analysis = bsu_material()
    options = dict(english_title='English thesis title', keywords=[dict(chapter_id='abstract-en', values=['Example','Methods','Results'])])
    planned = plan(value, analysis, **options)
    assert planned['format_profile'] == GS501_PROFILE
    source_map = []
    raw = build_school_docx(value, {}, planned, source_map=source_map)
    package = parts(raw)
    document = E.fromstring(package['word/document.xml'])
    styles = E.fromstring(package['word/styles.xml'])
    header_cache = {}
    for name in package:
        if not name.startswith('word/header'):
            continue
        header = E.fromstring(package[name])
        fields = header.xpath('//w:fldSimple', namespaces=NS)
        if fields:
            field, = fields
            instruction = field.get(qn('w:instr'))
            assert instruction.startswith('STYLEREF "')
            style_name = instruction.split('"')[1]
            style_id, = styles.xpath('//w:style[w:name/@w:val=$name]/@w:styleId', namespaces=NS, name=style_name)
            paragraph, = document.xpath('//w:body/w:p[w:pPr/w:pStyle/@w:val=$style]', namespaces=NS, style=style_id)
            displayed = ''.join(field.xpath('.//w:t/text()', namespaces=NS))
            assert displayed == ''.join(paragraph.xpath('.//w:t/text()', namespaces=NS))
            header_cache[displayed] = style_id
    assert {'摘  要', 'ABSTRACT', '目录', 'Research context', 'Closing observations'} <= set(header_cache)
    assert 'Declaration' not in header_cache
    assert any(row.get('generated_field') and row['target_language']=='en' and row['text']=='ABSTRACT' for row in source_map if row['location'].startswith('word/header'))
    assert any(row['text']=='目录' and row.get('generated_field') for row in final_school_source_map(raw,raw,source_map,'zh-CN'))
    for style, face, size in [('SchoolEnglishAbstract','黑体','44'),('SchoolEnglishTitle','Times New Roman','32'),('SchoolEnglishAbstractBody','Times New Roman','24'),('SchoolEnglishKeywords','Times New Roman','24'),('SchoolReferenceEntry','Times New Roman','21')]:
        assert styles.xpath('//w:style[@w:styleId=$style]/w:rPr/w:rFonts/@w:ascii', namespaces=NS, style=style)==[face]
        assert styles.xpath('//w:style[@w:styleId=$style]/w:rPr/w:sz/@w:val', namespaces=NS, style=style)==[size]
    assert document.xpath('//w:p[w:pPr/w:pStyle/@w:val="SchoolEnglishKeywords"]/w:r[w:rPr/w:b]/w:t/text()', namespaces=NS)==['Key Words']
    assert document.xpath('//w:sectPr/w:pgNumType[@w:fmt="decimal"]/@w:start', namespaces=NS)==['1']


def test_gs501_signed_draft_keeps_supplied_identity_values_and_all_chapters():
    from app.adapters.school_docx import build_school_docx

    value, analysis = bsu_material()
    options = dict(field_values={'degree':'Private Author Example','committee':'Private Committee Example','signature':'Private Signature Example'})
    planned = plan(value, analysis, **options)
    identified = text(build_school_docx(value, {}, planned))
    assert all(v in identified for v in options['field_values'].values())
    assert 'XXX' not in identified and '[已隐去]' not in identified
    assert all(c['title'] in identified for c in value['sections'])
    with pytest.raises(StorageError):
        build_school_docx(value, {}, planned, excluded_chapter_ids={'background'})


def test_gs501_signed_language_map_keeps_protected_identity_marks_after_blind_removal():
    """Frozen before the removal: identity, signature and committee fields stay protected."""
    from app.adapters.school_docx import build_school_docx

    value, analysis = bsu_material()
    fields = {f['id']: f for f in value['thesis_context']['confirmation']['front_matter']['fields']}
    options = dict(field_values={'degree': 'Private Author Example', 'committee': 'Private Committee Example', 'signature': 'Private Signature Example'})
    planned = plan(value, analysis, **options)
    source_map = []
    raw = build_school_docx(value, {}, planned, source_map=source_map)
    protected = [row['text'] for row in source_map if row['protected_identity']]
    assert protected == [fields[key]['label'] + '：' + options['field_values'][key] for key in ('degree', 'committee', 'signature')]
    assert sum(1 for row in source_map if not row['protected_identity']) == len(source_map) - 3
    assert all(v in text(raw) for v in options['field_values'].values())


def test_gs501_plan_and_guidance_no_longer_carry_the_blind_variant():
    import json
    value, analysis = bsu_material()
    planned = plan(value, analysis)
    serialized = json.dumps(planned, ensure_ascii=False)
    assert 'gs501-blind' not in serialized and '盲评' not in serialized


def test_gs501_profile_cannot_be_used_by_other_word_sources_or_forged_in_a_plan():
    from app.domain.manuscripts.school_export import validate_school_export

    value, analysis = bsu_material()
    planned = plan(value, analysis)
    planned.pop('format_profile')
    with pytest.raises(StorageError):
        validate_school_export(planned, value, analysis)
    value['thesis_context']['source_files'][0]['sha256'] = 'e'*64
    with pytest.raises(StorageError):
        plan(value, analysis)


def test_gs501_submission_forms_reuse_original_layout_and_fill_only_known_slots():
    from hashlib import sha256
    from lxml import etree as E

    from app.adapters.manuscript_presentation_docx import decorate_docx
    from app.adapters.school_docx import build_school_docx
    from app.domain.manuscripts.school_export import compile_school_export

    source_path = environ.get('PAPERASSIST_TEST_GS501_SOURCE')
    if not source_path:
        pytest.skip('Requires the locally retained official GS501 upload.')
    template = Path(source_path).read_bytes()
    assert sha256(template).hexdigest() == GS501_TEMPLATE_SHA
    original = E.fromstring(parts(template)['word/document.xml'])
    value, analysis = bsu_material()
    declaration = value['thesis_context']['chapters'][0]
    declaration['title'] = value['sections'][0]['title'] = '北京体育大学学位论文原创性声明'
    value['sections'][0]['paragraphs'] = [dict(id='temporary-declaration', text='开发测试声明文字。', citations=[])]
    confirmation = value['thesis_context']['confirmation']
    confirmation['chapters'][0]['title'] = declaration['title']
    cover_author = next(f for f in confirmation['front_matter']['fields'] if f['id']=='degree')
    cover_author.update(kind='text', label='姓名')
    confirmation['front_matter']['fields'].append(dict(cover_author, id='date', label='提交日期', kind='date'))
    committee = next(f for f in confirmation['front_matter']['fields'] if f['id']=='committee')
    for identity, label in (('chair_name', '主席姓名'), ('chair_title', '主席职称'), ('chair_office', '主席所在单位')):
        confirmation['front_matter']['fields'].append(dict(committee, id=identity, label=label))
    value['thesis_context']['confirmation_sha256'] = digest(confirmation)
    options = dict(english_title='Frozen English title', include_toc=False,
                   field_values={'degree': '确认作者姓名', 'signature': '不能作为签名的测试字样', 'committee': '委员会测试字样',
                                 'chair_name': '已确认主席姓名', 'chair_title': '教授', 'chair_office': '北京体育大学',
                                 'date': '2026年11月17日'})
    body_text = '冻结文本中曾出现确认作者姓名和配置作者姓名。'
    value['sections'][1]['paragraphs'][0]['text'] = body_text
    planned = compile_school_export(value, analysis, options, submission_forms=True)
    assert planned['submission_forms_source_sha256'] == GS501_TEMPLATE_SHA
    png = parts(template)
    logos = {sha256(png[name]).hexdigest() for name in ('word/media/image1.jpeg', 'word/media/image2.jpeg', 'word/media/image3.jpeg')}
    authors = [dict(name='配置作者姓名', order=1, corresponding=False, affiliation_ids=[])]
    config = dict(authors=authors, affiliations=[], statements=[])

    raw = build_school_docx(value, {}, planned, school_template=template)
    document = E.fromstring(parts(raw)['word/document.xml'])
    front = document.find(qn('w:body'))[:63]
    assert [node.tag for node in front] == [node.tag for node in original.find(qn('w:body'))[:63]]
    assert [node.get(qn('w:val')) for paragraph in front for node in paragraph.iter(qn('w:gridSpan'))] == ['3', '3', '3']
    assert len([node for paragraph in front for node in paragraph.iter(qn('w:sectPr'))]) == 4
    assert logos <= {sha256(data).hexdigest() for name, data in parts(raw).items() if name.startswith('word/media/')}
    assert not any('/embeddings/' in name for name in parts(raw))
    declarations = original.find(qn('w:body'))[39:63]
    assert [''.join(el.itertext()) for el in front[39:63]] == [''.join(el.itertext()) for el in declarations]
    authorization_fonts = qn('w:pPr') + '/' + qn('w:rPr') + '/' + qn('w:rFonts')
    source_fonts = original.find(qn('w:body'))[49].find(authorization_fonts)
    assert source_fonts.get(qn('w:cs')) == 'LiSu+1'
    assert dict(front[49].find(authorization_fonts).attrib) == dict(source_fonts.attrib) | {
        qn('w:cs'): 'Times New Roman',
    }
    content = text(raw)
    assert 'Frozen English title' in content and 'English title（英文）' not in content
    assert content.count(declaration['title']) == 1
    assert '开发测试声明文字。' not in content and '不能作为签名的测试字样' not in content and '委员会测试字样' not in content
    assert '确认作者姓名' in ''.join(front[13].itertext())
    assert '2026 年 11 月' in ''.join(front[17].itertext())
    assert '2026 年 11 月' in ''.join(front[38].itertext())
    chair = ''.join(front[32].itertext())
    assert all(value in chair for value in ('已确认主席姓名', '教授', '北京体育大学'))
    assert content.count('XXX') == 0
    decorated, _ = decorate_docx(raw, value, None, config, 'zh-CN')
    assert '作者信息与声明' in text(decorated)

    with pytest.raises(StorageError):
        build_school_docx(value, {}, planned, school_template=template + b'changed')


def test_customer_toc_preserves_the_official_cover_and_declaration_form_layout():
    from lxml import etree as E
    from app.adapters.school_docx import build_school_docx
    from app.adapters.bsu_gs501_docx import END_OF_FRONT_MATTER
    from app.domain.manuscripts.school_export import compile_school_export

    source_path = environ.get('PAPERASSIST_TEST_GS501_SOURCE')
    if not source_path:
        pytest.skip('Requires the locally retained official GS501 upload.')
    template = Path(source_path).read_bytes()
    value, analysis = bsu_material()
    plan = compile_school_export(value, analysis, dict(include_toc=True), submission_forms=True)
    result = build_school_docx(value, {}, plan, school_template=template, clean_copy=True, source_map=[])

    # The three spacers after the authorization date belong to the template,
    # but they must not carry the closing section break onto a blank page.
    last_date_index = END_OF_FRONT_MATTER - 4

    def form_layout(docx):
        body = E.fromstring(parts(docx)['word/document.xml']).find(qn('w:body'))
        return [(i, E.QName(prop).localname) for i, node in enumerate(body[:last_date_index + 1])
                for prop in node.xpath('.//w:tblHeader | .//w:keepNext', namespaces=NS)]

    assert form_layout(result) == form_layout(template)
    body = E.fromstring(parts(result)['word/document.xml']).find(qn('w:body'))
    original = E.fromstring(parts(template)['word/document.xml']).find(qn('w:body'))
    last_form_paragraph = body[last_date_index]
    assert ''.join(last_form_paragraph.itertext()) == ''.join(original[last_date_index].itertext())
    assert last_form_paragraph.find('w:pPr/w:sectPr', NS) is not None
    assert ''.join(body[last_date_index + 1].itertext()) == value['sections'][0]['title']
    for node in body[:last_date_index + 1]:
        empty_anchors = node.xpath('descendant-or-self::w:p[not(.//w:t/text())]'
                                   '/w:bookmarkStart[starts-with(@w:name,"PA_LANGUAGE_")]', namespaces=NS)
        assert not empty_anchors
    # Fit the frozen label and declaration in their original pages without
    # removing a form cell, signature space or any declaration text.
    for index in (19, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48):
        assert ''.join(body[index].itertext()) == ''.join(original[index].itertext())
    assert body[19].xpath('w:tr[1]/w:tc[1]/w:tcPr/w:tcMar/w:right/@w:w', namespaces=NS) == ['0']
    assert body[44].xpath('w:pPr/w:spacing[@w:lineRule="exact"]/@w:line', namespaces=NS) == ['624']
    table_spacing = body[45].xpath('w:tr/w:tc/w:p/w:pPr/w:spacing[@w:lineRule="exact"]/@w:line', namespaces=NS)
    assert table_spacing == ['468'] * len(body[45].xpath('w:tr/w:tc/w:p', namespaces=NS))


def test_long_gs501_title_reclaims_only_the_empty_title_page_spacers():
    from lxml import etree as E
    from app.adapters.school_docx import build_school_docx
    from app.domain.manuscripts.school_export import compile_school_export

    source_path = environ.get('PAPERASSIST_TEST_GS501_SOURCE')
    if not source_path:
        pytest.skip('Requires the locally retained official GS501 upload.')
    template = Path(source_path).read_bytes()
    value, analysis = bsu_material()
    value['title'] = '公开企鹅观测资料中不同种群体重分布和数据记录条件的比较研究'
    english_title = 'Comparison of body mass across Palmer Penguins groups and observational records'
    planned = compile_school_export(value, analysis, dict(english_title=english_title), submission_forms=True)
    raw = build_school_docx(value, {}, planned, school_template=template, clean_copy=True)
    body = E.fromstring(parts(raw)['word/document.xml']).find(qn('w:body'))
    assert ''.join(body[25].itertext()) == value['title']
    assert ''.join(body[26].itertext()) == english_title
    assert all(not ''.join(p.itertext()).strip() for p in body[36:38])
    assert [p.xpath('w:pPr/w:snapToGrid/@w:val', namespaces=NS) for p in body[36:38]] == [['0'], ['0']]
    assert body[38].find('w:pPr/w:sectPr', NS) is not None


@pytest.mark.parametrize('clean_copy, gs501_pagination', [(True, False), (False, True)])
def test_gs501_full_width_figure_reserves_space_and_keeps_unmodified_image_with_captions(clean_copy, gs501_pagination):
    from hashlib import sha256
    from PIL import Image
    from app.adapters.school_docx import build_school_docx

    value, analysis = bsu_material()
    analysis['sections'][-1]['page'].update(margin_left_cm=3.2, margin_right_cm=3.2)
    confirmation = value['thesis_context']['confirmation']
    confirmation['analysis_sha256'] = digest(analysis)
    value['thesis_context']['confirmation_sha256'] = digest(confirmation)
    buffer = BytesIO()
    Image.new('RGB', (800, 400), 'white').save(buffer, format='PNG')
    blob = buffer.getvalue()
    value['results_groups'][0]['figures'] = [dict(id='wide-figure', number=1, title='原始数据图',
        caption='原始图注', panels=[], sha256=sha256(blob).hexdigest(), source_ids=['run'])]
    planned = plan(value, analysis)
    raw = build_school_docx(value, {'wide-figure': blob}, planned, clean_copy=clean_copy, gs501_pagination=gs501_pagination)
    document = Document(BytesIO(raw))
    shape, = list(document.inline_shapes)
    section = document.sections[-1]
    body_width = section.page_width - section.left_margin - section.right_margin
    assert abs(shape.width - body_width * .96) <= 1
    assert abs(shape.width - shape.height * 2) <= 1
    assert blob in [payload for member, payload in parts(raw).items() if member.startswith('word/media/')]
    index = next(i for i, p in enumerate(document.paragraphs) if p._p.xpath('.//wp:inline'))
    picture, title, caption = document.paragraphs[index:index+3]
    assert title.text.endswith('原始数据图') and caption.text == '原始图注'
    assert all(p.paragraph_format.keep_together for p in (picture, title, caption))
    assert picture.paragraph_format.keep_with_next and title.paragraph_format.keep_with_next
    assert caption.paragraph_format.keep_with_next is False


@pytest.mark.parametrize('dimensions', [(900, 500), (500, 900)])
def test_gs501_reserves_figure_and_caption_height_without_shrinking_portrait(dimensions):
    from hashlib import sha256
    from PIL import Image
    from app.adapters.school_docx import build_school_docx

    value, analysis = bsu_material()
    analysis['sections'][-1]['page'].update(margin_left_cm=3.2, margin_right_cm=3.2, margin_top_cm=3.8, margin_bottom_cm=3.8)
    confirmation = value['thesis_context']['confirmation']
    confirmation['analysis_sha256'] = digest(analysis)
    for rule in confirmation['rules']:
        if rule['id'] == 'figure_caption.line_rule':
            rule['value'] = 'exact'
        elif rule['id'] == 'figure_caption.line_spacing':
            rule['value'] = '440'
    value['thesis_context']['confirmation_sha256'] = digest(confirmation)
    buffer = BytesIO()
    Image.new('RGB', dimensions, 'white').save(buffer, format='PNG')
    blob = buffer.getvalue()
    value['results_groups'][0]['figures'] = [dict(id='budget-figure', number=1, title='图题',
        caption='完整的作者图注。', panels=[], sha256=sha256(blob).hexdigest(), source_ids=['run'])]
    raw = build_school_docx(value, {'budget-figure': blob}, plan(value, analysis), gs501_pagination=True)
    result = Document(BytesIO(raw))
    shape, = list(result.inline_shapes)
    section = result.sections[-1]
    lines = (section.page_height - section.top_margin - section.bottom_margin) // Pt(23.4)
    expected = lines * Pt(23.4) * .40 - Pt(44) if dimensions[0] > dimensions[1] else Pt(432)
    assert abs(shape.height - expected) <= 1
    assert abs(shape.width - shape.height * dimensions[0] / dimensions[1]) <= 2
    assert '完整的作者图注。' in text(raw)
    assert blob in [payload for member, payload in parts(raw).items() if member.startswith('word/media/')]


def test_gs501_long_result_table_fits_the_current_section_without_changing_rows():
    from lxml import etree as E
    from app.adapters.school_docx import build_school_docx

    value, analysis = bsu_material()
    analysis['sections'][-1]['page'].update(margin_left_cm=3.2, margin_right_cm=3.2)
    context = value['thesis_context']
    next(chapter for chapter in value['sections'] if chapter['id'] == 'outcomes')['output_language'] = 'zh-CN'
    next(chapter for chapter in context['chapters'] if chapter['id'] == 'outcomes')['output_language'] = 'zh-CN'
    confirmation = context['confirmation']
    confirmation['analysis_sha256'] = digest(analysis)
    value['thesis_context']['confirmation_sha256'] = digest(confirmation)
    columns = ['编号', '左列', '尾列']
    rows = [[f'SAMPLE-{i:03}', f'START-{i:03}', f'END-{i:03}'] for i in range(1, 86)]
    value['results_groups'][0]['tables'] = [dict(id='long-result', number=1, title='完整长表', columns=columns, rows=rows)]
    raw = build_school_docx(value, {}, plan(value, analysis), clean_copy=True)
    table, = E.fromstring(parts(raw)['word/document.xml']).xpath('//w:body/w:tbl', namespaces=NS)
    section = table.xpath('following-sibling::w:p/w:pPr/w:sectPr', namespaces=NS)[0]
    width = int(section.find('w:pgSz', NS).get(qn('w:w')))
    margins = section.find('w:pgMar', NS)
    width -= sum(int(margins.get(qn('w:' + key), '0')) for key in ('left', 'right', 'gutter'))
    assert table.xpath('w:tblPr/w:tblW[@w:type="dxa"]/@w:w', namespaces=NS) == [str(width)]
    grid = table.xpath('w:tblGrid/w:gridCol/@w:w', namespaces=NS)
    assert sum(map(int, grid)) == width
    for tr, values in zip(table.findall('w:tr', NS), [columns, *rows], strict=True):
        assert tr.xpath('w:tc/w:tcPr/w:tcW/@w:w', namespaces=NS) == grid
        assert tr.xpath('w:tc/w:p/w:r/w:t/text()', namespaces=NS) == values
        assert tr.xpath('w:tc/w:p/w:pPr/w:spacing[@w:lineRule="atLeast"]/@w:line', namespaces=NS) == ['273'] * len(columns)
    assert table.xpath('count(w:tr/w:trPr/w:tblHeader)', namespaces=NS) == 1
    assert not table.xpath('w:tr/w:trPr/w:cantSplit', namespaces=NS)


def test_gs501_fresh_formal_render_has_a_new_cache_key_and_keeps_frozen_word(tmp_path, monkeypatch):
    import json
    from lxml import etree as E

    from app.domain.manuscript_writing.school_render_cache import materialize
    from app.domain.manuscripts.school_export import compile_school_export
    from app.domain.school_templates import bsu_gs501
    from tests.domain.test_school_writing_live import synthetic_layout_cache

    source_path = environ.get('PAPERASSIST_TEST_GS501_SOURCE')
    if not source_path:
        pytest.skip('Requires the locally retained official GS501 upload.')
    template = Path(source_path).read_bytes()
    value, analysis = bsu_material()
    value['sections'][0]['title'] = value['thesis_context']['chapters'][0]['title'] = bsu_gs501.ORIGINALITY_TITLE
    confirmation = value['thesis_context']['confirmation']
    confirmation['chapters'][0]['title'] = bsu_gs501.ORIGINALITY_TITLE
    for chapters in (value['sections'], value['thesis_context']['chapters'], confirmation['chapters'], analysis['chapters']):
        next(c for c in chapters if c['id'] == 'abstract-en')['title'] = 'ABSTRACT II'
    confirmation['analysis_sha256'] = digest(analysis)
    value['thesis_context']['confirmation_sha256'] = digest(confirmation)
    options = dict(include_toc=True, field_values={'degree': '确认作者姓名', 'signature': '不接受的代签文字'})
    planned = compile_school_export(value, analysis, options, submission_forms=True)
    calls = []

    def render(content):
        calls.append(content)
        update = synthetic_layout_cache(content)
        roman = {'摘  要': 'I', 'ABSTRACT II': 'II', '目录': 'III'}
        for i, line in enumerate(update['toc_lines']):
            heading, page = line.rsplit('\t', 1)
            update['toc_lines'][i] = heading + '\t' + roman.get(heading, page)
        return update

    monkeypatch.setattr('app.adapters.pdf_renderer.update_layout_fields', render)
    args = (tmp_path, 'owner', 'project', value, {}, planned)
    with monkeypatch.context() as old_renderer:
        old_renderer.setattr(bsu_gs501, 'pagination_renderer', lambda plan: None, raising=False)
        previous, old_receipt, old_proof = materialize(*args, school_template=template)

    current, receipt, proof = materialize(*args, school_template=template)
    assert proof['key'] != old_proof['key']
    assert bsu_gs501.PAGINATION_RENDERER in proof['docx_renderer_version'].split('+')
    assert bsu_gs501.reviewed_submission_forms(old_proof) and bsu_gs501.reviewed_submission_forms(proof)
    assert proof['mapper_version'] == old_proof['mapper_version']
    assert len(calls) == 2 and previous != current
    assert '确认作者姓名' in text(current) and '不接受的代签文字' not in text(current)
    body = E.fromstring(parts(current)['word/document.xml']).find(qn('w:body'))
    assert body[44].xpath('w:pPr/w:spacing[@w:lineRule="exact"]/@w:line', namespaces=NS) == ['624']
    manifest = json.loads(E.fromstring(parts(current)['customXml/paperassist-layout.xml']).text)
    assert manifest['toc_live_page_refs'] is True
    labels = {row['text']: row['toc_target'] for row in receipt['source_map'] if row.get('toc_target')}
    assert {'目录', 'ABSTRACT II', '摘  要'} <= set(labels)
    toc, = body.xpath('w:p/w:hyperlink[@w:anchor=$name]', namespaces=NS, name=labels['目录'])
    assert toc.xpath('w:r/w:t/text()', namespaces=NS) == ['目录', 'III']
    assert materialize(*args, school_template=template) == (current, receipt, proof)

    def no_renderer(*args, **kwargs):
        raise AssertionError('Frozen Word must be read without rendering')

    monkeypatch.setattr('app.adapters.pdf_renderer.renderer_identity', no_renderer)
    monkeypatch.setattr('app.adapters.pdf_renderer.update_layout_fields', no_renderer)
    assert materialize(*args, frozen=old_proof) == (previous, old_receipt, old_proof)
    assert materialize(*args, frozen=proof) == (current, receipt, proof)


@pytest.mark.parametrize('entered, expected', [
    ('2026-11-17', '2026 年 11 月'), ('2026年11月17日', '2026 年 11 月'),
    ('2026/6', '2026 年 06 月'), ('2026-02-31', ''), ('不明确', ''),
])
def test_gs501_submission_date_keeps_year_and_month_from_valid_input(entered, expected):
    from app.domain.school_templates.bsu_gs501 import submission_month

    assert submission_month(entered) == expected


def test_gs501_exact_language_review_keeps_legacy_forms():
    from unittest.mock import Mock

    from app.domain.manuscripts.presentation_export import reviewed_school_submission_forms

    value, analysis = bsu_material()
    planned = plan(value, analysis, include_toc=False)
    context = dict(
        base=dict(id='base'),
        selected=dict(snapshot_json=value),
        binding=dict(review_mode='identified'),
        preview=dict(config=dict(authors=[dict(name='配置作者姓名')], language_review=dict(source_export_id='earlier'))),
    )
    db = Mock()
    db.execute.return_value.fetchone.return_value = dict(metadata_json={'school': {'plan': planned}})
    assert reviewed_school_submission_forms(db, context) is False
