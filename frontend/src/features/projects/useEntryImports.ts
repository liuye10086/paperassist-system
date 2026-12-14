import { useEffect, useMemo, useState } from 'react'
import { projectBase, researchRequest } from '../research-results/api'
import type { TaskPage } from '../tasks/taskTypes'
import type { EntryImport } from './analysisEntryState'

// Read only metadata from the existing paginated task list. Never start an import here.
export default function useEntryImports(projectId: string, active: boolean, location = '') {
  const [attempt, setAttempt] = useState(0)
  const request = useMemo(() => ({ projectId, active, location, attempt }), [projectId, active, location, attempt])
  const [result, setResult] = useState<{ request: typeof request; data: EntryImport[] | null; error: string }>()
  useEffect(() => {
    if (!request.active) return
    const controller = new AbortController()
    const { signal } = controller
    async function read() {
      const entries: EntryImport[] = []
      let page = 1
      let total: number
      do {
        const value = await researchRequest<TaskPage>(`${projectBase(request.projectId)}/tasks?task_type=bio_import&page=${page}&page_size=50`, { signal })
        if (signal.aborted) return
        for (const { task } of value.items) {
          const input = task.input_version
          if (task.project_id !== request.projectId || input.kind !== 'bio_import') continue
          entries.push({
            parser: input.parser_version, id: input.import_id, status: task.status, fileIds: input.source_file_ids,
            datasetId: input.dataset_id, versionId: task.result_bio_dataset_version_id ?? undefined, createdAt: task.created_at,
          })
        }
        total = value.total
      } while (page++ * 50 < total)
      if (!signal.aborted) setResult({ request, data: entries, error: '' })
    }
    void read().catch(() => {
      if (!signal.aborted) setResult({ request, data: null, error: '已有导入记录读取失败，请重试。' })
    })
    return () => controller.abort()
  }, [request])
  const current = result?.request === request ? result : null
  return {
    data: current?.data ?? null, error: current?.error ?? '', loading: active && !current,
    unknown: active && !current?.data, refresh: () => setAttempt(n => n + 1),
  }
}
