import type { Locale } from '../../shared/i18n'
import type { Chapter } from '../school-templates/contracts'
import type { SchoolWritingPurpose } from '../manuscripts/thesisTypes'
import { preparePaperKeywords, type PaperKeywordDraft } from './paperKeywords'

export const educationLevels = ['本科', '硕士', '博士'] as const
export const thesisLanguages = { 'zh-CN': '中文', en: '英文' } as const

type EducationLevel = typeof educationLevels[number]
export const thesisTypes = {empirical:'实证研究', review:'文献综述', design:'设计说明'} as const
export type ThesisType = keyof typeof thesisTypes
type LengthBounds = {minimum:number|null; maximum:number|null}
export type ThesisLengthRule = LengthBounds & {scope:'body'|'whole'; language:Locale; unit:'characters'|'words'; source:string}
export type ThesisLengthTarget = ThesisLengthRule & {
  source_kind:'school'|'product'|'customer'|'draft'; school_minimum:number|null; school_maximum:number|null
  additional_requirements?:ThesisLengthRule[]
  draft_body_maximum?:number; reference_requirements?:(ThesisLengthRule & {source_kind:'school'|'product'})[]
}
type ThesisBasics = { education_level: EducationLevel; school: string; title: string; keywords: string[];
  thesis_type?:ThesisType; length_override?:LengthBounds|null }
export type ThesisBasicsDraft = PaperKeywordDraft & Omit<ThesisBasics, 'keywords' | 'education_level'> & {
  education_level: EducationLevel | ''; language: Locale | ''
}
export type ThesisSectionPurpose = SchoolWritingPurpose
export type ThesisSection = { chapter_id: string; purpose: ThesisSectionPurpose; content: string }
export type BoundThesisTemplate = {
  name: string; confirmation_id: string; chapters: Chapter[]
  source_file?: {file_id: string; filename: string}
  protected_chapter_purposes?: Record<string, 'manual' | 'acknowledgements'>
}
export type ThesisRequirements = Omit<ThesisBasics, 'education_level'> & {
  length_default?:ThesisLengthTarget|null; length_target?:ThesisLengthTarget|null; length_conflict?:boolean; length_conflict_code?:string|null
  revision: number
  education_level: string
  language: Locale
  template: BoundThesisTemplate | null
  sections: ThesisSection[]
}

export function thesisBasicsDraft(saved?: ThesisRequirements): ThesisBasicsDraft {
  return {
    education_level: educationLevels.find(level => level === saved?.education_level) ?? '',
    language: saved?.language ?? '', school: saved?.school ?? '', title: saved?.title ?? '',
    keywords: saved?.keywords ?? [], keywordInput: '',
    thesis_type:saved?.thesis_type, length_override:saved?.length_override,
  }
}

export function prepareThesisBasics(draft: ThesisBasicsDraft): { basics: ThesisBasics; language: Locale } | { error: string } {
  const { education_level, language } = draft
  const school = draft.school.trim(), title = draft.title.trim()
  if (!education_level) return { error: '请选择学位层次。' }
  if (!language) return { error: '请选择论文语种。' }
  if (!school) return { error: '请填写学校名称。' }
  if (!title) return { error: '请填写论文题目。' }
  const keywords = preparePaperKeywords(draft)
  if ('error' in keywords) return keywords
  const bounds = draft.length_override
  if (bounds && (bounds.minimum === null && bounds.maximum === null ||
      [bounds.minimum,bounds.maximum].some(n => n !== null && (!Number.isSafeInteger(n) || n <= 0)) ||
      bounds.minimum !== null && bounds.maximum !== null && bounds.minimum > bounds.maximum)) {
    return {error:'请填写有效的篇幅范围，至少保留一项，下限不能高于上限。'}
  }
  return { language, basics: { education_level, school, title, keywords: keywords.keywords,
    ...(draft.thesis_type && {thesis_type:draft.thesis_type}),
    ...(bounds !== undefined && {length_override:bounds}) } }
}
