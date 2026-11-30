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
