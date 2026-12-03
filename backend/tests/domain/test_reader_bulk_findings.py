"""Locate requested features and formal comparison effects in frozen Bulk rows."""
import csv
from io import StringIO

import pytest

from app.domain.reader_reports.bulk_findings import bulk_contrast_evidence, selected_bulk_observations


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


def table(key, rows, *, version='primary', **source):
    data = StringIO()
    writer = csv.DictWriter(data, fieldnames=list(rows[0]), delimiter='\t')
    writer.writeheader()
    writer.writerows(rows)
    return (dict(key=key, format='tsv', expected_rows=len(rows), worksheets=[key], source=dict(
        source_kind='bio_insight_result_member', result_version_id=version) | source), data.getvalue().encode())


def contrast(cid, numerator, denominator):
    selection = dict(contrast_id=cid, q_column='q_global_family', q_threshold=.05,
                     minimum_absolute_effect=1, direction='both')
    return dict(contrast_id=cid, numerator=numerator, denominator=denominator,
                selection=selection, counts=dict(selected=1, tested=2, total=2),
                units=dict(n_numerator=4, n_denominator=4, inference_scope='sample_exploratory'),
                top_rows=[dict(feature_id='ranked')])


def result(cid, gene, effect, *, q='0.002'):
    return dict(contrast_id=cid, feature_id=gene, symbol=gene, effect_value=effect,
                effect_name='effect_log2fc', effect_unit='log2 count fold change', tested='True',
                test_status='tested', reason='', q_global_family=q, q_within_contrast='0.001')


def test_reads_requested_feature_and_contrast_even_when_outside_frozen_top():
    contrasts = [contrast('B_A', 'treated', 'control'), contrast('C_A', 'recovery', 'control')]
    rows = [result('C_A', 'GENE2', '1.1'), result('B_A', 'ranked', '2.5'), result('B_A', 'GENE2', '-0.4', q='0.2')]
    summary = dict(comparison_version_id='primary', contrasts=contrasts)
    question = dict(question='Check the treatment effect.', comparisons='treated compared with control', focus_objects=['GENE2'])
    evidence = bulk_contrast_evidence(dict(summary=summary), [
        table('comparison_results', [result('B_A', 'GENE2', '99')], version='unrelated'),
        table('comparison_results', rows)], question=question)
    first, second = evidence['contrasts']
    assert first['contrast_id'] == 'B_A' and first['requested_comparison']
    assert not second['requested_comparison']
    example = first['observations'][0]
    assert (example['feature_id'], example['direction'], example['effect_value'], example['q_value']) == (
        'GENE2', 'down', '-0.4', '0.2')
    assert not example['meets_selection']
    assert (example['worksheet'], example['worksheet_row']) == ('comparison_results', 4)


def test_omitted_full_table_uses_original_row_or_corresponding_selected_worksheet():
    c = contrast('B_A', 'treated', 'control')
    rows = [result('B_A', 'gene', '-0.4', q='0.2'), result('B_A', 'ranked', '2.5')]
    _, raw = table('comparison_results', rows)
    data = dict(summary=dict(comparison_version_id='primary', contrasts=[c]),
                bulk_source_observations=selected_bulk_observations([c], raw, 'gene'))
    selected = table('selected_B_A', rows[1:], selection=c['selection'])
    examples = bulk_contrast_evidence(data, [selected], question='gene')['contrasts'][0]['observations']
    assert examples[0]['feature_id'] == 'gene' and examples[0]['original_table_row'] == 2
    assert 'worksheet' not in examples[0]
    assert examples[1]['worksheet'] == 'selected_B_A' and examples[1]['worksheet_row'] == 2
    assert bulk_contrast_evidence(dict(summary=dict()), [selected]) == {}


def test_both_direction_filter_includes_a_downregulated_example_when_all_reviewed_top_rows_are_up():
    c = contrast('B_A', 'treated', 'control')
    c['counts'].update(up=8, down=2)
    c['top_rows'] = [dict(feature_id=f'up{i}', direction='up') for i in range(5)]
    rows = [result('B_A', f'up{i}', '4') for i in range(5)]
    rows += [result('B_A', 'down1', '-2', q='0.04'), result('B_A', 'down2', '-3', q='0.03')]
    examples = selected_bulk_observations([c], table('comparison_results', rows)[1], '')['B_A']
    assert [x['feature_id'] for x in examples] == ['up0', 'up1', 'up2', 'up3', 'down2']


def test_single_feature_plot_uses_its_own_feature_and_frozen_thresholds():
    c = contrast('B_A', 'treated', 'control')
    rows = [result('B_A', 'ranked', '4'), result('B_A', 'shown', '-0.7', q='0.1')]
    figures = [dict(caption_facts=[dict(figure_type='bulk_expression', selection=selection,
                                        parameters=dict(feature_ids=[feature]))])
               for selection, feature in [(dict(c['selection'], q_threshold=.01), 'ranked'), (c['selection'], 'shown')]]
    data = dict(summary=dict(comparison_version_id='primary', contrasts=[c]))
    examples = bulk_contrast_evidence(data, [table('comparison_results', rows)],
                                      figure_inputs=figures)['contrasts'][0]['observations']
    assert [(e['feature_id'], e.get('figure_numbers')) for e in examples] == [('ranked', None), ('shown', [2])]
    assert examples[1]['worksheet_row'] == 3 and not examples[1]['meets_selection']


def test_legacy_ranked_json_preserves_numeric_zero_without_a_workbook_table():
    c = contrast('B_A', 'treated', 'control')
    c['top_rows'] = [result('B_A', 'zero', 0.0, q=0.0)]
    data = dict(summary=dict(comparison_version_id='primary', contrasts=[c]))
    example = bulk_contrast_evidence(data, [])['contrasts'][0]['observations'][0]
    assert (example['effect_value'], example['direction'], example['q_value']) == (0.0, 'zero', 0.0)


def test_pca_uses_two_displayed_axes_from_the_same_processed_input_only():
    from app.domain.reader_reports.bulk_findings import bulk_pca_evidence

    source = dict(source_kind='bio_analysis_artifact', processed_version_id='input_B')
    tables = [table('pca_variance_ratio', [dict(component='1', variance_ratio='.99')],
                    **dict(source, processed_version_id='input_A')),
              table('pca_variance_ratio', [dict(component=i, variance_ratio=v) for i, v in
                                           [(1, '.41'), (2, '.31'), (3, '.20')]], **source),
              table('sample_qc', [dict(sample_id='sampleB', condition='treated')], **source),
              table('pca_scores', [dict(sample_id='sampleB', pc1='1.30', pc2='-2.5', pc3='90')], **source)]
    figures = [dict(document_image=dict(key='pca_png'), native_source=source)]
    pca = bulk_pca_evidence(tables, figures)[0]
    assert pca['figure_number'] == 1 and [v['variance_ratio'] for v in pca['axes']] == ['.41', '.31']
    assert pca['sample_scores'] == [dict(condition='treated', pc1='1.30', pc2='-2.5', worksheet='pca_scores', worksheet_row=2)]
    assert 'sampleB' not in str(pca)
