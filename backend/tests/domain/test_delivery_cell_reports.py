from itertools import permutations

import pytest

from app.domain.delivery_packages.report_sources import conflicting_report, reader_analysis


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


def prepared(part, processed='p', annotation='annotation', labels=('label',), result='r', language='zh-CN'):
    if part == 'processed':
        selection = dict(kind='processed', processed_version_id=processed, annotation_version_id=annotation)
        science = dict(assay='single_cell')
    else:
        selection = dict(kind='insight', result_version_id=result)
        population = dict(processed_source_id=processed, annotation_source_id=annotation, label_ids=list(labels))
        design = (dict(method='single_cell_composition', **population) if part == 'composition_results'
                  else dict(single_cell_selection=population))
        science = dict(study_design=design, summary=dict(result_member_key=part))
    return reader_analysis(dict(selection=selection, scientific=science, figures=[], language=language))


def test_complementary_reports_accept_any_order_and_exact_translation():
    items = dict(processing=prepared('processed'), expression=prepared('comparison_results'),
                 composition=prepared('composition_results'), english=prepared('comparison_results', language='en'))
    for order in permutations(items.items()):
        assert conflicting_report(dict(order), allow_complementary=True) is None
        assert conflicting_report(dict(order), allow_complementary=False)


@pytest.mark.parametrize('other', [
    prepared('composition_results', annotation='other'),
    prepared('composition_results', processed='other'),
    prepared('composition_results', labels=('different',)),
    prepared('comparison_results', result='different'),
    prepared('composition_results', annotation=None),
    prepared('composition_results', labels=()),
    None,
])
def test_processing_report_never_bridges_incompatible_comparisons(other):
    items = dict(processing=prepared('processed'), expression=prepared('comparison_results'), other=other)
    for order in permutations(items.items()):
        assert conflicting_report(dict(order), allow_complementary=True)
    if other and other.cohort == items['expression'].cohort:
        assert conflicting_report(items, allow_complementary=True) == ('expression', 'other')
