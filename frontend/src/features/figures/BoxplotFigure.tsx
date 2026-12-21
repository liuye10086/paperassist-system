import DelayedStatus from '../../shared/components/DelayedStatus'
import IllustratedReportStep from '../reports/IllustratedReportStep'
import { useAnalysisLeaveGuard } from '../analysis/analysisActivityContext'
import SourceSummary from '../analysis/SourceSummary'
import { validAnalysisTaskSource, validOptionalSource, type DatasetAnalysisSource } from '../analysis/datasetSource'
import { useI18n, apiError, safeError } from '../../shared/i18n'
import { apiFetch, onApiSessionChanged } from '../../shared/api/client'
import { ArtifactRequestError as RequestError, artifactErrorCode, createArtifactSubmission, isArtifactSourceConflict, isArtifactState, isEarlierRevision, isExplicitRejection, type ArtifactSubmission } from '../../shared/api/artifactSubmission'
import { useCallback, useEffect, useRef, useState } from 'react'
import ExternalSendReview from '../../shared/components/ExternalSendReview'
import ArtifactCost, {type ArtifactModel as Config} from '../figures/ArtifactCost'
import type { ComparisonSelection } from '../analysis/analysisSelection'
import { artifactConfirmation, isArtifactDisclosure, type ArtifactReviewDraft, type ExternalProcessingConfirmation } from '../../shared/api/artifactDisclosure'
import { WorkflowStage, WorkflowReadStatus } from '../analysis/AnalysisWorkflow'
import './artifactPanels.css'
import AnalysisExplanation from '../explanations/AnalysisExplanation'
import ProjectDownloadLink from '../../shared/components/ProjectDownloadLink'

type Figure = { plan_sha256?:string; schema_version?:2|3|4;figure_kind?:'boxplot'|'scatter'|'correlation_heatmap'|'group_boxplot'|'paired_connected'|'forest'|'roc_curve'|'kaplan_meier';language?:'zh-CN'|'en'; source?: DatasetAnalysisSource; id: string; analysis_run_id: string; setup_revision: number; title: string; caption: string
  x_label: string; y_label: string; source_sha256: string; sha256: string; created_at: string
  engine: { id: string; provider: string; model: string }; verification: { status: string; note: string } }
type Job = { recovery_mode?:'local_candidate'|'original_response'|'blocked'|null;recovery_requires_provider?:boolean; id: string; status: 'submitting' | 'running' | 'failed' | 'uncertain' | 'completed'; message: string; message_code?: string; message_params?: Record<string, string | number>; response_id: string | null; created_at: string }
type Task = { id: string; status: 'queued' | 'running' | 'waiting_input' | 'waiting_confirmation' | 'succeeded' | 'failed'
  revision: number; reason_code: string | null; error_code: string | null; result_figure_id?: string | null }
type State = {generation_compatible?:boolean; current_revision: number | null; is_current: boolean; figure: Figure | null; job: Job | null; task?: Task | null }
type Props = {artifactVersion?:4;planSha?:string;comparison?:ComparisonSelection;legacyFallbackAllowed?:boolean; figureKind?:'boxplot'|'scatter'|'correlation_heatmap'|'group_boxplot'|'paired_connected'|'forest'|'roc_curve'|'kaplan_meier';outputLanguage?:'zh-CN'|'en';modern?:boolean; source?: DatasetAnalysisSource; filename?: string; base: string; runId: string; revision: number; canGenerate: boolean; canExportSavedReport?: boolean; disabled: boolean; onBusyChange: (busy: boolean) => void }
async function rawRequest<T>(url: string, controller: AbortController, init?: RequestInit): Promise<T> {
  let timer = 0
  try {
    return await Promise.race([apiFetch(url, { ...init, signal: controller.signal }).then(async response => {
      const body = await response.json().catch(() => null)
      if (!response.ok) throw new RequestError(apiError(body, '图表请求失败，请重新读取图表。'), response.status, artifactErrorCode(body))
      return body as T
    }), new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => { controller.abort(); reject(new Error('图表请求超时，后端可能仍在处理。请先重新读取图表，确认状态。')) }, 30_000)
    })])
  } finally { window.clearTimeout(timer) }
}
function message(cause: unknown) {
  return cause instanceof TypeError ? '无法连接后端，请确认服务正常后重新读取图表。' : safeError(cause, '图表请求失败，请重新读取图表。')
}

export default function BoxplotFigure(props: Props) {
  return <FigurePanel key={`${props.base}:${props.runId}:${props.revision}:${props.figureKind}:${props.outputLanguage}:${props.modern}:${props.artifactVersion}:${!!props.comparison}:${props.planSha}`} {...props} />
}
const outputFailures = new Set(['plot_result_mismatch', 'plot_invalid_result', 'plot_invalid_image', 'plot_no_execution',
  'plot_files_missing', 'plot_output_limit', 'openai_incomplete', 'plot_container_expired', 'plot_input_limit'])
function needsPoll(value: State) {
  if (value.figure&&value.generation_compatible!==false) return false
  return value.task ? ['queued', 'running'].includes(value.task.status) || value.task.status === 'succeeded'
    : value.job?.status === 'submitting' || value.job?.status === 'running'
}
function FigurePanel({ base, runId, revision, canGenerate, canExportSavedReport=canGenerate, disabled, onBusyChange, source, filename, figureKind='boxplot', outputLanguage='zh-CN', modern=false,comparison,artifactVersion,planSha,legacyFallbackAllowed=false }: Props) {
  const { t } = useI18n()
  const figureLabel=figureKind==='paired_connected'?'配对连接图':figureKind==='group_boxplot'?'组间箱线图':figureKind==='forest'?'效应森林图':figureKind==='roc_curve'?'ROC 曲线':figureKind==='kaplan_meier'?'Kaplan–Meier 生存曲线':figureKind==='scatter'?'散点图':figureKind==='correlation_heatmap'?'相关热力图':'箱线图'
  const request = useCallback(async <T,>(url: string, controller: AbortController, init?: RequestInit): Promise<T> => {
    const value = await rawRequest<T>(url, controller, init)
    if (value && typeof value === 'object' && 'figure' in value) {
      const item = (value as unknown as State).figure
      if ((value as unknown as State).generation_compatible===false&&(!legacyFallbackAllowed||outputLanguage!=='en'||figureKind!=='boxplot'||item&&(item.language!=='zh-CN'||item.engine?.id!=='openai_boxplot_v1'))) throw new Error('数据来源或版本不一致，请重新载入配置。')
      if (item && (item.analysis_run_id!==runId || item.setup_revision!==revision || !validOptionalSource(item, source) || modern&&(comparison||artifactVersion===4||(value as unknown as State).is_current)&&(value as unknown as State).generation_compatible!==false&&(item.schema_version!==(artifactVersion===4?4:comparison?3:2)||(comparison||artifactVersion===4)&&planSha!==undefined&&item.plan_sha256!==planSha||item.figure_kind!==figureKind||item.language!==outputLanguage||item.engine.id!==(artifactVersion===4?'openai_modeling_plot_v4':comparison?'openai_comparison_plot_v3':'openai_analysis_plot_v2')||item.verification.status!=='matched'))) throw new Error('数据来源或版本不一致，请重新载入配置。')
    }
    if (value && typeof value === 'object' && ('task' in value && value.task && !validAnalysisTaskSource(value.task, source, revision, outputLanguage) || url.startsWith('/api/v1/tasks/') && !validAnalysisTaskSource(value, source, revision, outputLanguage))) throw new Error('数据来源或版本不一致，请重新载入配置。')
    return value
  }, [source, revision, outputLanguage, modern, comparison, artifactVersion, planSha, figureKind, runId,legacyFallbackAllowed])
  const endpoint = `${base}/analysis-runs/${runId}/boxplot`
  const [state, setState] = useState<State | null>(null)
  const [explanationBusy, setExplanationBusy] = useState(false)
  const [config, setConfig] = useState<Config | null>(null)
  const [configError, setConfigError] = useState('')
  const [configAttempt, setConfigAttempt] = useState(0)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [sourceConflict, setSourceConflict] = useState(false)
  const [unconfirmed, setUnconfirmed] = useState(false)
  const [sessionValid, setSessionValid] = useState(true)
  const submission = useRef<ArtifactSubmission | null>(null)
  const [review, setReview] = useState<ArtifactReviewDraft | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const preview = useRef<AbortController | null>(null)
  const [imageError, setImageError] = useState(false)
  const [imageAttempt, setImageAttempt] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const [recovery, setRecovery] = useState<{
    id: string; revision: number; attempt: number; result: 'resume' | 'no-retry' | 'unavailable'
  } | null>(null)
  const active = useRef(true)
  const action = useRef<AbortController | null>(null)
  const reading = useRef<AbortController | null>(null)
  const task = state?.task
  const storageFailure = task?.status === 'failed' && task.error_code?.startsWith('storage_')
  const frozenFailure = task?.status === 'failed' && task.error_code === 'billing_frozen'
  const needsCapability = storageFailure || frozenFailure
  const recoveryTask = needsCapability ? task?.id : null
  const recoveryRevision = needsCapability ? task?.revision : null
  const capability = recovery?.id === recoveryTask && recovery?.revision === recoveryRevision && recovery?.attempt === attempt
    ? recovery.result : null
  // A frozen task can already have a recoverable provider receipt. Only a matching
  // workspace revision that explicitly rules out retry can start a fresh generation.
  const canResume = capability === 'resume'
  const blockReplacement = storageFailure || frozenFailure && (capability !== 'no-retry' || task.reason_code === 'submission_unknown')
  const legacyMode=!task&&state?.job?.status==='failed'?state.job.recovery_mode:null
  const legacyRecover=legacyMode==='local_candidate'||legacyMode==='original_response'
  const legacyBlocked=legacyMode==='blocked'
  const originalRecovery = legacyRecover || canResume
  const running = !!state && needsPoll(state)
  const hasCurrentFigure=!!state?.figure&&state.generation_compatible!==false
  const matchingFigure = hasCurrentFigure && state.figure?.setup_revision === revision && state.figure.analysis_run_id === runId
  const currentFigure = matchingFigure && state.is_current && state.current_revision === revision
  const savedFigure = matchingFigure && (currentFigure || isEarlierRevision(state, revision))
  const unknown = !hasCurrentFigure && (task ? task.reason_code === 'submission_unknown' : state?.job?.status === 'uncertain')
  const unavailable = !hasCurrentFigure && task?.error_code === 'model_response_not_found'
  const expired = !hasCurrentFigure && task?.error_code === 'plot_container_expired'
  const legacyWait = !hasCurrentFigure && task?.status === 'waiting_confirmation' && task.reason_code === 'budget_exceeded'
  const resume = !hasCurrentFigure && !unavailable && (needsCapability ? canResume
    : legacyWait || (task?.status === 'failed' && !!task.error_code && !outputFailures.has(task.error_code)))
  const retry = !hasCurrentFigure && !blockReplacement && !legacyRecover && !legacyBlocked && (task ? task.status === 'failed' && !resume && !unavailable : state?.job?.status === 'failed')
  const busy = submitting || previewing
  const ready = sessionValid && (canGenerate || originalRecovery) && !disabled && !!state?.is_current && state.current_revision === revision && !loading && !busy && !explanationBusy && !error
  const allowed = (!!config?.configured || legacyRecover) && !legacyBlocked && !blockReplacement && ready && !running && !unknown && !resume && !unavailable
    && !unconfirmed && (!task || task.status === 'failed' || task.status === 'succeeded')

  useAnalysisLeaveGuard(sessionValid && (!!review || unconfirmed || unknown), () => sessionValid && !!(action.current || preview.current))

  useEffect(() => {
    if (!sessionValid || !recoveryTask || recoveryRevision == null || loading) return
    const controller = new AbortController()
    const key = { id: recoveryTask, revision: recoveryRevision, attempt }
    let active = true
    const path = `/api/v1/tasks/${encodeURIComponent(recoveryTask)}/workspace`
    void rawRequest<{ task: { id: string; revision: number }; allowed_actions: string[] }>(path, controller).then(value => {
      if (!active) return
      const actions = value?.allowed_actions
      const matched = value?.task?.id === recoveryTask && value.task.revision === recoveryRevision
        && Array.isArray(actions) && actions.every(name => typeof name === 'string')
      setRecovery({ ...key, result: !matched ? 'unavailable' : actions.includes('retry') ? 'resume' : 'no-retry' })
    }).catch(() => {
      if (active) setRecovery({ ...key, result: 'unavailable' })
    })
    return () => { active = false; controller.abort() }
  }, [sessionValid, recoveryTask, recoveryRevision, attempt, loading])

  function clearReview() { preview.current?.abort(); preview.current = null; setPreviewing(false); setReview(null) }
  function clearSubmission() { submission.current = null; setUnconfirmed(false) }
  useEffect(() => {
    active.current = true
    const stop = onApiSessionChanged(() => {
      action.current?.abort(); reading.current?.abort(); action.current = null; reading.current = null
      clearReview(); submission.current = null; setUnconfirmed(false); setSessionValid(false)
      setState(null); setConfig(null); setError(''); setLoading(false); setSubmitting(false)
    })
    return () => { active.current = false; preview.current?.abort(); preview.current = null; submission.current = null; action.current?.abort(); reading.current?.abort(); stop() }
  }, [])
  useEffect(() => {
    if (!canGenerate && !originalRecovery) {
      // Cancel the external request and reset its local UI when its source is invalidated.
      // oxlint-disable-next-line react/set-state-in-effect
      clearReview(); submission.current = null; setUnconfirmed(false)
      // oxlint-disable-next-line react/set-state-in-effect
      action.current?.abort(); action.current = null; setSubmitting(false)
    }
  }, [canGenerate, originalRecovery])
  useEffect(() => {
    if (!imageError) return
    const projectPath = /^\/api\/v1\/projects\/[^/?#]+/.exec(base)?.[0]
    if (!projectPath) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 15_000)
    // The image request cannot distinguish a missing resource from lost project access.
    void apiFetch(projectPath, { signal: controller.signal }).catch(() => {}).finally(() => window.clearTimeout(timer))
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [base, imageError])
  useEffect(() => { onBusyChange(busy || explanationBusy); return () => onBusyChange(false) }, [busy, explanationBusy, onBusyChange])
  useEffect(() => {
    if (!sessionValid) return
    const controller = new AbortController()
    let disposed = false
    request<Config>('/api/v1/ai/plot-config', controller).then(value => { if (!disposed && !controller.signal.aborted) setConfig(value) })
      .catch(cause => { if (!disposed) setConfigError(message(cause)) })
    return () => { disposed = true; controller.abort() }
  }, [configAttempt, sessionValid, request])

  useEffect(() => {
    if (!sessionValid) return
    let disposed = false
    let poll = 0
    async function read() {
      if (disposed || reading.current || action.current) return
      const controller = new AbortController(); reading.current = controller
      try {
        const value = await request<State>(endpoint, controller)
        if (disposed || controller.signal.aborted) return
        setState(value); setError(''); setSourceConflict(false)
        if (!value.is_current || value.current_revision !== revision) { clearReview(); clearSubmission() }
        if (needsPoll(value)) poll = window.setTimeout(() => void read(), 3000)
      } catch (cause) { if (!disposed) {
        setError(message(cause)); setSourceConflict(isArtifactSourceConflict(cause))
        if (cause instanceof RequestError && [403, 404, 409, 410].includes(cause.status)) { clearReview(); clearSubmission(); setState(previous => previous ? { ...previous, is_current: false } : previous) }
      } }
      finally { if (reading.current === controller) reading.current = null; if (!disposed) setLoading(false) }
    }
    void read()
    return () => { disposed = true; window.clearTimeout(poll); reading.current?.abort(); reading.current = null }
  }, [endpoint, attempt, revision, sessionValid, request])

  async function readDisclosure(): Promise<ArtifactReviewDraft | undefined> {
    if (!allowed || action.current || preview.current || review) return
    if (hasCurrentFigure) { reload(); return }
    // Freeze the selected predecessor and source revision before previewing.
    const body = { expected_revision: revision, ...(retry ? { retry: true, expected_predecessor_id: task?.id ?? state?.job?.id, ...(task ? { expected_predecessor_revision: task.revision } : {}) } : {}) }
    const controller = new AbortController(); preview.current = controller
    reading.current?.abort(); reading.current = null
    setPreviewing(true); setError(''); setSourceConflict(false)
    try {
      const value = await request<unknown>(`${endpoint}/disclosure`, controller)
      if (!active.current || controller.signal.aborted || preview.current !== controller) return
      if (!isArtifactDisclosure(value, 'boxplot',comparison) || (source ? (modern ? value.version!==(artifactVersion===4?6:comparison?5:4)||value.summary.figure_kind!==figureKind||value.summary.output_language!==outputLanguage : ![2,3].includes(value.version)) || value.source?.sheet_name !== source.sheet_name || value.source.dataset_version !== source.dataset_version || !!filename && value.source.filename !== filename : value.version !== 1)) throw new Error('图表请求失败，请重新读取图表。')
      if (value.has_saved_result) { reload(); return }
      return { disclosure: value, body }
    } catch (cause) { if (active.current && preview.current === controller) {
      setError(message(cause)); setSourceConflict(isArtifactSourceConflict(cause))
      if (cause instanceof RequestError && [403, 404, 409, 410].includes(cause.status)) { clearReview(); clearSubmission(); setState(previous => previous ? { ...previous, is_current: false } : previous) }
    } } finally { if (preview.current === controller) { preview.current = null; if (active.current) setPreviewing(false) } }
  }
  async function openReview() {
    const draft = await readDisclosure()
    if (draft && active.current) setReview(draft)
  }
  async function generate(confirmation?: ExternalProcessingConfirmation) {
    const confirming = unconfirmed && submission.current !== null
    if (!(confirming ? ready : resume ? ready && !unknown && !unconfirmed : allowed) || action.current || preview.current) return
    let draft = review
    if (!confirming && !resume && !legacyRecover && !confirmation) {
      const fresh = await readDisclosure()
      if (!fresh || !active.current || action.current) return
      const checked = artifactConfirmation(fresh.disclosure)
      if (!checked) { setReview(fresh); return }
      draft = fresh
      confirmation = checked
    }
    if (confirmation && !draft) return
    const identity = confirming ? submission.current : resume ? null : legacyRecover ? createArtifactSubmission({expected_revision:revision,retry:true,expected_predecessor_id:state!.job!.id}) : createArtifactSubmission({ ...draft!.body, external_processing: confirmation! })
    setReview(null)
    if (identity) submission.current = identity
    const controller = new AbortController(); action.current = controller
    reading.current?.abort(); reading.current = null
    setSubmitting(true); setError(''); setSourceConflict(false)
    try {
      const value = !identity && resume && task
        ? { ...state!, task: await request<Task>(`/api/v1/tasks/${encodeURIComponent(task.id)}/retry`, controller, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expected_revision: task.revision }) }) }
        : await request<State>(endpoint, controller, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': identity!.key }, body: identity!.body })
      if (!active.current || controller.signal.aborted || action.current !== controller) return
      if (identity && !isArtifactState(value, 'figure')) throw new Error('图表请求失败，请重新读取图表。')
      if (identity) clearSubmission()
      setState(value); setImageError(false)
      if (needsPoll(value)) setAttempt(value => value + 1)
    } catch (cause) { if (active.current && action.current === controller) {
      setError(message(cause)); setSourceConflict(isArtifactSourceConflict(cause))
      if (identity && submission.current === identity) {
        if (isExplicitRejection(cause)) clearSubmission()
        else setUnconfirmed(true)
      }
      if (cause instanceof RequestError && [403, 404, 409, 410].includes(cause.status)) { clearReview(); clearSubmission(); setState(previous => previous ? { ...previous, is_current: false } : previous) }
    } }
    finally { if (action.current === controller) { action.current = null; if (active.current) setSubmitting(false) } }
  }
  const figure = state?.figure
  const staleRevision = state?.current_revision != null && state.current_revision !== revision ? state.current_revision : null
  function reload() {
    clearReview()
    setLoading(true); setError(''); setSourceConflict(false); setImageError(false); setImageAttempt(value => value + 1); setAttempt(value => value + 1)
  }
  return <>
    <WorkflowReadStatus stages={['explanation', 'report']} loading={loading} error={error}
      loadingMessage="正在读取图表……" reloadLabel="重新读取图表" onReload={reload} disabled={submitting || explanationBusy} />
    <WorkflowStage stage="figure"><section className="boxplot-figure artifact-panel" aria-label={t('OpenAI {figure}',{figure:t(figureLabel)})} aria-busy={loading || busy}>
    <div className="section-heading"><h3>{t(figureLabel)}</h3></div>
    <p className="muted">{t(artifactVersion===4?figureKind==='forest'?'将发送本地系数与区间及确认名称；只核对来源与绘图，不独立重算回归。':'将发送必要匿名结局、评分或随访记录与确认编码，独立核对曲线；不发送 ID。':comparison?'只外发纳入组的必要数值与确认标签；配对连接采用匿名顺序，不发送 ID 名称或值。':figureKind==='boxplot'?'仅将所选数值列、分组列的完整记录及绘图标签发送给 OpenAI。生成会调用收费 API；读取已保存图表与下载不会重新生成。':'只发送已确认字段的共同完整数值、标签、单位和方法用于独立核对与绘图；生成调用收费 API，读取与下载不会重新生成。')}</p>
    {config?.configured && !hasCurrentFigure && !originalRecovery && <ArtifactCost config={config} plot/>}
    {!config && !configError && <DelayedStatus>{t("正在读取 OpenAI 配置……")}</DelayedStatus>}
    {config && !config.configured && <p className="warning-panel">{t(apiError({ code: config.message_code ?? 'openai_not_configured', params: config.message_params }, '请联系管理员配置 OpenAI API。'))}</p>}
    {configError && <p role="alert" className="error-panel">{t(configError)}</p>}
    {(!config?.configured || configError) && <button type="button" onClick={() => { setConfig(null); setConfigError(''); setConfigAttempt(value => value + 1) }}>{t("重试读取 OpenAI 配置")}</button>}
    {!canGenerate && !originalRecovery && !savedFigure && <p className="warning-panel">{t("请保存当前字段并执行对应配置的描述统计后，再生成图表。")}</p>}
    {state?.generation_compatible===false&&<p className="warning-panel">{t('已保存的旧中文成果仍可查看和下载；生成新成果将使用已确认的英文任务语言。')}</p>}
    {figure && (!state.is_current || state.current_revision !== revision) && <p className="warning-panel">{t('以下图表对应旧配置，仍可查看和下载。')}</p>}
    {staleRevision!==null && <p className="warning-panel">{t(figureKind==='boxplot'
      ?'此箱线图绑定统计配置修订 {number}，当前修订为 {current}。请载入已发布分析计划并完成对应统计，再预览外发材料。'
      :'此图表绑定统计配置修订 {number}，当前修订为 {current}。请载入已发布分析计划并完成对应统计，再预览外发材料。',{number:revision,current:staleRevision})}</p>}
    {legacyRecover&&<p className="warning-panel">{t(legacyMode==='local_candidate'?'原候选已保留；仅本地恢复，不新建收费调用。':'恢复需读取原远端响应，不会新建生成调用。')}</p>}
    {legacyBlocked&&<p className="warning-panel">{t('原候选无法安全恢复，请联系管理员核对。')}</p>}
    {retry && !unconfirmed && <p className="warning-panel">{t("上次生成失败。")}{t("再次调用 API 会使用项目额度，请确认后点击重试。")}</p>}
    {unknown && !unconfirmed && <p className="warning-panel">{t('提交结果尚未核实，已停止再次调用。请联系管理员核对。')}</p>}
    {unavailable && <p className="warning-panel">{t('已提交的绘图响应无法恢复，请联系管理员核对。')}</p>}
    {expired && <p className="warning-panel">{t('远端绘图文件已过期，无法继续下载。再次生成会使用项目额度。')}</p>}
    {unconfirmed && <p className="warning-panel">{t('上次提交尚未确认。请先重新读取，再确认上次提交；确认不会另建一次生成。')}</p>}
    <div className="analysis-actions">
      {unconfirmed && <button type="button" disabled={!ready} onClick={() => void generate()}>{t('确认上次提交')}</button>}
      {resume ? <button type="button" disabled={!ready || unknown || unconfirmed} onClick={() => void generate()}>{t('继续绘图任务')}</button>
        : legacyBlocked || blockReplacement ? null : <button type="button" disabled={!allowed || !!review} onClick={() => void generate()}>{legacyRecover ? t(legacyMode==='local_candidate'?'恢复原绘图候选':'读取原远端响应恢复') : retry ? t("重试生成（再次调用 API）") : figureKind==='boxplot'?t('使用 OpenAI 生成箱线图'):t('使用 OpenAI 生成{figure}',{figure:t(figureLabel)})}</button>}
      {!hasCurrentFigure && !resume && !originalRecovery && !review &&
        <button type="button" disabled={!allowed} onClick={() => void openReview()}>{t('查看或修改外发名称')}</button>}
      <button type="button" disabled={loading || submitting || explanationBusy} onClick={reload}>{t("重新读取图表")}</button>
    </div>
    {previewing && <div className="external-send-review" aria-busy="true"><p role="status">{t('正在核对发送资料……')}</p><button type="button" onClick={clearReview}>{t('取消')}</button></div>}
    {review && <ExternalSendReview disclosure={review.disclosure} disabled={!allowed} onCancel={clearReview} onConfirm={confirmation => void generate(confirmation)} />}
    {loading && <DelayedStatus>{t("正在读取图表……")}</DelayedStatus>}
    {(submitting || running) && <p role="status">{task ? t(task.status === 'queued' ? '绘图任务已排队，可继续浏览工作台。' : task.status === 'succeeded' ? '正在读取已保存的图表……' : '正在生成图表，可继续浏览工作台。')
      : state?.job ? t(apiError({ code: state.job.message_code ?? `task_${state.job.status}`, params: state.job.message_params }, '任务状态暂不可用。')) : t("正在提交 OpenAI 绘图任务，请稍候……")}</p>}
    {capability === 'unavailable' && <p role="alert">{t('无法核对原绘图任务的恢复方式，请重新读取图表。')}</p>}
    {frozenFailure ? <p role="status">{t('上次绘图因项目冻结中止。请确认项目已解冻，再继续。')}</p>
      : (retry || resume || storageFailure) && task?.error_code && <p role="status">{t(apiError({ code: task.error_code }, '任务状态暂不可用。'))}</p>}
    {retry && !task && state?.job && <p role="status">{t(apiError({ code: state.job.message_code ?? `task_${state.job.status}`, params: state.job.message_params }, '任务状态暂不可用。'))}</p>}
    {error && <div role="alert" className="error-panel"><p>{t(error)}</p>{sourceConflict&&staleRevision===null&&<p>{t(figureKind==='boxplot'
      ?'此箱线图绑定统计配置修订 {number}。请重新读取图表，回到分析方案核对已发布版本后再次预览。'
      :'此图表绑定统计配置修订 {number}。请重新读取图表，回到分析方案核对已发布版本后再次预览。',{number:revision})}</p>}</div>}
    {imageError && <p role="alert" className="error-panel">{t("图片读取失败，请点击“重新读取图表”重试。")}</p>}
    {figure && <figure>
      <p className="artifact-status">{t(state?.is_current && state.current_revision === revision ? "当前结果" : "历史结果")}</p>
      <SourceSummary source={figure.source} filename={filename} />
      <h4>{figure.title}</h4>
      {!imageError && <img key={`${figure.id}:${imageAttempt}`} src={`${endpoint}/image?v=${encodeURIComponent(figure.id)}&reload=${imageAttempt}`} alt={figure.title} onError={() => setImageError(true)} />}
      <figcaption>{figure.caption}</figcaption>
      <p><ProjectDownloadLink href={`${endpoint}/image?download=true`} filename={t(figureLabel)+'.png'}>{figureKind==='boxplot'?t('下载箱线图 PNG'):t('下载{figure} PNG',{figure:t(figureLabel)})}</ProjectDownloadLink></p>
      <section className="artifact-details"><h4>{t("图表来源与核对记录")}</h4>
        <p>{t("横轴：")}{figure.x_label}{t("；纵轴：")}{figure.y_label}</p>
        <p>{figure.verification.note}</p>
        <p>{t("保存时间：")}{figure.created_at}</p>
      </section>
    </figure>}
    {state && !figure && !state.job && !task && <p>{t('尚未生成此统计结果的{figure}。',{figure:t(figureLabel)})}</p>}
  </section></WorkflowStage>
    {figure ? <AnalysisExplanation base={base} runId={runId} revision={revision} figureId={figure.id} source={figure.source} filename={filename} outputLanguage={figure.language??'zh-CN'} comparison={comparison} artifactVersion={artifactVersion} planSha={planSha} figureSha={figure.sha256} modern={['openai_analysis_plot_v2','openai_comparison_plot_v3','openai_modeling_plot_v4'].includes(figure.engine?.id)}
      canGenerate={canGenerate && currentFigure}
      canExportSavedReport={canExportSavedReport && savedFigure}
      disabled={disabled || loading || busy || !!error} onBusyChange={setExplanationBusy} />
      : !loading && !error && <>
        <WorkflowStage stage="explanation"><section className="analysis-explanation artifact-panel">
          <div className="section-heading"><h3>{t("分析解释与论文表述")}</h3></div>
          <p>{t('请先生成并保存{figure}，再生成分析解释。',{figure:t(figureLabel)})}</p>
        </section></WorkflowStage>
        <IllustratedReportStep next="figure"/>
      </>}
  </>
}
