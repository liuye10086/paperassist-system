import { translateForLocale, type Locale } from '../../shared/i18n'
import { analysisTypes, analysisTypeChoices, deliveryChoices, type Choice } from '../customer/customerRequirementChoices'

export const analysisRequestSource = '客户需求分步选择'
export const analysisRequestOptions = [
  ['differential','差异分析','比较不同分组的基因或指标变化','basic'],
  ['enrichment','GO / KEGG / GSEA 功能分析','了解差异结果涉及的功能与通路','basic'],
  ['candidates','候选对象筛选','筛选值得进一步研究的基因或指标','deep'],
  ['evidence','外部证据整合','结合公开数据与文献评估结果','deep'],
  ['multiomics','多组学整合','结合多类数据寻找共同线索','integrated'],
  ['validation','qPCR / 统计复核','整理验证实验或复核统计结果','common'],
  ['visualization','结果可视化','生成便于理解和展示的图表','common'],
  ['delivery','分析报告与可复现材料','整理分析说明、结果表与复现材料','common'],
]

const choices: Choice[] = [
  ...analysisTypes.flatMap(group => [group.type, ...group.analyses, ...group.figures]),
  ...analysisTypeChoices, ...deliveryChoices,
  ...analysisRequestOptions.map(([key, label]) => ({id: 'questionnaire.analysis.' + key, label})),
]

function choiceTitle(choice: Choice, locale: Locale, includeParent: boolean) {
  const label = translateForLocale(choice.label, locale)
  return includeParent && choice.parent ? translateForLocale(choice.parent.label, locale) + ' · ' + label : label
}

// Only translate fixed labels. A customer may edit either field independently.
export function localizedScopeTitle(item: {id: string; title: string}, locale: Locale, includeParent = true) {
  const choice = choices.find(option => option.id === item.id &&
    (item.title === choiceTitle(option, 'zh-CN', true) || item.title === choiceTitle(option, 'en', true)))
  return choice ? choiceTitle(choice, locale, includeParent) : item.title
}

export function localizedScopeSource(item: {id: string; source?: string}, locale: Locale) {
  const original = item.id.startsWith('questionnaire.analysis.') ? analysisRequestSource : '客户需求选择'
  if (item.source !== original || !choices.some(choice => choice.id === item.id)) return item.source
  return translateForLocale(original, locale)
}
