import {useEffect, useRef, useState} from 'react'
import {onApiSessionChanged} from '../../shared/api/client'
import {safeError} from '../../shared/i18n'
import {jsonRequest, projectBase, researchRequest, useResearchRead} from './api'
import type {ReportDisclosureFact, ReportDisclosureMaterial, ReportRequest, ReportNarrative, ResearchTask} from './contracts'
import useResearchOperation from './useResearchOperation'

export type NarrativeBinding = {id: string | null; fingerprint: string; binding: string; bundle: string; taskId?: string; followExport?: boolean}
type Preview = {
  bundle_sha256: string
  binding_sha256: string
  model: string
  reserved_micro_usd?: number | null
  fact_count: number
  facts?: ReportDisclosureMaterial
  figures: {number: number; title: string; source_caption?: string; caption_facts?: (ReportDisclosureFact | ReportDisclosureMaterial)[]}[]
  real_calls_enabled: boolean
  cached?: boolean
  reusable?: {id: string; task_id: string; bundle_sha256: string} | null
}
type NarrativeStatus = {
  id: string
  task: ResearchTask
  result: ReportNarrative | null
  artifact_sha256: string | null
  binding_sha256: string
  bundle_sha256: string
  allowed_actions?: string[]
  can_regenerate?: boolean
  export?: {report_id:string; root_id:string|null; expected_revision:number} | {error_code:string} | null
}

export function useReportNarrative(projectId: string, scope: string, active: boolean, projection: ReportRequest,
  saved: NarrativeBinding | undefined, save: (update: (old: NarrativeBinding | undefined) => NarrativeBinding | undefined) => void) {
  const base = `${projectBase(projectId)}/research-report-narratives`
  const fingerprint = JSON.stringify(projection)
  const matching = saved?.fingerprint === fingerprint ? saved : undefined
  const operation = useResearchOperation<NarrativeStatus>(projectId, 'report_narrative', scope, {
    onResolved: result => save(old => old?.fingerprint === fingerprint
      ? {...old, id: result.id, taskId: 'task' in result ? result.task.id : result.task_id} : old),
  })
  const [previewState, setPreview] = useState<{fingerprint: string; value: Preview} | null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<{fingerprint: string; text: string} | null>(null)
  const request = useRef<AbortController | null>(null)
  useEffect(() => {
    function abort() { request.current?.abort(); request.current = null }
    const unsubscribe = onApiSessionChanged(abort)
    return () => { unsubscribe(); abort() }
  }, [])
  const url = matching?.id ? `${base}/${encodeURIComponent(matching.id)}` : ''
  const read = useResearchRead<NarrativeStatus>(url, active, value => ['queued', 'running'].includes(value.task.status))
  const status = read.data && matching && read.data.id === matching.id && read.data.binding_sha256 === matching.binding
    && read.data.bundle_sha256 === matching.bundle && (!matching.taskId || read.data.task?.id === matching.taskId) ? read.data : null
  const ready = !read.loading && !read.error && status?.task.status === 'succeeded' && status.artifact_sha256 && status.result ? status : null
  const canRegenerate = status?.task.status === 'failed' && status.can_regenerate === true
  const preview = previewState?.fingerprint === fingerprint ? previewState.value : null
  const error = failure?.fingerprint === fingerprint ? failure.text : ''
  const blocking = busy || operation.busy || operation.unknown || !operation.valid

  async function run<T>(url: string, body: unknown, onSuccess: (value: T) => void, fallback: string) {
    if (!active || request.current || operation.unresolved() || !operation.valid) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setFailure(null)
    try {
      const value = await researchRequest<T>(url, {...jsonRequest(body), signal: controller.signal})
      if (!controller.signal.aborted) onSuccess(value)
    } catch (cause) {
      if (!controller.signal.aborted) setFailure({fingerprint, text: safeError(cause, fallback)})
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false) }
    }
  }

  async function inspect(signal: AbortSignal) {
    if (!active || operation.unresolved() || blocking || matching?.id && !canRegenerate) return
    const fallback = '无法读取解读材料与费用，请重试。'
    try {
      const value = await researchRequest<Preview>(`${base}/preview`, {...jsonRequest(projection), signal})
      if (signal.aborted || operation.unresolved()) return
      const validHash = (sha:string) => /^[a-f0-9]{64}$/.test(sha)
      const reuse = value.reusable
      if (!validHash(value.binding_sha256) || !validHash(value.bundle_sha256) || !Array.isArray(value.figures)
        || !value.model || !Number.isSafeInteger(value.fact_count) || (value.cached && !reuse)
        || reuse && (!reuse.id || !reuse.task_id || !validHash(reuse.bundle_sha256))) {
        setFailure({fingerprint, text:fallback})
        return
      }
      if (reuse) {
        save(() => ({id:reuse.id, taskId:reuse.task_id, fingerprint, binding:value.binding_sha256, bundle:reuse.bundle_sha256}))
      } else setPreview({fingerprint, value})
    } catch (cause) {
      if (!signal.aborted) setFailure({fingerprint, text:safeError(cause, fallback)})
    }
  }

  async function submit(complete = false) {
    if (!active || !preview || request.current || operation.unresolved() || blocking) return
    if (matching?.id && !canRegenerate) return
    if (preview.real_calls_enabled !== true || preview.cached || preview.reusable) return
    save(() => ({id: null, fingerprint, binding: preview.binding_sha256, bundle: preview.bundle_sha256, followExport: complete}))
    setPreview(null)
    await operation.submit(base, {report: projection, bundle_sha256: preview.bundle_sha256, confirmed_external_processing: true,
      ...(complete && {export_when_ready:true})}, {silent: true})
  }

  async function retry() {
    if (!status?.allowed_actions?.some(action => action === 'retry' || action === 'resume') || !status.task.revision) return
    await run<NarrativeStatus>(`${url}/retry`, {expected_revision: status.task.revision}, read.refresh, '未能确认解读重试状态，请刷新。')
  }

  const delivery = ready?.export
  const exported = delivery && 'report_id' in delivery && delivery.root_id === projection.root_id
    && delivery.expected_revision === projection.expected_revision ? delivery.report_id : undefined
  const exportError = delivery && 'error_code' in delivery ? delivery.error_code : undefined
  function acknowledgeExport() {
    save(old => old?.fingerprint === fingerprint ? {...old, followExport:false} : old)
  }

  return {operation, preview, fingerprint, inspect, submit, retry, ready, status, read, error, busy, blocking, canRegenerate,
    exported, exportError, acknowledgeExport,
    matching, cancelPreview: () => { setPreview(null); setFailure(null); operation.clear() }}
}
