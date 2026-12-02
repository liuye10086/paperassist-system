"""Deterministic checks on the customer's staged school draft, without a provider."""
import json
import pytest

from app.domain.manuscript_writing import school_chapter_plan as plan
from app.domain.manuscript_writing.bundle import build_bundle
from app.domain.manuscript_writing.frozen import contract
from tests.domain.test_school_writing_live import material


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


def payload(*, low=1800, high=2500):
    base, request, _ = material(True)
    base['thesis_context']['length_target'] = dict(scope='body', unit='characters', language='zh-CN', minimum=low, maximum=high)
    frozen = contract(schema_version=3, school_presentation_version='school-presentation-v2')
    data = json.loads(json.loads(build_bundle(base, request, execution_contract=frozen)['wire_json'])['input'])
    plan.add_chapter_plan(data)
    return data


def paragraph(alias, text, binding=None):
    return dict(id=alias+'-p1', text=text, source_aliases=[], evidence_aliases=[], citation_anchors=[],
                study_numeric_bindings=[binding] if binding else [])


def test_plan_allocates_the_body_only_and_writes_both_abstracts_last():
    data = payload()
    schedule = data['chapter_plan']
    body, abstracts = schedule['steps'][:-1], schedule['steps'][-1]
    assert len(body) == 4 and all(s['kind'] == 'body' for s in body)
    assert [s['aliases'][0] for s in body] == [c['alias'] for c in data['chapters'] if c['purpose'] != 'abstract']
    assert 1800 <= sum(s['target'] for s in body) == schedule['body_target'] <= 2500
    assert abstracts['aliases'] == [c['alias'] for c in data['chapters'] if c['purpose'] == 'abstract']
    assert abstracts['target'] is None
    assert 'chapter_plan' not in payload(low=None, high=300)
    cap_only = payload(low=None, high=15000)['chapter_plan']
    assert 0 < cap_only['body_target'] < 15000


def test_scoped_step_reads_finalized_body_and_checks_abstracts_against_its_result():
    data = payload()
    steps = data['chapter_plan']['steps']
    binding = dict(source_alias='c1', fact_path='/numbers/0', value='12')
    data['numeric_context'] = [dict(alias='c1', location='reported_results', origin='user_provided',
                                    values=[dict(fact_path='/numbers/0', value='12'),dict(fact_path='/numbers/1', value='99')])]
    for chapter in data['chapters']:
        chapter['allowed_context_aliases'] = ['c1']
    complete = []
    for i, task in enumerate(steps[:-1]):
        alias = task['aliases'][0]
        is_result = next(c['purpose'] for c in data['chapters'] if c['alias'] == alias) == 'results'
        section = dict(id=alias, paragraphs=[paragraph(alias, '文'*task['target']+('12。' if is_result else '。'), binding if is_result else None)])
        complete.append(plan.step_output(data,i,dict(sections=[section]),complete))
    last = len(complete)
    current = plan.step_payload(data,last,complete)
    assert [c['alias'] for c in current['chapters']] == steps[-1]['aliases']
    assert any('12' in str(s['paragraphs']) for s in current['completed_body'])
    assert 'chapter_plan' not in current
    def abstracts(first, second):
        sections = []
        for alias,value in zip(steps[-1]['aliases'], (first, second), strict=True):
            b = (dict(binding, value='99', fact_path='/numbers/1') if value == '99' else binding) if value else None
            sections.append(dict(id=alias, paragraphs=[paragraph(alias, '观察记录。'+(value or ''), b)]))
        info=data['draft_presentation']
        return dict(sections=sections, presentation=dict(english_title='Observations',
                    keywords=[dict(id=v['id'],values=['study']) for v in info['abstracts']],chapter_titles=[],figure_titles=[]))
    for result in (abstracts('12', '99'), abstracts(None,None), abstracts('12',None)):
        with pytest.raises(ValueError, match='abstract'):
            plan.step_output(data,last,result,complete)
    joined = plan.assemble_outputs(data,[*complete,plan.step_output(data,last,abstracts('12','12'),complete)])
    assert [s['id'] for s in joined['sections']] == [c['alias'] for c in data['chapters']]
    for item in complete:
        for section in item['sections']:
            section['paragraphs'][0]['study_numeric_bindings'] = []
            section['paragraphs'][0]['text'] = '所观察的组织保留原有层次。'
    assert plan.step_output(data,last,abstracts(None,None),complete)['presentation']['english_title'] == 'Observations'


def test_rejected_short_chapter_identifies_its_actual_body_count_for_a_local_retry():
    data = payload()
    alias = data['chapter_plan']['steps'][0]['aliases'][0]
    with pytest.raises(ValueError, match='1 .*characters'):
        plan.step_output(data,0,dict(sections=[dict(id=alias,paragraphs=[paragraph(alias,'字')])]),[])
    size = data['chapter_plan']['steps'][0]['target']
    with pytest.raises(plan.ChapterValidationError, match='figure or table'):
        plan.step_output(data,0,dict(sections=[dict(id=alias,paragraphs=[paragraph(alias,'字'*size+'，见图 99。')])]),[])


def test_one_long_chapter_is_continued_in_parts_and_combines_duplicate_local_paragraph_ids():
    data = payload(low=14000, high=15000)
    data.pop('chapter_plan')
    chapter = next(c for c in data['chapters'] if c['purpose'] == 'results')
    data['chapters'] = [chapter]
    plan.add_chapter_plan(data)
    steps = data['chapter_plan']['steps']
    assert len(steps) > 1 and [s['part'] for s in steps] == list(range(1,len(steps)+1))
    assert sum(s['minimum'] for s in steps) == 14000 and sum(s['maximum'] for s in steps) == 15000
    assert sum(s['target'] for s in steps) == 14500
    outputs = [dict(sections=[dict(id=chapter['alias'],paragraphs=[paragraph(chapter['alias'],f'研究观察段落{idx}')])]) for idx in range(len(steps))]
    final = plan.assemble_outputs(data,outputs)
    assert len(final['sections']) == 1
    paragraphs = final['sections'][0]['paragraphs']
    assert [p['text'] for p in paragraphs] == [o['sections'][0]['paragraphs'][0]['text'] for o in outputs]
    assert len({p['id'] for p in paragraphs}) == len(steps)


def test_large_abstract_input_keeps_finalized_prose_and_drops_duplicate_source_table():
    from app.adapters.models.openai_responses import canonical_payload
    from app.domain.manuscript_writing.frozen import wire_parts, wire_payload, validate_wire
    data = payload()
    data['sources'][0]['result_tables'] = [dict(columns=['Measure'],rows=[['observed data '*30] for _ in range(60)])]
    frozen = contract(schema_version=3,school_presentation_version='school-presentation-v2')
    original = canonical_payload(dict(model=frozen['policy']['model'], background=True, store=True,service_tier='default',
        input=canonical_payload(data), max_output_tokens=12000, **wire_parts(frozen,data)))
    body = data['chapter_plan']['steps'][:-1]
    completed = [dict(sections=[dict(id=s['aliases'][0],paragraphs=[paragraph(s['aliases'][0], '核验后的正文。'*80)])]) for s in body]
    # Enough space for the parent and for the body alone, but not for duplicated raw records plus final prose.
    frozen['max_input_allowance'] = len(original.encode())+frozen['protocol_allowance']+100
    wire = plan.step_wire(original,frozen,len(body),completed)
    child = wire_payload(wire)
    validate_wire(wire, frozen)
    assert len(child['completed_body']) == len(body)
    assert child['completed_body'][-1]['paragraphs'] == ['核验后的正文。'*80]
    assert 'result_tables' not in child['sources'][0]


def test_confirmed_abstract_guidance_only_targets_its_own_language_and_remains_advisory():
    base,request,_ = material(True)
    ctx = base['thesis_context']
    ctx['confirmation']['rules'].append(dict(id='abstract.word_count',value='300-1000字',
        source=dict(text='中文摘要通常为300至1000字，必要时可略多。私人姓名。')))
    rules = plan.abstract_length_guidance(ctx)
    assert rules == [dict(language='zh-CN',value='300-1000字')]
    target = dict(scope='body',language='zh-CN',unit='characters',minimum=None,maximum=15000)
    def preview(target):
        frozen = contract(schema_version=3,school_chapter_plan_version=1,school_presentation_version='school-presentation-v2',
                          school_draft_length=target)
        return json.loads(json.loads(build_bundle(base,request,execution_contract=frozen)['wire_json'])['input'])
    assert 'abstract_length_guidance' not in preview(target)
    new = preview(dict(target,abstract_length_guidance=rules))
    assert new['abstract_length_guidance'] == rules and '私人姓名' not in str(new)
    step = new['chapter_plan']['steps'][-1]
    guidance = plan.writing_instructions(dict(new,chapter_step=step))
    assert 'advisory' in guidance


def test_new_short_school_draft_checks_the_requested_floor_on_the_composed_body():
    from tests.domain.test_school_writing_live import fixture
    from app.domain.manuscript_writing.live_execution import compose_live_candidate
    snap,previous,output,_ = fixture(True)
    target=dict(scope='body', language='zh-CN', unit='characters',minimum=500,maximum=800,draft_body_maximum=15000)
    frozen=contract(schema_version=3,school_chapter_plan_version=1,school_draft_length=target)
    bundle=build_bundle(snap['base_snapshot'],snap['input'],execution_contract=frozen)
    bundle['id']='school-short'
    with pytest.raises(ValueError, match='minimum'):
        compose_live_candidate(output,snap,bundle,'c1','synthetic_fixture')
    assert compose_live_candidate(output,snap,previous,'c1','synthetic_fixture')


def test_new_prose_policy_assigns_inference_limits_to_discussion_and_reports_author_observations_directly():
    from app.domain.manuscript_writing.frozen import wire_parts
    data = payload()
    data['numeric_context'].append(dict(alias='c9',location='reported_results',values=[]))
    old=contract(schema_version=3,school_chapter_plan_version=1,school_presentation_version='school-presentation-v2')
    new=contract(schema_version=3,school_chapter_plan_version=2,school_presentation_version='school-presentation-v2')
    legacy=wire_parts(old,data)['instructions']
    assert 'Keep the attribution' in legacy
    assert 'Keep the attribution' not in wire_parts(new,dict(data,chapter_guidance_revision=2))['instructions']
    data['chapter_guidance_revision']=2
    first=plan.step_payload(data,0,[])
    assert 'inferential limitation' in plan.writing_instructions(first)


@pytest.mark.parametrize('revision', [2,3])
@pytest.mark.parametrize(('unit','token'), [('characters','字'),('words','word ')])
def test_exact_body_target_can_borrow_between_chapters_and_reserves_a_reasonable_conclusion(unit, token, revision):
    data = payload(low=5000,high=5000)
    data['length_target'].update(unit=unit, language='en' if unit=='words' else 'zh-CN')
    data['chapter_guidance_revision']=revision
    data.pop('chapter_plan')
    plan.add_chapter_plan(data)
    schedule=data['chapter_plan']
    assert schedule['allocation']=='remaining_body'
    body=[s for s in schedule['steps'] if s['kind']=='body']
    accepted=[]
    written=0
    for i,part in enumerate(body):
        current=plan.step_payload(data,i,accepted)['chapter_step']
        if i==0:
            assert current['minimum'] < current['target'] < current['maximum']
        n=current['maximum'] if i==0 else current['target']
        def result(size):
            alias=part['aliases'][0]
            return dict(sections=[dict(id=alias,paragraphs=[paragraph(alias,token*size)])])
        if i==len(body)-1:
            assert current['minimum']==n==current['maximum']==5000-written
            assert part['minimum']<=n<=part['maximum'] and n>=part['target']*.85
            with pytest.raises(plan.ChapterValidationError):
                plan.step_output(data,i,result(n-1),accepted)
        accepted.append(plan.step_output(data,i,result(n),accepted))
        written+=n
    assert written==5000


@pytest.mark.parametrize(('unit','token'), [('characters','字'),('words','w ')])
def test_wide_range_accepts_a_complete_shorter_result_when_the_regular_conclusion_can_reach_the_body_range(unit, token):
    data = payload(low=5000,high=7000)
    data['length_target'].update(unit=unit, language='en' if unit=='words' else 'zh-CN')
    data['chapter_guidance_revision']=3
    plan.add_chapter_plan(data)
    schedule=data['chapter_plan']
    assert schedule['allocation']=='remaining_body'
    # Simulate an ordinary-length result that came in below its chapter's planning band.
    accepted=[]
    result_index=next(i for i,s in enumerate(schedule['steps'])
                      if any(c['purpose']=='results' and c['alias'] in s['aliases'] for c in data['chapters']))
    def complete(i, size):
        alias=schedule['steps'][i]['aliases'][0]
        return plan.step_output(data,i,dict(sections=[dict(id=alias,paragraphs=[paragraph(alias,token*size)])]),accepted)
    for i in range(result_index):
        accepted.append(complete(i,schedule['steps'][i]['maximum']))
    current=plan.step_payload(data,result_index,accepted)['chapter_step']
    assert current['acceptance_minimum'] < current['minimum']
    accepted.append(complete(result_index, current['minimum']-80))
    for i,s in enumerate(schedule['steps'][result_index+1:], result_index+1):
        if s['kind']!='body':
            break
        current=plan.step_payload(data,i,accepted)['chapter_step']
        with pytest.raises(plan.ChapterValidationError):
            complete(i,current['acceptance_maximum']+1)
        accepted.append(complete(i,current['target']))
    counts=[plan._count(o['sections'][0]['paragraphs'][0]['text'],unit) for o in accepted]
    assert 5000 <= sum(counts) <= 7000


def test_literature_review_heading_reserves_study_observations_for_the_later_results_chapter():
    data=payload()
    data['chapter_guidance_revision']=3
    body=[c for c in data['chapters'] if c['purpose']!='abstract']
    body[0].update(title='2 文献综述',purpose='discussion')
    plan.add_chapter_plan(data)
    current=plan.step_payload(data,0,[])
    assert current['chapter_step']['separate_results_follow']
    assert 'Reserve this study’s exact observations' in plan.writing_instructions(current)
    body[0]['title']='讨论'
    discussion=plan.step_payload(data,0,[])
    assert 'separate_results_follow' not in discussion['chapter_step']
    assert 'inferential limitation' in plan.writing_instructions(discussion)
