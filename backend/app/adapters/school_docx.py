"""School formatting over the common manuscript paragraphs, tables and images."""
from copy import deepcopy
from hashlib import sha256
from io import BytesIO
import json
from math import ceil
import re
from unicodedata import east_asian_width

from docx.enum.section import WD_SECTION_START
from docx.enum.style import WD_STYLE_TYPE
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_LINE_SPACING
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shape import InlineShape
from docx.shared import Cm, Emu, Pt, Twips
from lxml import etree as E

from app.core.exceptions import StorageError
from app.domain.document_layout import LayoutOptions
from app.domain.manuscripts.school import chapter_groups, project_school_figures, school_prose
from app.domain.manuscripts.school_export import MANUAL_LABELS, validate_school_export
from app.domain.manuscripts.thesis_outline import work_draft_notice
from app.domain.school_templates import bsu_gs501
from .document_layout.package import NS, encode, parse, read_package, write_package
from .school_template_parser import rendered_story_segments

SCHOOL_RENDERER_VERSION='school-docx-v1'
STYLE_NAMES={'body':'Normal','heading1':'Heading 1','heading2':'Heading 2','heading3':'Heading 3','title_zh':'Title','title_en':'School English Title','abstract_heading_zh':'School Chinese Abstract','abstract_heading_en':'School English Abstract','keywords_zh':'School Chinese Keywords','keywords_en':'School English Keywords','toc_heading':'School Contents','references_heading':'School References','acknowledgements_heading':'School Acknowledgements','figure_caption':'School Figure Caption','table_caption':'School Table Caption'}
GS501_TEXT_STYLES={'abstract_body_en':'School English Abstract Body','reference_entry':'School Reference Entry'}
GS501_CHINESE_BODY_STYLE='School Chinese Body'
GS501_BODY_LINE_TWIPS=468
GS501_TOC_STYLE='School Running Contents'
TOC_STYLE_IDS={STYLE_NAMES['toc_heading'].replace(' ',''),GS501_TOC_STYLE.replace(' ','')}
FIGURE_REFERENCE = re.compile(r'(?<![A-Za-z])(?:Figure|Fig\.?|图)\s*([0-9]+(?:[.．][0-9]+)*)', re.I)


def _prop(parent,name):
    node=parent.find(qn('w:'+name))
    if node is None:
        node=OxmlElement('w:'+name)
        if name=='pPr':parent.insert(0,node)
        else:parent.append(node)
    return node


def _style(document,category,plan):
    name=STYLE_NAMES.get(category) or GS501_TEXT_STYLES[category]
    style=document.styles[name] if name in document.styles else document.styles.add_style(name,WD_STYLE_TYPE.PARAGRAPH)
    spec=plan['styles'].get(category,plan['styles'].get('body',{}))
    if name!='Normal':style.base_style=document.styles['Normal']
    from .manuscript_docx import _font
    _font(style,spec.get('font_size_pt',12))
    style.font.name=spec.get('font_latin','Times New Roman')
    fonts=style.element.get_or_add_rPr().get_or_add_rFonts()
    fonts.set(qn('w:eastAsia'),spec.get('font_east_asia','宋体'))
    fonts.set(qn('w:ascii'),spec.get('font_latin','Times New Roman'))
    fonts.set(qn('w:hAnsi'),spec.get('font_latin','Times New Roman'))
    style.paragraph_format.space_before=Pt(0);style.paragraph_format.space_after=Pt(0)
    alignment={'left':WD_ALIGN_PARAGRAPH.LEFT,'center':WD_ALIGN_PARAGRAPH.CENTER,'right':WD_ALIGN_PARAGRAPH.RIGHT,'both':WD_ALIGN_PARAGRAPH.JUSTIFY,'justify':WD_ALIGN_PARAGRAPH.JUSTIFY}
    style.paragraph_format.alignment=alignment.get(spec.get('alignment'),WD_ALIGN_PARAGRAPH.LEFT)
    ppr=style.element.get_or_add_pPr();spacing=_prop(ppr,'spacing')
    spacing.set(qn('w:line'),str(spec.get('line_spacing','440')))
    spacing.set(qn('w:lineRule'),spec.get('line_rule','exact'))
    for key,attribute in [('space_before_lines','beforeLines'),('space_after_lines','afterLines')]:
        if key in spec:spacing.set(qn('w:'+attribute),str(spec[key]))
    _prop(ppr,'ind').set(qn('w:firstLineChars'),str(spec.get('first_line_chars','0')))
    if category not in ('body','keywords_zh','keywords_en',*GS501_TEXT_STYLES):
        style.paragraph_format.keep_with_next=True
    if category not in ('heading1','heading2','heading3'):
        # These front-matter headings must not enter the body TOC through an
        # inherited built-in Heading outline level.
        _prop(ppr,'outlineLvl').set(qn('w:val'),'9')
    return style


def _gs501_chinese_body_style(document, plan):
    style = document.styles.add_style(GS501_CHINESE_BODY_STYLE, WD_STYLE_TYPE.PARAGRAPH)
    style.base_style = document.styles['Normal']
    spec = plan['styles'].get('body', {})
    size = spec.get('font_size_pt', 12)
    indent_chars = int(spec.get('first_line_chars', '0'))
    props = style.element.get_or_add_pPr()
    indent = props.get_or_add_ind()
    # Writer needs the physical offset as well as the school character units.
    indent.set(qn('w:firstLineChars'), str(indent_chars))
    indent.set(qn('w:firstLine'), str(round(size * 20 * indent_chars / 100)))
    if (size == 12 and spec.get('font_east_asia', bsu_gs501.SONG) in (bsu_gs501.SONG, 'SimSun')
            and spec.get('line_rule') == 'auto' and str(spec.get('line_spacing')) == '360'):
        # Match the native 1.5-line height measured for the 12 pt GS501 prose.
        # A minimum still lets a line grow for taller glyphs or inline references.
        spacing = props.get_or_add_spacing()
        spacing.set(qn('w:line'), str(GS501_BODY_LINE_TWIPS))
        spacing.set(qn('w:lineRule'), 'atLeast')
    return style


def _field(paragraph,instruction,cached_text='1'):
    field=OxmlElement('w:fldSimple');field.set(qn('w:instr'),instruction)
    run=OxmlElement('w:r');text=OxmlElement('w:t');text.text=cached_text;run.append(text);field.append(run);paragraph._p.append(field)
    return run


def _running_title_style(document,name,category):
    style=document.styles.add_style(name,WD_STYLE_TYPE.PARAGRAPH)
    style.base_style=document.styles[STYLE_NAMES[category]]
    return style


def _field_font(run,name):
    fonts=run.get_or_add_rPr().get_or_add_rFonts()
    for attribute in ('ascii','hAnsi','eastAsia','cs'):fonts.set(qn('w:'+attribute),name)
    run.get_or_add_rPr().get_or_add_sz().val=Pt(10.5)


def _section_settings(document,section,spec,*,gs501=False,running_title=None):
    page=spec['page'];section.page_width=Cm(page['width_cm']);section.page_height=Cm(page['height_cm'])
    for name in ('top','bottom','left','right'):setattr(section,name+'_margin',Cm(page['margin_'+name+'_cm']))
    section.different_first_page_header_footer=not gs501 and bool(spec.get('different_first_page'))
    if gs501:
        section.header_distance=section.footer_distance=Cm(3)
        section.gutter=0
    elif spec.get('different_odd_even_pages'):
        document.settings.odd_and_even_pages_header_footer=True
    number=spec.get('page_number',{});pg=_prop(section._sectPr,'pgNumType')
    pg.set(qn('w:fmt'),number.get('format') or 'decimal')
    pg.attrib.pop(qn('w:start'),None)
    if number.get('start') is not None:pg.set(qn('w:start'),str(number['start']))
    starts={'continuous':WD_SECTION_START.CONTINUOUS,'evenPage':WD_SECTION_START.EVEN_PAGE,'oddPage':WD_SECTION_START.ODD_PAGE,'nextPage':WD_SECTION_START.NEW_PAGE}
    section.start_type=starts.get(spec.get('break_type'),WD_SECTION_START.NEW_PAGE)
    for kind,objects in [('headers',{'default':section.header,'first':section.first_page_header,'even':section.even_page_header}),('footers',{'default':section.footer,'first':section.first_page_footer,'even':section.even_page_footer})]:
        entries={v['type']:v for v in spec.get(kind,[])}
        for typ,target in objects.items():
            original=entries.get(typ)
            linked=bool(original and original.get('linked_to_previous'))
            custom_header=gs501 and kind=='headers'
            # A new document's first section has no predecessor.
            target.is_linked_to_previous=not custom_header and linked and len(document.sections)>1
            if target.is_linked_to_previous:continue
            for child in list(target._element):target._element.remove(child)
            paragraph=target.add_paragraph();paragraph.alignment=WD_ALIGN_PARAGRAPH.CENTER
            paragraph.paragraph_format.first_line_indent=Pt(0)
            if custom_header:
                if typ=='default' and running_title:
                    name,title,language=running_title
                    run=_field(paragraph,'STYLEREF "'+name+'" '+r'\* MERGEFORMAT',title)
                    _field_font(run,bsu_gs501.TIMES if language=='en' else bsu_gs501.SONG)
            elif original:
                for segment_kind, value in rendered_story_segments(original):
                    if segment_kind == 'text':
                        paragraph.add_run(value)
                    else:
                        run=_field(paragraph,value)
                        if gs501:_field_font(run,bsu_gs501.SONG)
                for run in paragraph.runs:
                    run.font.name='Times New Roman';run.font.size=Pt(9)
                    run._element.get_or_add_rPr().get_or_add_rFonts().set(qn('w:eastAsia'),'宋体')


def _rewrite_labels(text,plan):
    for category,pattern in [('tables',r'(?P<prefix>Table\s+|表\s*)(?P<number>\d+)(?!\d|\.\d)'),('figures',r'(?P<prefix>Figure\s+|Fig\.\s*|图\s*)(?P<number>\d+)(?!\d|\.\d)')]:
        mapping=plan['label_map'][category]
        text=re.sub(pattern,lambda m:m['prefix']+mapping.get(m['number'],m['number']),text,flags=re.I)
    return text


class Footnotes:
    def __init__(self,document,snapshot,enabled):
        self.document=document;self.enabled=enabled;self.entries=[]
        self.references={str(r['number']):r for r in snapshot['references']}

    def paragraph(self,item,bookmark,plan,draft_parts=None):
        from .manuscript_docx import _paragraph
        if draft_parts:
            _paragraph(self.document, dict(id=item['id'], text=''), bookmark)
            paragraph = self.document.paragraphs[-1]
            end = paragraph._p.find(qn('w:bookmarkEnd'))
            paragraph._p.remove(end)
            for part in draft_parts:
                paragraph.add_run(_rewrite_labels(part['text'], plan))
                for citation in part['citations']:
                    number = str(citation['number'])
                    if self.enabled:
                        self.add_note(paragraph, [number])
                    else:
                        paragraph.add_run('[' + number + ']')
            paragraph._p.append(end)
            return paragraph
        supplied=deepcopy(item);supplied['text']=_rewrite_labels(item['text'],plan)
        _paragraph(self.document,supplied,bookmark);paragraph=self.document.paragraphs[-1]
        if not self.enabled:return paragraph
        allowed={b.get('project_reference_id') for b in item.get('citations',[])}
        if not allowed:return paragraph
        marker=re.compile(r'\[(\d+(?:,\s*\d+)*)\]|\((\d+(?:,\s*\d+)*)\)')
        matches=[]
        for match in marker.finditer(supplied['text']):
            numbers=[n.strip() for n in (match[1] or match[2]).split(',')]
            if all(n in self.references and self.references[n].get('project_reference_id') in allowed for n in numbers):matches.append((match,numbers))
        if not matches:return paragraph
        for node in list(paragraph._p):
            if node.tag==qn('w:r'):paragraph._p.remove(node)
        end=paragraph._p.find(qn('w:bookmarkEnd'))
        paragraph._p.remove(end)
        cursor=0
        for match,numbers in matches:
            paragraph.add_run(supplied['text'][cursor:match.start()])
            self.add_note(paragraph,numbers)
            cursor=match.end()
        paragraph.add_run(supplied['text'][cursor:])
        paragraph._p.append(end)
        return paragraph

    def add_note(self, paragraph, numbers):
        note_id = len(self.entries) + 1
        self.entries.append((note_id, '\n'.join('[' + n + '] ' + self.references[n]['text'] for n in numbers)))
        run = paragraph.add_run()
        run.font.superscript = True
        reference = OxmlElement('w:footnoteReference')
        reference.set(qn('w:id'), str(note_id))
        run._r.append(reference)

    def finish(self,content):
        if not self.entries:return content
        parts=read_package(content);notes=OxmlElement('w:footnotes')
        for identity,typ,tag in [(-1,'separator','separator'),(0,'continuationSeparator','continuationSeparator')]:
            note=OxmlElement('w:footnote');note.set(qn('w:id'),str(identity));note.set(qn('w:type'),typ)
            p=OxmlElement('w:p');r=OxmlElement('w:r');r.append(OxmlElement('w:'+tag));p.append(r);note.append(p);notes.append(note)
        for identity,text in self.entries:
            note=OxmlElement('w:footnote');note.set(qn('w:id'),str(identity));p=OxmlElement('w:p')
            run=OxmlElement('w:r');run.append(OxmlElement('w:footnoteRef'));p.append(run)
            run=OxmlElement('w:r');rpr=OxmlElement('w:rPr');fonts=OxmlElement('w:rFonts')
            fonts.set(qn('w:ascii'),'Times New Roman');fonts.set(qn('w:hAnsi'),'Times New Roman');fonts.set(qn('w:eastAsia'),'宋体');rpr.append(fonts)
            size=OxmlElement('w:sz');size.set(qn('w:val'),'18');rpr.append(size);run.append(rpr)
            t=OxmlElement('w:t');t.text=' '+text;run.append(t);p.append(run);note.append(p);notes.append(note)
        parts['word/footnotes.xml']=encode(notes)
        rels=parse(parts['word/_rels/document.xml.rels'])
        namespace='http://schemas.openxmlformats.org/package/2006/relationships'
        E.SubElement(rels,'{'+namespace+'}Relationship',Id='rIdSchoolFootnotes',Type='http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes',Target='footnotes.xml')
        parts['word/_rels/document.xml.rels']=encode(rels)
        types=parse(parts['[Content_Types].xml']);namespace='http://schemas.openxmlformats.org/package/2006/content-types'
        E.SubElement(types,'{'+namespace+'}Override',PartName='/word/footnotes.xml',ContentType='application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml')
        parts['[Content_Types].xml']=encode(types)
        settings=parse(parts['word/settings.xml']);fp=_prop(settings,'footnotePr');_prop(fp,'numRestart').set(qn('w:val'),'eachPage')
        parts['word/settings.xml']=encode(settings)
        root=parse(parts['word/document.xml'])
        for section in root.xpath('//w:sectPr',namespaces=NS):
            fp=section.find(qn('w:footnotePr'))
            if fp is None:
                fp=OxmlElement('w:footnotePr');index=0
                while index<len(section) and section[index].tag in (qn('w:headerReference'),qn('w:footerReference')):index+=1
                section.insert(index,fp)
            _prop(fp,'numRestart').set(qn('w:val'),'eachPage')
        parts['word/document.xml']=encode(root)
        return write_package(parts)


def _add_toc(content,plan,language,style_id,*,first_editable_block=0,live_page_refs=False):
    from .document_layout.engine import Editor
    editor=Editor(content,LayoutOptions(toc={'depth':plan['toc']['depth']}),language,
                  first_editable_block=first_editable_block)
    if live_page_refs:
        editor.manifest['toc_live_page_refs'] = True
        marker = editor.root.xpath('//w:bookmarkStart[@w:name="PA_SCHOOL_TOC"]', namespaces=NS)[0].getparent()
        section = editor.effective_section(marker, clone=False)
        margins = section.find(qn('w:pgMar'))
        width = int(section.find(qn('w:pgSz')).get(qn('w:w')))
        editor.manifest['toc_right_tab'] = width - sum(
            int(margins.get(qn('w:' + name), '0')) for name in ('left', 'right', 'gutter')
        )
    pending=editor.finish();parts=read_package(pending);root=parse(parts['word/document.xml']);body=root.find(qn('w:body'))
    marker=root.xpath('//w:bookmarkStart[@w:name="PA_SCHOOL_TOC"]',namespaces=NS)[0].getparent()
    title,node=body[0],body[1];body.remove(title);body.remove(node)
    if marker.find('.//' + qn('w:t')) is not None:
        # The school's own contents heading already has its live TOC target.
        marker.addnext(node)
    else:
        ppr=_prop(title,'pPr');_prop(ppr,'pStyle').set(qn('w:val'),style_id)
        index=body.index(marker);body.insert(index,title);body.insert(index+1,node);body.remove(marker)
    parts['word/document.xml']=encode(root)
    return write_package(parts)


class _SchoolPagination2:
    """Consume a real source section's restart only on its first use."""
    def __init__(self,document,*,gs501=False):
        self.document=document;self.seen=set();self.active_spec=None
        self.gs501=gs501;self.running_title=None
        self.restarted_formats=set()

    def apply(self,section,spec):
        applied=deepcopy(spec)
        number_format=applied.get('page_number',{}).get('format') or 'decimal'
        if (number_format in self.restarted_formats if self.gs501 else spec['id'] in self.seen):
            applied['page_number']=dict(applied.get('page_number',{}),start=None,mode='continue_or_default')
        _section_settings(self.document,section,applied,gs501=self.gs501,running_title=self.running_title)
        self.seen.add(spec['id']);self.active_spec=spec
        if applied.get('page_number',{}).get('start') is not None:
            self.restarted_formats.add(number_format)

    def new_section(self,spec):
        # The template forms already close their own fourth section.
        section=self.document.sections[-1] if self.active_spec is None else self.document.add_section(WD_SECTION_START.NEW_PAGE)
        self.apply(section,spec)


CUSTOMER_SCHOOL_LAYOUT_VERSION = 'school_customer_layout_v1'


def _section_content_width(section):
    return Emu(section.page_width - section.left_margin - section.right_margin - (section.gutter or 0))


def _fit_gs501_result_table(table, section):
    # Keep the editable grid and each cell in the current section's margins.
    width = _section_content_width(section).twips
    count = len(table.columns)
    column, remainder = divmod(width, count)
    widths = [Twips(column + (index < remainder)) for index in range(count)]
    size = table._tbl.tblPr.find(qn('w:tblW'))
    size.set(qn('w:type'), 'dxa')
    size.set(qn('w:w'), str(width))
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    for item, length in zip(table.columns, widths, strict=True):
        item.width = length
    for row in table.rows:
        for cell, length in zip(row.cells, widths, strict=True):
            cell.width = length


def _fit_gs501_figure_block(picture, captions, section):
    shape = InlineShape(picture._p.xpath('.//wp:inline')[0])
    if shape.width < shape.height * 1.5:
        return
    line = Twips(GS501_BODY_LINE_TWIPS)
    body_height = section.page_height - section.top_margin - section.bottom_margin
    # Keep room for prose using the whole lines that fit on this page.
    budget = (body_height // line) * line * .40
    width = _section_content_width(section)
    for caption in captions:
        size = caption.style.font.size or Pt(10.5)
        pitch = caption.style.paragraph_format.line_spacing
        if not isinstance(pitch, int):
            pitch = size * 1.3 * (pitch or 1.0)
        for row in caption.text.split('\n'):
            ems = sum(1 if east_asian_width(char) in ('W', 'F') else .6 for char in row)
            budget -= max(1, ceil(ems * size / width)) * pitch
    # A tall image or a very long caption can occupy a page of its own.
    if shape.height * .75 <= budget < shape.height:
        shape.width = round(shape.width * budget / shape.height)
        shape.height = round(budget)


def _school_figure(document, figure, images, plan, en, edits, keep_layout, *, gs501_pagination):
    from .manuscript_docx import _figure

    number = str(figure['number'])
    item = {**figure, 'number': plan['label_map']['figures'].get(number, number)}
    if edits:
        item['title'] = edits.figure_titles.get(figure['id'], figure['title'])
    width = None
    if keep_layout:
        width = _section_content_width(document.sections[-1]).inches
        if gs501_pagination:
            # A full-width figure can push the final two prose lines onto a
            # new page in WPS alone. Leave a small inset on each side.
            width *= .96
    before = len(document.paragraphs)
    _figure(document, item, images, en, content_width_inches=width)
    picture, *captions = document.paragraphs[before:]
    # A fixed body-text line height clips an inline drawing.
    picture.paragraph_format.line_spacing = 1
    for paragraph in captions:
        paragraph.style = STYLE_NAMES['figure_caption']
    if gs501_pagination:
        _fit_gs501_figure_block(picture, captions, document.sections[-1])
    if keep_layout:
        for index, paragraph in enumerate([picture, *captions]):
            paragraph.paragraph_format.keep_together = True
            paragraph.paragraph_format.keep_with_next = index < len(captions)
            if paragraph is picture or paragraph.style.paragraph_format.alignment == WD_ALIGN_PARAGRAPH.CENTER:
                indent = paragraph._p.get_or_add_pPr().get_or_add_ind()
                indent.set(qn('w:firstLine'), '0')
                indent.set(qn('w:firstLineChars'), '0')


def build_school_docx(snapshot,images,plan,*,source_map=None,excluded_chapter_ids=frozenset(),customer_revision=False,
                      school_template=None,draft_paragraphs=None,draft_edits=None,clean_copy=False,gs501_pagination=False):
    from .manuscript_docx import _document,_table,_save_document
    validate_school_export(plan,snapshot)
    if not plan['report']['can_export']:raise StorageError('manuscript_review_blocked','学校导出存在一致性硬错误。',409)
    if clean_copy:
        snapshot = project_school_figures(snapshot)
    planned = bool(snapshot.get('paper_plan'))
    gs501=plan.get('format_profile')==bsu_gs501.PROFILE
    gs501_pagination=gs501 and (clean_copy or gs501_pagination)
    submission_forms='submission_forms_source_sha256' in plan
    if gs501 and excluded_chapter_ids:
        raise StorageError('school_export_input_invalid','GS501 论文须保留已确认的全部章节。',422)
    document=_document(compatible_default_fonts=plan.get('pagination_version')==2)
    language_nodes={}
    mapping=source_map is not None or plan.get('language_mapping_version')==1
    def mark(paragraph,chapter=None,identity=False,generated_field=False,language=None):
        if not mapping:return
        node=getattr(paragraph,'_p',paragraph)
        target_language=language or (chapter['output_language'] if chapter else snapshot['output_language'])
        language_nodes[node]=dict(chapter_id=chapter['id'] if chapter else None,target_language=target_language,protected_identity=identity,scope='reference_metadata' if chapter and chapter['purpose']=='references' else 'narrative')
        if generated_field:language_nodes[node].update(generated_field=True,scope='label')
    def capture(chapter=None):
        if not mapping:return
        for part in document.part.package.parts:
            part_name=str(part.partname)
            if part_name=='/word/document.xml' or re.fullmatch(r'/word/(?:header|footer)\d+\.xml',part_name):
                for node in part.element.iter(qn('w:p')):
                    generated=gs501 and part_name.startswith('/word/header') and any(f.get(qn('w:instr'),'').startswith('STYLEREF ') for f in node.iter(qn('w:fldSimple')))
                    if node not in language_nodes:mark(node,chapter,generated_field=generated)
    # Preserve supplied soft breaks and the source paragraph bookmark, while
    # keeping short lines from stretching under the school's justified body.
    _prop(_prop(document.settings.element,'compat'),'doNotExpandShiftReturn')
    for category in STYLE_NAMES:_style(document,category,plan)
    if gs501:
        for category in GS501_TEXT_STYLES:_style(document,category,plan)
    chinese_body = _gs501_chinese_body_style(document, plan) if gs501_pagination else None
    toc_style_id=document.styles[STYLE_NAMES['toc_heading']].style_id
    sections={s['chapter_id']:s for s in plan['sections']}
    pagination=_SchoolPagination2(document,gs501=gs501) if plan.get('pagination_version')==2 else None
    front=plan.get('front_matter')
    if submission_forms:
        from .bsu_gs501_docx import insert_submission_forms

        forms,protected,english=insert_submission_forms(
            document, school_template, snapshot, plan, fit_pages=gs501_pagination,
        )
        skipped={c['id'] for c in snapshot['sections'] if bsu_gs501.submission_chapter(c,front)}
        for element in forms:
            for paragraph in element.iter(qn('w:p')):
                mark(paragraph,identity=paragraph in protected,generated_field=True,language='en' if paragraph in english else 'zh-CN')
    else:
        skipped=set()
        if pagination:pagination.apply(document.sections[0],sections['__cover__'])
        else:_section_settings(document,document.sections[0],sections['__cover__'])
    if not submission_forms and front is None:
        paragraph=document.add_paragraph(snapshot['thesis_context']['profile']['school'],style='Title')
        mark(paragraph,identity=True)
        document.add_paragraph(snapshot['title'],style='Title')
        if not planned and not customer_revision and not clean_copy:
            document.add_paragraph('School thesis engineering draft; verify synthetic materials and missing details.' if mapping and snapshot['output_language']=='en' else '学校论文工程稿  合成资料及缺失信息须核对')
        fields=plan['options'].get('manual_fields',{});profile=snapshot['thesis_context']['profile']
        for key,label in MANUAL_LABELS.items():
            value=fields.get(key) or profile.get(key) or ''
            paragraph=document.add_paragraph(label+'：'+(value or ('' if clean_copy else '待填写')))
            mark(paragraph,identity=True)
        if not customer_revision and not clean_copy:
            if planned:
                document.add_paragraph('Please review the cover details and required signatures.' if snapshot['output_language']=='en'
                                       else '请核对封面信息及所需签名。')
            else:
                document.add_paragraph('Only determined cover rules are applied; formal cover, identity and signatures require explicit user material.' if mapping and snapshot['output_language']=='en' else '封面仅应用可确定规则；原模板未确定的正式封面、身份和签名须人工补齐。')
    elif not submission_forms:
        document.add_paragraph(snapshot['title'],style='Title')
        _front_fields(document,plan,None,sections['__cover__']['id'],mark=mark,section_settings=pagination.apply if pagination else None,clean_copy=clean_copy)
    if work := snapshot.get('thesis_work_draft'):
        document.add_paragraph().add_run(work_draft_notice(work, snapshot['output_language'])).bold = True
    capture()
    manual={i['chapter_id']:i['text'] for i in plan['options'].get('manual_chapters',[])}
    keywords={i['chapter_id']:i['values'] for i in plan['options'].get('keywords',[])}
    notes=Footnotes(document,snapshot,plan.get('citation_footnotes',False))
    bookmark=0;toc_inserted=False;previous_spec=None;running_headers=False
    for chapter_index,chapter in enumerate(snapshot['sections']):
        if chapter['id'] in excluded_chapter_ids or chapter['id'] in skipped:continue
        role=chapter['purpose'];en=chapter['output_language']=='en'
        chapter_title=draft_edits.chapter_titles.get(chapter['id'],chapter['title']) if draft_edits else chapter['title']
        toc_just_inserted=False
        pending_id = 'school:' + chapter['id'] + ':pending'
        paragraphs = school_prose(chapter) if clean_copy else chapter['paragraphs']
        template_toc = (role == 'manual' and not manual.get(chapter['id'])
                        and re.sub(r'\s+', '', chapter['title']).casefold() in ('目录', 'contents', 'tableofcontents')
                        and (not paragraphs if clean_copy else all(item['id'] == pending_id for item in paragraphs)))
        if template_toc and (toc_inserted or not plan['toc']['enabled']):
            continue
        if plan['toc']['enabled'] and not toc_inserted and (template_toc or
                role not in ('manual','abstract','references','acknowledgements')):
            if gs501 and running_headers:
                toc_style=_running_title_style(document,GS501_TOC_STYLE,'toc_heading')
                toc_style_id=toc_style.style_id
                toc_title='目录' if snapshot['output_language'].startswith('zh') else 'Contents'
                pagination.running_title=(toc_style.name,toc_title,snapshot['output_language'])
            if pagination:pagination.new_section(sections['__toc__'])
            else:
                section=document.add_section(WD_SECTION_START.NEW_PAGE);_section_settings(document,section,sections['__toc__'])
            paragraph=document.add_paragraph();start=OxmlElement('w:bookmarkStart');start.set(qn('w:id'),'500000');start.set(qn('w:name'),'PA_SCHOOL_TOC')
            end=OxmlElement('w:bookmarkEnd');end.set(qn('w:id'),'500000');paragraph._p.append(start);paragraph._p.append(end);toc_inserted=True
            if gs501_pagination:
                _prop(paragraph._p.get_or_add_pPr(),'pStyle').set(qn('w:val'),toc_style_id)
                paragraph.add_run('目录' if snapshot['output_language'].startswith('zh') else 'Contents')
                _prop(paragraph._p.get_or_add_pPr(),'outlineLvl').set(qn('w:val'),'0')
                mark(paragraph,generated_field=True)
            toc_just_inserted=True
            if gs501:capture()
            if template_toc:
                continue
        if role=='abstract' and not en:running_headers=gs501
        if role=='abstract':category='abstract_heading_en' if en else 'abstract_heading_zh'
        elif role=='references':category='references_heading'
        elif role=='acknowledgements':category='acknowledgements_heading'
        elif role=='manual':category='abstract_heading_zh'
        else:category='heading'+str(min(3,chapter['level']))
        title_style=STYLE_NAMES[category]
        starts_running_section=running_headers and (chapter['level']==1 or role in ('abstract','references','acknowledgements'))
        if starts_running_section:
            title_style=_running_title_style(document,'School Running Heading '+str(chapter_index+1),category)
            pagination.running_title=(title_style.name,chapter_title,chapter['output_language'])
        current_spec=sections[chapter['id']]
        chapter_page_break=False
        if pagination:
            if starts_running_section or pagination.active_spec is None or pagination.active_spec['id']!=current_spec['id']:pagination.new_section(current_spec)
            else:chapter_page_break=chapter['level']==1 or chapter_index==0 or toc_just_inserted
        elif chapter['level']==1 or previous_spec is None or current_spec['id']!=previous_spec['id']:
            section=document.add_section(WD_SECTION_START.NEW_PAGE);_section_settings(document,section,current_spec)
        previous_spec=current_spec
        heading=document.add_paragraph(chapter_title,style=title_style)
        if chapter_page_break:heading.paragraph_format.page_break_before=True
        # The GS501 template lists both abstracts, the TOC and all subsequent
        # confirmed chapters, including its manually filled appendix and CV.
        school_toc_heading=gs501_pagination and (role=='abstract' or toc_inserted)
        if school_toc_heading or role in ('references','acknowledgements') or starts_running_section and category.startswith('heading'):
            _prop(heading._p.get_or_add_pPr(),'outlineLvl').set(qn('w:val'),str(min(3,chapter['level'])-1))
        if role=='references':
            entry_style=GS501_TEXT_STYLES['reference_entry'] if gs501 else None
            for reference in snapshot['references']:document.add_paragraph('['+str(reference['number'])+'] '+reference['text'],style=entry_style)
            if not snapshot['references'] and not clean_copy:
                document.add_paragraph('No verified references selected.' if en else '尚未选择已核实参考文献，待补充。')
            if front is not None:
                last=_front_fields(document,plan,chapter['id'],current_spec['id'],mark=lambda p,identity=False:mark(p,chapter,identity),
                    section_settings=pagination.apply if pagination else None,clean_copy=clean_copy)
                previous_spec=plan['front_matter_sections'][last]
            capture(chapter)
            continue
        if role=='abstract':
            title = snapshot['title']
            if en:
                fallback = title if snapshot['output_language'] == 'en' else ('' if clean_copy else '英文题名待填写')
                title = plan['options'].get('english_title') or fallback
            document.add_paragraph(title,style=STYLE_NAMES['title_en' if en else 'title_zh'])
        supplied = manual.get(chapter['id'], '')
        if (role == 'manual' and supplied) or (role == 'acknowledgements' and supplied.strip()):
            paragraphs = [dict(id='manual:'+chapter['id']+':'+str(index), text=line, citations=[], source_ids=[])
                          for index, line in enumerate(supplied.splitlines())]
        elif clean_copy and not paragraphs:
            # An editable body paragraph also retains the source bookmark for a returned Word copy.
            notes.paragraph(dict(id=pending_id,text=''),bookmark+1,plan)
            bookmark+=1
        groups = chapter_groups(snapshot, chapter)
        labels = plan['label_map']['figures']
        figures_by_label = {
            labels.get(str(figure['number']), str(figure['number'])): figure
            for group in groups for figure in group['figures']
        } if clean_copy else {}
        placed_figures = set()
        for item in paragraphs:
            if not clean_copy and planned and role == 'manual' and item['id'] == pending_id:
                item = {**item, 'text': 'To be supplied by the author.' if en else '待作者填写。'}
            bookmark+=1;paragraph=notes.paragraph(item,bookmark,plan,(draft_paragraphs or {}).get(item['id']))
            if gs501 and role=='abstract' and en:paragraph.style=GS501_TEXT_STYLES['abstract_body_en']
            elif chinese_body is not None and not en:paragraph.style=chinese_body
            if figures_by_label:
                for label in FIGURE_REFERENCE.findall(paragraph.text):
                    figure = figures_by_label.pop(label.replace('．', '.'), None)
                    if figure is not None:
                        paragraph.paragraph_format.keep_with_next = True
                        _school_figure(document, figure, images, plan, en, draft_edits, clean_copy,
                                       gs501_pagination=gs501_pagination)
                        placed_figures.add(figure['id'])
        if front is not None:
            last=_front_fields(document,plan,chapter['id'],current_spec['id'],mark=lambda p,identity=False:mark(p,chapter,identity),
                section_settings=pagination.apply if pagination else None,clean_copy=clean_copy)
            previous_spec=plan['front_matter_sections'][last]
        if role=='abstract':
            values=keywords.get(chapter['id'],snapshot.get('keywords',[]) if chapter['output_language']==snapshot['output_language'] else [])
            paragraph=document.add_paragraph(style=STYLE_NAMES['keywords_en' if en else 'keywords_zh'])
            if gs501 and en:
                paragraph.add_run('Key Words').bold=True
                paragraph.add_run(': ')
            else:paragraph.add_run('Keywords: ' if en else '关键词：').bold=True
            if values:
                paragraph.add_run(('; ' if en else '；').join(values))
            elif not clean_copy:
                paragraph.add_run('Pending user input' if en else '待用户提供')
        for group in groups:
            for table in group['tables']:
                item=deepcopy(table)
                label=plan['label_map']['tables'].get(str(table['number']),str(table['number']))
                title=re.sub(r'^(?:Table\s+|表\s*)'+re.escape(str(table['number']))+r'\.?\s*','',item['title'],flags=re.I)
                item['title']=('Table ' if en else '表 ')+label+'  '+title
                before=len(document.paragraphs);_table(document,item)
                document.paragraphs[before].style=STYLE_NAMES['table_caption']
                table = document.tables[-1]
                if gs501_pagination:
                    _fit_gs501_result_table(table, document.sections[-1])
                for row in table.rows:
                    for cell in row.cells:
                        for paragraph in cell.paragraphs:
                            fmt=paragraph.paragraph_format
                            fmt.line_spacing=1;fmt.space_after=Pt(0)
                            if gs501_pagination and not en:
                                # The 10.5 pt Chinese cell text uses a 13.65 pt single line in Word/WPS.
                                fmt.line_spacing=Twips(273)
                                fmt.line_spacing_rule=WD_LINE_SPACING.AT_LEAST
                            _prop(paragraph._p.get_or_add_pPr(),'ind').set(qn('w:firstLineChars'),'0')
                            for run in paragraph.runs:run.font.size=Pt(10.5)
            for figure in group['figures']:
                if figure['id'] not in placed_figures:
                    _school_figure(document, figure, images, plan, en, draft_edits, clean_copy or gs501_pagination,
                                   gs501_pagination=gs501_pagination)
        capture(chapter)
    if plan['toc']['enabled'] and not toc_inserted:
        # All remaining eligible headings are references/acknowledgements.
        raise StorageError('school_export_input_invalid','当前章节没有可放置目录的正文入口。',422)
    if mapping:
        for index,(node,metadata) in enumerate(language_nodes.items()):
            # A bookmark makes an otherwise empty section break occupy a line in Writer.
            # The language map emits entries only for paragraphs that contain text.
            if (clean_copy or gs501_pagination) and not any(token.text for token in node.iter(qn('w:t'))):
                continue
            start=OxmlElement('w:bookmarkStart');start.set(qn('w:id'),str(700000+index));start.set(qn('w:name'),'PA_LANGUAGE_'+str(index))
            end=OxmlElement('w:bookmarkEnd');end.set(qn('w:id'),str(700000+index));node.append(start);node.append(end)
    if submission_forms:
        from .bsu_gs501_docx import preserve_generated_body_style

        preserve_generated_body_style(document, len(forms))
    content=notes.finish(_save_document(document))
    if plan['toc']['enabled']:
        # The school's signed forms own their table headers and page flow.
        content=_add_toc(content,plan,snapshot['output_language'],toc_style_id,
                         first_editable_block=len(forms) if gs501_pagination and submission_forms else 0,
                         live_page_refs=clean_copy or gs501_pagination)
    if source_map is not None:
        from io import BytesIO
        from zipfile import ZipFile
        from lxml import etree
        with ZipFile(BytesIO(content)) as archive:
            by_name={'PA_LANGUAGE_'+str(i):m for i,m in enumerate(language_nodes.values())}
            for name in sorted(archive.namelist()):
                if name not in ('word/document.xml','word/footnotes.xml') and not re.fullmatch(r'word/(?:header|footer)\d+\.xml',name):continue
                root=etree.fromstring(archive.read(name))
                for index,node in enumerate(root.iter(qn('w:p'))):
                    text=''.join(t.text or '' for t in node.iter(qn('w:t')))
                    if not text:continue
                    bookmark=next((b.get(qn('w:name')) for b in node.iter(qn('w:bookmarkStart')) if b.get(qn('w:name')) in by_name),None)
                    if bookmark:metadata=by_name[bookmark]
                    elif name=='word/footnotes.xml':
                        reference=next((c for c in snapshot['sections'] if c['purpose']=='references'),None)
                        metadata=dict(chapter_id=reference['id'] if reference else None,target_language=reference['output_language'] if reference else snapshot['output_language'],protected_identity=False,scope='reference_metadata')
                    else:
                        # The only text introduced after capture is the renderer's
                        # own TOC heading/cache. Never infer chapter ownership by text.
                        style=node.find(qn('w:pPr')+'/'+qn('w:pStyle'))
                        fields=[f.get(qn('w:instr'),'') for f in node.iter(qn('w:fldSimple'))]
                        if not (style is not None and style.get(qn('w:val')) in TOC_STYLE_IDS or any('TOC' in f for f in fields)):raise ValueError('Unmapped school export text')
                        metadata=dict(chapter_id=None,target_language=snapshot['output_language'],protected_identity=False,generated_field=True,scope='label')
                    source_map.append(dict(location=name+':paragraph:'+str(index),text=text,**metadata,**({'source_bookmark':bookmark} if bookmark else {})))
    return content


def _toc_language_text(paragraph, link):
    """Leave field-generated page numbers out of language review."""
    target = link.get(qn('w:anchor'))
    runs = list(link)
    page_text = set()
    for i in range(len(runs)-4):
        begin, command, separator, result, end = runs[i:i+5]
        code = command.find(qn('w:instrText'))
        if code is None or (code.text or '').split()[:2] != ['PAGEREF', target]:
            continue
        if all(run.find(f'w:fldChar[@w:fldCharType="{kind}"]', NS) is not None
               for run, kind in ((begin, 'begin'), (separator, 'separate'), (end, 'end'))):
            page_text.update(result.iter(qn('w:t')))
    return ''.join(token.text or '' for token in paragraph.iter(qn('w:t')) if token not in page_text)


def final_school_source_map(pending,content,source_map,language):
    """Rebase exact paragraph ownership after field-cache insertion by anchors.

    TOC labels belong to the explicitly linked heading. Untouched auxiliary
    parts retain their exact XML positions; ordinary text is never guessed.
    """
    from io import BytesIO
    from zipfile import ZipFile
    from lxml import etree
    import json
    by_mark={r['source_bookmark']:r for r in source_map if r.get('source_bookmark')}
    by_location={r['location']:r for r in source_map}
    result=[]
    with ZipFile(BytesIO(pending)) as before,ZipFile(BytesIO(content)) as after:
        targets={}
        if 'customXml/paperassist-layout.xml' in after.namelist():
            manifest=json.loads(etree.fromstring(after.read('customXml/paperassist-layout.xml')).text)
            root=etree.fromstring(after.read('word/document.xml'))
            for target in manifest['toc_targets']:
                nodes=root.xpath('//w:bookmarkStart[@w:name=$name]',namespaces={'w':qn('w:p').split('}')[0][1:]},name=target['bookmark'])
                if len(nodes)!=1:raise ValueError('School TOC target is not unique')
                paragraph=nodes[0]
                while paragraph is not None and paragraph.tag!=qn('w:p'):paragraph=paragraph.getparent()
                marks=[b.get(qn('w:name')) for b in paragraph.iter(qn('w:bookmarkStart')) if b.get(qn('w:name')) in by_mark] if paragraph is not None else []
                if len(marks)!=1:raise ValueError('School TOC target has no exact source chapter')
                targets[target['bookmark']]=by_mark[marks[0]]
        for name in sorted(after.namelist()):
            if name not in ('word/document.xml','word/footnotes.xml') and not re.fullmatch(r'word/(?:header|footer)\d+\.xml',name):continue
            raw=after.read(name);root=etree.fromstring(raw)
            for index,node in enumerate(root.iter(qn('w:p'))):
                text=''.join(t.text or '' for t in node.iter(qn('w:t')))
                if not text:continue
                location=name+':paragraph:'+str(index)
                marks=[b.get(qn('w:name')) for b in node.iter(qn('w:bookmarkStart')) if b.get(qn('w:name')) in by_mark]
                links=[h for h in node.iter(qn('w:hyperlink')) if h.get(qn('w:anchor')) in targets]
                if len(marks)==1:metadata=by_mark[marks[0]]
                elif not marks and len(links)==1:
                    link=links[0];target=link.get(qn('w:anchor'))
                    metadata=dict(targets[target],protected_identity=False,generated_field=True,scope='label',toc_target=target)
                    metadata.pop('source_bookmark',None)
                    text=_toc_language_text(node, link)
                elif name!='word/document.xml' and name in before.namelist() and raw==before.read(name) and location in by_location:metadata=by_location[location]
                else:
                    style=node.find(qn('w:pPr')+'/'+qn('w:pStyle'))
                    if marks or links or style is None or style.get(qn('w:val')) not in TOC_STYLE_IDS:raise ValueError('Final school export text is not mapped')
                    metadata=dict(chapter_id=None,target_language=language,protected_identity=False,generated_field=True,scope='label')
                result.append(dict({k:v for k,v in metadata.items() if k not in ('location','text')},location=location,text=text))
    return result


def complete_school_fields(content,plan):
    if not plan['toc']['enabled']:return content,dict(status='not_requested')
    from .pdf_renderer import update_layout_fields,renderer_identity
    from .document_layout import merge_field_cache
    cache=update_layout_fields(content)
    result=merge_field_cache(content,cache)
    return result,dict(status='updated',software='LibreOffice',renderer_identity=renderer_identity(),toc_entries=len(cache['toc_lines']),field_count=len(cache['fields']),source_sha256=sha256(content).hexdigest(),page_count=None,word_verified=False)


def _gs501_protected_field(field,source):
    """Unchanged GS501 protected-identity rule for the language map."""
    label=re.sub(r'\s+','',source.get('suggested_label') or field['label'])
    return (field['kind'] in ('identity','signature') or label in ('学号','论文作者','指导教师','导师姓名','作者姓名')
            or field['section_id'] in ('section-3','section-4')
            or field['section_id']=='section-2' and label.startswith(('答辩委员会',*bsu_gs501.COMMITTEE_ROLES)))


def _front_fields(document,plan,chapter_id,section_id,mark=None,section_settings=None,clean_copy=False):
    """Apply only the confirmed paragraph source's finite passive attributes."""
    for field in plan['front_matter']['fields']:
        if field['chapter_id']!=chapter_id:continue
        if field['section_id']!=section_id:
            section=document.add_section(WD_SECTION_START.NEW_PAGE)
            if section_settings:section_settings(section,plan['front_matter_sections'][field['section_id']])
            else:_section_settings(document,section,plan['front_matter_sections'][field['section_id']])
            section_id=field['section_id']
        value=plan['options'].get('field_values',{}).get(field['id'],'').strip()
        source=plan['front_matter_sources'][field['source_id']]
        gs501=plan.get('format_profile')==bsu_gs501.PROFILE
        paragraph=document.add_paragraph(field['label']+'：'+(value or ('' if clean_copy else '待填写')))
        if mark:mark(paragraph,identity=gs501 and _gs501_protected_field(field,source) or field['kind'] in ('identity','signature','date'))
        spec=plan['front_matter_sources'][field['style_source_id']]['style'] if field['style_source_id'] else {}
        ppr=paragraph._p.get_or_add_pPr()
        if 'alignment' in spec:_prop(ppr,'jc').set(qn('w:val'),spec['alignment'])
        for key,attribute in [('space_before','before'),('space_after','after'),('line_spacing','line'),('line_rule','lineRule')]:
            if key in spec:_prop(ppr,'spacing').set(qn('w:'+attribute),str(spec[key]))
        for run in paragraph.runs:
            if 'font_size_pt' in spec:run.font.size=Pt(spec['font_size_pt'])
            fonts=run._r.get_or_add_rPr().get_or_add_rFonts()
            for key,attr in [('font_east_asia','eastAsia'),('font_latin','ascii'),('font_latin','hAnsi')]:
                if key in spec:fonts.set(qn('w:'+attr),spec[key])
    return section_id
