import type { Content, Declaration } from './contracts'

export const commonExperimentTypes = ['qPCR / RT-qPCR','Western blot','ELISA','免疫荧光 / 免疫组化','流式细胞术']

// Only the preset buttons generate experiment_<UUID> IDs. Custom rows have user-defined or sequential IDs.
export function experimentLabel(id: unknown, value: string, t: (label: string) => string) {
  return typeof id === 'string' && /^experiment_[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)
    && commonExperimentTypes.includes(value) ? t(value) : value
}

type Experiment = { id: string; data_type: string }
export type Group = { id: string; name: string; experiment_id: string }
type Sample = { id: string; group_id: string }
export type Comparison = { id: string; experiment_id: string; group_id: string; reference_group_id: string }
export type Design = Content & {
  experiments?: Experiment[]; groups?: Group[]; samples?: Sample[]; comparisons?: Comparison[]
  observation?: { biological_replicate?: Declaration }
}

export function guidedDesignIssue(design: Design) {
  if (design.experiments?.some(exp => !exp.data_type?.trim())) return '请先填写每项实验的数据类型。'
  const groups = new Map(design.groups?.map(group => [group.id, group.experiment_id]))
  if (design.comparisons?.some(row => !row.group_id || row.group_id === row.reference_group_id ||
    groups.get(row.group_id) !== row.experiment_id || groups.get(row.reference_group_id) !== row.experiment_id))
    return '请为每项比较选择同一实验中的两个不同分组，或移除暂时不用的比较。'
  return ''
}

export function hasGuidedDesignFields(design: Design) {
  return Boolean(design.experiments?.length || design.groups?.length || design.comparisons?.length || design.observation?.biological_replicate?.value)
}
