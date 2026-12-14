import {useEffect, useState} from 'react'
import {safeError} from '../../shared/i18n'
import {taskRequest} from '../tasks/taskApi'
import {isGroupOptions, type GroupOptions} from './comparisonGroupOptions'
import type {PreparedDatasetAnalysisSource} from './datasetSource'

export type ColumnSource = {projectId: string; source: PreparedDatasetAnalysisSource}

export function useGroupOptions(binding: ColumnSource | undefined, column: string | null, pairedTime=false) {
  const project = binding?.projectId
  const source = binding?.source
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{url: string; value?: GroupOptions; error?: string}>()
  const url = project && source && column
    ? `/api/v1/projects/${encodeURIComponent(project)}/files/${encodeURIComponent(source.file_id)}/comparison-group-options?` +
      new URLSearchParams({dataset_id:source.dataset_id, sheet:source.sheet_name, group_column:column,...(pairedTime ? {paired_time:'true'} : {})})
    : null
  useEffect(() => {
    if (!url || !source || !column) return
    const controller = new AbortController()
    const message = '分组选项读取失败，请重试。'
    taskRequest(url, controller, (v): v is GroupOptions => isGroupOptions(v, source, column), message)
      .then(value => { if (!controller.signal.aborted) setLoaded({url, value}) })
      .catch(error => { if (!controller.signal.aborted) setLoaded({url, error:safeError(error, message)}) })
    return () => controller.abort()
  }, [url, source, column, attempt])
  const current = loaded?.url === url ? loaded : undefined
  return {options:current?.value?.options, missingCount:current?.value?.missing_count, error:current?.error,
    retry:() => { setLoaded(undefined); setAttempt(n => n + 1) }}
}
