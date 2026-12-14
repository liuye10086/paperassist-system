from copy import deepcopy

import pytest

from app.adapters.research_method_text import present_method, reader_method


DISPERSION_WARNING = (
    'As the residual degrees of freedom is less than 3, the distribution of log dispersions '
    'is especially asymmetric and likely to be poorly estimated by the MAD.'
)


def method(kind, **parameters):
    return dict(id='insight-method-bulk', executed=True,
                source=dict(source_kind='bio_insight_result_version', source_id='result', sha256='a' * 64),
                parameters=dict(frozen_config=dict(schema_version=2, kind=kind, mode='bulk_counts',
                                                   bulk_model='shared_wald_v1'), **parameters))


@pytest.mark.parametrize('lang,label', [('zh-CN', '残差自由度'), ('en', 'Residual degrees of freedom')])
@pytest.mark.parametrize('detailed', [False, True])
def test_dispersion_caveat_keeps_recorded_df_and_raw_warning(lang, label, detailed):
    m = method('comparison', model_diagnostics=[dict(rank=5, residual_degrees_freedom=3,
               warnings=[DISPERSION_WARNING, 'another warning'])])
    saved = deepcopy(m)
    text = ' '.join(reader_method(m, lang, detailed=detailed)['paragraphs'])
    assert 'less than 3' not in text and 'MAD' in text and 'another warning' in text
    assert (label + ' 3' in text if not detailed else 'residual degrees freedom: 3' in text)
    assert DISPERSION_WARNING in ' '.join(present_method(m, lang)['paragraphs'])
    assert m == saved


def test_smaller_df_keeps_applicable_warning():
    m = method('comparison', model_diagnostics=[dict(residual_degrees_freedom=2, warnings=[DISPERSION_WARNING])])
    assert DISPERSION_WARNING in reader_method(m, 'en')['paragraphs']


@pytest.mark.parametrize('kind', ['ora', 'gsea_prerank'])
def test_resource_source_link_is_not_a_field_label(kind):
    source = dict(name='Ensembl2Reactome_All_Levels', url='https://example.org/Ensembl2Reactome_All_Levels.txt')
    resource = dict(resource_id='928e1d04-4d8e-5959-a4d3-b2da510f5b98', source=source)
    m = method(kind, resources=[resource])
    text = ' '.join(reader_method(m, 'zh-CN')['paragraphs'])
    assert source['url'] in text and 'name: ' + source['name'] in text
    assert 'resource id:' not in text and resource['resource_id'] not in text
    assert resource['resource_id'] in ' '.join(present_method(m, 'en')['paragraphs'])


@pytest.mark.parametrize('base,wrapper', [
    ('f5ae7992eab51b7fd294e6edf7bf0cafa39ca7feb7cc8c3a2da7287b7de1500a', '00319a48eb7324b5b8d1f24c4d0ba74984b2076b24b46e4901def812aef7da53'),
    ('4dbcbfbe6a73494bfb18cb419285c418a6602923f0f39a1495cf3abc96c4d6b2', '1fd9e27c50011ff576cb3999e6d223fac617cfdc6b60789c877e8535db9e1648'),
    ('efdd139fbd305de6b458a93783881f080759d8ec22d34b76f21ccaf929a29bed', '1fd9e27c50011ff576cb3999e6d223fac617cfdc6b60789c877e8535db9e1648'),
])
def test_both_prior_renderers_preserve_original_source_bytes(base, wrapper):
    from app.adapters.research_report_render import renderer_identity
    from app.domain.research_results.report_renderer import frozen_report_renderer, is_archived_renderer

    old = dict(renderer_identity(), code_digest=base)
    for identity in (old, dict(renderer_version='statistics_reader_render_v1', base=old, adapter_sha256=wrapper)):
        assert is_archived_renderer(identity)
        assert callable(frozen_report_renderer(identity))
