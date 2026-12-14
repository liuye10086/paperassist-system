import type { DatasetSummary, RowPage } from '../datasets/datasetApi'
import { columnLetter, type PreparationRecipe, type PreparationSummary, type PreparedVersion } from './preparationApi'
import type { QualityCounts, QualityRecipe, QualitySheet, QualitySummary } from './qualityApi'

export type QualityRequest = { version: PreparedVersion; original?: DatasetSummary; enterAnalysis?: boolean }

export function originalRange(raw: DatasetSummary) {
  return `A2:${columnLetter(raw.column_count)}${raw.row_count}`
}

// Only offer the shortcut when the first row is visible and consists entirely of distinct text labels.
export function canUseFirstRow(raw: DatasetSummary, page: RowPage | null) {
  const header = page?.start_row === 1 && page.rows[0]
  if (!header || raw.state !== 'visible' || raw.row_count < 2 || raw.column_count < 1 ||
    raw.nonempty_row_count !== raw.row_count || raw.nonempty_data_row_count !== raw.row_count - 1 ||
    raw.content_range !== `A1:${columnLetter(raw.column_count)}${raw.row_count}` || raw.content_range !== raw.stored_range ||
    raw.merged_ranges.length || raw.warnings.some(w => !['structure_first_row_candidate', 'structure_precision_preserved'].includes(w)) ||
    raw.fields.length !== raw.column_count || header.cells.length !== raw.column_count) return false
  const names = new Set<string>()
  return raw.fields.every((field, i) => {
    const label = field.header_value, cell = header.cells[i]
    if (field.column !== i + 1 || cell.column !== field.column || cell.kind !== 'text' || cell.formula ||
      typeof label !== 'string' || !label || label.length > 160 || label.trim() !== label || label !== cell.value ||
      names.has(label.toLowerCase()) || field.observed_types.length !== 1 || !['number', 'text', 'boolean'].includes(field.observed_types[0])) return false
    names.add(label.toLowerCase())
    return true
  })
}

function retainsValues(raw: DatasetSummary, fields: QualityRecipe['fields']) {
  return fields.length === raw.column_count && fields.every((f, i) =>
    f.column === i + 1 && !f.trim_text && !f.missing_markers.length)
}

export function usesOriginalFields(raw: DatasetSummary, recipe: PreparationRecipe | QualitySheet) {
  return ('header_row' in recipe ? recipe.header_row === 1 : recipe.index === raw.sheet_index && recipe.name === raw.sheet_name) &&
    recipe.data_range === originalRange(raw) && retainsValues(raw, recipe.fields) &&
    recipe.fields.every((f, i) => f.name === raw.fields[i].header_value && f.unit.status === 'unconfirmed' && f.unit.value === null)
}

export function unchangedPreparation(raw: DatasetSummary, recipe: PreparationRecipe, summary: PreparationSummary) {
  return usesOriginalFields(raw, recipe) && summary.record_count === raw.nonempty_data_row_count &&
    summary.changed_cell_count === 0 && summary.changed_row_count === 0 && summary.trimmed_cell_count === 0 &&
    summary.missing_marker_cell_count === 0 && !summary.changes_truncated &&
    summary.columns.length === raw.column_count && summary.columns.every((f, i) => f.column === i + 1 &&
      f.name === raw.fields[i].header_value && f.unit.status === 'unconfirmed' && f.unit.value === null &&
      f.missing_count === 0 && f.non_missing_count === summary.record_count && f.observed_types.length === 1 &&
      f.observed_types[0] === raw.fields[i].observed_types[0]) &&
    summary.unresolved.every(issue => issue.code === 'unconfirmed_unit')
}

export function cleanQuality(raw: DatasetSummary, recipe: QualityRecipe, counts: QualityCounts) {
  return retainsValues(raw, recipe.fields) && !recipe.manual_exclusions.length && recipe.duplicate_policy === 'retain' &&
    recipe.missing_policy === 'retain' && recipe.outlier_policy === 'manual_only' &&
    counts.record_count === raw.nonempty_data_row_count && counts.missing_cell_count === 0 && counts.missing_row_count === 0 &&
    counts.blank_row_count === 0 && counts.duplicate_group_count === 0 && counts.duplicate_member_count === 0 &&
    counts.duplicate_extra_row_count === 0 && counts.outlier_candidate_count === 0
}

export function unchangedQuality(raw: DatasetSummary, recipe: QualityRecipe, summary: QualitySummary) {
  return cleanQuality(raw, recipe, summary.before_quality) && cleanQuality(raw, recipe, summary.after_quality) &&
    summary.root_record_count === raw.nonempty_data_row_count && summary.retained_record_count === summary.root_record_count &&
    summary.impact_count === 0 && summary.changed_row_count === 0 && summary.changed_cell_count === 0 &&
    summary.trimmed_cell_count === 0 && summary.missing_marker_cell_count === 0
}
