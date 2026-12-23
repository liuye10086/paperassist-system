import DelayedStatus from '../../shared/components/DelayedStatus'
import ActionToast from '../../shared/components/ActionToast'
import {useAnalysisLeaveGuard} from '../analysis/analysisActivityContext'
import AnalysisSelectionSummary from './AnalysisSelectionSummary'
import RequirementSelection from './RequirementSelection'
import type {AnalysisField} from '../analysis/AnalysisColumnField'
import { isAnalysisSelection, type AnalysisSelection } from '../analysis/analysisSelection'
import ResearchRequestForm from './ResearchRequestForm'
import ResearchRequestSummary from './ResearchRequestSummary'
import { isResearchRequest, researchFieldLabels, type ResearchRequest } from './researchRequest'
import { useEffect, useRef, useState } from 'react'
import { apiError, safeError, useI18n } from '../../shared/i18n'
import { onApiSessionChanged } from '../../shared/api/client'
import { sameInputVersion, isTask, statusNames, type AnalysisPlanInputVersion, type TaskView } from '../tasks/taskTypes'
import { taskRequest, TaskRequestError } from '../tasks/taskApi'
import SourceSummary from '../analysis/SourceSummary'
import QualityProvenance from '../datasetPreparation/QualityProvenance'
import { independentPlanMessage } from '../datasetPreparation/QualitySummary'
import { isPlanReview, type PlanReview } from './analysisPlanApi'
import { limitationDescription } from './diagnostics'
import PlanIssues from './PlanIssues'
import { sameSource, type PreparedDatasetAnalysisSource } from '../analysis/datasetSource'

type Props = { fields?:AnalysisField[]; onStart?:()=>void; active?: boolean; projectId: string; taskId: string; expectedSource?: PreparedDatasetAnalysisSource; expectedInputVersion?: AnalysisPlanInputVersion; blocked?: boolean; onChanged?: () => void; onPublished?: (id: string, revision: number) => void; refreshKey?: number }
const typeLabels: Record<string, string> = { number: '数值', text: '文本', boolean: '布尔', datetime: '日期/时间', formula: '公式', error: 'Excel 错误', blank: '空白', missing: '缺失', mixed: '混合类型' }
export default function AnalysisPlanReview(props: Props) { return <Review key={`${props.projectId}:${props.taskId}:${JSON.stringify(props.expectedSource)}`} {...props} /> }

function Review({ fields, onStart, projectId, taskId, expectedSource, expectedInputVersion, blocked = false, onChanged, onPublished, refreshKey = 0, active: viewActive = true }: Props) {
  const { t } = useI18n()
  const [review, setReview] = useState<PlanReview | null>(null)
  const [resolutions, setResolutions] = useState<Record<string, string>>({})
  const [draft, setDraft] = useState<AnalysisSelection | null>(null)
  const [editing, setEditing] = useState(false)
  const [researchDraft, setResearchDraft] = useState<ResearchRequest | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [sessionValid, setSessionValid] = useState(true)
  const action = useRef<AbortController | null>(null)
  const replay = useRef<{ signature: string; key: string } | null>(null)
  useAnalysisLeaveGuard(() => !!replay.current || !!review && (JSON.stringify(resolutions) !== JSON.stringify(review.resolutions) || (editing || review.task.status === 'waiting_input') && (draft !== null && JSON.stringify(draft) !== JSON.stringify(review.selection) || JSON.stringify(researchDraft) !== JSON.stringify(review.research_request ?? null))), busy)
  const published = useRef<string | null>(null)
  const publishedCallback = useRef(onPublished)
  const generation = useRef('')
  const readGeneration = useRef(0)
  const latestRevision = useRef(0)
  const boundInput = useRef<AnalysisPlanInputVersion | null>(expectedInputVersion ?? null)
  const mounted = useRef(true)
  useEffect(() => { publishedCallback.current = onPublished }, [onPublished])
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; action.current?.abort() } }, [])
  useEffect(() => onApiSessionChanged(() => { action.current?.abort(); setSessionValid(false); setReview(null); setError('') }), [])
  useEffect(() => {
    if (!viewActive || !sessionValid) return
    const controller = new AbortController(); let active = true; let timer = 0
    const read = ++readGeneration.current
    async function load() {
      try {
        const value = await taskRequest(`/api/v1/tasks/${encodeURIComponent(taskId)}/analysis-plan`, controller,
          (v): v is PlanReview => isPlanReview(v, projectId, taskId) && (!expectedSource || sameSource(v.source, expectedSource)) && (!expectedInputVersion || sameInputVersion(v.input_version, expectedInputVersion)) && (!boundInput.current || sameInputVersion(v.input_version, boundInput.current)), '分析计划读取失败，请重试。')
        if (!active || controller.signal.aborted || read !== readGeneration.current) return
        if ((value.task.revision ?? 0) < latestRevision.current) return
        latestRevision.current = value.task.revision ?? 0
        if (!boundInput.current) boundInput.current = value.input_version
        const token = `${value.task.revision}:${value.checkpoint_id}:${value.plan_revision}:${value.wait_id ?? ''}`
        if (generation.current !== token) { generation.current = token; setResolutions(value.resolutions); setDraft(value.task.status==='waiting_input'&&value.input_version.workflow_version==='analysis_plan_v3'?value.selection:null); setResearchDraft(value.research_request ?? null); setEditing(false); replay.current = null }
        setReview(value)
        setError('')
        if (value.result && published.current !== value.result.id) { published.current = value.result.id; publishedCallback.current?.(value.result.id, value.result.setup_revision) }
        if (value.task.status === 'queued' || value.task.status === 'running') timer = window.setTimeout(() => void load(), 5000)
      } catch (cause) { if (active) { setReview(null); setError(safeError(cause, '分析计划读取失败，请重试。')) } }
    }
    void load()
    return () => { active = false; controller.abort(); window.clearTimeout(timer) }
  }, [projectId, taskId, expectedSource, expectedInputVersion, refreshKey, refresh, sessionValid, viewActive])

  async function decide(operation: 'approve' | 'revise') {
    if (!review || action.current || blocked || !review.wait_id || !['waiting_confirmation', 'waiting_input'].includes(review.task.status) || !review.check || expectedSource && !sameSource(review.source, expectedSource)) return
    if (operation === 'approve' && review.task.status !== 'waiting_confirmation' || operation === 'revise' && review.research_request && !isResearchRequest(researchDraft)) return
    const decisionGeneration = generation.current
    const decisionRead = readGeneration.current
    const body = operation === 'approve' ? { operation, ...(onStart?{run_after_publish:true}:{}), expected_task_revision: review.task.revision, input_version: review.input_version,
      checkpoint_id: review.checkpoint_id, wait_id: review.wait_id, plan_revision: review.plan_revision, resolutions }
      : { operation, expected_task_revision: review.task.revision, input_version: review.input_version,
        checkpoint_id: review.checkpoint_id, wait_id: review.wait_id, plan_revision: review.plan_revision, resolutions: {}, ...(draft ? { selection: draft } : {}), ...(review.research_request ? { research_request: researchDraft } : {}) }
    const signature = JSON.stringify(body)
    if (replay.current?.signature !== signature) replay.current = { signature, key: crypto.randomUUID() }
    const controller = new AbortController(); action.current = controller; setBusy(true); setError('')
    try {
      const task = await taskRequest(`/api/v1/tasks/${encodeURIComponent(taskId)}/analysis-plan/decisions`, controller,
        (v): v is TaskView => isTask(v, projectId, taskId) && sameInputVersion(v.input_version, review.input_version), '分析计划决定尚未确认，请重新读取任务。',
        { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': replay.current.key }, body: signature })
      if (!mounted.current || controller.signal.aborted || (generation.current !== decisionGeneration || readGeneration.current !== decisionRead)) return
      if(operation==='approve')onStart?.()
      setReview({ ...review, task, wait_id: null }); setEditing(false); setDraft(null); replay.current = null
      setRefresh(n => n + 1); onChanged?.()
    } catch (cause) {
      if (!mounted.current || (generation.current !== decisionGeneration || readGeneration.current !== decisionRead)) return
      if (cause instanceof TaskRequestError && cause.status === 409) { replay.current = null; setEditing(false); setDraft(null) }
      setError(cause instanceof TaskRequestError && cause.status === 409 ? '任务或分析配置已更新，请重新读取计划后再操作。' : safeError(cause, '分析计划决定尚未确认，请重新读取任务。'))
      setRefresh(n => n + 1); onChanged?.()
    } finally { if (action.current === controller) action.current = null; if (mounted.current) setBusy(false) }
  }

  const check = review?.check
  const waiting = sessionValid && !error && review?.task.status === 'waiting_confirmation' && !!review.wait_id && !!check
  const waitingInput = sessionValid && !error && review?.task.status === 'waiting_input' && !!review.wait_id && !!check && !!review.research_request
  const unresolved = check?.issues.filter(issue => issue.severity === 'warning' && !issue.allowed_resolutions.includes(resolutions[issue.id])) ?? []
  const blocking = !!check?.research_missing?.length || check?.issues.some(issue => issue.severity === 'blocking') || !check?.selection_check?.ready
  return <section className="preparation-panel" aria-label={t('分析计划审核')} aria-busy={busy}>
    <h4>{t('分析计划审核')}</h4><button type="button" disabled={busy || !sessionValid} onClick={() => { setError(''); setRefresh(n => n + 1) }}>{t('重新读取分析计划')}</button>
    {!sessionValid && <p role="alert">{t('会话已失效，请重新登录。')}</p>}
    {error && (review ? <ActionToast tone="error">{t(error)}</ActionToast> : <p role="alert" className="error-panel">{t(error)}</p>)}
    {!review && !error && sessionValid && <DelayedStatus>{t('正在读取分析计划……')}</DelayedStatus>}
    {review && <><SourceSummary source={review.source} /><p role="status">{t(statusNames[review.task.status])}</p>
      {review.source.schema_version >= 2 && <><p>{t(independentPlanMessage)}</p><QualityProvenance projectId={projectId} source={review.source} /></>}
      {review.research_request && !(waitingInput || editing) && <ResearchRequestSummary selection={review.selection} value={review.research_request} />}
      {check?.research_missing?.length ? <div className="warning-panel"><p>{t('请补充以下研究资料；重新检查通过后仍需确认分析计划。')}</p><ul>{check.research_missing.map(field => <li key={field}>{t(researchFieldLabels[field])}</li>)}</ul></div> : null}
      {(waitingInput || editing) && draft && <RequirementSelection projectId={projectId} source={review.source}
        value={draft} onChange={setDraft} fields={fields} disabled={busy || blocked}
        legacyMethod={review.input_version.workflow_version !== 'analysis_plan_v3'}/>}
      {(waitingInput || editing) && researchDraft && <ResearchRequestForm selection={draft??review.selection} value={researchDraft} onChange={setResearchDraft} disabled={busy || blocked} />}
      {waitingInput && <div className="analysis-actions"><button type="button" className="button-primary" disabled={busy || blocked || !isResearchRequest(researchDraft)||draft!==null&&!isAnalysisSelection(draft)} onClick={() => void decide('revise')}>{t('补充资料并重新检查')}</button></div>}
      {review.task.status === 'failed' && <div role="alert" className="error-panel"><p>{t(apiError({ code: review.task.error_code }, '分析计划发布失败，请重新读取配置。'))}</p><p>{t('请重新读取配置，核对来源后重新生成分析计划。')}</p></div>}
      {check && <p>{t(review.source.schema_version >= 2 ? '数据范围 {range}；当前整理保留 {rows} 行；本分析有效 {valid} 行或完整对；本分析排除 {excluded} 行。' : '数据范围 {range}；完整 {rows} 行；有效 {valid} 行；排除 {excluded} 行。', { range: check.data_range, rows: check.row_count, valid: check.selection_check?.valid_count ?? '—', excluded: check.selection_check?.excluded_count ?? '—' })}</p>}
      <AnalysisSelectionSummary selection={review.selection} check={check}/>
      {check?.selected_fields.map(field => <div key={field.letter}><strong>{field.letter} · {field.name}</strong><p>{t('缺失 {missing}；非缺失 {present}；观察范围 {min} 至 {max}。', { missing: field.missing_count, present: field.non_missing_count, min: field.observed_min ?? '—', max: field.observed_max ?? '—' })}</p><p>{t('整理单位 {prepared}；分析声明 {declared}。', { prepared: field.prepared_unit.status === 'confirmed' ? field.prepared_unit.value || t('无单位（已确认）') : t('单位未确认'), declared: field.declared_unit.status === 'label' ? field.declared_unit.value ?? '' : t('未知') })}</p><p>{Object.entries(field.type_counts).map(([kind, count]) => `${t(typeLabels[kind] ?? '其他类型')}: ${count}`).join(' · ')}</p></div>)}
      {check?.selection_check?.groups.map(group => <p key={group.label}>{group.label}{t('：')}{t('{count} 行', { count: group.count })}</p>)}
      {check && <PlanIssues issues={check.issues} fields={check.selected_fields} selection={review.selection}
        resolutions={resolutions} onChange={setResolutions} editable={waiting && !editing} disabled={busy || blocked}/>}
      {check?.limitations.length ? <div className="warning-panel"><h5>{t('计划限制')}</h5><ul>{check.limitations.map((item, i) => <li key={i}>{t(limitationDescription(item,review.selection))}</li>)}</ul></div> : null}
      {waiting && <>
        <div className="analysis-actions">{editing ? <><button type="button" className="button-primary" disabled={busy || blocked || !isAnalysisSelection(draft) || !!review.research_request && !isResearchRequest(researchDraft)} onClick={() => void decide('revise')}>{t(review.research_request ? '修改计划并重新检查' : '修改字段并重新检查')}</button><button type="button" onClick={() => setEditing(false)}>{t('取消')}</button></> : <><button type="button" className="button-primary" disabled={busy || blocked || blocking || unresolved.length > 0} onClick={() => void decide('approve')}>{t(onStart?'按上述处理开始分析':'确认并发布分析计划')}</button><button type="button" disabled={busy || blocked} onClick={() => { setDraft(review.selection); setResearchDraft(review.research_request ?? null); setEditing(true) }}>{t(review.research_request ? '修改研究需求与字段' : '修改字段重审')}</button></>}</div>
      </>}
      {review.result && <p role="status">{t('分析计划已发布，分析配置 v{revision} 可执行统计。', { revision: review.result.setup_revision })}</p>}
    </>}
  </section>
}
