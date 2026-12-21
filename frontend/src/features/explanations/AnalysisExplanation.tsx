import DelayedStatus from '../../shared/components/DelayedStatus'
import ActionToast from '../../shared/components/ActionToast'
import IllustratedReportStep from '../reports/IllustratedReportStep'
import { useAnalysisLeaveGuard } from '../analysis/analysisActivityContext'
import SourceSummary from '../analysis/SourceSummary'
import { validAnalysisTaskSource, validOptionalSource, type DatasetAnalysisSource } from '../analysis/datasetSource'
import { useI18n, apiError, safeError } from '../../shared/i18n'
import { apiFetch, onApiSessionChanged } from '../../shared/api/client'
import { ArtifactRequestError as RequestError, createArtifactSubmission, isArtifactState, isEarlierRevision, isExplicitRejection, type ArtifactSubmission } from '../../shared/api/artifactSubmission'
import { useCallback, useEffect, useRef, useState } from 'react'
import ExternalSendReview from '../../shared/components/ExternalSendReview'
import ArtifactCost, {type ArtifactModel as Config} from '../figures/ArtifactCost'
import type { ComparisonSelection } from '../analysis/analysisSelection'
import { artifactConfirmation, isArtifactDisclosure, type ArtifactReviewDraft, type ExternalProcessingConfirmation } from '../../shared/api/artifactDisclosure'
import { WorkflowStage, WorkflowReadStatus } from '../analysis/AnalysisWorkflow'
import '../figures/artifactPanels.css'
import WordReport from '../reports/WordReport'

type Explanation = {schema_version?:2|3|4;plan_sha256?:string; source?: DatasetAnalysisSource;
  id: string; analysis_run_id: string; figure_id: string; setup_revision: number; language: 'zh-CN' | 'en'
  figure_sha256: string; source_sha256: string; created_at: string
  sections: { key: string; title: string; text: string; evidence: { key: string; label: string; value: string }[] }[]
  limitations: string[]; engine: { id: string; provider: string; model: string }
  verification: { status: string; note: string }; provenance: Record<string, unknown>
}
type Task = { id: string; project_id?: string; status: 'queued' | 'running' | 'waiting_input' | 'waiting_confirmation' | 'succeeded' | 'failed'
  revision: number; reason_code: string | null; error_code: string | null; result_explanation_id?: string | null }
type State = {generation_compatible?:boolean; current_revision: number | null; is_current: boolean; figure_id: string | null; explanation: Explanation | null; task?: Task | null
  job: { id: string; status: 'submitting' | 'running' | 'failed' | 'uncertain' | 'completed'; message: string; message_code?: string; message_params?: Record<string, string | number>; response_id: string | null; created_at: string } | null }
type Props = {artifactVersion?:4;planSha?:string;figureSha?:string;comparison?:ComparisonSelection;outputLanguage?:'zh-CN'|'en';modern?:boolean; source?: DatasetAnalysisSource; filename?: string; base: string; runId: string; revision: number; figureId: string; canGenerate: boolean; canExportSavedReport?: boolean; disabled: boolean
  onBusyChange: (busy: boolean) => void; configuration?: Config | null; configurationError?: string; onReloadConfiguration?: () => void }
async function rawRequest<T>(url: string, controller: AbortController, init?: RequestInit): Promise<T> {
  let timer = 0
  try {
    return await Promise.race([apiFetch(url, { ...init, signal: controller.signal }).then(async response => {
      const body = await response.json().catch(() => null)
      if (!response.ok) throw new RequestError(apiError(body, '解释请求失败，请重新读取解释。'), response.status)
      return body as T
    }), new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => { controller.abort(); reject(new Error('解释请求超时，后端可能仍在处理。请先重新读取解释，确认状态。')) }, 30_000)
    })])
  } finally { window.clearTimeout(timer) }
}
function message(cause: unknown) {
  return cause instanceof TypeError ? '无法连接后端，请确认服务正常后重新读取解释。' : safeError(cause, '解释请求失败，请重新读取解释。')
}
export default function AnalysisExplanation(props: Props) {
  return <ExplanationPanel key={`${props.base}:${props.runId}:${props.figureId}:${props.revision}:${props.outputLanguage}:${props.modern}:${!!props.comparison}:${props.planSha}:${props.figureSha}`} {...props} />
}
const outputFailures = new Set(['explanation_invalid', 'explanation_invalid_json', 'explanation_refused', 'explanation_output_limit', 'explanation_incomplete'])
function needsPoll(value: State) {
  if (value.explanation) return false
  return value.task ? ['queued', 'running'].includes(value.task.status) || (value.task.status === 'succeeded' && !value.explanation)
    : value.job?.status === 'submitting' || value.job?.status === 'running'
}
function ExplanationPanel({ base, runId, revision, figureId, canGenerate, canExportSavedReport=canGenerate, disabled, onBusyChange, source, filename, outputLanguage='zh-CN', modern=false,comparison,artifactVersion,planSha,figureSha }: Props) {
  const { t } = useI18n()
  const request = useCallback(async <T,>(url: string, controller: AbortController, init?: RequestInit): Promise<T> => {
    const value = await rawRequest<T>(url, controller, init)
    if (value && typeof value === 'object' && 'explanation' in value) {
      const item = (value as unknown as State).explanation
      if (item && (!validOptionalSource(item, source)||modern&&(comparison||artifactVersion===4||(value as unknown as State).is_current)&&((comparison||artifactVersion===4)&&(item.schema_version!==(artifactVersion===4?4:3)||planSha!==undefined&&item.plan_sha256!==planSha||figureSha!==undefined&&item.figure_sha256!==figureSha||item.sections.length!==6||item.sections.some((s,i)=>s.key!==['purpose','data','methods','results','interpretation','paper_text'][i]))||item.language!==outputLanguage||item.engine.id!==(artifactVersion===4?'analysis_explanation_v4':comparison?'analysis_explanation_v3':'analysis_explanation_v2')||item.verification.status!=='references_checked'||item.analysis_run_id!==runId||item.figure_id!==figureId||item.setup_revision!==revision))) throw new Error('数据来源或版本不一致，请重新载入配置。')
    }
    if (value && typeof value === 'object' && ('task' in value && value.task && !validAnalysisTaskSource(value.task, source, revision, outputLanguage) || url.startsWith('/api/v1/tasks/') && !validAnalysisTaskSource(value, source, revision, outputLanguage))) throw new Error('数据来源或版本不一致，请重新载入配置。')
    return value
  }, [source, revision, outputLanguage, modern,comparison,artifactVersion,planSha,figureSha,runId,figureId])
  const endpoint = `${base}/analysis-runs/${runId}/explanation`
  const [state, setState] = useState<State | null>(null)
  const [localConfig, setLocalConfig] = useState<Config | null>(null)
  const [localConfigError, setLocalConfigError] = useState('')
  const [configAttempt, setConfigAttempt] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [reportBusy, setReportBusy] = useState(false)
  const [error, setError] = useState('')
  const [unconfirmed, setUnconfirmed] = useState(false)
  const [sessionValid, setSessionValid] = useState(true)
  const submission = useRef<ArtifactSubmission | null>(null)
  const [review, setReview] = useState<ArtifactReviewDraft | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const preview = useRef<AbortController | null>(null)
  const active = useRef(true)
  const action = useRef<AbortController | null>(null)
  const reading = useRef<AbortController | null>(null)
  const config = localConfig
  const configError = localConfigError
  const task = state?.task
  const running = !!state && needsPoll(state)
  const unknown = !state?.explanation && (task ? task.reason_code === 'submission_unknown' : state?.job?.status === 'uncertain')
  const unavailable = !state?.explanation && task?.error_code === 'model_response_not_found'
  const legacyWait = !state?.explanation && task?.status === 'waiting_confirmation' && task.reason_code === 'budget_exceeded'
  const resume = !state?.explanation && !unavailable && (legacyWait || (task?.status === 'failed' && !!task.error_code && task.error_code !== 'model_configuration_disabled' && !outputFailures.has(task.error_code)))
  const retry = !state?.explanation && (task ? task.status === 'failed' && !resume && !unavailable : state?.job?.status === 'failed')
  const canRecheck = retry && task?.error_code === 'explanation_invalid'
  const busy = submitting || previewing
  const explanation = state?.explanation
  const matches = state?.figure_id === figureId
    && (!explanation || (explanation.setup_revision === revision && explanation.figure_id === figureId && explanation.analysis_run_id === runId))
  const current = matches && state.is_current && state.current_revision === revision
  const archived = matches && canExportSavedReport && isEarlierRevision(state, revision)
  const idle = sessionValid && !disabled && !loading && !busy && !reportBusy && !error
  const ready = idle && current && canGenerate
  const retryReady = (ready || (idle && archived && canRecheck)) && !unknown && !unconfirmed && !review
  const allowed = !!config?.configured && ready && !running && !unknown && !resume && !unavailable
    && !unconfirmed && (!task || task.status === 'failed' || task.status === 'succeeded')

  useAnalysisLeaveGuard(sessionValid && (!!review || unconfirmed || unknown), () => sessionValid && !!(action.current || preview.current))

  function clearReview() { preview.current?.abort(); preview.current = null; setPreviewing(false); setReview(null) }
  function clearSubmission() { submission.current = null; setUnconfirmed(false) }
  useEffect(() => {
    active.current = true
    const stop = onApiSessionChanged(() => {
      action.current?.abort(); reading.current?.abort(); action.current = null; reading.current = null
      clearReview(); submission.current = null; setUnconfirmed(false); setSessionValid(false)
      setState(null); setLocalConfig(null); setError(''); setLoading(false); setSubmitting(false)
    })
    return () => { active.current = false; preview.current?.abort(); preview.current = null; submission.current = null; action.current?.abort(); reading.current?.abort(); stop() }
  }, [])
  useEffect(() => {
    if (!canGenerate) {
      // Cancel the external request and reset its local UI when its source is invalidated.
      // oxlint-disable-next-line react/set-state-in-effect
      clearReview(); submission.current = null; setUnconfirmed(false)
      // oxlint-disable-next-line react/set-state-in-effect
      action.current?.abort(); action.current = null; setSubmitting(false)
    }
  }, [canGenerate])
  useEffect(() => { onBusyChange(busy || reportBusy); return () => onBusyChange(false) }, [busy, reportBusy, onBusyChange])
  useEffect(() => {
    if (!sessionValid) return
    const controller = new AbortController(); let disposed = false
    request<Config>('/api/v1/ai/explanation-config', controller).then(value => { if (!disposed && !controller.signal.aborted) setLocalConfig(value) })
      .catch(cause => { if (!disposed) setLocalConfigError(message(cause)) })
    return () => { disposed = true; controller.abort() }
  }, [configAttempt, sessionValid, request])
  useEffect(() => {
    if (!sessionValid) return
    let disposed = false; let poll = 0
    async function read() {
      if (disposed || reading.current || action.current) return
      const controller = new AbortController(); reading.current = controller
      try {
        const value = await request<State>(endpoint, controller)
        if (disposed || controller.signal.aborted) return
        setState(value); setError('')
        if (!value.is_current || value.current_revision !== revision || value.figure_id !== figureId) { clearReview(); clearSubmission() }
        if (needsPoll(value)) poll = window.setTimeout(() => void read(), 3000)
      } catch (cause) { if (!disposed) {
        setError(message(cause))
        if (cause instanceof RequestError && [403, 404, 409, 410].includes(cause.status)) { clearReview(); clearSubmission(); setState(previous => previous ? { ...previous, is_current: false } : previous) }
      } } finally { if (reading.current === controller) reading.current = null; if (!disposed) setLoading(false) }
    }
    void read()
    return () => { disposed = true; window.clearTimeout(poll); reading.current?.abort(); reading.current = null }
  }, [endpoint, attempt, revision, figureId, sessionValid, request])
  async function readDisclosure(): Promise<ArtifactReviewDraft | undefined> {
    if (!allowed || action.current || preview.current || review) return
    if (state?.explanation) { reload(); return }
    // Freeze the selected predecessor and source revision before previewing.
    const body = { expected_revision: revision, figure_id: figureId, ...(retry ? { retry: true, expected_predecessor_id: task?.id ?? state?.job?.id, ...(task ? { expected_predecessor_revision: task.revision } : {}) } : {}) }
    const controller = new AbortController(); preview.current = controller
    reading.current?.abort(); reading.current = null
    setPreviewing(true); setError('')
    try {
      const value = await request<unknown>(`${endpoint}/disclosure`, controller)
      if (!active.current || controller.signal.aborted || preview.current !== controller) return
      if (!isArtifactDisclosure(value, 'explanation',comparison) || (source ? (modern?value.version!==(artifactVersion===4?6:comparison?5:4)||value.summary.output_language!==outputLanguage:![2,3].includes(value.version)) || value.source?.sheet_name !== source.sheet_name || value.source.dataset_version !== source.dataset_version || !!filename && value.source.filename !== filename : value.version !== 1)) throw new Error('解释请求失败，请重新读取解释。')
      if (value.has_saved_result) { reload(); return }
      return { disclosure: value, body }
    } catch (cause) { if (active.current && preview.current === controller) {
      setError(message(cause))
      if (cause instanceof RequestError && [403, 404, 409, 410].includes(cause.status)) { clearReview(); clearSubmission(); setState(previous => previous ? { ...previous, is_current: false } : previous) }
    } } finally { if (preview.current === controller) { preview.current = null; if (active.current) setPreviewing(false) } }
  }
  async function openReview() {
    const draft = await readDisclosure()
    if (draft && active.current) setReview(draft)
  }
  async function generate(confirmation?: ExternalProcessingConfirmation, reuseTask = resume) {
    const confirming = unconfirmed && submission.current !== null
    if (!(confirming ? ready : reuseTask ? retryReady : allowed) || action.current || preview.current) return
    let draft = review
    if (!confirming && !reuseTask && !confirmation) {
      const fresh = await readDisclosure()
      if (!fresh || !active.current || action.current) return
      const checked = artifactConfirmation(fresh.disclosure)
      if (!checked) { setReview(fresh); return }
      draft = fresh
      confirmation = checked
    }
    if (confirmation && !draft) return
    const identity = confirming ? submission.current : reuseTask ? null : createArtifactSubmission({ ...draft!.body, external_processing: confirmation! })
    setReview(null)
    if (identity) submission.current = identity
    const controller = new AbortController(); action.current = controller
    reading.current?.abort(); reading.current = null
    setSubmitting(true); setError('')
    try {
      const value = !identity && reuseTask && task
        ? { ...state!, task: await request<Task>(`/api/v1/tasks/${encodeURIComponent(task.id)}/retry`, controller, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expected_revision: task.revision }) }) }
        : await request<State>(endpoint, controller, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': identity!.key }, body: identity!.body })
      if (!active.current || controller.signal.aborted || action.current !== controller) return
      if (identity && !isArtifactState(value, 'explanation')) throw new Error('解释请求失败，请重新读取解释。')
      if (identity) clearSubmission()
      setState(value)
      if (needsPoll(value)) setAttempt(value => value + 1)
    } catch (cause) { if (active.current && action.current === controller) {
      setError(message(cause))
      if (identity && submission.current === identity) {
        if (isExplicitRejection(cause)) clearSubmission()
        else setUnconfirmed(true)
      }
      if (cause instanceof RequestError && [403, 404, 409, 410].includes(cause.status)) { clearReview(); clearSubmission(); setState(previous => previous ? { ...previous, is_current: false } : previous) }
    } }
    finally { if (action.current === controller) { action.current = null; if (active.current) setSubmitting(false) } }
  }
  function reloadConfig() {
    setLocalConfig(null); setLocalConfigError(''); setConfigAttempt(value => value + 1)
  }
  function reload() {
    clearReview()
    setLoading(true); setError(''); setAttempt(value => value + 1)
  }
  return <>
    <WorkflowReadStatus stages={['report']} loading={loading} error={error}
      loadingMessage="正在读取解释……" reloadLabel="重新读取解释" onReload={reload} disabled={submitting || reportBusy} />
    <WorkflowStage stage="explanation"><section className="analysis-explanation artifact-panel" aria-label={t("AI 分析解释")} aria-busy={loading || busy}>
    <div className="section-heading"><span className="step-label">{t("分析解释")}</span><h3>{t("分析解释与论文表述")}</h3></div>
    <p className="warning-panel">{t(comparison||artifactVersion===4?'AI 草稿，必须人工审核后使用。解释依据已核验统计事实、图表及确认外发摘要；结果不证明因果关系。':modern?'AI 草稿，必须人工审核后使用。解释依据已核验统计事实、图表及确认外发摘要；相关不代表因果。':'AI 草稿，必须人工审核后使用。解释基于已保存的分析配置、描述统计与图表；不代表因果结论或显著性检验。')}</p>
    <p className="muted">{t("点击生成会调用收费 OpenAI API；重新读取已保存解释不会再次生成。")}</p>
    {config?.configured && !explanation && <>
      <p className="muted">{t('仅发送已核验的统计摘要、图表信息和所选名称。原始工作簿和图片不会发送。')}</p>
      <ArtifactCost config={config}/>
    </>}
    {!config && !configError && <DelayedStatus>{t("正在读取解释 OpenAI 配置……")}</DelayedStatus>}
    {config && !config.configured && <p className="warning-panel">{t(apiError({ code: config.message_code ?? 'openai_not_configured', params: config.message_params }, '请联系管理员配置 OpenAI API。'))}</p>}
    {configError && <p role="alert" className="error-panel">{t(configError)}</p>}
    {(!config?.configured || configError) && <button type="button" onClick={reloadConfig}>{t("重新读取解释 OpenAI 配置")}</button>}
    {!canGenerate && !archived && <p className="warning-panel">{t("请保存当前字段并完成对应配置的描述统计和图表后，再生成解释。")}</p>}
    {explanation && !current && !archived && <p className="warning-panel">{t('以下解释对应旧配置或旧图表，仅供查看，请使用当前结果重新生成。')}</p>}
    {archived && <p className="muted">{t('历史分析版本。可核验原响应或导出已保存的成果，不会重新调用模型。')}</p>}
    {retry && !archived && !unconfirmed && <p className="warning-panel">{t("上次解释生成失败。")}{t("再次调用 API 会使用项目额度，请确认后点击重试。")}</p>}
    {canRecheck && task.project_id && <a href={`#project=${encodeURIComponent(task.project_id)}&section=tasks&task=${encodeURIComponent(task.id)}`}>{t('查看任务进度与恢复')}</a>}
    {unknown && !unconfirmed && <p className="warning-panel">{t('提交结果尚未核实，已停止再次调用。请联系管理员核对。')}</p>}
    {unavailable && <p className="warning-panel">{t('已提交的解释无法恢复，请联系管理员核对。')}</p>}
    {unconfirmed && <p className="warning-panel">{t('上次提交尚未确认。请先重新读取，再确认上次提交；确认不会另建一次生成。')}</p>}
    <div className="analysis-actions">
      {unconfirmed && <button type="button" disabled={!ready} onClick={() => void generate()}>{t('确认上次提交')}</button>}
      {canRecheck && <button type="button" disabled={!retryReady}
        onClick={() => void generate(undefined, true)}>{t('重新核验原解释（不重新生成）')}</button>}
      {!archived && (resume ? <button type="button" disabled={!ready || unknown || unconfirmed} onClick={() => void generate()}>{t('继续解释任务')}</button>
        : <button type="button" disabled={!allowed || !!review} onClick={() => void generate()}>{retry ? t("重试生成解释（再次调用 API）") : t("使用 OpenAI 生成解释")}</button>)}
      {!archived && !explanation && !resume && !review &&
        <button type="button" disabled={!allowed} onClick={() => void openReview()}>{t('查看或修改外发名称')}</button>}
      <button type="button" disabled={loading || submitting || reportBusy} onClick={reload}>{t("重新读取解释")}</button>
    </div>
    {previewing && <div className="external-send-review" aria-busy="true"><p role="status">{t('正在核对发送资料……')}</p><button type="button" onClick={clearReview}>{t('取消')}</button></div>}
    {review && <ExternalSendReview disclosure={review.disclosure} disabled={!allowed} onCancel={clearReview} onConfirm={confirmation => void generate(confirmation)} />}
    {loading && <DelayedStatus>{t("正在读取解释……")}</DelayedStatus>}
    {(submitting || running) && <p role="status">{task ? t(task.status === 'queued' ? '解释任务已排队，可继续浏览工作台。' : task.status === 'succeeded' ? '正在读取已保存的解释……' : '正在生成解释，可继续浏览工作台。')
      : state?.job ? t(apiError({ code: state.job.message_code ?? `task_${state.job.status}`, params: state.job.message_params }, '任务状态暂不可用。')) : t("正在提交 OpenAI 解释任务，请稍候……")}</p>}
    {(retry || resume) && task?.error_code && <p role="status">{t(apiError({ code: task.error_code }, '任务状态暂不可用。'))}</p>}
    {retry && !task && state?.job && <p role="status">{t(apiError({ code: state.job.message_code ?? `task_${state.job.status}`, params: state.job.message_params }, '任务状态暂不可用。'))}</p>}
    {error && (state ? <ActionToast tone="error">{t(error)}</ActionToast> : <p role="alert" className="error-panel">{t(error)}</p>)}
    {explanation && <>
      <p className="artifact-status">{t(current ? "当前结果" : "历史结果")}</p>
      {explanation.sections.map(section => <section className="explanation-section" key={section.key}>
        <h4>{section.title}</h4><p className="explanation-text">{section.text}</p>
        <div className="explanation-evidence"><h5>{t("依据：已保存配置、统计结果与图表")}</h5><ul>{section.evidence.map(evidence => <li key={evidence.key}>{evidence.label}：{evidence.value}</li>)}</ul></div>
      </section>)}
      <h4>{t("解释限制")}</h4><ul>{explanation.limitations.map((limitation, index) => <li key={index}>{limitation}</li>)}</ul>
      <section className="artifact-details" aria-label={t("解释来源与核对记录")}><h4>{t("解释来源与核对记录")}</h4><SourceSummary source={explanation.source} filename={filename} />
        <p>{t("语言：")}{t(explanation.language === 'zh-CN' ? '中文' : '英文')}</p>
        <p>{explanation.verification.note}</p>
        <p>{t("保存时间：")}{explanation.created_at}</p>
      </section>
    </>}
    {state && !explanation && !state.job && !task && <p>{t("尚未生成此图表的分析解释。")}</p>}
  </section></WorkflowStage>
    {explanation ? <WordReport key={explanation.id} base={base} runId={runId} revision={revision} figureId={figureId} explanationId={explanation.id} source={explanation.source} filename={filename} outputLanguage={explanation.language} comparison={!!comparison} artifactVersion={artifactVersion} figureSha={figureSha} modern={['analysis_explanation_v2','analysis_explanation_v3','analysis_explanation_v4'].includes(explanation.engine?.id)}
      canGenerate={canExportSavedReport && (current || archived)} disabled={disabled || loading || busy || !!error} onBusyChange={setReportBusy} />
      : !loading && !error && <IllustratedReportStep next="explanation"/>}
  </>
}
