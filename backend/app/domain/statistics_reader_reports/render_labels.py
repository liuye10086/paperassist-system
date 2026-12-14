"""Statistics-only Word and workbook presentation, also used by the offline rebuild."""
from io import BytesIO
import re


def labels():
    from .tables import LABELS, METHODS, SECTIONS
    return {**METHODS, **LABELS, **SECTIONS}


def _direct_runs(finding):
    """Use only direct, already-verified bindings. The nested context has its own presentation."""
    runs = {}
    for source in (finding or {}).get('sources', []):
        if source.get('source_kind') != 'analysis_run':
            return {}
        content = source.get('content', {})
        result = content.get('result', {})
        key = (source['source_id'], source['sha256'])
        if result.get('id') != key[0] or content.get('result_sha256') != key[1]:
            return {}
        runs.setdefault(key, (len(runs) + 1, result))
    return runs


def _run_location(result, path, en, label):
    """Walk the matching frozen array. Check counts and descriptive rows need not share an order."""
    current = result
    parts = []
    for part in path.split('.'):
        field, _, indexes = part.partition('[')
        current = current.get(field) if isinstance(current, dict) else None
        if field == 'statistics' and parts and path.startswith('groups['):
            continue
        if not indexes or field != 'groups':
            parts.append(label(field, en))
        if indexes:
            for raw in indexes.removesuffix(']').split(']['):
                if not raw.isdecimal() or not isinstance(current, list) or int(raw) >= len(current):
                    return None
                current = current[int(raw)]
                name = None
                if isinstance(current, dict):
                    name = next((current[k] for k in ('label', 'name', 'term', 'group')
                                 if isinstance(current.get(k), str) and current[k].strip()), None)
                if field == 'groups':
                    value = name or str(int(raw) + 1)
                    parts.append(f'Group {value}' if en else f'{value} 组')
                else:
                    parts.append(name or (f'Item {int(raw)+1}' if en else f'第 {int(raw)+1} 项'))
    return ' / '.join(parts)


def _local_declaration(result, en, mapping):
    """These are local user statements, separate from the model input and its saved prose."""
    request = (result.get('analysis_context') or {}).get('plan', {}).get('research_request') or {}
    items = [mapping[field][en] + ' ' + request[field] for field in ('question', 'study_design', 'observation_unit')
             if isinstance(request.get(field), str) and request[field].strip()]
    relation = {'independent': ('独立观测', 'independent observations'),
                'paired': ('配对观测', 'paired observations'),
                'repeated': ('重复观测', 'repeated observations')}.get(request.get('observation_structure'))
    if relation:
        items.append(mapping['observation_structure'][en] + ' ' + relation[en])
    return ' · '.join(items)


def _direct_snapshot(snapshot, runs, mapping, *, workbook=False):
    """Project the reader views. Raw results, model prose, methods and audit tables stay in the archive."""
    finding = snapshot['finding']['content']
    en = snapshot['language'] == 'en'
    declarations, sources, titles = {}, [], {}
    for source in finding['sources']:
        key = (source['source_id'], source['sha256'])
        index, result = runs[key]
        selection = result['selection']
        name = selection.get('method') or selection.get('task_type')
        if name == 'descriptive_boxplot':
            name = 'descriptive_statistics'
        title = [f'Analysis {index}' if en else f'分析 {index}', mapping.get(name, ('统计分析', 'Statistical analysis'))[en]]
        version = (result.get('source') or {}).get('dataset_version')
        revision = result.get('setup_revision')
        if type(version) is int:
            title.append(f'data version {version}' if en else f'数据版本 {version}')
        if type(revision) is int:
            title.append(f'setup revision {revision}' if en else f'配置修订 {revision}')
        titles[key] = (', ' if en else '，').join(title)
        sources.append(dict(source, title=titles[key]))
        if (source.get('locator') or {}).get('kind') == 'object':
            note = _local_declaration(result, en, mapping)
            if note:
                declarations[key] = (title[0] + ' · ' if len(runs) > 1 else '') + note

    methods = []
    for method in finding['methods']:
        source = method.get('source') or {}
        key = (source.get('source_id'), source.get('sha256'))
        if (source.get('source_kind') != 'analysis_run' or key not in runs
                or method['id'] != 'statistics-method-' + key[0]):
            methods.append(method)
        elif workbook:
            selection = runs[key][1]['selection']
            description = ('Saved estimates are reproduced without refitting.' if en else '直接使用已保存的统计量，导出时未重算。')
            policy = mapping.get(selection.get('missing_policy'))
            if policy:
                description += ' ' + policy[en] + ('.' if en else '。')
            methods.append(dict(method, title=titles[key], description=description, parameters={}))

    projected = dict(finding, sources=sources, methods=methods)
    limits, notices = [], []
    for text in finding.get('limitations', []):
        if text == '统计来源为已保存结果的投影，报告不会重新计算原检验；个体独立性由研究设计确认。':
            if workbook:
                limits.append('Record counts do not verify the independence of observations.'
                              if en else '仅凭记录数无法验证观测是否独立。')
        elif text == '多重比较仅保留原结果的预设检验族与校正记录；缺少联合校正依据时状态未知，不补称已控制。':
            if any(r['selection'].get('task_type') != 'descriptive_boxplot' for _, r in runs.values()):
                limits.append('Adjustment for multiple comparisons is established only for the recorded test families and corrections.'
                              if en else '只有原结果中记录了检验范围和校正方法时，才能确认相应的多重比较校正。')
        else:
            limits.append(text)
    for text in finding.get('warnings', []):
        if text == '事实目录最多1000项；完整结果、曲线、逐行审计及配置通过完整表和复现材料导出。':
            if workbook:
                notices.append('The Facts sheet lists up to 1,000 selected facts. Use the full tables for all values.'
                               if en else 'Facts 表最多列出 1,000 项所选事实。所有数值以完整结果表为准。')
        else:
            notices.append(text)
    projected.update(limitations=limits, warnings=notices)
    if workbook:
        projected['facts'] = [dict(fact, display_value=_boolean(fact['raw_value'], en))
                              if type(fact['raw_value']) is bool else fact for fact in finding['facts']]
    return dict(snapshot, finding=dict(snapshot['finding'], content=projected)), list(declarations.values())


def _boolean(value, en):
    return (('否', 'No'), ('是', 'Yes'))[value][en]


def _direct_notes(doc, finding, en, declarations):
    """Add separate local notes and remove only generated empty section pairs."""
    paragraphs = doc.paragraphs
    empty = set()
    if not any(c['review_decision'] == 'adopt' for c in finding['claims']):
        empty.add('Adopted research findings' if en else '已采纳的研究发现')
    if not finding['conflicts'] and all(c['review_decision'] == 'adopt' for c in finding['claims']):
        empty.add('Conflicts and pending review' if en else '冲突与待复核内容')
    for heading, next_paragraph in zip(paragraphs, paragraphs[1:]):
        if heading.style.name != 'Heading 1':
            continue
        if heading.text in empty:
            for item in (heading, next_paragraph):
                item._element.getparent().remove(item._element)
        elif declarations and heading.text == ('Study design and data' if en else '研究设计与数据范围'):
            note = next_paragraph.insert_paragraph_before()
            note.add_run('User declaration at analysis (local supplement)' if en else '分析时的用户声明（本地补充）').bold = True
            note.add_run('\n' + '\n'.join(declarations))
        elif declarations and heading.text == ('Limitations' if en else '局限性'):
            note = next_paragraph.insert_paragraph_before()
            note.add_run('Scope of verification. ' if en else '核验范围　').bold = True
            note.add_run('The design declarations above were not independently verified. A record count does not establish '
                         'how many individuals were observed. Missing information in the original interpretation refers to the material it received.'
                         if en else '上方用户声明未经独立验证。记录数无法证明独立个体数。原解读所说的信息缺失仅指生成解读时收到的材料。')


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
                                        and item.get('description') and item['description'].strip() in shown)]
    return dict(snapshot, finding=dict(snapshot['finding'], content=projected))


def _statistics_word(raw, snapshot, facts, *, declarations=None):
    from docx import Document
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml import OxmlElement
    from docx.shared import Mm, Pt
    from docx.text.paragraph import Paragraph

    doc = Document(BytesIO(raw))
    en = snapshot['language'] == 'en'
    if declarations is not None:
        _direct_notes(doc, snapshot['finding']['content'], en, declarations)
    heading = doc.styles['Heading 1']
    heading.font.size = Pt(13)
    heading.paragraph_format.space_before = Pt(8)
    heading.paragraph_format.space_after = Pt(4)
    # Only the four-column source table is present in a statistics report.
    table = doc.tables[0]
    lead = Paragraph(table._tbl.getprevious(), doc)
    if declarations is not None:
        lead.text = ('Selected values are reported without recalculation. NA indicates missing data. '
                     'Full settings are retained in the reproducibility package.' if en else
                     '以下为所选原值，导出时未重算。缺失值显示 NA。完整设置保留在复现包中。')
    lead.paragraph_format.keep_with_next = True
    widths = (65, 48, 32, 25)
    for column, width in zip(table.columns, widths, strict=True):
        column.width = Mm(width)
    for index, row in enumerate(table.rows):
        cells = row.cells
        if index:
            fact = facts[index - 1]
            path = (fact.get('locator') or {}).get('field_path')
            if type(fact.get('raw_value')) is bool:
                cells[1].text = _boolean(fact['raw_value'], en)
            if not fact.get('unit') and fact.get('observation_level', 'unknown') == 'unknown':
                if (path in ('statistics.auc', 'statistics.p_value.value')
                        or path == 'statistics.coefficient' and fact.get('comparison') in ('pearson', 'spearman')):
                    cells[2].text = 'Dimensionless' if en else '无量纲'
                elif path == 'check.ready':
                    cells[2].text = 'Status' if en else '状态'
                elif re.fullmatch(r'check\.groups\[\d+\]\.count|groups\[\d+\]\.statistics\.n', path or ''):
                    cells[2].text = 'Records' if en else '记录'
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
    if doc.inline_shapes:
        in_figures = False
        for paragraph in paragraphs:
            if paragraph.style.name == 'Heading 1':
                in_figures = paragraph.text == ('Figures and captions' if en else '图件与图注')
                continue
            if not in_figures:
                continue
            # Single spacing around inline images avoids making the line box
            # taller than the image. Keep the original dimensions and pixels.
            fmt = paragraph.paragraph_format
            fmt.line_spacing = 1.0
            fmt.space_after = Pt(2)
            if paragraph._p.xpath('.//w:drawing'):
                paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
            else:
                for run in paragraph.runs:
                    run.font.size = Pt(9)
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
        if value == 'value':
            return 'Value' if en else '数值'
        return mapping[value][int(en)] if value in mapping else original(value,en,observation_level)
    document_module.location_label=location_label
    original_index=document_module.reader_fact_index
    def reader_fact_index(finding,en,observation_levels=None):
        facts,titles,locations=original_index(finding,en,observation_levels)
        locations=dict(locations)
        runs = _direct_runs(finding)
        for identifier,fact in facts.items():
            # The base index accepts a title only when kind/id/SHA match and
            # the matched frozen sources agree. Missing/ambiguous matches keep
            # its neutral label; row order, values and figures are not evidence.
            if fact.get('source_kind')!='analysis_run' or not re.fullmatch(r'[a-f0-9]{64}',fact.get('source_sha256') or ''):
                continue
            direct = runs.get((fact.get('source_id'), fact['source_sha256']))
            path = (fact.get('locator') or {}).get('field_path')
            if direct and path:
                index, result = direct
                location = _run_location(result, path, en, location_label)
                if location:
                    prefix = (f'Analysis {index} / ' if en else f'分析 {index} / ') if len(runs) > 1 else ''
                    locations[identifier] = prefix + location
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
        runs = _direct_runs(finding)
        if runs and snapshot.get('reader_report') and not snapshot.get('basic_analysis') and not cluster_summaries:
            projected, declarations = _direct_snapshot(snapshot, runs, mapping)
            raw = original_build(projected, figures)
            return _statistics_word(raw, projected, list(document_module.reader_facts(finding)), declarations=declarations)
        if (not (snapshot.get('reader_report') or {}).get('source_linked_tables')
                or len(sources) != 1 or sources[0].get('source_kind') != 'statistics_report_context'
                or snapshot.get('basic_analysis') or cluster_summaries):
            return original_build(snapshot, figures, cluster_summaries=cluster_summaries)
        projected = _document_snapshot(snapshot)
        raw = original_build(projected, figures)
        return _statistics_word(raw, projected, list(document_module.reader_facts(finding)))
    document_module.build_report = build_report
    # Only the direct statistics route uses the same fact locations in both
    # documents. Preserve the index used by historical native reports.
    original_workbook = workbook_module.build_workbook
    original_workbook_index = workbook_module.reader_fact_index
    def workbook_index(finding, en, observation_levels=None):
        index = reader_fact_index if _direct_runs(finding) else original_workbook_index
        return index(finding, en, observation_levels)
    def build_workbook(snapshot, tables):
        runs = _direct_runs(snapshot['finding']['content'])
        if runs and snapshot.get('reader_report') and not snapshot.get('basic_analysis'):
            snapshot, _ = _direct_snapshot(snapshot, runs, mapping, workbook=True)
        return original_workbook(snapshot, tables)
    workbook_module.reader_fact_index = workbook_index
    workbook_module.build_workbook = build_workbook
    # Reuse the existing width-based wrapping/row-height calculation only here.
    workbook_module.WRAPPED_SHEETS=(*workbook_module.WRAPPED_SHEETS,'Facts')
