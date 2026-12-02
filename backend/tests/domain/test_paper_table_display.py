from types import SimpleNamespace

import pytest

from app.domain.manuscripts.paper_tables import _number_text


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


@pytest.mark.parametrize(('value', 'style', 'visible'), [
    ('-0.12625', '0.00%;[Red](0.00%);"—"', '(12.63%)'),
    ('0', '0.00%;[Red](0.00%);"—"', '—'),
    ('0.5055', '[>=0.6]0.0%;0.00%', '50.55%'),
    ('0.625', '[>=0.6]0.0%;0.00%', '62.5%'),
    ('0.625', '"范围;A "0.00%', '范围;A 62.50%'),
    ('0.625', r'0.00\%', '0.63%'),
    ('1234.5', '#,##0.00" mg"', '1,234.50 mg'),
    ('17', '0000', '0017'),
    ('-0.12625', '0.00%', '-12.63%'),
    ('0.5', '0.0#%', '50.0%'),
    ('0.625', 'General', '0.625'),
])
def test_custom_table_number_matches_worksheet_value_and_style(value, style, visible):
    assert _number_text(SimpleNamespace(value=value, number_format=style)) == visible


def test_thesis_source_retains_underlying_excel_value_when_the_display_rounds_it():
    from app.domain.manuscript_writing.paper_context import add_school_result_tables

    table = dict(columns=['Width (mm)'], rows=[['1.23']], worksheet_name='Measurements',
                 numeric_cells=[dict(row=1, column=0, value='1.2345', number_format='0.00')])
    base = dict(thesis_result_tables={'file-1': [table]})
    payload = dict(sources=[{'alias': 's1'}], numeric_context=[])
    local = dict(sources={'s1': 'file-1'}, numeric_context={})
    add_school_result_tables(base, payload, local)
    projected, = payload['sources'][0]['result_tables']
    assert projected['rows'] == [['1.23']]
    assert projected['raw_cells'] == [dict(row=1, column=0, value='1.2345')]
    assert dict(fact_path='/raw_cells/0/value', value='1.2345') in payload['numeric_context'][0]['values']
