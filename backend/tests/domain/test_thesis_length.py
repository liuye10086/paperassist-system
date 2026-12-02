import json

import pytest

from app.adapters.school_template_parser import merge_template_notes
from app.core.exceptions import StorageError
from app.domain.manuscript_writing.bundle import build_bundle, validate_bundle
from app.domain.manuscript_writing.frozen import contract
from app.domain.school_templates.bsu_gs501 import PROFILE
from tests.domain.test_school_writing_live import material


@pytest.fixture(autouse=True)
def postgres_schema():
    yield


def test_school_single_sided_bound_overrides_product_and_does_not_disclose_school_on_wire():
    from app.domain.school_templates.thesis_length import resolve_target

    school = {'format_profile': PROFILE}
    target = resolve_target('硕士', 'empirical', 'zh-CN', school)
    assert (target['source_kind'], target['minimum'], target['maximum']) == ('draft', None, 15000)
    rule, = target['reference_requirements']
    assert rule['minimum'] == 30000 and 'GS501' in rule['source'] and rule['source_kind'] == 'school'
    base, request, _ = material(bilingual=True)
    base['thesis_context'].update(length_target=target, thesis_type='empirical')
    bundle = build_bundle(base, request, execution_contract=contract(schema_version=3))
    payload = json.loads(json.loads(bundle['wire_json'])['input'])
    assert payload['length_target'] == dict(scope='body', language='zh-CN', unit='characters', minimum=None, maximum=15000)
    assert 'GS501' not in bundle['wire_json']
    validate_bundle(dict(bundle, base_snapshot=base, request_json=request))


def test_other_school_uses_only_confirmed_matching_rule_and_customer_may_narrow_it():
    from app.domain.school_templates.thesis_length import length_state, resolve_target

    text = '本科论文正文不少于1万字。硕士论文正文2.5至4万字。中文摘要300-500字。'
    note = dict(id='note', text=text, source=dict(part='supplement_text', path='user', text=text))
    parsed = merge_template_notes(dict(notes=[], sections=[], rules=[], conflicts=[]), [note])
    school = {'rules': parsed['rules']}
    target = resolve_target('硕士', 'review', 'zh-CN', school, {'minimum': 9000, 'maximum': 12000})
    assert (target['minimum'], target['maximum']) == (9000, 12000)
    assert target['reference_requirements'][0]['minimum'] == 25000
    assert target['source_kind'] == 'customer'
    with pytest.raises(StorageError):
        resolve_target('本科', 'review', 'zh-CN', school, {'maximum': 9000})
    # An existing oversize choice still opens and can generate a newly capped draft.
    saved = length_state({'education_level':'硕士'}, 'zh-CN',
                         {'thesis_type':'review', 'length_override':{'minimum':41000}}, school)
    assert not saved['length_conflict'] and saved['length_override']['minimum'] == 41000
    assert saved['length_target']['minimum'] is None and saved['length_target']['maximum'] == 15000
    assert resolve_target('本科', 'empirical', 'zh-CN', school)['minimum'] == 10000
    assert resolve_target('硕士', 'review', 'en', school)['source_kind'] == 'product'


def test_no_school_rule_offers_degree_type_and_language_specific_editable_target():
    from app.domain.school_templates.thesis_length import resolve_target

    empirical = resolve_target('本科', 'empirical', 'zh-CN')
    design = resolve_target('本科', 'design', 'zh-CN')
    assert empirical['minimum'] > design['minimum'] and design['source_kind'] == 'product'
    assert resolve_target('硕士', 'empirical', 'en')['unit'] == 'words'
    assert resolve_target('博士', 'empirical', 'en')['minimum'] > resolve_target('本科', 'empirical', 'en')['minimum']
    edited = resolve_target('本科', 'empirical', 'zh-CN', override={'minimum': None, 'maximum': 7000})
    assert (edited['minimum'], edited['maximum'], edited['source_kind']) == (None, 7000, 'customer')
    assert resolve_target('', 'empirical', 'zh-CN')['draft_body_maximum'] == 15000


def test_scoped_template_counts_keep_degree_type_units_and_both_bounds():
    from app.domain.school_templates.thesis_length import resolve_target

    text = ('硕士学位论文字数一般为3～5万（英文减半），博士学位论文字数一般为6～10万。'
            '本科设计说明书正文不少于2万字，不超过3万字。Main text: at most 10,000 words.')
    parsed = merge_template_notes(dict(notes=[], sections=[], rules=[], conflicts=[]), [
        dict(id='guide', text=text, source=dict(part='word/document.xml', path='p1', text=text))])
    school = {'rules': parsed['rules'] + [dict(id='length.other', value=123)]}
    for grade, kind, language, expected in [
        ('硕士', 'empirical', 'zh-CN', ('body', None, 15000)),
        ('博士', 'review', 'zh-CN', ('body', None, 15000)),
        ('本科', 'design', 'zh-CN', ('body', None, 15000)),
        ('本科', 'empirical', 'en', ('body', None, 7500)),
    ]:
        target = resolve_target(grade, kind, language, school)
        assert (target['scope'], target['minimum'], target['maximum']) == expected
    assert resolve_target('本科', 'empirical', 'zh-CN', school)['source_kind'] == 'product'


def test_explicit_english_half_and_school_source_remain_tied_to_the_same_degree_clause():
    from app.domain.school_templates.thesis_length import resolve_target

    text = '硕士学位论文字数一般为3～5万（英文减半），博士学位论文字数一般为6～10万。'
    rules = merge_template_notes(dict(notes=[], sections=[], rules=[], conflicts=[]), [
        dict(id='guide', text=text, source=dict(part='guide', path='p', text=text))])['rules']
    target = resolve_target('硕士', 'empirical', 'en', {'rules': rules})
    assert (target['source_kind'], target['minimum'], target['maximum']) == ('draft', None, 7500)
    assert target['reference_requirements'][0]['scope'] == 'whole'
    assert target['reference_requirements'][0]['minimum'] == 15000
    assert 'additional_requirements' not in target
    assert resolve_target('博士', 'empirical', 'en', {'rules': rules})['source_kind'] == 'product'


def test_whole_paper_cap_alongside_body_minimum_survives_model_projection():
    from app.domain.school_templates.thesis_length import resolve_target

    text = '正文至少1万字。全文最多1.5万字。'
    parsed = merge_template_notes(dict(notes=[], sections=[], rules=[], conflicts=[]), [
        dict(text=text, source=dict(part='school', path='p2', text=text))])
    target = resolve_target('本科', 'design', 'zh-CN', parsed)
    assert target['scope'] == 'body' and target['minimum'] == 10000
    additional, = target['additional_requirements']
    assert additional['scope'] == 'whole' and additional['maximum'] == 15000 and additional['source'] == '全文最多1.5万字'
    base, request, _ = material(bilingual=True)
    base['thesis_context']['length_target'] = target
    bundle = build_bundle(base, request, execution_contract=contract(schema_version=3))
    wire = json.loads(json.loads(bundle['wire_json'])['input'])
    assert wire['length_target']['additional_requirements'] == [
        dict(scope='whole', language='zh-CN', unit='characters', minimum=None, maximum=15000)]


def test_legacy_bound_template_reads_unambiguous_frozen_notes_without_mutating_confirmation():
    from app.domain.school_templates.thesis_length import length_policy, resolve_target

    fixed = dict(rules=[])
    text = '正文不少于12000字。'
    analysis = dict(notes=[dict(text=text, source=dict(part='template', path='p6', text=text))])
    target = resolve_target('本科', 'empirical', 'zh-CN', length_policy(fixed, analysis))
    assert (target['minimum'], target['maximum'], target['source_kind']) == (12000, 15000, 'school')
    assert fixed == dict(rules=[])
    analysis['notes'].append(dict(text='正文不得少于15000字。', source={'part':'supplement'}))
    assert not length_policy(fixed, analysis)['rules']


def test_all_initial_draft_suggestions_and_new_or_legacy_choices():
    from app.domain.school_templates.thesis_length import SUGGESTIONS, resolve_target, validate_new_override

    for language, cap in [('zh-CN', 15000), ('en', 7500)]:
        for grade, kinds in SUGGESTIONS.items():
            for kind in kinds:
                target = resolve_target(grade, kind, language)
                assert 0 < target['minimum'] < target['maximum'] <= target['draft_body_maximum'] == cap
                assert target['source_kind'] == target['reference_requirements'][0]['source_kind'] == 'product'
        old = dict(minimum=cap + 1, maximum=cap * 2)
        validate_new_override(language, old, previous=old)
        validate_new_override(language, {'maximum': cap})
        with pytest.raises(StorageError, match='初稿') as exc:
            validate_new_override(language, old)
        assert exc.value.code == 'thesis_draft_length_limit'
        assert resolve_target('博士', 'review', language, override=old)['maximum'] == cap


def test_school_specific_scope_overrides_general_and_impossible_school_ranges_block():
    from app.domain.school_templates.thesis_length import length_state, resolve_target

    def school(text):
        return merge_template_notes(dict(notes=[], sections=[], rules=[], conflicts=[]), [
            dict(text=text, source=dict(part='school', path='p', text=text))])

    rules = school('本科论文正文不少于12000字。本科设计说明书正文不少于10000字。')
    assert resolve_target('本科', 'design', 'zh-CN', rules)['minimum'] == 10000
    assert resolve_target('本科', 'empirical', 'zh-CN', rules)['minimum'] == 12000
    rules = school('硕士论文正文不少于11000字。专业型硕士论文正文不少于8000字。')
    assert resolve_target('研究生', 'review', 'zh-CN', rules, degree_type='专业型硕士')['minimum'] == 8000
    assert resolve_target('本科', 'review', 'zh-CN', rules, degree_type='专业型硕士')['source_kind'] == 'product'
    for conflicting in ['正文不少于14000字。正文不超过12000字。', '正文不少于14000字。全文不超过12000字。']:
        rules = school(conflicting)
        state = length_state(dict(education_level='本科'), 'zh-CN', {}, rules)
        assert state['length_conflict'] and state['length_conflict_code'] == 'thesis_school_length_conflict'
        assert state['length_target']['reference_requirements']
        with pytest.raises(StorageError) as exc:
            length_state(dict(education_level='本科'), 'zh-CN', {}, rules, enforce=True)
        assert exc.value.code == 'thesis_school_length_conflict'


def test_historical_fixed_input_projects_its_original_uncapped_target():
    base, request, _ = material(bilingual=True)
    base['thesis_context']['length_target'] = dict(scope='body', language='zh-CN', unit='characters',
                                                    minimum=30000, maximum=40000)
    bundle = build_bundle(base, request, execution_contract=contract(schema_version=3))
    wire = json.loads(json.loads(bundle['wire_json'])['input'])
    assert wire['length_target'] == base['thesis_context']['length_target']
    validate_bundle(dict(bundle, base_snapshot=base, request_json=request))


def test_new_preview_for_an_old_manuscript_freezes_separate_draft_policy_and_enforces_it():
    from app.domain.manuscript_writing.school_live import compose
    from app.domain.school_templates.thesis_length import initial_preview_length
    from tests.domain.test_school_writing_live import fixture

    snapshot, _, output, _ = fixture(bilingual=True)
    base = snapshot['base_snapshot']
    original = dict(scope='body', language='zh-CN', unit='characters', minimum=30000,
                    maximum=None, source_kind='school', school_minimum=30000, school_maximum=None,
                    source='学校本地原文3万字')
    base['thesis_context']['length_target'] = original.copy()
    target = initial_preview_length(base['thesis_context'], 'zh-CN')
    frozen = contract(schema_version=3, school_draft_length=target)
    bundle = build_bundle(base, snapshot['input'], execution_contract=frozen)
    bundle['id'] = 'new-preview'
    wire = json.loads(json.loads(bundle['wire_json'])['input'])
    assert wire['length_target'] == dict(scope='body', language='zh-CN', unit='characters', minimum=None, maximum=15000)
    assert '学校本地原文' not in bundle['wire_json']
    assert bundle['execution_contract']['school_draft_length']['reference_requirements'][0]['minimum'] == 30000
    validate_bundle(dict(bundle, base_snapshot=base, request_json=snapshot['input']))
    assert base['thesis_context']['length_target'] == original
    for section in output['sections']:
        if bundle['local_manifest']['school']['chapters'][section['id']]['purpose'] in ('introduction', 'conclusion'):
            section['paragraphs'][0]['text'] = '文' * 7501
    with pytest.raises(ValueError, match='body length exceeds'):
        compose(output, snapshot, bundle, 'physical-call-id', {})


def test_general_writing_contract_caps_new_school_previews_and_preserves_signed_previews():
    from app.domain.manuscript_writing.live_execution import compose_live_candidate
    from app.domain.school_templates.thesis_length import initial_preview_length, resolve_target
    from tests.domain.test_writing_w1 import generated, request as article_request

    base, _, _ = material()
    request = article_request(document_kind='thesis')
    old = dict(scope='body', language='en', unit='words', minimum=15000, maximum=25000, source_kind='school',
               source='Local school guide', school_minimum=15000, school_maximum=25000)
    base['thesis_context']['length_target'] = old.copy()
    historical = build_bundle(base, request, execution_contract=contract(schema_version=4, document_kind='thesis'))
    historical_wire = json.loads(json.loads(historical['wire_json'])['input'])
    assert historical_wire['length_target']['maximum'] == 25000
    validate_bundle(dict(historical, base_snapshot=base, request_json=request))
    for base_target, expected_max in [(old, 7500), (resolve_target('硕士', 'design', 'en'), 6000)]:
        base['thesis_context']['length_target'] = base_target.copy()
        target = initial_preview_length(base['thesis_context'], 'en')
        frozen = contract(schema_version=4, document_kind='thesis', school_draft_length=target)
        bundle = build_bundle(base, request, execution_contract=frozen)
        wire = json.loads(bundle['wire_json'])
        assert json.loads(wire['input'])['length_target']['maximum'] == expected_max
        assert target['draft_body_maximum'] == 7500 and base['thesis_context']['length_target'] == base_target
        assert 'Local school guide' not in wire['input']
        validate_bundle(dict(bundle, base_snapshot=base, request_json=request))
        output = generated(json.loads(wire['input']))
        for section in output['sections']:
            section['paragraphs'][0]['text'] = 'a ' * 2000
        snapshot = dict(input=request, base_snapshot=base, request_id='new-staff', base_version_id='v1')
        with pytest.raises(ValueError, match='body length exceeds'):
            compose_live_candidate(output, snapshot, dict(bundle, id='new-preview'), 'call', {})
    assert 'school_draft_length' not in contract(schema_version=4, document_kind='sci')
    with pytest.raises(ValueError, match='school draft'):
        contract(schema_version=4, document_kind='sci', school_draft_length=target)
