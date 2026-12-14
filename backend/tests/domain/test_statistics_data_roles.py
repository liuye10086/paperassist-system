import pytest
from pydantic import ValidationError
from app.core.exceptions import StorageError
@pytest.fixture(autouse=True)
def postgres_schema(): yield None

def test_absent_roles_serialize_exactly_as_old_selection():
    from tests.domain.test_analysis_plan import selection
    assert 'data_roles' not in selection().model_dump()

def test_repeated_individuals_cannot_be_independent_inference():
    from app.domain.statistics_roles import StatisticsDataRoles,validate_role_records
    roles=StatisticsDataRoles(individual_id='A',time='B',endpoint='C',structure='repeated_long')
    rows=[dict(row=2,A='p1',B='t1',C=1),dict(row=3,A='p1',B='t2',C=2)]
    with pytest.raises(StorageError,match='重复'): validate_role_records(rows,roles,inference=True)
    assert validate_role_records(rows,roles,inference=False)['individual_n']==1

def test_duplicate_individual_time_endpoint_rejected_without_averaging():
    from app.domain.statistics_roles import StatisticsDataRoles,long_pairs
    roles=StatisticsDataRoles(individual_id='A',time='B',endpoint='C',structure='paired_long',time_order=['t0','t1'])
    rows=[dict(row=2,A='p1',B='t0',C=1),dict(row=3,A='p1',B='t0',C=2)]
    with pytest.raises(StorageError,match='重复'): long_pairs(rows,roles)

def test_long_pairs_keep_complete_units_and_missing_audit():
    from app.domain.statistics_roles import StatisticsDataRoles,long_pairs
    roles=StatisticsDataRoles(individual_id='A',time='B',endpoint='C',structure='paired_long',time_order=['t0','t1'])
    rows=[dict(row=2,A='p1',B='t0',C=1),dict(row=3,A='p1',B='t1',C=4),dict(row=4,A='p2',B='t0',C=2)]
    result=long_pairs(rows,roles)
    assert result['groups']==[[1.0],[4.0]]
    assert result['group_rows']==[[2],[3]]
    assert result['excluded_rows'][0]['reason']=='incomplete_pair'
    assert result['individual_n']==1

def test_dictionary_rejects_unit_conflicts_and_duplicate_column_entries():
    from app.domain.statistics_roles import StatisticsDataRoles
    with pytest.raises(ValidationError): StatisticsDataRoles(dictionary=[dict(column='C',unit='kg'),dict(column='C',unit='cm')])


def long_sheet():
    from app.domain.dataset_preparation.contracts import PreparedSheet
    rows=[('p1','t0',1),('p1','t1',4),('p2','t0',2),('p2','t1',6),('p3','t0',3),('p3','t1',9),('p4','t0',5)]
    cells=[dict(row=r,column=c,coordinate=f'{chr(64+c)}{r}',kind='number' if c==3 else 'text',value=str(v)) for r,values in enumerate(rows,2) for c,v in enumerate(values,1)]
    return PreparedSheet(index=0,name='Long',data_range='A2:C8',merged_ranges=[],fields=[dict(column=c,name=name,unit=dict(status='confirmed',value='kg' if c==3 else '')) for c,name in enumerate(('ID','Time','BMI'),1)],cells=cells)

def long_selection():
    from app.domain.comparison.contracts import ComparisonSelection
    return ComparisonSelection(task_type='group_comparison',sheet_name='Long',design='paired',method='paired_t',numeric_column='C',group_column=None,groups=[],pair_id_column='A',before_column=None,after_column=None,unit='kg',missing_policy='complete_pairs',posthoc='none',assumptions=dict(independent_units=True,distribution='normal',inference_confirmed=True),data_roles=dict(individual_id='A',endpoint='C',time='B',structure='paired_long',time_order=['t0','t1']))


def test_wide_difference_direction_is_opt_in_and_cannot_override_time_order():
    from app.domain.comparison.contracts import ComparisonSelection
    from tests.integration.test_comparison_plan import selection
    for method in ('welch_t', 'paired_t', 'wilcoxon', 'welch_anova'):
        request = selection('Synthetic', method)
        assert ComparisonSelection.model_validate(request).model_dump(mode='json') == request
    for request in (selection('Synthetic'), selection('Synthetic', 'welch_anova'), long_selection().model_dump()):
        with pytest.raises(ValidationError):
            ComparisonSelection.model_validate({**request, 'paired_direction': 'after_minus_before'})
    for direction in (None, 'first_minus_second'):
        with pytest.raises(ValidationError):
            ComparisonSelection.model_validate(selection('Synthetic', 'paired_t', paired_direction=direction))


@pytest.mark.parametrize('method', ['paired_t', 'wilcoxon'])
def test_wide_after_minus_before_reverses_signed_effect_without_relabeling_time(method):
    from app.domain.comparison.checks import selected_records
    from app.domain.comparison.contracts import ComparisonSelection, selected_columns
    from app.domain.comparison.kernel import compute_comparison
    from tests.domain.test_batch07_active_rows import sheet_for
    from tests.integration.test_comparison_plan import selection
    sheet = sheet_for({2:['P1',1,2], 3:['P2',3,5], 4:['P3',5,8], 5:['P4',7,7], 6:['P5',None,1]})
    legacy = selection('Synthetic', method)
    default = ComparisonSelection.model_validate(legacy)
    request = {**legacy, 'paired_direction': 'after_minus_before'}
    reverse = ComparisonSelection.model_validate(request)
    assert reverse.model_dump(mode='json') == request
    assert selected_columns(default) == ['A', 'B', 'C']
    assert selected_columns(reverse) == ['A', 'C', 'B']
    original, _, original_audit, _ = selected_records(sheet, default)
    groups, variables, audit, names = selected_records(sheet, reverse)
    assert groups == original[::-1] == [[2.,5.,8.,7.], [1.,3.,5.,7.]]
    assert names == ['Field 3', 'Field 2']
    assert [v['column'] for v in variables] == ['C', 'B']
    assert audit == original_audit and audit['pair_id_column'] == 'A'
    assert audit['excluded_rows'] == [dict(row=6, coordinates=['B6'], reason='selected_missing')]
    a = compute_comparison(original, method=method)
    b = compute_comparison(groups, method=method)
    assert b['p_value'] == a['p_value']
    assert b['estimate']['value'] == pytest.approx(-a['estimate']['value'])
    if method == 'paired_t':
        assert b['estimate']['value'] == pytest.approx(1.5)
        assert b['statistic']['value'] == pytest.approx(-a['statistic']['value'])
        assert b['confidence_interval']['low'] == pytest.approx(-a['confidence_interval']['high'])
        assert b['confidence_interval']['high'] == pytest.approx(-a['confidence_interval']['low'])
    else:
        assert b['estimate']['value'] == 1.
        assert b['inference']['zero_count'] == 1
        assert b['statistic'] == a['statistic']

def test_real_comparison_precheck_freezes_two_timepoint_pairs_and_all_original_rows():
    from app.domain.comparison.checks import selected_records,build_comparison_check
    from app.domain.research_results.statistics_figures import render_statistics_figure
    groups,variables,audit,labels=selected_records(long_sheet(),long_selection())
    assert groups==[[1.,2.,3.],[4.,6.,9.]]
    assert audit['included_rows']==[2,3,4,5,6,7]
    assert audit['group_rows']==[[2,4,6],[3,5,7]]
    assert audit['excluded_rows'][0]['row']==8

def test_after_minus_before_preflight_preserves_the_declared_column_roles():
    from app.domain.comparison.checks import build_comparison_check
    from app.domain.comparison.contracts import ComparisonSelection
    from tests.domain.test_batch07_active_rows import sheet_for
    from tests.integration.test_comparison_plan import selection
    from tests.domain.test_correlation_plan_contracts import research
    sheet = sheet_for({2:['P1',1,2], 3:['P2',3,5], 4:['P3',5,8], 5:['P4',7,7]})
    chosen = ComparisonSelection.model_validate(selection(
        'Synthetic', 'paired_t', paired_direction='after_minus_before',
        data_roles=dict(individual_id='A', structure='paired_wide')))
    declaration = dict(research(), observation_structure='paired', relationship_description='Same person')
    check = build_comparison_check(sheet, chosen, declaration)
    assert check['selection_check']['ready'] and not check['research_missing']
    assert [f['letter'] for f in check['selected_fields']] == ['A', 'C', 'B']
    assert [g['label'] for g in check['selection_check']['groups']] == ['Field 3', 'Field 2']
    assert '配对差值为后测减前测。' in check['limitations']


@pytest.mark.skipif(__import__('sys').platform!='linux',reason='numeric_environment_unavailable: plan profile requires fixed Linux statistics sandbox')
def test_long_pair_plan_profile_has_correct_source_row_counts():
    from app.domain.comparison.checks import build_comparison_check
    research=dict(question='Synthetic paired comparison',output_language='en',population='synthetic',study_design='paired',observation_unit='person',observation_structure='paired',relationship_description='two times',output_requirements='')
    check=build_comparison_check(long_sheet(),long_selection(),research)
    assert check['selection_check']['valid_count']==6 and check['selection_check']['excluded_count']==1
    assert not any(i['severity']=='blocking' for i in check['issues'])

def test_declared_dictionary_cannot_contradict_frozen_measurement_unit():
    from app.domain.statistics_roles import validate_sheet_roles
    chosen=long_selection();chosen.data_roles.dictionary=[__import__('app.domain.statistics_roles',fromlist=['RoleField']).RoleField(column='C',unit='cm',unit_status='declared')]
    with pytest.raises(StorageError,match='单位'):validate_sheet_roles(long_sheet(),chosen)


def test_long_pairs_reject_different_types_with_an_identical_displayed_time():
    from app.domain.statistics_roles import long_pairs
    roles = dict(individual_id='A', time='B', endpoint='C', structure='paired_long', time_order=['0.0', '1.0'])
    rows = [dict(row=2,A='s1',B=0.0,C=4),dict(row=3,A='s1',B=1.0,C=3),
            dict(row=4,A='s2',B='0.0',C=7),dict(row=5,A='s2',B=1.0,C=8)]
    with pytest.raises(StorageError) as exc:
        long_pairs(rows, roles)
    assert exc.value.code == 'numeric_roles_missing'


def test_paired_long_roles_cannot_use_time_as_a_measurement_or_id():
    from app.domain.comparison.contracts import ComparisonSelection
    for column in ['A','C']:
        selection=long_selection().model_dump()
        selection['data_roles']['time']=column
        with pytest.raises(ValidationError):
            ComparisonSelection.model_validate(selection)
