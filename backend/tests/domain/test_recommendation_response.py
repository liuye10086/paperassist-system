import json

import pytest

from app.domain.tasks.recommendation_execution import parse_recommendation
from tests.test_batch10_source_contracts import v5_draft, v5_request


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


def message(draft):
    return {'type': 'message', 'content': [{'type': 'output_text', 'text': json.dumps(draft)}]}


def parse(*outputs, request=None):
    return parse_recommendation({'status': 'completed', 'output': list(outputs)},
                                request or v5_request(), require_explanation=True)


def test_reasoning_metadata_does_not_replace_or_hide_the_final_message():
    draft = v5_draft()
    assert parse({'type': 'reasoning', 'summary': []}, message(draft)) == draft


def test_single_approved_descriptive_column_is_recovered_from_structured_intent():
    draft = v5_draft()
    assert parse(message({**draft, 'columns': []})) == draft


@pytest.mark.parametrize(('candidates', 'roles', 'conflicts'), [
    (['A', 'B'], ['A'], []),
    (['A'], ['B'], []),
    (['A'], [], []),
    (['A'], ['A'], ['Column identity is disputed.']),
])
def test_empty_columns_require_one_unambiguous_match(candidates, roles, conflicts):
    draft = v5_draft()
    draft['columns'] = []
    draft['intent'].update(field_roles=[{'column': col, 'role': 'other'} for col in roles], conflicts=conflicts)
    with pytest.raises(ValueError):
        parse(message(draft), request={**v5_request(), 'candidate_columns': candidates})


@pytest.mark.parametrize('extra', [{'type': 'function_call'}, {'type': 'message', 'content': []}])
def test_extra_tools_or_messages_are_rejected(extra):
    with pytest.raises(ValueError):
        parse({'type': 'reasoning'}, extra, message(v5_draft()))


@pytest.mark.parametrize(('method', 'mode'), [('pearson', 'pair'), ('spearman', 'matrix')])
def test_recover_only_the_complete_approved_correlation_from_structured_intent(method, mode):
    draft = v5_draft()
    draft.update(method=method, mode=mode, columns=[])
    draft['intent'].update(field_roles=[{'column':'G','role':'exposure'}, {'column':'A','role':'outcome'}],
                           chart_preferences=['scatter'], conflicts=[])
    request = {**v5_request(), 'candidate_columns':['A','G']}
    assert parse(message(draft), request=request)['columns'] == ['G','A']
    for candidates in (['A','B'], ['A','G','C'], ['A']):
        with pytest.raises(ValueError):
            parse(message(draft), request={**request, 'candidate_columns':candidates})
    for key, value in [('conflicts',['unclear design']), ('evidence',[]),
                       ('field_roles',[{'column':'A','role':'other'}]*2)]:
        with pytest.raises(ValueError):
            parse(message({**draft, 'intent':{**draft['intent'], key:value}}), request=request)
    with pytest.raises(ValueError):
        parse(message({**draft, 'columns':['G']}), request={**request, 'candidate_columns':['A','G','B']})


def test_recommendation_instructions_distinguish_null_roles_from_missing_columns():
    from app.domain.analysis_recommendation.policy import instructions_for, snapshot_instructions
    payload = {'schema_version':5}
    current = instructions_for(payload)
    assert 'pair requires exactly two distinct columns' in current
    assert 'descriptive requires a numeric column first' in current
    previous = snapshot_instructions({'payload':payload})
    assert 'Columns must exactly equal the distinct modeling/comparison role columns.' in previous
    assert previous != current
    assert snapshot_instructions({'payload':payload, 'prompt_revision':2}) == current
