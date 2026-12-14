"""Statistics narrative, Word projection and replay of pre-layout reports."""
from copy import deepcopy
from io import BytesIO
from types import SimpleNamespace

import pytest
from docx import Document

from app.domain.statistics_reader_reports.narrative import build_reader_output
from tests.domain.test_modeling_artifacts import roc_result
from tests.domain.test_research_reports import sample
from tests.domain.test_research_statistics_word import word as statistics_word


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None  # Pure assembly and in-memory DOCX. No database or external calls.


def inputs():
    result = roc_result()
    result['variables'] = [dict(column='A', name='sex', unit=''), dict(column='B', name='body_mass_g', unit='g')]
    result['selection'].update(method='roc_auc', task_type='roc', outcome_column='A', score_column='B',
                               positive=dict(kind='text', value='male'), negative=dict(kind='text', value='female'),
                               assumptions=dict(independent_units=True, inference_confirmed=True),
                               evaluation_role='apparent_exploratory', independence_confirmed=False,
                               missing_policy='complete_cases', score_kind='general')
    result['statistics'].update(n=333, positive_n=168, negative_n=165, auc=0.7520021645021645,
                                warnings=['auc_not_clinical_utility'], evaluation_role='apparent_exploratory')
    result['check'].update(row_count=344, valid_count=333, excluded_count=11)
    result['statistics']['confidence_interval'].update(low=None, high=None, reason='evaluation_role_not_independent')
    result['analysis_context'] = dict(plan=dict(research_request=dict(observation_structure='independent',
                                                                      study_design='Observation')))
    source = SimpleNamespace(content=dict(result=result, execution_verification='verified'))
    methods = dict(key='methods', text='legacy method {"independence_confirmed": false}', evidence=[
        dict(key='method.summary', label='ROC', value='ROC'),
        dict(key='modeling.coding', label='确认的角色、编码及声明', value='{"independence_confirmed": false}')])
    sections = [methods, dict(key='results', text='positive_n: 168; higher_is_positive; {"reason":null}'),
                dict(key='interpretation', text='auc_not_clinical_utility')]
    item = dict(result=result, figure=dict(figure_kind='roc_curve', title='ROC'),
                user_caption='User note: score_kind / positive_n', explanation=dict(sections=sections))
    return [source], [item]


@pytest.mark.parametrize('language', ['zh-CN', 'en'])
def test_reader_roc_reports_the_actual_coding_and_keeps_the_saved_explanation_unchanged(language):
    sources, items = inputs()
    frozen = deepcopy(items)
    old = build_reader_output(language, sources, items, context_schema_version=6)
    assert 'independence_confirmed' in old['figures'][0]['caption']
    assert ('见工作表' if language == 'zh-CN' else 'See worksheet') in old['narrative']['abstract']
    record = build_reader_output(language, sources, items, context_schema_version=7)
    text = '\n'.join(record['narrative'].values()) + '\n' + record['figures'][0]['caption']
    assert all(token in record['narrative']['abstract'] for token in
               ('sex', 'body_mass_g', 'male', 'female', '168', '165', '333', '0.752002'))
    assert all(token in text for token in ('344', '11', 'AUC', 'User note: score_kind / positive_n'))
    assert not any(token in text for token in ('见工作表', 'worksheet', 'independence_confirmed',
                   'higher_is_positive', 'auc_not_clinical_utility', '确认的角色', '{"', 'positive_n: 168'))
    assert ('独立验证' if language == 'zh-CN' else 'independent validation') in text
    assert ('置信区间' if language == 'zh-CN' else 'confidence interval') in text
    assert items == frozen
    assert build_reader_output(language, sources, items, context_schema_version=6) == old


def test_reader_roc_honors_reversed_labels_direction_and_an_available_interval():
    sources, items = inputs()
    result = items[0]['result']
    result['selection'].update(positive=dict(kind='number', value='0'), negative=dict(kind='number', value='1'),
                               direction='lower_is_positive', evaluation_role='held_out_validation',
                               independence_confirmed=True)
    result['statistics'].update(direction='lower_is_positive', evaluation_role='held_out_validation')
    result['statistics']['confidence_interval'].update(low=0.67, high=0.83, reason=None)
    output = build_reader_output('en', sources, items, context_schema_version=7)
    abstract = output['narrative']['abstract']
    assert 'sex = 0' in abstract and 'sex = 1' in abstract and 'lower' in abstract.lower()
    assert '0.67' in abstract and '0.83' in abstract and '95%' in abstract
    assert 'DeLong' in output['narrative']['methods_summary']


def test_statistics_word_keeps_exact_auc_and_only_actual_appendix_items(monkeypatch):
    from app.adapters import research_report_docx as document, research_results_xlsx as workbook
    from app.domain.statistics_reader_reports import render_labels

    for module, name in ((document, 'location_label'), (document, 'reader_fact_index'),
                         (document, 'build_report'), (workbook, 'WRAPPED_SHEETS'),
                         (workbook, 'reader_fact_index'), (workbook, 'build_workbook')):
        monkeypatch.setattr(module, name, getattr(module, name))
    render_labels.install(document, render_labels.labels(), workbook)
    snapshot = sample()
    content = snapshot['finding']['content']
    content.update(gaps=[], limitations=[], warnings=[])
    content['sources'][0].update(source_kind='statistics_report_context',
                                 content=dict(report_question=None, source_linked_tables=True))
    content['facts'][0].update(raw_value=0.7520021645021645, display_value='0.7520021645021645',
                               locator=dict(kind='field', field_path='statistics.auc'))
    snapshot['reader_report'] = dict(build_reader_output('zh-CN', *inputs(), context_schema_version=7),
                                     source_linked_tables=True)
    original = deepcopy(snapshot)
    doc = Document(BytesIO(document.build_report(snapshot, [])))
    text = '\n'.join(p.text for p in doc.paragraphs)
    assert '结果表与复现资料' not in text and '原始矩阵' not in text
    value = doc.tables[0].rows[1].cells[1]
    assert value.text == '0.7520021645021645' and value.width.mm >= 43
    assert value._tc.xpath('./w:tcPr/w:noWrap')
    assert snapshot == original
    content['warnings'] = ['Review original participant coding.']
    doc = Document(BytesIO(document.build_report(snapshot, [])))
    assert 'Review original participant coding.' in [p.text for p in doc.paragraphs]


@pytest.mark.parametrize('base,adapter', [
    ('cdcac4a2909ccb63ccf1c054c2d0ca300c57bcc231c5a9a21d0d54a22cec499d', 'b5f6adfba1b3119c0d67e7d0801aad22b7ddb25a5cfdb825e1cda291e42dfd63'),
    ('c99fb4f7341811536082a522c0e689e2ec7dc9b54b100a594faa85d23170609a', '5e56529c3c1d843ad08336374d18eeae0aac4b8a274f163b9630dac3df86dba9'),
    ('cdcac4a2909ccb63ccf1c054c2d0ca300c57bcc231c5a9a21d0d54a22cec499d', '20e301fdd4f0c2160403dcd2539de4580bdb716ce6480159b9dd7a4ea2102551'),
    ('c99fb4f7341811536082a522c0e689e2ec7dc9b54b100a594faa85d23170609a', 'b74dc9b1c292295112a12098a5b866d2d682c09812e5192bf44164b318611111'),
    ('cdcac4a2909ccb63ccf1c054c2d0ca300c57bcc231c5a9a21d0d54a22cec499d', 'cab1fe9f4437242527a481fdd37602afc8fb57d18ba3964ccdadd567c746db2d'),
    ('c99fb4f7341811536082a522c0e689e2ec7dc9b54b100a594faa85d23170609a', 'c9b215d572fd59def01ffdc4eb92423e706ebd2667bc20f8646ff8993c981509'),
])
def test_existing_statistics_docx_replays_with_its_original_renderer(base, adapter):
    from app.adapters.research_report_render import renderer_identity
    from app.domain.research_results.report_renderer import frozen_report_renderer, is_archived_renderer
    saved = dict(renderer_version='statistics_reader_render_v1', base=dict(renderer_identity(), code_digest=base),
                 adapter_sha256=adapter)
    assert is_archived_renderer(saved) and callable(frozen_report_renderer(saved))


def test_word_cache_key_selects_the_new_layout_but_preserves_request_identity():
    from app.domain.bioinformatics.contracts import digest
    from app.domain.statistics_reader_reports.legacy_exports import word_request_key
    question = {'question': 'ROC?'}
    old = 'word-report-v3:' + digest(['exp', 2, question])
    current = word_request_key('exp', 2, question)
    assert current.startswith('word-report-v3:') and current != old
    assert current == word_request_key('exp', 2, question)
    assert current != word_request_key('exp', 2, dict(question='Other'))
    assert current == word_request_key('exp', 2, question, {'selection': {'method': 'ols'}})
    for selection in (dict(method='paired_t'), dict(method='wilcoxon', design='paired', data_roles={'structure':'paired_long'})):
        assert current != word_request_key('exp', 2, question, {'selection': selection})
    for method, schema in [('ols', 13), ('paired_t', 15)]:
        result = dict(selection=dict(method=method))
        assert word_request_key('exp', 2, question, result) == 'word-report-v3:' + digest(['exp', 2, question, schema])
        result['analysis_context'] = dict(plan=dict(research_request=dict(study_design='Survey.')))
        assert word_request_key('exp', 2, question, result) == 'word-report-v3:' + digest(['exp', 2, question, 16])


@pytest.mark.parametrize('language,question,design,unit,fields', [
    ('zh-CN', '随访值如何分布？', '合成示例。', '一行一名模拟个体，sample_id 为唯一标识。',
     ['研究问题　随访值如何分布？', '研究设计　合成示例。', '观测单位　一行一名模拟个体，sample_id 为唯一标识。',
      '观测结构（研究者声明）　独立观测']),
    ('en', 'How did follow-up values vary?', 'Synthetic example.', 'One participant per row.',
     ['Research question — How did follow-up values vary?', 'Study design — Synthetic example.',
      'Observation unit — One participant per row.', 'Declared observation structure — Independent observations']),
])
def test_detailed_word_preserves_declaration_punctuation_and_original_report(
        language, question, design, unit, fields, statistics_word):
    sources, items = inputs()
    declaration = items[0]['result']['analysis_context']['plan']['research_request']
    declaration.update(question=question, study_design=design, observation_unit=unit)
    frozen = deepcopy(items)
    brief = dict(source='project_goal', question='ROC?')

    def read(version):
        return build_reader_output(language, sources, items, context_schema_version=version, report_question=brief)

    old, new = read(13), read(16)
    end = '。' if language == 'zh-CN' else '.'
    assert unit + end in old['narrative']['design_and_data']
    assert f'“{unit}”{end}' in old['narrative']['abstract']
    assert new['figures'] == old['figures'] and items == frozen
    assert read(13) == old
    snapshot = sample() | dict(language=language, reader_report=new)
    snapshot['finding']['content']['sources'][0].update(source_kind='statistics_report_context',
        content=dict(report_question=brief, source_linked_tables=True))
    paragraphs = [p.text for p in statistics_word(snapshot).paragraphs]
    first = paragraphs.index(fields[0])
    assert paragraphs[first:first + len(fields)] == fields
    assert f'“{unit}”' in new['narrative']['abstract']
    assert f'“{unit}”{end}' not in '\n'.join(paragraphs)
    brief['question'] = question
    assert read(16)['narrative']['design_and_data'].count(question) == 1


@pytest.mark.parametrize('lang,label', [('zh-CN', '图 1. '), ('en', 'Figure 1. ')])
def test_remove_only_the_system_assigned_figure_number(lang, label):
    sources, items = inputs()
    figure = items[0]['figure']
    figure.update(title=label + 'ROC', figure_number=1, engine={'id': 'openai_modeling_plot_v4'})
    def title(version):
        return build_reader_output(lang, sources, items, context_schema_version=version)['figures'][0]['title']
    assert title(7) == label + 'ROC'
    assert title(8) == 'ROC'
    figure['engine']['id'] = 'figure_workbench_v5'
    assert title(8) == label + 'ROC'


def test_new_roc_caption_has_no_internal_labels_and_old_one_remains_verifiable(monkeypatch):
    from app.domain import modeling_material as material
    from app.core.exceptions import StorageError
    from tests.domain.test_modeling_artifacts import external
    result = roc_result()
    rows = [{'outcome': y, 'score': score} for y, score in [(1, .9), (0, .8), (1, .7), (0, .1)]]
    data = external(result)
    old_payload, old = material.build_material(result, rows, external=data, caption_version=1)
    payload, current = material.build_material(result, rows, external=data, caption_version=2)
    assert 'held_out_validation' in old_payload['labels']['caption'] and '期望曲线' in old['caption']
    assert '留出' in current['caption'] and '高' in current['caption']
    assert not any(k in payload['labels']['caption'] for k in ['held_out_validation', '期望曲线', '云端'])
    assert payload['observations'] == old_payload['observations'] and current['statistics'] == old['statistics']
    assert 'statistics' not in payload and 'points' not in payload and 'auc' not in payload
    monkeypatch.setattr(material, 'load_input', lambda *args: {'rows': rows})
    for source in (old, current):
        figure = dict(source, method=dict(id='roc_auc', verification_scope='independent_curve_calculation'),
                      engine=dict(id='openai_modeling_plot_v4', provider='openai_code_interpreter'),
                      figure_number=1, plan_sha256='b'*64, verification={'status':'matched'},
                      external_processing=data)
        material.validate_figure_source(None, 'project', 'file', result, figure)
        with pytest.raises(StorageError):
            material.validate_figure_source(None, 'project', 'file', result, dict(figure, caption='tampered'))


def test_statistics_summary_requires_explicit_versioned_selection_and_no_figure():
    from pydantic import ValidationError
    from app.domain.statistics_reader_reports.contracts import StatisticsReportPrepareRequest
    summary = dict(kind='statistics_summary', file_id='file', analysis_run_id='run', setup_revision=1)
    def validate(selection):
        return StatisticsReportPrepareRequest.model_validate(dict(selection=selection, language='zh-CN', title='摘要'))
    assert validate(summary).selection.setup_revision == 1
    with pytest.raises(ValidationError):
        validate(dict(summary, figure_id='wrong', explanation_id='wrong'))
    with pytest.raises(ValidationError):
        validate(dict(summary, setup_revision=0))
    with pytest.raises(ValidationError):
        validate({k:v for k,v in summary.items() if k != 'setup_revision'})


@pytest.mark.parametrize('language', ['zh-CN', 'en'])
def test_pure_statistics_summary_is_labeled_and_has_no_saved_explanation_or_model(language):
    from app.domain.statistics_reader_reports.narrative import build_reader_output
    sources, items = inputs()
    items[0].update(figure=None, explanation=None)
    assert build_reader_output(language, sources, items, context_schema_version=8) is None
    result = build_reader_output(language, sources, items, context_schema_version=8, summary_only=True)
    assert result['figures'] == []
    text = '\n'.join(result['narrative'].values())
    assert all(token in text for token in ('sex', 'female', 'male', 'body_mass_g', '344', '333', '11', 'AUC'))
    assert ('未包含模型解读' if language == 'zh-CN' else 'without model interpretation') in text
    assert ('独立验证' if language == 'zh-CN' else 'independent validation') in text
    assert all(token not in text for token in ('图 1', 'Figure 1', '图解', 'Review the original figures'))
    with pytest.raises(ValueError):
        build_reader_output(language, *inputs(), context_schema_version=8, summary_only=True)

@pytest.mark.parametrize(('base', 'adapter'), [
    ('cdcac4a2909ccb63ccf1c054c2d0ca300c57bcc231c5a9a21d0d54a22cec499d', '9d1eb19ff65d7ccf67a3c2d884f3853eee05016b109b1ba37068e7200f8da804'),
    ('c99fb4f7341811536082a522c0e689e2ec7dc9b54b100a594faa85d23170609a', 'ad08bed647e9c60768f6ef4c4c5d441e204558cff97abf26cc4764bafbe675f3'),
])
def test_before_concise_methods_both_renderers_use_verified_original_bytes(base, adapter):
    from app.adapters.research_report_render import renderer_identity
    from app.domain.research_results.report_renderer import frozen_report_renderer, is_archived_renderer

    original = dict(renderer_identity(), code_digest=base)
    for identity in [original, dict(renderer_version='statistics_reader_render_v1', base=original, adapter_sha256=adapter)]:
        assert is_archived_renderer(identity)
        assert callable(frozen_report_renderer(identity))
