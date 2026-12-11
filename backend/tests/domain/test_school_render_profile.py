from copy import deepcopy
from types import SimpleNamespace

import pytest

from app.domain.literature.service import digest
from app.domain.manuscript_writing.language_service import LanguageReviewService
from app.domain.school_templates import bsu_gs501


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


@pytest.mark.parametrize('official,frozen_renderer,uses_gs501', [
    (True, None, True),
    (True, 'renderer+bsu_gs501_submission_v1+bsu_gs501_pagination_v3', True),
    (True, 'renderer+default-word-fonts-v1', False),
    (False, None, False),
])
def test_formal_language_review_uses_the_confirmed_template_bytes(monkeypatch, official, frozen_renderer, uses_gs501):
    confirmation = {'format_profile': None, 'analysis_sha256': 'a' * 64}
    template_sha = bsu_gs501.TEMPLATE_SHA256 if official else 'b' * 64
    candidate = dict(thesis_context=dict(confirmation=confirmation, confirmation_sha256=digest(confirmation),
                                       source_files=[dict(role='template', sha256=template_sha)]),
                     writing_provenance={}, results_groups=[])
    original = deepcopy(candidate)
    service = LanguageReviewService.__new__(LanguageReviewService)
    service.assets = SimpleNamespace(directory=None)
    service.store = SimpleNamespace(user_id='owner')
    service.manuscripts = SimpleNamespace(school_options=lambda *args: {}, school_analysis=lambda *args, **kwargs: {})
    monkeypatch.setattr('app.domain.manuscript_writing.language_service.figure_materials', lambda *args: ({}, []))
    reads = []

    def read_template(_assets, rendering_snapshot):
        assert bsu_gs501.selected(rendering_snapshot)
        reads.append(rendering_snapshot)
        return b'official template'

    monkeypatch.setattr(bsu_gs501, 'read_submission_template', read_template)
    monkeypatch.setattr('app.domain.manuscript_writing.school_language.inventory',
                        lambda *args, **kwargs: ([kwargs['school_template']], {}))
    body = dict(schema_version=3, review_id='review', review_sha256='sha', edits=[], figure_versions=[], school={})
    frozen = dict(docx_renderer_version=frozen_renderer) if frozen_renderer else None
    projected, template = service.prepare(None, 'project', dict(id='review', review_sha256='sha',
                                              reviewed_candidate_json=candidate), body, frozen_render=frozen)

    assert candidate == original
    assert projected['thesis_context'] == original['thesis_context']
    assert bsu_gs501.selected(projected) is uses_gs501
    assert bool(reads) is (uses_gs501 and frozen is None)
    assert template == [b'official template' if reads else None]
