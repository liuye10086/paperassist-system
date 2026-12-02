from copy import deepcopy
from hashlib import sha256
from io import BytesIO

from docx import Document
from PIL import Image
import pytest

from app.domain.research_intake.sci_resources import SciResourcesWrite, resolve_placements
from app.domain.sci_draft_reader import draft_content, draft_word


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


def test_sci_placement_accepts_an_optional_title_separate_from_the_asset_name_and_caption():
    source = dict(id='image', title='data.png', source_kind='original', sha256='a' * 64, preview_url='url')
    chapter = dict(id='results', label='Results')
    placement = dict(figure_id='image', chapter_id='results', caption='All marks represent observations.')
    edit = SciResourcesWrite.model_validate(dict(expected_revision=1, placements=[dict(placement, title='Observed mass')]))
    assert edit.placements[0].title == 'Observed mass'
    resolved, = resolve_placements([chapter], [source], [edit.placements[0].model_dump()], sci_titles=True)
    assert (resolved['title'], resolved['caption']) == ('Observed mass', placement['caption'])
    unnamed, = resolve_placements([chapter], [source], [placement], sci_titles=True)
    assert unnamed['title'] == '' and unnamed['caption'] == placement['caption']
    assert source['title'] == 'data.png'
    assert resolve_placements([chapter], [source], [placement])[0]['title'] == 'data.png'


def test_new_writing_from_an_old_base_projects_titles_without_replacing_the_frozen_original():
    from app.domain.manuscript_writing.bundle import build_bundle, validate_bundle
    from app.domain.manuscript_writing.frozen import contract, wire_payload
    from tests.domain.test_writing_w1 import base, request

    draft = base()
    draft['sources'] = [dict(id='img', kind='original', role='image_observation', label='upload.png', content={})]
    draft['results_groups'] = [dict(id='img-group', title='Group', paragraphs=[], tables=[], figures=[
        dict(id='img', number=1, title='upload.png', caption='Measured masses.', caption_status='supplied',
             panels=[], source_ids=['img'])])]
    selection = request(selected_source_ids=['img'])
    for fields, expected in [({}, 'upload.png'), ({'sci_figure_title_version': 1}, '')]:
        frozen = contract(schema_version=4, document_kind='sci', **fields)
        bundle = build_bundle(draft, selection, execution_contract=frozen)
        row = dict(bundle, base_snapshot=draft, request_json=selection)
        assert validate_bundle(row) == row
        figure, = wire_payload(bundle['wire_json'])['illustrations']
        assert figure['title'] == expected and figure['caption'] == 'Measured masses.'
    assert draft['results_groups'][0]['figures'][0]['title'] == 'upload.png'


def test_frozen_registered_plot_recovers_its_source_title_and_caption_from_old_display_defaults():
    from app.domain.manuscripts.sci_figure_titles import project_figure_titles

    source = dict(id='plot', kind='figure', label='Registered plot', content={
        'title': 'Measured body mass', 'caption': 'Dots represent measured mass in grams.'})
    figure = dict(id='plot', source_ids=['plot'], title='Research image',
                  caption='Author-supplied illustration.', caption_status='source')
    result = project_figure_titles(dict(sources=[source], results_groups=[dict(figures=[figure])]))
    projected, = result['results_groups'][0]['figures']
    assert projected['title'] == source['content']['title']
    assert projected['caption'] == source['content']['caption']


@pytest.mark.parametrize('kind,section', [('research', 'results'), ('narrative_review', 'themes')])
@pytest.mark.parametrize(('kind_source', 'explicit', 'legend', 'heading'), [
    ('original', 'Within-nest body mass', 'Contrast at 0.5 g intervals.', 'Within-nest body mass'),
    ('original', None, 'Observed differences at 0.5 g. Dots show pairs.', ''),
    ('original', None, '', ''),
    ('research_figure_version', None, 'Dots show pairs.', 'Registered contrasts'),
])
def test_reader_and_word_share_the_frozen_sci_title_and_show_a_caption_only_once(kind, section, kind_source, explicit, legend, heading):
    from app.domain.manuscripts.sci_figure_titles import project_figure_titles

    picture = BytesIO()
    Image.new('RGB', (5, 5), 'blue').save(picture, format='PNG')
    raw = picture.getvalue()
    source_title = 'data.png' if kind_source == 'original' else 'Registered contrasts'
    image = dict(id='f', number=1, title=source_title, caption=legend or 'Author-supplied illustration.',
                 caption_status='supplied' if legend else 'missing', source_ids=['f'], panels=[], sha256=sha256(raw).hexdigest())
    placement = dict(figure_id='f', chapter_id=section, title=explicit or source_title, caption=legend, source_kind=kind_source)
    group = dict(id='g', title='Figure', figures=[image], tables=[], paragraphs=[], illustration_chapter_id=section)
    snap = dict(title='Study', article_type=kind, output_language='en', references=[], results_groups=[group],
                sections=[dict(id=section, result_group_ids=[], paragraphs=[])],
                paper_plan=dict(kind=kind, sci_figures=[placement], sections=[], materials=[], combine_review_topics=True),
                sources=[dict(id='f', kind=kind_source, label=source_title, content=dict(source=dict(filename='data.png')))])
    original = deepcopy(snap)
    projected = project_figure_titles(snap)
    assert snap == original
    reader = draft_content(projected, {})
    figure = reader['sections'][0]['groups'][0]['figures'][0]
    assert (figure['title'], figure['caption']) == (heading, legend)
    document = Document(BytesIO(draft_word(reader, {'f': raw})))
    captions = [p.text for p in document.paragraphs if p.style.name == 'Caption']
    assert captions == (['Figure 1  ' + heading, legend] if heading and legend else
                        ['Figure 1  ' + (heading or legend)] if heading or legend else ['Figure 1'])
