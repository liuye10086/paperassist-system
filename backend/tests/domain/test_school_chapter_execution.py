import pytest

from app.domain.manuscript_writing.authorization import authorization_limits


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


def test_chapter_consent_accounts_for_planned_posts_and_only_two_repairs():
    policy = dict(batch_max_posts=6, max_corrections=2)
    material = dict(bundle_id='first', logical_task_id='task-1', school_chapter_posts=7)
    assert authorization_limits([policy], [material]) == dict(max_posts=9, max_corrections=2,
                                                            school_chapter_posts={'first': 7})
    regular = dict(bundle_id='old', logical_task_id='task-2')
    assert authorization_limits([policy], [regular]) == dict(max_posts=6, max_corrections=2)
    resumed = dict(material, school_chapter_resume={'completed_steps': 3})
    assert authorization_limits([policy], [resumed])['max_posts'] == 6
    another_task = dict(resumed, logical_task_id='task-2')
    assert authorization_limits([policy], [resumed, another_task])['max_posts'] == 10


def test_an_ordinary_request_cannot_spend_the_chapter_allocation_in_a_mixed_grant():
    from app.core.exceptions import StorageError
    from app.domain.manuscript_writing.authorization import check_plan_counts

    limits = authorization_limits([dict(batch_max_posts=1, max_corrections=2)],
        [dict(bundle_id='thesis', logical_task_id='write', school_chapter_posts=7),
         dict(bundle_id='ordinary', logical_task_id='other')])
    rows = [dict(bundle_id='ordinary', logical_task_id='other', call_key='manuscript-writing-v2')]
    with pytest.raises(StorageError):
        check_plan_counts(limits, rows, 'ordinary', 'other', 'manuscript-writing-v2')
    check_plan_counts(limits, rows, 'thesis', 'write', 'school-chapter:0:base')
