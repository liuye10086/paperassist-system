import {platformBatch4Messages} from './platformBatch4Messages'
import {platformJourneyMessages} from './platformJourneyMessages'
import {singleCellBatch7Messages} from './singleCellBatch7Messages'
import {resultSequentialMessages} from './resultSequentialMessages'
import {analysisSequentialMessages} from './analysisSequentialMessages'
import {analysisEntryMessages} from './analysisEntryMessages'
import {presentationMessages} from './presentationMessages'
import {quantitativeMessages} from './quantitativeMessages'
import {bulkB05Messages} from './bulkB05Messages'
import {bulkB06Messages} from './bulkB06Messages'
import {bulkB07Messages} from './bulkB07Messages'
import {tabularMessages} from './tabularMessages'
import {waitPolicyMessages} from './waitPolicyMessages'
import {researchResultsMessages} from './researchResultsMessages'
import {clientRequirementsMessages} from './clientRequirementsMessages'
import {systemCheckMessages} from './systemCheckMessages'
import {batch02Messages} from './batch02Messages'
import {runtimeMessages} from './runtimeMessages'
import { operationsViewsMessages } from './operationsViewsMessages'
import { configurationViewsMessages } from './configurationViewsMessages'
import { usageViewsMessages } from './usageViewsMessages'
import {storageMessages} from './storageMessages'
import {taskViewsMessages} from './taskViewsMessages'
import {reviewViewsMessages} from './reviewViewsMessages'
import {schoolTemplateViewsMessages} from './schoolTemplateViewsMessages'
import {manuscriptViewsMessages} from './manuscriptViewsMessages'
import {journalViewsMessages} from './journalViewsMessages'
import { analysisOutputsMessages } from './analysisOutputsMessages'
import { analysisViewsMessages } from './analysisViewsMessages'
import { analysisWorkspaceMessages } from './analysisWorkspaceMessages'
import { materialViewsMessages } from './materialViewsMessages'
import { requirementUiMessages } from './requirementUiMessages'
import { literatureViewsMessages } from './literatureViewsMessages'
import { workspaceMessages } from './workspaceMessages'
import { operationsMessages } from './operationsMessages'
import { operationsConfigurationMessages } from './operationsConfigurationMessages'
import {reviewContinuationMessages} from './reviewContinuationMessages'
import {reviewRevisionMessages} from './reviewRevisionMessages'
import {reviewRoundMessages} from './reviewRoundMessages'
import {journalMessages} from './journalMessages'
import {schoolChangeMessages} from './schoolChangeMessages'
import {schoolExportMessages} from './schoolExportMessages'
import {thesisManuscriptMessages} from './thesisManuscriptMessages'
import {schoolTemplateMessages} from './schoolTemplateMessages'
import {writingLiveMessages} from './writingLiveMessages'
import {layoutExportMessages} from './layoutExportMessages'
import {pdfExportMessages} from './pdfExportMessages'
import {manuscriptReviewMessages} from './manuscriptReviewMessages'
import {manuscriptMessages} from './manuscriptMessages'
import {manuscriptReferenceMessages} from './manuscriptReferenceMessages'
import {literatureBatch06Messages} from './literatureBatch06Messages'
import {literatureCheckMessages} from './literatureCheckMessages'
import {literatureEvidenceMessages} from './literatureEvidenceMessages'
import {literatureCitationMessages} from './literatureCitationMessages'
import {literatureMessages} from './literatureMessages'
import {batch10StatisticsMessages} from './batch10StatisticsMessages'
import {batch10SourceMessages} from './batch10SourceMessages'
import {batch10ObservationMessages} from './batch10ObservationMessages'
import {batch09Messages} from './batch09Messages'
import {modelingMessages} from './modelingMessages'
import { qualityMessages } from './qualityMessages'
import {figureWorkbenchMessages} from './figureWorkbenchMessages'
import { documentMessages } from './documentMessages'
import { comparisonMessages } from './comparisonMessages'
import { ocrReviewMessages } from './ocrReviewMessages'
import { evidenceMessages } from '../../features/parsedEvidence/evidenceMessages'
import { fileLifecycleMessages } from './fileLifecycleMessages'
import { useSyncExternalStore } from 'react'
import { rootMessages } from './rootMessages'
import { workflowMessages as originalWorkflowMessages } from './workflowMessages'
import { customerWorkspaceMessages } from './customerWorkspaceMessages'
import { deliveryPackageMessages } from './deliveryPackageMessages'
import { analystWorkspaceMessages } from '../../features/analyst/analystWorkspaceMessages'
import { customerRequirementMessages } from '../../features/customer/customerRequirementMessages'
import { readableDetailsMessages } from './readableDetailsMessages'
const workflowMessages: Record<string, string> = { ...readableDetailsMessages, ...analystWorkspaceMessages, ...customerWorkspaceMessages, ...customerRequirementMessages, ...platformBatch4Messages, ...platformJourneyMessages, ...singleCellBatch7Messages, ...analysisSequentialMessages,...resultSequentialMessages, ...requirementUiMessages, ...analysisEntryMessages, ...presentationMessages, ...quantitativeMessages, ...tabularMessages, ...bulkB05Messages, ...bulkB06Messages, ...bulkB07Messages, ...waitPolicyMessages, ...researchResultsMessages, ...clientRequirementsMessages, ...runtimeMessages, ...operationsViewsMessages, ...configurationViewsMessages, ...usageViewsMessages, ...storageMessages, ...taskViewsMessages, ...reviewViewsMessages, ...schoolTemplateViewsMessages, ...manuscriptViewsMessages, ...journalViewsMessages, ...analysisOutputsMessages, ...analysisViewsMessages, ...analysisWorkspaceMessages, ...materialViewsMessages, ...literatureViewsMessages, ...workspaceMessages, ...operationsConfigurationMessages, ...operationsMessages, ...reviewContinuationMessages, ...reviewRevisionMessages, ...reviewRoundMessages, ...journalMessages, ...schoolChangeMessages, ...schoolExportMessages, ...thesisManuscriptMessages, ...schoolTemplateMessages, ...writingLiveMessages, ...layoutExportMessages, ...manuscriptReviewMessages, ...pdfExportMessages, ...manuscriptMessages, ...manuscriptReferenceMessages, ...literatureBatch06Messages, ...literatureCheckMessages, ...literatureCitationMessages, ...literatureEvidenceMessages, ...literatureMessages, ...batch10StatisticsMessages, ...batch10SourceMessages, ...batch10ObservationMessages, ...batch09Messages, ...figureWorkbenchMessages, ...originalWorkflowMessages, ...documentMessages, ...ocrReviewMessages, ...evidenceMessages, ...fileLifecycleMessages, ...comparisonMessages, ...modelingMessages, ...qualityMessages, ...batch02Messages, ...systemCheckMessages, ...deliveryPackageMessages }
import { errorMessages, writingMaterialLocations, writingMaterialReasons } from './errorMessages'

export type Locale = 'zh-CN' | 'en'
export type Params = Record<string, string | number>
let locale: Locale = 'zh-CN'
const listeners = new Set<() => void>()
const errorPrefix = '\u001ePA_ERROR:'
const messagePrefix = '\u001ePA_MESSAGE:'

export function isLocale(value: unknown): value is Locale { return value === 'zh-CN' || value === 'en' }
export function setLocale(value: Locale) {
  if (!isLocale(value)) return
  locale = value
  document.documentElement.lang = value
  document.title = value === 'en' ? 'PaperAssist — Research workspace' : 'PaperAssist — 科研论文辅助系统'
  listeners.forEach(listener => listener())
}

function interpolate(text: string, params: Params) {
  return text.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, key: string) => Object.hasOwn(params, key) ? String(params[key]) : '—')
}

function cleanParams(value: unknown): Params {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).filter(([key, item]) => /^[a-zA-Z][a-zA-Z0-9_]*$/.test(key)
    && ((typeof item === 'number' && Number.isFinite(item)) || (typeof item === 'string' && item.length <= 500))))
}

function errorParams(code: string, value: unknown): Params {
  const params = cleanParams(value)
  const result: Params = {}
  const rules: Record<string, Record<string, [number, number]>> = {
    file_too_large: { max_bytes: [1, Number.MAX_SAFE_INTEGER] },
    numeric_precision: { row: [1, 1_048_576] },
    thesis_chapter_protected: { position: [1, 300] },
    manuscript_review_heading_language: { position: [1, 300] },
    manuscript_finding_figure_reference: { position: [1, 10_000] },
    selected_reference_excluded: { position: [1, 20] },
    selected_reference_metadata_incomplete: { position: [1, 20] },
    selected_reference_quote_invalid: { position: [1, 20] },
    selected_reference_abstract_unusable: { position: [1, 20], pmid: [1, 999999999999] },
    selected_reference_abstract_limit: { position: [1, 20], pmid: [1, 999999999999] },
    plot_label_too_long: { max_chars: [1, 10_000] },
    openai_request_failed: { provider_status: [400, 599] },
  }
  for (const [name, [min, max]] of Object.entries(Object.hasOwn(rules, code) ? rules[code] : {})) {
    const item = params[name]
    if (typeof item === 'number' && Number.isSafeInteger(item) && item >= min && item <= max) result[name] = item
  }
  if (code === 'numeric_precision' && typeof params.column === 'string' && /^[A-Z]{1,3}$/.test(params.column)) result.column = params.column
  if (code === 'manuscript_writing_material_blocked') {
    if (typeof params.reason === 'string' && Object.hasOwn(writingMaterialReasons, params.reason)) result.reason = params.reason
    const location = params.location
    if (typeof location === 'string' && Object.hasOwn(writingMaterialLocations, location)) {
      const position = params.position
      if (!['document_paragraph', 'document_item', 'figure_title', 'figure_caption', 'figure_panel'].includes(location)) result.location = location
      else if (typeof position === 'number' && Number.isSafeInteger(position) && position >= 1 && position <= 1_000_000) {
        result.location = location
        result.position = position
      }
    }
  }
  if (code === 'delivery_source_mismatch' || code.startsWith('delivery_member_') || code === 'manuscript_writing_material_blocked') {
    const fields = code === 'delivery_source_mismatch' ? ['file', 'other_file'] : ['file']
    for (const field of fields) {
      const name = params[field]
      if (typeof name === 'string' && name.trim() && name.length <= 240 && !/[\\/<>:"|?*\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(name)) result[field] = name
    }
  }
  return result
}

function writingMaterialError(params: Params): string {
  const lang = locale === 'en' ? 'en' : 'zh'
  const location = params.location ? interpolate(writingMaterialLocations[params.location][lang], params) : ''
  const place = [params.file ? `「${params.file}」` : '', location].filter(Boolean).join(' ')
  const reason = writingMaterialReasons[params.reason][lang]
  return lang === 'en'
    ? `${place ? `Check ${place}. ` : ''}${reason} Remove the flagged content and preview again. You can cite authors, publication or dataset, and DOI, or use official DOI, PubMed or PMC links.`
    : `${place ? `请检查${place}。` : ''}${reason}请移除这处内容后重新预览。引用可写作者、出处和 DOI，也可保留 DOI、PubMed 或 PMC 的正式引用链接。`
}

/** Store an error identifier; translate at render time, never trust server prose. */
export function apiError(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') return fallback
  const outer = payload as Record<string, unknown>
  const detail = (outer.detail && typeof outer.detail === 'object' ? outer.detail : outer) as Record<string, unknown>
  if (detail.code === 'thesis_draft_materials_required' && detail.params && typeof detail.params === 'object') {
    const {missing, chapters} = detail.params as Record<string,unknown>
    if (Array.isArray(missing) && Array.isArray(chapters) && chapters.length && chapters.every(title=>typeof title === 'string')) {
      const results = missing.includes('study_results'), literature = missing.includes('review_evidence')
      const source = results && literature ? '请补充实际结果表或逐项核验记录，以及支撑综述的文献摘录。受影响章节为{chapters}。补齐后可生成整稿。'
        : results ? '请补充实际结果表或逐项核验记录，定性研究可提供已确认的观察记录。受影响章节为{chapters}。补齐后可生成整稿。'
        : literature ? '请补充支撑综述的文献摘录。受影响章节为{chapters}。补齐后可生成整稿。' : null
      if (source) return message(source, {chapters:chapters.join(' · ')})
    }
  }
  if(detail.code==='figure_projection_invalid'&&detail.params&&typeof detail.params==='object'&&'reason' in detail.params&&typeof detail.params.reason==='string'){
    const code='figure_projection_'+detail.params.reason
    if(Object.hasOwn(errorMessages,code))return errorPrefix+JSON.stringify({code,params:{},fallback})
  }
  if (typeof detail.code !== 'string' || !Object.hasOwn(errorMessages, detail.code)) return fallback
  return errorPrefix + JSON.stringify({ code: detail.code, params: errorParams(detail.code, detail.params), fallback })
}

export function message(source: string, params: Params): string {
  return messagePrefix + JSON.stringify({ source, params })
}

export function safeError(cause: unknown, fallback: string): string {
  if (!(cause instanceof Error)) return fallback
  const value = cause.message
  return value.startsWith(errorPrefix) || value.startsWith(messagePrefix)
    || Object.hasOwn(rootMessages, value) || Object.hasOwn(workflowMessages, value) ? value : fallback
}

export function translate(source: string, params: Params = {}): string {
  if (source.startsWith(messagePrefix)) {
    try {
      const item = JSON.parse(source.slice(messagePrefix.length)) as { source: string; params: Params }
      if (Object.hasOwn(rootMessages, item.source) || Object.hasOwn(workflowMessages, item.source)) return translate(item.source, item.params)
    } catch { /* Invalid identifiers use a local fallback. */ }
    return locale === 'en' ? 'Request failed. Please try again.' : '请求失败，请重试。'
  }
  if (source.startsWith(errorPrefix)) {
    try {
      const item = JSON.parse(source.slice(errorPrefix.length)) as { code: string; params: Params; fallback: string }
      if (Object.hasOwn(errorMessages, item.code)) {
        const entry = errorMessages[item.code]
        const template = locale === 'en' ? entry.en : entry.zh
        const parameters = errorParams(item.code, item.params)
        if (item.code === 'manuscript_writing_material_blocked' && parameters.reason) return writingMaterialError(parameters)
        if ([...template.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].some(match => !Object.hasOwn(parameters, match[1]))) {
          if (item.code === 'delivery_source_mismatch' || item.code.startsWith('delivery_member_')) {
            const generic = errorMessages.research_source_conflict
            return locale === 'en' ? generic.en : generic.zh
          }
          const fallback = Object.hasOwn(rootMessages, item.fallback) || Object.hasOwn(workflowMessages, item.fallback) ? item.fallback : '请求失败，请重试。'
          return translate(fallback)
        }
        return interpolate(template, parameters)
      }
    } catch { /* Only locally created identifiers are accepted. */ }
    return locale === 'en' ? 'Request failed. Please try again.' : '请求失败，请重试。'
  }
  const translated = locale === 'en'
    ? Object.hasOwn(rootMessages, source) ? rootMessages[source]
      : Object.hasOwn(workflowMessages, source) ? workflowMessages[source] : source
    : source
  return interpolate(translated, params)
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const snapshot = () => locale
export function fileCountLabel(count: number) {
  return translate(count === 1 ? '1 个文件' : '{count} 个文件', { count })
}

export function useI18n() {
  const current = useSyncExternalStore(subscribe, snapshot, snapshot)
  return { locale: current, t: translate }
}

/** Translate a saved artifact explanation without mutating the active UI locale. */
export function translateForLocale(source: string, outputLocale: Locale, params: Params = {}): string {
 const translated = outputLocale === 'en'
  ? Object.hasOwn(literatureCheckMessages, source) ? literatureCheckMessages[source]
   : Object.hasOwn(rootMessages, source) ? rootMessages[source]
   : Object.hasOwn(workflowMessages, source) ? workflowMessages[source] : source
  : source
 return interpolate(translated, params)
}
