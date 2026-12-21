import { taskNames } from '../tasks/taskTypes'

export const groupNames: Record<string, string> = {
  model: '模型', user: '用户', project: '项目', task: '任务', day: '日', month: '月',
}

// Public persisted call states; unfamiliar future values retain a conservative fallback.
export const callStatusNames: Record<string, string> = {
 reserved: '已预留，尚未提交',
 submitting: '正在提交',
 submitted: '已提交，等待结果',
 submission_unknown: '提交结果未知',
 completed: '已完成',
 failed: '执行失败',
 released: '未提交已释放',
 pending: '待处理',
 running: '运行中',
}

export const reconciliationNames: Record<string, string> = {
  reconciled: '已核对', partial: '部分核对', pending: '待核对', not_applicable: '不适用',
}

export type GroupLabels = Record<string, { label: string; created_at?: string | null }>

export function usageGroupName(dimension: string, key: string, labels: GroupLabels | undefined, t: (key: string) => string, locale: string) {
  if (!['user', 'project', 'task'].includes(dimension)) return key ?? t('未知')
  const entry = labels?.[key]
  if (!entry) return t(groupNames[dimension])
  if (dimension !== 'task') return entry.label
  const name = t(taskNames[entry.label as keyof typeof taskNames] ?? '任务')
  return entry.created_at ? name + ' · ' + new Date(entry.created_at).toLocaleString(locale) : name
}
