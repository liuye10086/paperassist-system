"""Deployment-selected reader policy and prices."""
import json

from app.core.config import local_config
from app.core.exceptions import StorageError
from app.domain.explanation_policy import _small_text
from app.domain.model_usage.contracts import ModelPolicy, MAX_MICRO_USD
from app.domain.model_usage.gateway import input_digest
from app.domain.model_usage.pricing import reserve_micro_usd
from .content import STANDARD_VERSION, binding_digest, canonical, input_text_bytes, instructions


def real_calls_enabled():
    return str(local_config().get('PAPERASSIST_READER_REPORT_MODEL_ENABLED', '0')).strip() == '1'


def configuration():
    try:
        settings = local_config()
        path = settings.get('PAPERASSIST_READER_REPORT_POLICY_FILE') or settings.get('PAPERASSIST_EXPLANATION_POLICY_FILE')
        value = json.loads(_small_text(path, 65536))
        raw = dict(value['policy'])
        if raw.get('tools'):
            raise ValueError('Reader prose may not execute tools')
        raw.update(prompt_version=STANDARD_VERSION, output_format='reader_report_v1')
        parsed = ModelPolicy.model_validate(raw)
        allowance = value['input_token_allowance']
        if type(allowance) is not int or not 1 <= allowance <= MAX_MICRO_USD:
            raise ValueError('Invalid reader input allowance')
        return {'policy': parsed.model_dump(mode='json'), 'input_token_allowance': allowance}
    except (OSError, ValueError, KeyError, TypeError):
        raise StorageError('reader_report_not_configured', '详细报告的模型策略或输入上限尚未配置，请联系管理员。', 503) from None


def _share_identical_methods(material):
    """Keep the method record once when its only source repeats it verbatim."""
    facts = material['facts']
    sources = facts.get('sources', [])
    if len(sources) != 1 or not facts.get('methods'):
        return material
    source = sources[0]
    content = source['content']
    if canonical(content.get('methods')) != canonical(facts['methods']):
        return material
    compact = {key: value for key, value in content.items() if key != 'methods'}
    return {**material, 'facts': {**facts, 'sources': [{**source, 'content': compact}]}}


def bundle(material, *, skills=None):
    config = configuration()
    bio_style = skills is not None and skills.trace.step == 'explain_bio_report'
    prompt = instructions(material['language'], bio_style=bio_style)
    if 'report_question' in material['facts']:
        prompt += ('\nFor this statistics report, open the abstract with what the selected results establish about the '
                   'recorded question or project goal. Use statistics_findings to prioritize directly relevant estimates, '
                   'group direction and uncertainty, along with their figure or worksheet references. Keep supporting '
                   'analyses in the body. When the selected results cannot answer a requested comparison, identify the '
                   'scope of the available evidence without inferring a missing result.')
    if 'bio_report_question' in material['facts']:
        prompt += (
            '\nOpen the abstract with the result answering the recorded biological question, or with the main '
            'observed result if no question was recorded. Keep other analyses in the body. Use the checked table '
            'evidence throughout the abstract, findings and figure readings. Cite the exact worksheet name and '
            'figure number next to the relevant quantity. A contrast-level figure locates the overall comparison. '
            'Cite a feature-specific chart only for its own feature and match it to the cited worksheet row. '
            'Literal worksheet names and scientific feature IDs are reader references. Use the original Bulk '
            'results as the locator only when the cited row is absent from the workbook. '
            'Distinguish spots, cells, libraries, independent samples and donors. For clusters report the total, '
            'number of clusters and their sizes. For a trajectory describe the fitted direction and relative '
            'pseudotime within each lineage. For each formal contrast use its numerator relative to its denominator, '
            'apply its own selection thresholds, and pair each named feature with its observed effect, adjusted '
            'P value and row location when present. Do not infer a missing estimate from a plot. A tested feature '
            'below a selection threshold, an untested feature and an omitted workbook table have different meanings. '
            'Write scientific conclusions as statements. Mention a limitation only where it affects a finding.')
    evidence = material['facts'].get('table_evidence', {})
    if 'single_cell_composition' in evidence:
        prompt += ('\nReport observed unit-mean proportions and their percentage-point difference separately from '
                   'the statistical test on transformed proportions. Give the recorded adjusted P when available. '
                   'Keep unassigned categories in the denominator. A complementary change does not establish '
                   'another independent finding or an absolute change in cell abundance.')
    if 'single_cell_expression' in evidence:
        prompt += ('\nUse status_counts and reasons to distinguish pre-test exclusions from noncomputable tests. '
                   'The summary not_computable_rows may include exclusions. The within-contrast q <= 0.05 counts '
                   'are descriptive, not a prespecified decision rule. Distinguish them from any plot thresholds. '
                   'Use the saved estimates and their worksheet rows for concrete examples.')
    if skills is not None:
        prompt = prompt + '\n\n' + skills.instructions
    # The byte estimate and image margin reject oversized requests before transmission.
    text_budget = config['input_token_allowance'] - len(prompt.encode('utf-8')) - 8192 * len(material['figures']) - 4096
    if input_text_bytes(material) > text_budget:
        # Already valid requests retain their exact digest and paid response cache.
        material = _share_identical_methods(material)
        if input_text_bytes(material) > text_budget:
            raise StorageError('reader_report_input_limit', '选定结果与图片超出详细报告的输入额度，请减少选择或由管理员调整配置。', 422)
    parsed = ModelPolicy.model_validate(config['policy'])
    reserved = reserve_micro_usd(parsed, config['input_token_allowance'], 0)
    value = {**config, 'schema_version': 1, 'instructions': prompt, 'material': material,
             'input_digest': input_digest(instructions=prompt, payload=material),
             'reserved_micro_usd': reserved, 'real_calls_enabled': real_calls_enabled()}
    if skills is not None:
        value['skills_snapshot'] = skills.model_dump(mode='json')
    return {**value, 'bundle_sha256': binding_digest({key: item for key, item in value.items() if key != 'real_calls_enabled'})}
