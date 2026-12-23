import { translateForLocale, type Locale } from '../../shared/i18n'
import { articleHeading } from '../manuscripts/articleStructure'
import { projectBase } from '../research-intake/api'
import useResearchDraft from '../research-results/useResearchDraft'
import type { AnalysisPick } from './CustomerAnalysisResults'

export function useMaterialAnalysisPicks(projectId: string) {
  return useResearchDraft<AnalysisPick[]>(projectId, 'analysis-pick:materials', () => [])
}

export type PaperMaterialNote = {
  id: string
  file_id: string
  revision: number
  result: string
  target_id: string | null
  target_label: string | null
  target_available: boolean
  worksheet_names?: string[] | null
}

export type PaperMaterialTarget = { id: string; label: string }

// The server returns labels in the paper's language. Localize only known system labels.
export function sciChapterLabel(id: string, label: string, locale: Locale, templateId?: string | null) {
  if (locale !== 'en') return label
  if (id === 'themes' && label === '主题小节') return translateForLocale(label, locale)
  if (id === 'materials_and_methods' && label === '方法') return translateForLocale(label, locale)
  if (templateId === 'cell-press-research-v1') {
    if (id === 'abstract' && label === '摘要') return 'Summary'
    if (id === 'sci-section-7c23e73a64d84b71a88c8444e7f5bbba' && label === '设计') return 'Design'
    if (id === 'sci-section-c41b92f76ae04de5b336ed8f2988b42a' && label === '补充材料') return 'Supplemental information'
  }
  for (const type of ['research', 'narrative_review'] as const) {
    if (articleHeading(type, id, 'zh-CN') === label) return articleHeading(type, id, locale)
  }
  return label
}

export function paperTargetLabel(id: string | null, label: string, locale: Locale) {
  if (!id || locale !== 'en') return label
  if (id.startsWith('sci:figure:')) {
    const match = /^发现 (\d+)$/.exec(label)
    if (match) return translateForLocale('发现 {number}', locale, {number: match[1]})
  }
  if (id === 'sci:review-topic' && label === '研究进展') return translateForLocale(label, locale)
  if (id.startsWith('sci:section:')) return sciChapterLabel(id.slice('sci:section:'.length), label, locale)
  return label
}
export type PaperMaterialsRead = {
  items: PaperMaterialNote[]; targets: PaperMaterialTarget[]; figure_targets?: PaperMaterialTarget[]
  template_source_file_ids?: string[]; review_figure_placement?: boolean
}
export type PaperFile = { id: string; filename: string; file_type: string }
export type PaperWorksheet = {
  name: string; columns: string[]; preview_rows: string[][]; row_count: number; values_ready: boolean
}

export function paperMaterialKind(file: PaperFile) {
  if (['png', 'jpeg', 'tiff'].includes(file.file_type)) return 'figure'
  if (['docx', 'xlsx'].includes(file.file_type)) return 'table'
  return null
}

export function paperMaterialsUrl(projectId: string, ids: string[] = []) {
  const query = new URLSearchParams()
  for (const id of ids) query.append('file_id', id)
  return projectBase(projectId) + '/paper-materials' + (query.size ? `?${query}` : '')
}
