"""The research-finding route uses the same frozen run without reinterpreting the model."""
from copy import deepcopy
from io import BytesIO
import json

import pytest
from docx import Document

from app.domain.bioinformatics.contracts import digest
from app.domain.research_results.contracts import FrozenResearchSource
from app.domain.research_results.statistics_projection import project_statistics_facts
from tests.domain.test_research_reports import sample
from tests.helpers.research_report import sample_reader_record


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None  # No database or external calls. The renderer only reads this synthetic snapshot.


@pytest.fixture
def word(monkeypatch):
    from app.adapters import research_report_docx as document, research_results_xlsx as workbook
    from app.domain.statistics_reader_reports import render_labels

    for module, name in ((document, 'location_label'), (document, 'reader_fact_index'),
                         (document, 'build_report'), (workbook, 'WRAPPED_SHEETS'),
                         (workbook, 'reader_fact_index'), (workbook, 'build_workbook')):
        monkeypatch.setattr(module, name, getattr(module, name))
    render_labels.install(document, render_labels.labels(), workbook)
    return lambda snapshot: Document(BytesIO(document.build_report(snapshot, [])))


def grouped(language='zh-CN', *, declared=True):
    report = sample() | dict(language=language, tables=[])
    declaration = dict(question='Compare Outcome across groups?', observation_unit='One synthetic record',
                       study_design='Synthetic survey', observation_structure='independent',
                       relationship_description='NOT_FOR_READING', output_requirements='ONLY_LOCAL_NOTES',
                       population='PRIVATE_COHORT', output_language=language)
    result = dict(id='run', setup_revision=1, numeric_name='Outcome', group_name='Group',
                  source=dict(dataset_version=2, transform_version='excel_prepare_v2'),
                  selection=dict(task_type='descriptive_boxplot', numeric_column='A', group_column='B',
                                 missing_policy='exclude_selected_missing', unit=''),
                  check=dict(ready=True, row_count=36, valid_count=36, excluded_count=0,
                             groups=[dict(label='B', count=18), dict(label='A', count=18)]),
                  overall=dict(n=36, mean=16.02777777777778),
                  groups=[dict(label='A', statistics=dict(n=18, mean=15.222222222222221)),
                          dict(label='B', statistics=dict(n=18, mean=16.833333333333332))],
                  analysis_context=dict(plan=dict(research_request=declaration)) if declared else {})
    source = FrozenResearchSource(source_kind='analysis_run', source_id='run', project_id='project',
                                  sha256=digest(result), title='PRIVATE_FILE.xlsx / descriptive_statistics',
                                  provenance='system_computed', content=dict(result=result, result_sha256=digest(result),
                                  execution_verification='verified', output_language=language))
    catalog = project_statistics_facts(source).model_dump(mode='json')
    report['finding']['content'].update(sources=[catalog.pop('source')], **catalog)
    report['reader_report'] = sample_reader_record(report)
    report['reader_report']['narrative']['limitations'] = 'Keep this model sentence verbatim, including check / groups[0].'
    return report


def test_selects_statistics_renderer_only_for_pure_frozen_run_findings():
    from app.domain.research_results.reports import report_renderer_identity
    from app.domain.statistics_reader_reports.render import renderer_identity
    from app.adapters.research_report_render import renderer_identity as base

    snapshot = grouped()
    assert report_renderer_identity(snapshot) == renderer_identity()
    snapshot['finding']['content']['sources'].extend(sample()['finding']['content']['sources'])
    assert report_renderer_identity(snapshot) == base()
    assert report_renderer_identity(sample()) == base()


@pytest.mark.parametrize('language', ['zh-CN', 'en'])
def test_selected_group_names_use_their_own_array_and_precise_source_values(word, language):
    report = grouped(language)
    before = deepcopy(report)
    doc = word(report)
    rows = [[cell.text for cell in row.cells] for row in doc.tables[0].rows[1:]]
    count, mean, ready = ('计数', '均值', '可用于分析') if language == 'zh-CN' else ('Count', 'Mean', 'Ready for analysis')
    assert len(rows) == len(report['finding']['content']['facts'])
    assert [row[0] for row in rows if row[0].endswith(count) and row[1]=='18'][0].find('B') >= 0
    for group, value in [('A', '15.222222222222221'), ('B', '16.833333333333332')]:
        index, = [i for i, row in enumerate(rows) if row[1] == value]
        assert group in rows[index][0] and mean in rows[index][0]
        cell = doc.tables[0].rows[index+1].cells[1]
        assert cell.width.mm >= 43 and cell._tc.xpath('./w:tcPr/w:noWrap')
    assert all(row[2] == ('记录' if language == 'zh-CN' else 'Records') for row in rows if row[1] == '18')
    assert [row[1] for row in rows if ready in row[0]] == ['是' if language == 'zh-CN' else 'Yes']
    assert not any(token in str(rows) for token in ['check /', 'groups[', 'True', 'statistics /'])
    assert report == before


@pytest.mark.parametrize('language', ['zh-CN', 'en'])
def test_original_model_is_preserved_with_a_separate_local_declaration_and_no_extra_model_inputs(word, language):
    from app.domain.reader_reports.content import make_material
    report = grouped(language)
    before = deepcopy(report)
    doc = word(report)
    paragraphs = [paragraph.text for paragraph in doc.paragraphs]
    text = '\n'.join(paragraphs)
    assert all(p in paragraphs for p in report['reader_report']['narrative'].values())
    declaration = ['Compare Outcome across groups?', 'Synthetic survey', 'One synthetic record']
    assert all(value in text for value in declaration)
    assert ('用户声明' if language == 'zh-CN' else 'User declaration') in text
    assert ('独立观测' if language == 'zh-CN' else 'independent observations') in text
    assert ('未经独立验证' if language == 'zh-CN' else 'not independently verified') in text
    assert ('数据版本 2' if language == 'zh-CN' else 'data version 2') in text
    assert ('配置修订 1' if language == 'zh-CN' else 'setup revision 1') in text
    assert ('描述统计' if language == 'zh-CN' else 'Descriptive statistics') in text
    assert ('补充核对事项' if language == 'zh-CN' else 'Additional review notes') not in text
    intro = doc.tables[0]._tbl.getprevious()
    from docx.text.paragraph import Paragraph
    lead = Paragraph(intro, doc).text
    assert ('未重算' if language == 'zh-CN' else 'without recalculation') in lead
    assert ('复现包' if language == 'zh-CN' else 'reproducibility package') in lead
    private = ['PRIVATE_COHORT', 'ONLY_LOCAL_NOTES', 'NOT_FOR_READING', 'PRIVATE_FILE.xlsx']
    assert all(value not in text for value in [*private, 'descriptive_statistics', 'excel_prepare_v2',
                                                'exclude_selected_missing', 'Saved statistics', 'analysis plan /',
                                                '已采纳的研究发现', 'Adopted research findings'])
    outbound = json.dumps(make_material(report, []), ensure_ascii=False)
    assert all(value not in outbound for value in [*declaration, *private])
    assert report == before


def test_absent_declaration_cannot_be_inferred_and_review_items_and_claims_survive(word):
    report = grouped(declared=False)
    finding = report['finding']['content']
    finding.update(warnings=['Keep this custom warning.'], gaps=['Review this gap.'],
                   claims=[dict(review_decision='adopt', statement='My recorded claim.', strength='exploratory',
                               origin='system_computed', limitations=['My recorded limitation.']),
                           dict(review_decision='pending', statement='My pending claim.')])
    text = '\n'.join(p.text for p in word(report).paragraphs)
    assert all(token in text for token in ('Keep this custom warning.', 'Review this gap.', 'My recorded claim.',
                                          'My recorded limitation.', 'My pending claim.'))
    assert '独立观测' not in text and '用户声明' not in text


def test_research_workbook_and_word_match_all_fact_locations_and_exact_display_values(word):
    from app.adapters import research_results_xlsx as workbook
    from openpyxl import load_workbook
    report = grouped()
    doc = word(report)
    raw, _ = workbook.build_workbook(report, [])
    book = load_workbook(BytesIO(raw), read_only=True)
    try:
        for row, saved in zip(doc.tables[0].rows[1:], list(book['Facts'].values)[1:], strict=True):
            assert saved[6] == row.cells[0].text
            assert saved[1] == row.cells[1].text
            assert 'PRIVATE_FILE' not in saved[5]
            if type(saved[0]) is bool:
                assert saved[1] == ('是' if saved[0] else '否')
            else:
                assert saved[0] == pytest.approx(float(saved[1]), rel=1e-15)
        methods = list(book['Methods'].values)
        assert len(methods) > 1 and '描述统计' in str(methods)
        assert 'excel_prepare_v2' not in str(methods)
        assert 'PRIVATE_FILE' not in str(list(book['Sources'].values))
    finally:
        book.close()
