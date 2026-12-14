from io import BytesIO
import json
from types import SimpleNamespace

from docx import Document
import pytest

from app.domain.manuscript_writing.authorization import LiveWritingService, citation_placement_version
from app.domain.manuscript_writing.bundle import build_bundle, validate_bundle
from app.domain.manuscript_writing.frozen import contract, wire_payload
from app.domain.manuscript_writing.live_execution import compose_live_candidate, validate_live_candidate
from app.domain.sci_draft_reader import draft_content, draft_word, paragraph_text
from tests.domain.test_writing_w1 import base, generated, request


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


def material(kind='research', *, version=1):
    draft = base()
    bindings = []
    for number in (1, 2):
        title = f'Study {number}'
        bindings.append(dict(project_reference_id=f'r{number}', metadata=dict(title=title),
                             evidence=[dict(id=f'q{number}', reading_scope='abstract', quote=title)]))
        draft['references'].append(dict(project_reference_id=f'r{number}', text=title, number=number))
    draft['citation_snapshot'] = dict(paragraphs=[dict(id='original', fragments=[dict(bindings=bindings)])])
    req = request(kind, selected_evidence_ids=['q1', 'q2'])
    opts = dict(sci_citation_placement_version=version) if version else {}
    frozen = contract(schema_version=4, source_selection_version=2, **opts)
    bundle = build_bundle(draft, req, execution_contract=frozen)
    validate_bundle(dict(bundle, request_json=req, base_snapshot=draft))
    bundle['id'] = 'bundle'
    snap = dict(input=req, base_snapshot=draft, base_version_id='v1', request_id='first')
    out = generated(wire_payload(bundle['wire_json']))
    if version:
        for s in out['sections']:
            s['paragraphs'][0]['citation_anchors'] = []
    p = next(s['paragraphs'][0] for s in out['sections'] if s['id'] == 'discussion')
    p.update(text='Smith et al. observed an effect. A second study found a smaller change. Interpretation remains open.',
             evidence_aliases=['e1', 'e2'])
    if version:
        p['citation_anchors'] = [dict(sentence='an effect.', evidence_aliases=['e2']),
                                 dict(sentence='a smaller change.', evidence_aliases=['e1'])]
    return snap, bundle, out, p


@pytest.mark.parametrize('kind', ['research', 'narrative_review'])
def test_frozen_sentence_placement_reaches_reader_and_word_without_skills(kind):
    snap, bundle, out, _ = material(kind)
    schema = json.loads(bundle['wire_json'])['text']['format']['schema']['$defs']
    assert 'citation_anchors' in schema['LiveParagraph']['required']
    assert schema['CitationAnchor']['properties']['evidence_aliases']['items']['enum'] == ['e1', 'e2']
    c = compose_live_candidate(out, snap, bundle, 'call', 'synthetic_fixture')
    validate_live_candidate(c, snap, bundle)
    assert c['writing_provenance']['sci_citation_placement_version'] == 1
    para = next(s['paragraphs'][0] for s in c['sections'] if s['id'] == 'discussion')
    assert para['citations'] == [] and para['verification_status'] == 'pending'
    draft = draft_content(c, bundle['local_manifest']['evidence'])
    p = next(s['paragraphs'][0] for s in draft['sections'] if s['id'] == 'discussion')
    expected = 'Smith et al. observed an effect.[1] A second study found a smaller change.[2] Interpretation remains open.'
    assert paragraph_text(p) == expected
    assert [r['project_reference_id'] for r in draft['references']] == ['r2', 'r1']
    assert [v['citations'][0]['excerpts'][0]['id'] for v in p['parts'] if v['citations']] == ['q2', 'q1']
    assert expected in [p.text for p in Document(BytesIO(draft_word(draft, {}))).paragraphs]


def test_unversioned_output_keeps_its_paragraph_links_and_original_wire_shape():
    snap, bundle, out, _ = material(version=None)
    assert 'citation_anchors' not in bundle['wire_json']
    c = compose_live_candidate(out, snap, bundle, 'call', 'synthetic_fixture')
    validate_live_candidate(c, snap, bundle)
    draft = draft_content(c, bundle['local_manifest']['evidence'])
    p = next(s['paragraphs'][0] for s in draft['sections'] if s['id'] == 'discussion')
    assert paragraph_text(p).endswith('Interpretation remains open.[1][2]')
    assert all('citation_layout' not in part for part in p['parts'])
    assert draft_word(draft, {}) == draft_word(draft_content(c, bundle['local_manifest']['evidence']), {})


@pytest.mark.parametrize('version', [1, 2])
def test_human_correction_without_a_literature_claim_drops_old_suggestions(version):
    from copy import deepcopy
    from app.domain.literature.service import digest
    from app.domain.manuscript_writing.live_review_candidate import body_digest, prepare
    from app.domain.manuscript_writing.live_review_contracts import ScientificReviewRequest

    snap, bundle, out, _ = material(version=version)
    raw = compose_live_candidate(out, snap, bundle, 'call', 'synthetic_fixture')
    updated = deepcopy(raw)
    decisions = []
    for s in updated['sections']:
        if s['id'] == 'references':
            continue
        for p in s['paragraphs']:
            corrected = 'A study-specific transition.' if s['id'] == 'discussion' else None
            if corrected:
                p['text'] = corrected
            decisions.append(dict(paragraph_id=p['id'], text_sha256=digest(p['text']), corrected_text=corrected,
                                  classification='non_claim', scientific_basis='Manually reviewed.', numeric_bindings=[]))
    body = ScientificReviewRequest.model_validate(dict(schema_version=2,candidate_sha256=digest(raw), paragraphs=decisions,
        consistency=dict(body_sha256=body_digest(updated),
                         title=dict(subject=True,direction=True,strength=True,basis='Body compared'),
                         abstract=dict(objective=True,methods=True,key_results=True,conclusion=True,basis='Body compared'))))
    reviewed, _ = prepare(raw, snap, bundle, body.model_dump(mode='json'), None)
    d = draft_content(reviewed, bundle['local_manifest']['evidence'])
    assert not d['references']
    p = next(s['paragraphs'][0] for s in d['sections'] if s['id']=='discussion')
    assert paragraph_text(p) == 'A study-specific transition.'


@pytest.mark.parametrize('ending,aliases', [('not present.', ['e2']), ('observed an', ['e2']),
                                            ('an effect.', ['e1']), ('an effect.', ['fiction'])])
def test_unlocatable_or_unaccounted_evidence_is_never_attached_to_last_sentence(ending, aliases):
    snap, bundle, out, p = material()
    p['citation_anchors'][0] = dict(sentence=ending, evidence_aliases=aliases)
    with pytest.raises(ValueError):
        compose_live_candidate(out, snap, bundle, 'call', 'synthetic_fixture')


def test_unique_chinese_ending_adjacent_to_punctuation_is_recoverable_but_a_decimal_or_duplicate_is_not():
    from app.domain.manuscript_writing.sci_citations import ordered_anchors

    p = dict(text='平均值为 3.14。该项研究的变化更小。仍应结合随访时长解读。', evidence_aliases=['e1'],
             citation_anchors=[dict(sentence='变化更小', evidence_aliases=['e1'])])
    assert ordered_anchors(p) == [dict(sentence='变化更小。', evidence_aliases=['e1'])]
    p['citation_anchors'][0]['sentence'] = '为 3.'
    with pytest.raises(ValueError):
        ordered_anchors(p)
    p.update(text='观察结果一致。两组不同。观察结果一致。')
    p['citation_anchors'][0]['sentence'] = '结果一致。'
    with pytest.raises(ValueError):
        ordered_anchors(p)


@pytest.mark.parametrize('version', [1, 2])
@pytest.mark.parametrize('scoped', [True, False])
def test_revision_supplies_prior_anchors_and_renders_new_ones(scoped, version):
    snap, first, out, p = material(version=version)
    candidate = compose_live_candidate(out, snap, first, 'call', 'synthetic_fixture')
    changes = dict(target_sections=['discussion']) if scoped else {}
    req = request(selected_evidence_ids=['q1','q2'], revision_of_request_id='parent',
                  instructions='Describe the second finding more precisely.', **changes)
    parent = dict(candidate_json=candidate, base_version_id='v1', request_json=snap['input'], published_revision=None)
    svc = SimpleNamespace(writing=SimpleNamespace(row=lambda *_: (parent, {'status':'succeeded'})))
    sections = LiveWritingService.revision_sections(svc, None, 'p', 'm', 'v1', req)
    assert citation_placement_version(candidate) == version
    frozen = contract(schema_version=4, source_selection_version=2, sci_citation_placement_version=version,
                      response_stream=True if scoped else None)
    revised = build_bundle(snap['base_snapshot'], req, execution_contract=frozen, revision_sections=sections)
    revised['id'] = 'second'
    validate_bundle(dict(revised, request_json=req, base_snapshot=snap['base_snapshot']))
    payload = wire_payload(revised['wire_json'])
    old = next(s['paragraphs'][0] for s in payload['original_draft'] if s['id']=='discussion')
    assert old['citation_anchors'] == p['citation_anchors']
    if scoped:
        out['sections'] = [s for s in out['sections'] if s['id']=='discussion']
        p['id'] = old['id']
    p['text'] = 'The second report found a smaller change. These studies address different endpoints.'
    p.update(evidence_aliases=['e1'], citation_anchors=[dict(sentence='a smaller change.', evidence_aliases=['e1'])])
    next_snap = dict(snap, input=req, request_id='second')
    result = compose_live_candidate(out, next_snap, revised, 'call2', 'synthetic_fixture')
    validate_live_candidate(result, next_snap, revised)
    assert result['writing_provenance']['sci_citation_placement_version'] == version
    d = draft_content(result, revised['local_manifest']['evidence'])
    rendered = next(s['paragraphs'][0] for s in d['sections'] if s['id']=='discussion')
    expected = 'The second report found a smaller change.[1] These studies address different endpoints.'
    assert paragraph_text(rendered) == expected
    assert expected in [p.text for p in Document(BytesIO(draft_word(d, {}))).paragraphs]
    [cite] = rendered['parts'][0]['citations']
    assert cite['project_reference_id'] == 'r1' and [e['id'] for e in cite['excerpts']] == ['q1']
    if scoped:
        assert [s for s in result['sections'] if s['id']!='discussion'] == [s for s in candidate['sections'] if s['id']!='discussion']


def test_citation_layout_is_versioned_and_cannot_upgrade_a_historical_revision():
    assert citation_placement_version(None) == 2
    assert citation_placement_version({}) == 1
    assert citation_placement_version({'writing_provenance': {'sci_citation_placement_version': 1}}) == 1


@pytest.mark.parametrize('kind', ['research', 'narrative_review'])
def test_citation_layout_changes_new_word_only_and_preserves_exact_sentence_and_sources(kind):
    from copy import deepcopy
    from app.domain.literature_assistance.draft_review import DraftSelection, select_material
    text = '应保留核对记录。Kim提出另一种方法。'
    before = '应保留核对记录。[1]Kim提出另一种方法。[2]'
    after = '应保留核对记录[1]。 Kim提出另一种方法[2]。'
    for version, expected in [(1, before), (2, after)]:
        snapshot, bundle, output, original = material(kind, version=version)
        original.update(text=text, citation_anchors=[
            dict(sentence='应保留核对记录。', evidence_aliases=['e2']),
            dict(sentence='Kim提出另一种方法。', evidence_aliases=['e1']),
        ])
        candidate = compose_live_candidate(output, snapshot, bundle, 'call', 'synthetic_fixture')
        validate_live_candidate(candidate, snapshot, bundle)
        data = draft_content(candidate, bundle['local_manifest']['evidence'])
        para = next(s['paragraphs'][0] for s in data['sections'] if s['id']=='discussion')
        assert ''.join(p['text'] for p in para['parts']) == text
        assert paragraph_text(para) == expected
        assert [r['project_reference_id'] for r in data['references']] == ['r2','r1']
        selection = DraftSelection(section_id='discussion', paragraph_id=para['id'], part_index=0,
                                   reference_id='r2', sentence='应保留核对记录。', evidence_ids=['q2'])
        material_for_check = select_material(data, selection)
        assert material_for_check['sentence'] == '应保留核对记录。'
        assert material_for_check['reference']['number'] == 1 and material_for_check['evidence'][0]['id'] == 'q2'
        word = draft_word(data, {})
        assert expected in [p.text for p in Document(BytesIO(word)).paragraphs]
        if version == 1:
            legacy = deepcopy(data)
            old = next(s['paragraphs'][0] for s in legacy['sections'] if s['id']=='discussion')
            assert all('citation_layout' not in v for v in old['parts'])
            old['parts'] = [dict(text=before, citations=[])]
            assert word == draft_word(legacy, {})
            assert word == draft_word(draft_content(candidate, bundle['local_manifest']['evidence']), {})


def test_rendering_does_not_touch_literal_numbers_or_insert_spaces_between_shared_markers():
    from app.domain.sci_draft_reader import citation_layout
    parts = [dict(text='Literal [6].', citations=[dict(number=1),dict(number=2)]),
             dict(text='Kim also reported this.', citations=[dict(number=2)]),
             dict(text=' Another sentence.', citations=[])]
    citation_layout(parts)
    assert paragraph_text(dict(parts=parts)) == 'Literal [6].[1][2] Kim also reported this.[2] Another sentence.'
    assert parts[0]['text'] == 'Literal [6].'
