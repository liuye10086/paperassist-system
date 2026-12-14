import {taskRequest} from '../tasks/taskApi'
import type {AnalysisField} from './AnalysisColumnField'
import {object} from './analysisSelection'

type Column = {
  id: string; name: string; type: string; non_missing_count: number; missing_count: number
  unit?: { status: 'confirmed' | 'unconfirmed'; value: string | null }; numeric_count: number; can_be_numeric: boolean; can_be_group: boolean; issue_cells: string[]
}
export type Profile = { sheet_name: string; row_count: number; columns: Column[]; warnings: string[] }

export function readProfile(base:string,sheet:string,dataset:string,controller:AbortController) {
  const url = `${base}/analysis-profile?sheet=${encodeURIComponent(sheet)}&dataset_id=${encodeURIComponent(dataset)}`
  return taskRequest(url,controller,(v): v is Profile => object(v) && v.sheet_name === sheet
    && Number.isSafeInteger(v.row_count) && Array.isArray(v.warnings) && Array.isArray(v.columns)
    && v.columns.every(col=>object(col) && typeof col.id === 'string' && typeof col.name === 'string'),
    '数据来源或版本不一致，请重新载入配置。',undefined,120_000)
}

export function fieldsFromProfile(profile:Profile):AnalysisField[] {
  return profile.columns.map(c=>({column:c.id,name:c.name,numeric:c.can_be_numeric,
    unit:c.unit?.status === 'confirmed' ? c.unit.value ?? '' : ''}))
}
