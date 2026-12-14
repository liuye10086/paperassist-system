import type { Evidence } from '../literature/evidenceApi'

export const readingScopeLabels: Record<Evidence['reading_scope'], string> = {
  abstract: '摘要', pmc_fulltext: 'PMC 正文片段', user_material: '用户材料摘录',
}
