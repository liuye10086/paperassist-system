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


def paired_model_tables():
    science, *_ = paired_example()
    c = science['summary']['contrasts'][0]
    science['summary']['comparison_version_id'] = 'primary'
    cid = c['contrast_id']
    comparison = [result(cid, 'focus', '1.3'), result(cid, 'filtered', '') |
                  {'tested': 'False', 'test_status': 'excluded', 'q_global_family': ''}]
    samples = [dict(model_id='fit', unit_id=uid, donor=donor, condition=condition) for uid, donor, condition in
               [('a2', 'second', 'A'), ('b1', 'first', 'B'), ('a1', 'first', 'A'), ('b2', 'second', 'B'),
                ('a3', 'third', 'A'), ('b3', 'third', 'B'), ('c1', 'first', 'C')]]
    raw = dict(model_id='fit', feature_id='focus', a1=0, b1=6, a2=4, b2=8, a3=1, b3=3, c1=100)
    norm = dict(raw, a1=0, b1=3, a2=4, b2=2, a3=1, b3='')
    flags = dict(contrast_id=cid, feature_id='focus', tested='True', _LFC_converged='True',
                 _genewise_converged='False', _MAP_converged='')
    return science, [table('comparison_results', comparison), table('model_sample_metadata', samples),
                     table('model_counts', [raw]), table('model_normalized_counts', [norm]),
                     table('model_convergence', [dict(flags, contrast_id='C_A', _LFC_converged='False'), flags,
                           dict(flags, feature_id='filtered', tested='False', _LFC_converged='', _genewise_converged='')])]


def test_table_only_model_reading_joins_units_preserves_layers_and_contrast_diagnostics():
    science, tables = paired_model_tables()
    evidence = bulk_contrast_evidence(science, tables, question='focus and filtered')['contrasts'][0]
    focus, filtered = evidence['observations']
    assert evidence['paired_sample_metadata_worksheets'] == ['model_sample_metadata']
    raw = focus['within_pair_counts']['raw']
    norm = focus['within_pair_counts']['normalized']
    assert (raw['observed_pairs'], raw['numerator_higher'], raw['within_pair_ratio']) == (3, 3, {'observed_pairs': 2, 'lowest': 2, 'highest': 3})
    assert (norm['observed_pairs'], norm['numerator_higher'], norm['numerator_lower']) == (2, 1, 1)
    assert norm['within_pair_ratio'] == {'observed_pairs': 1, 'lowest': .5, 'highest': .5}
    assert norm['worksheet'] == 'model_normalized_counts' and norm['worksheet_row'] == 2
    examples = norm['observed_pair_examples']
    assert [(p['numerator']['cell'], p['denominator']['cell']) for p in examples] == [('F2', 'E2'), ('D2', 'C2')]
    assert examples[0]['numerator'] == dict(value='2', cell='F2', metadata_worksheet='model_sample_metadata', metadata_row=5)
    assert focus['model_convergence'] == dict(worksheet='model_convergence', worksheet_row=3, tested=True,
                            flags={'_LFC_converged': True, '_genewise_converged': False})
    assert filtered['model_convergence']['tested'] is False and filtered['model_convergence']['flags'] == {}
    assert 'within_pair_counts' not in filtered
    assert 'first' not in str(evidence) and 'second' not in str(evidence)


def test_table_only_pairs_require_paired_design_and_matching_selected_model_tables():
    science, tables = paired_model_tables()
    tables[2][0]['source']['result_version_id'] = 'another-version'
    table_meta = tables[1]
    mismatched = (table_meta[0], table_meta[1].replace(b'fit\t', b'other\t'))
    observed = bulk_contrast_evidence(science, [tables[0], mismatched, *tables[2:]], question='focus')['contrasts'][0]['observations'][0]
    assert 'within_pair_counts' not in observed
    observed = bulk_contrast_evidence(science, tables, question='focus')['contrasts'][0]['observations'][0]
    assert set(observed['within_pair_counts']) == {'normalized'}
    science['summary']['design']['design'] = 'unpaired'
    observed = bulk_contrast_evidence(science, tables, question='focus')['contrasts'][0]['observations'][0]
    assert 'within_pair_counts' not in observed and observed['model_convergence']['tested']


def test_nearby_distinct_observed_ratios_are_not_rounded_to_a_constant():
    from app.domain.reader_reports.bulk_model_readings import paired_reading

    c = contrast('B_A', 'B', 'A')
    c['units']['complete_pairs'] = 2
    rows = [('one', 'B', 1451), ('one', 'A', 1000), ('two', 'B', 1452), ('two', 'A', 1000)]
    reading = paired_reading(rows, c)['within_pair_ratio']
    assert reading['lowest']['ratio'] == 1.451 and reading['highest']['ratio'] == 1.452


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


def paired_example():
    comparison = contrast('B_A', 'B', 'A')
    comparison['units'].update(complete_pairs=3, n_numerator=3, n_denominator=3)
    selection = comparison['selection']
    science = dict(assay='bulk_rna_counts', summary=dict(
        comparison_version_id='comparison-v', design={'design': 'paired', 'pairing_field': 'pair_id'},
        contrasts=[comparison]))
    figure = dict(document_image={'key': 'figure_png', 'sha256': 'png'},
                  native_source={'source_kind': 'bio_insight_result_member', 'result_version_id': 'fig-v'})
    plotted = dict(figure_type='bulk_expression', selection=selection,
                   parameters={'feature_ids': ['X']}, source_member='model_normalized_counts')
    rows = [dict(donor=donor, condition=condition, normalized_counts=value) for donor, condition, value in (
        ('d2', 'A', 31), ('d1', 'B', 21), ('d3', 'A', 4), ('d1', 'A', 3),
        ('d2', 'B', 11), ('d3', 'B', None))]
    data = dict(figure_type='bulk_expression', source_id='comparison-v', selection=selection,
                feature={'feature_id': 'X'}, layer='model_normalized_counts', rows=rows)
    return science, figure, {'caption_facts': [plotted]}, data


def test_paired_plot_uses_matched_donors_and_records_only_evaluable_pairs():
    from app.domain.reader_reports.bulk_findings import add_paired_expression_readings

    science, figure, image, data = paired_example()
    add_paired_expression_readings(science, [figure], [image], lambda _: (data, 'plot-digest'))
    paired = image['caption_facts'][-1]['paired_expression']
    assert (paired['feature_id'], paired['figure_number'], paired['numerator'], paired['denominator']) == ('X', 1, 'B', 'A')
    assert (paired['design_pairs'], paired['observed_pairs'], paired['numerator_higher'],
            paired['numerator_lower'], paired['equal']) == (3, 2, 1, 1, 0)
    assert paired['numerator_range'] == [11, 21] and paired['denominator_range'] == [3, 31]
    assert paired['within_pair_ratio']['lowest'] == {'numerator_value': 11, 'denominator_value': 31, 'ratio': .355}
    assert paired['within_pair_ratio']['highest']['ratio'] == 7
    assert 'd1' not in str(paired) and 'd2' not in str(paired)
    data['rows'][2]['normalized_counts'] = 0
    data['rows'][5]['normalized_counts'] = 0
    image['caption_facts'].pop()
    add_paired_expression_readings(science, [figure], [image], lambda _: (data, 'plot-digest'))
    paired = image['caption_facts'][-1]['paired_expression']
    assert paired['equal'] == 1 and paired['within_pair_ratio']['observed_pairs'] == 2


def test_paired_plot_projects_readable_counts_and_ratios_from_full_precision_points():
    from app.domain.reader_reports.bulk_findings import add_paired_expression_readings
    science, figure, image, data = paired_example()
    observed = [(6432.084119, 761.983187), (2689.685736, 753.183306)]
    data['rows'] = [dict(donor=str(i), condition=condition, normalized_counts=value)
                    for i, (a, b) in enumerate(observed) for condition, value in [('A', b), ('B', a)]]
    add_paired_expression_readings(science, [figure], [image], lambda _: (data, 'plot-digest'))
    paired = image['caption_facts'][-1]['paired_expression']
    assert paired['within_pair_ratio'] == dict(observed_pairs=2,
        lowest=dict(ratio=3.57, numerator_value=2690, denominator_value=753),
        highest=dict(ratio=8.44, numerator_value=6432, denominator_value=762))
    assert paired['numerator_range'] == [2690, 6432] and paired['denominator_range'] == [753, 762]
    assert data['rows'][0]['normalized_counts'] == observed[0][1]
    assert paired['source_sha256'] == 'plot-digest'


def test_paired_display_preserves_small_counts_and_the_side_of_one():
    from app.domain.reader_reports.bulk_findings import add_paired_expression_readings
    science, figure, image, data = paired_example()
    data['rows'] = [dict(donor=donor, condition=condition, normalized_counts=value)
                    for donor, a, b in [('higher', .000123456, .000123455), ('lower', 1000.003, 1000.007)]
                    for condition, value in [('A', b), ('B', a)]]
    add_paired_expression_readings(science, [figure], [image], lambda _: (data, 'plot-digest'))
    paired = image['caption_facts'][-1]['paired_expression']
    low, high = (paired['within_pair_ratio'][key] for key in ('lowest', 'highest'))
    assert (paired['numerator_lower'], paired['numerator_higher']) == (1, 1)
    assert low['ratio'] == .999996 and high['ratio'] == 1.00001
    assert low['numerator_value'] < low['denominator_value']
    assert high['numerator_value'] > high['denominator_value'] > 0


@pytest.mark.parametrize('mismatch', ['design', 'feature', 'version', 'layer', 'selection', 'duplicate'])
def test_unpaired_or_mismatched_data_never_supply_paired_expression(mismatch):
    from app.domain.reader_reports.bulk_findings import add_paired_expression_readings
    science, figure, image, data = paired_example()
    if mismatch == 'design':
        science['summary']['design']['design'] = 'independent'
    elif mismatch == 'feature':
        data['feature']['feature_id'] = 'Y'
    elif mismatch == 'version':
        data['source_id'] = 'other-comparison-v'
    elif mismatch == 'layer':
        data['layer'] = 'row_z_score'
    elif mismatch == 'selection':
        data['selection'] = dict(data['selection'], q_threshold=.01)
    else:
        data['rows'].append(data['rows'][0])
    add_paired_expression_readings(science, [figure], [image], lambda _: (data, 'plot-digest'))
    assert len(image['caption_facts']) == 1


def test_formal_log2fc_precision_comes_from_its_result_row():
    c = contrast('B_A', 'B', 'A')
    data = [result('B_A', gene, '3') | {'lfc_se': se} for gene, se in (('ranked', '0.32'), ('absent', ''))]
    evidence = bulk_contrast_evidence({'summary': {'comparison_version_id': 'primary', 'contrasts': [c]}},
                                      [table('comparison_results', data)], question='absent')['contrasts'][0]['observations']
    by_id = {row['feature_id']: row for row in evidence}
    assert by_id['ranked']['lfc_se'] == '0.32' and 'lfc_se' not in by_id['absent']


def test_checked_source_rows_skip_the_full_comparison_even_with_an_unreported_se(monkeypatch):
    from app.domain.reader_reports import bulk_findings
    c = contrast('B_A', 'B', 'A')
    full = table('comparison_results', [result('B_A', 'ranked', '3') | {'lfc_se': '.2'},
                                        result('B_A', 'focus', '1') | {'lfc_se': ''}])
    source = dict(summary=dict(comparison_version_id='primary', contrasts=[c]), report_question='focus',
                  bulk_source_observations=selected_bulk_observations([c], full[1], 'focus'))
    def unexpected_scan(raw):
        pytest.fail('This context has already checked its selected original rows')
    monkeypatch.setattr(bulk_findings, '_rows', unexpected_scan)
    output = bulk_contrast_evidence(source, [full], question='focus')['contrasts'][0]['observations']
    assert [row['feature_id'] for row in output] == ['focus', 'ranked']
    assert 'lfc_se' not in output[0] and output[1]['lfc_se'] == '.2'


def test_legacy_selected_rows_receive_only_their_own_se_without_reselection(monkeypatch):
    from app.domain.reader_reports import bulk_findings
    c = contrast('B_A', 'B', 'A')
    full = table('comparison_results', [result('B_A', 'archived', '1') | {'lfc_se': '.4'},
                                        result('B_A', 'other', '5') | {'lfc_se': '4'}])
    archived = selected_bulk_observations([c], full[1], 'archived')
    archived['B_A'][0].pop('lfc_se')
    source = dict(summary=dict(comparison_version_id='primary', contrasts=[c]), report_question='archived',
                  bulk_source_observations=archived)
    def unexpected_selection(*args, **kwargs):
        pytest.fail('Keep the originally selected feature')
    monkeypatch.setattr(bulk_findings, 'selected_bulk_observations', unexpected_selection)
    output = bulk_contrast_evidence(source, [full], question='archived')['contrasts'][0]['observations']
    assert [(row['feature_id'], row['worksheet_row'], row['lfc_se']) for row in output] == [('archived', 2, '.4')]
    assert 'lfc_se' not in archived['B_A'][0]


def test_new_question_selects_its_feature_from_the_full_table():
    c = contrast('B_A', 'B', 'A')
    full = table('comparison_results', [result('B_A', 'A123', '3') | {'lfc_se': '.2'},
                                        result('B_A', 'B456', '1') | {'lfc_se': '.4'}])
    source = dict(summary=dict(comparison_version_id='primary', contrasts=[c]), report_question='A123',
                  bulk_source_observations=selected_bulk_observations([c], full[1], 'A123'))
    output = bulk_contrast_evidence(source, [full], question='B456')['contrasts'][0]['observations']
    assert [(row['feature_id'], row['lfc_se']) for row in output] == [('B456', '.4')]
