"""Statistics-only Word and workbook presentation, also used by the offline rebuild."""
from io import BytesIO
import re


def labels():
    from .tables import LABELS, SECTIONS
    return {**LABELS, **SECTIONS}


def _document_snapshot(snapshot):
    """Use the version labels for Word only. Preserve the frozen metadata used for audit."""
    content = snapshot['finding']['content']
    record = snapshot['reader_report']
    projected = dict(content)
    source, = content['sources']
    labels = source.get('content', {}).get('statistics_source_labels')
    if labels:
        projected['sources'] = [dict(source, title='\n'.join(labels))]
    if record.get('origin') in ('saved_explanation_reuse', 'statistics_summary'):
        shown = record['narrative']['methods_summary']
        projected['methods'] = [item for item in content['methods']
                                if not (item.get('source', {}).get('source_kind') == 'analysis_run'
                                        and item.get('description') and item['description'] in shown)]
    return dict(snapshot, finding=dict(snapshot['finding'], content=projected))


def _statistics_word(raw, snapshot, facts):
    from docx import Document
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml import OxmlElement
    from docx.shared import Mm, Pt
    from docx.text.paragraph import Paragraph

    doc = Document(BytesIO(raw))
    en = snapshot['language'] == 'en'
    heading = doc.styles['Heading 1']
    heading.font.size = Pt(13)
    heading.paragraph_format.space_before = Pt(8)
    heading.paragraph_format.space_after = Pt(4)
    # Only the four-column source table is present in a statistics report.
    table = doc.tables[0]
    Paragraph(table._tbl.getprevious(), doc).paragraph_format.keep_with_next = True
    widths = (65, 48, 32, 25)
    for column, width in zip(table.columns, widths, strict=True):
        column.width = Mm(width)
    for index, row in enumerate(table.rows):
        cells = row.cells
        if index:
            fact = facts[index - 1]
            path = (fact.get('locator') or {}).get('field_path')
            if not fact.get('unit') and fact.get('observation_level', 'unknown') == 'unknown':
                if path == 'statistics.auc':
                    cells[2].text = 'Dimensionless' if en else '无量纲'
                elif path in ('check.row_count', 'check.excluded_count', 'statistics.positive_n', 'statistics.negative_n'):
                    cells[2].text = 'Records' if en else '记录'
                elif path in ('check.valid_count', 'statistics.n', 'overall.n'):
                    if fact.get('comparison') in ('paired_t', 'wilcoxon'):
                        cells[2].text = 'Pairs' if en else '配对'
                    else:
                        cells[2].text = 'Records' if en else '记录'
            if type(fact.get('raw_value')) in (int, float):
                cells[1]._tc.get_or_add_tcPr().append(OxmlElement('w:noWrap'))
        for j, (cell, width) in enumerate(zip(cells, widths, strict=True)):
            cell.width = Mm(width)
            paragraph = cell.paragraphs[0]
            paragraph.paragraph_format.space_before = Pt(2)
            paragraph.paragraph_format.space_after = Pt(2)
            if j == 1:
                paragraph.alignment = WD_ALIGN_PARAGRAPH.RIGHT
            if not index or len(facts) <= 8 and index < len(facts):
                paragraph.paragraph_format.keep_with_next = True
            for run in paragraph.runs:
                run.bold = not index
                run.font.size = Pt(9)

    # The shared template always appends its own generic matrix footer for this
    # source type. Only these exact generated paragraphs are eligible for removal.
    paragraphs = doc.paragraphs
    footer = ('The selected result tables are provided in full. Original matrices and reproduction material are kept separately.'
              if en else '选定的结果表完整保留，原始矩阵和复现资料另行保存。')
    title = 'Result tables and reproduction material' if en else '结果表与复现资料'
    if paragraphs[-1].text == footer:
        last = paragraphs.pop()._element
        last.getparent().remove(last)
        if paragraphs[-1].style.name == 'Heading 1' and paragraphs[-1].text == title:
            last = paragraphs[-1]._element
            last.getparent().remove(last)
        else:
            # Retain genuine gaps, limitations and warnings without a dangling keep-next.
            paragraphs[-1].paragraph_format.keep_with_next = False
            for paragraph in reversed(paragraphs):
                if paragraph.style.name == 'Heading 1':
                    if paragraph.text == title:
                        paragraph.text = 'Additional review notes' if en else '补充核对事项'
                    break
    output = BytesIO()
    doc.save(output)
    return output.getvalue()


def install(document_module, mapping, workbook_module):
    """Install only inside the dedicated renderer/rebuild process."""
    original=document_module.location_label
    def location_label(value,en,observation_level=None):
        return mapping[value][int(en)] if value in mapping else original(value,en,observation_level)
    document_module.location_label=location_label
    original_index=document_module.reader_fact_index
    def reader_fact_index(finding,en,observation_levels=None):
        facts,titles,locations=original_index(finding,en,observation_levels)
        locations=dict(locations)
        for identifier,fact in facts.items():
            # The base index accepts a title only when kind/id/SHA match and
            # the matched frozen sources agree. Missing/ambiguous matches keep
            # its neutral label; row order, values and figures are not evidence.
            if fact.get('source_kind')!='analysis_run' or not re.fullmatch(r'[a-f0-9]{64}',fact.get('source_sha256') or ''):
                continue
            title=titles[identifier]
            number=re.fullmatch(r'(?:Run|Analysis) ([1-9][0-9]*) · .+' if en else r'分析 ([1-9][0-9]*) · .+',title)
            if number:
                locations[identifier]=('Analysis ' if en else '分析 ')+number[1]+' / '+locations[identifier]
        return facts,titles,locations
    document_module.reader_fact_index=reader_fact_index
    original_build = document_module.build_report
    def build_report(snapshot, figures, *, cluster_summaries=()):
        finding = snapshot['finding']['content']
        sources = finding.get('sources', [])
        if (not (snapshot.get('reader_report') or {}).get('source_linked_tables')
                or len(sources) != 1 or sources[0].get('source_kind') != 'statistics_report_context'
                or snapshot.get('basic_analysis') or cluster_summaries):
            return original_build(snapshot, figures, cluster_summaries=cluster_summaries)
        projected = _document_snapshot(snapshot)
        raw = original_build(projected, figures)
        return _statistics_word(raw, projected, list(document_module.reader_facts(finding)))
    document_module.build_report = build_report
    # XLSX has its own Source column and retains the original index alias.
    # Reuse the existing width-based wrapping/row-height calculation only here.
    workbook_module.WRAPPED_SHEETS=(*workbook_module.WRAPPED_SHEETS,'Facts')
