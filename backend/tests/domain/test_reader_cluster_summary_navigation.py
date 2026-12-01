"""Check the opening navigation against the cluster tables actually written to Word."""
from io import BytesIO

from docx import Document
import pytest

from app.adapters.research_report_docx import build_report
from tests.domain.test_research_reports import sample
from tests.helpers.research_report import sample_reader_record


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


@pytest.mark.parametrize(('language', 'heading', 'abstract', 'table_label'), [
    ('zh-CN', '已保存的分群规模', '摘要', '所选结果表'),
    ('en', 'Saved cluster sizes', 'Abstract', 'Selected result table'),
])
@pytest.mark.parametrize('rows', [None, [], [('0', '57'), ('1', '31')]],
                         ids=['descriptor-only', 'no-rows', 'two-clusters'])
def test_opening_identifies_only_a_rendered_cluster_table(language, heading, abstract, table_label, rows):
    source = {'source_kind': 'bio_analysis_artifact', 'processed_version_id': 'fixed-source'}
    descriptor = {'key': 'cluster_summary', 'source': source, 'expected_rows': 2,
                  'columns': ['cluster', 'cells', 'statistical_unit']}
    snapshot = sample() | {'language': language, 'tables': [descriptor]}
    record = snapshot['reader_report'] = sample_reader_record(snapshot)
    narrative = ('本次解读材料未给出逐群细胞数。' if language == 'zh-CN'
                 else 'The interpretation materials did not specify the cell counts per cluster.')
    record['narrative']['key_findings'] = narrative
    summaries = [] if rows is None else [(1, source, 'cells', rows)]
    document = Document(BytesIO(build_report(snapshot, [], cluster_summaries=summaries)))
    paragraphs = [paragraph.text for paragraph in document.paragraphs]
    opening = '\n'.join(paragraphs[1:paragraphs.index(abstract)])
    assert paragraphs.count(narrative) == 1
    if rows:
        assert f'“{heading}”' in opening
        assert paragraphs.index(narrative) < paragraphs.index(heading)
        assert [tuple(cell.text for cell in row.cells) for row in document.tables[0].rows[1:]] == rows
    else:
        assert heading not in paragraphs
        assert ('分群规模' if language == 'zh-CN' else 'cluster sizes') not in opening
        assert not any(text.startswith(table_label) for text in paragraphs)
