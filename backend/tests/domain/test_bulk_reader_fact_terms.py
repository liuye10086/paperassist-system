"""Offline checks of Bulk measurement names and units in both reader exports."""
from copy import deepcopy
from io import BytesIO

import pytest
from docx import Document
from openpyxl import load_workbook

from app.adapters.research_report_docx import build_report, bulk_fact_units, fact_location, reader_fact_index
from app.adapters.research_results_xlsx import build_workbook
from tests.domain.test_research_reports import sample
from tests.helpers.research_report import sample_reader_record


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


def add_summary(finding, name, config, fields):
    source = dict(source_kind='bio_insight_result_version', source_id=name, sha256='a'*64,
                  title=name, provenance='system_computed')
    finding['methods'].append(dict(id='insight-method-'+name, title=name, description='', executed=True,
                                   software='', source=source, parameters={'frozen_config': config}))
    for key, raw in fields.items():
        finding['facts'].append(dict(id=name+'.'+key, source_kind=source['source_kind'], source_id=name,
            source_sha256=source['sha256'], locator=dict(kind='field', field_path='summary.'+key),
            raw_value=raw, display_value=str(raw), unit='', observation_level='sample', verification_status='verified'))


@pytest.mark.parametrize('language', ['zh-CN', 'en'])
def test_word_and_workbook_separate_plot_marks_labels_and_enrichment_counts(language):
    snapshot = sample()
    snapshot['language'] = language
    snapshot['reader_report'] = dict(sample_reader_record(snapshot), source_linked_tables=True)
    finding = snapshot['finding']['content']
    finding.update(facts=[], sources=[dict(source_kind='bio_report_context', source_id='context', title='Bulk')])
    add_summary(finding, 'volcano', dict(kind='figure', figure_type='bulk_volcano', top_n=20),
                dict(displayed_count=22187, omitted_count=41915, requested_top_n=20, displayed_feature_count=20))
    add_summary(finding, 'heatmap', dict(kind='figure', figure_type='bulk_heatmap', top_n=20),
                dict(displayed_count=160, displayed_feature_count=20, omitted_count=0))
    add_summary(finding, 'ora', dict(kind='ora', bulk_enrichment={}),
                {'family.'+'c'*64+'.family_size':1313, 'row_count':1313, 'significant_terms':14, 'empty_foregrounds':0})
    add_summary(finding, 'gsea', dict(kind='gsea_prerank', bulk_enrichment={}),
                dict(ranking_size=22187, significant_terms=16, eligible_set_count=1313, excluded_terms=1530))
    before = deepcopy(snapshot)
    doc = Document(BytesIO(build_report(snapshot, [])))
    workbook, _ = build_workbook(snapshot, [])
    book = load_workbook(BytesIO(workbook), read_only=True)
    try:
        rows = list(book['Facts'].values)[1:]
    finally:
        book.close()
    assert snapshot == before
    labels = {}
    for fact, row, word in zip(finding['facts'], rows, doc.tables[0].rows[1:], strict=True):
        label, raw, dimension, _ = (c.text for c in word.cells)
        assert label == row[-1] and 'c'*64 not in label
        assert row[0] == fact['raw_value'] and raw == str(fact['raw_value'])
        assert row[2] and row[2] in dimension
        assert row[3] == ('Sample' if language == 'en' else '样本')
        labels[fact['id']] = (label, row[2])
    en = language == 'en'
    assert len(set(labels.values())) == len(labels)
    assert ('Plotted points' if en else '已绘制点数') in labels['volcano.displayed_count'][0]
    assert ('Labeled features' if en else '已标注特征数') in labels['volcano.displayed_feature_count'][0]
    assert labels['heatmap.displayed_count'][1] == ('heatmap cells' if en else '热图单元格')
    assert labels['heatmap.displayed_feature_count'][1] == ('features' if en else '特征')
    assert labels['ora.significant_terms'] == (('ORA / Significant terms', 'terms') if en else ('ORA / 显著条目数', '条目'))
    assert labels['ora.family.'+'c'*64+'.family_size'][1] == labels['ora.row_count'][1] == labels['ora.significant_terms'][1]
    assert labels['gsea.significant_terms'] == (('GSEA / Significant gene sets', 'gene sets') if en else ('GSEA / 显著基因集数', '基因集'))
    assert labels['gsea.ranking_size'][1] == ('genes' if en else '基因')


def test_units_do_not_leak_to_unrelated_statistics_other_versions_or_explicit_units():
    finding = dict(facts=[], methods=[])
    add_summary(finding, 'ora', dict(kind='ora', bulk_enrichment={}), dict(row_count=12))
    original = finding['facts'][0]
    finding['facts'].extend([dict(original, id='stats', source_kind='statistics_report_context'),
                             dict(original, id='old', source_sha256='b'*64),
                             dict(original, id='explicit', unit='custom')])
    add_summary(finding, 'other', dict(kind='ora'), dict(row_count=3))
    _, _, labels = reader_fact_index(finding, False)
    assert bulk_fact_units(finding, False) == {'ora.row_count': '条目'}
    assert labels['stats'] == labels['old'] == labels['other.row_count'] == fact_location(original['locator'], False)
