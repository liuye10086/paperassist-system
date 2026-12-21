import ActionToast from '../../shared/components/ActionToast'
import {useAnalysisLeaveGuard} from '../analysis/analysisActivityContext'
import {useCallback,useEffect,useRef,useState} from 'react'
import {safeError,useI18n} from '../../shared/i18n'
import {onApiSessionChanged} from '../../shared/api/client'
import {pollTaskRead,reconnectMessage,taskRequest,TaskRequestError} from '../tasks/taskApi'
import {isTask,sameInputVersion,statusNames,type TaskView} from '../tasks/taskTypes'
import {isRequirementReview,isContinuation,type RequirementReview as Review,type Continuation} from './requirementsApi'
import {isResearchRequest,researchFieldLabels,type ResearchRequest} from './researchRequest'
import ResearchRequestSummary from './ResearchRequestSummary'
import AnalysisSelectionSummary from './AnalysisSelectionSummary'
import ResearchRequestForm from './ResearchRequestForm'
import QualityProvenance from '../datasetPreparation/QualityProvenance'
import SourceSummary from '../analysis/SourceSummary'
import {MaterialCard} from '../parsedEvidence/ExternalMaterials'
import {isAnalysisSelection,sameSelection,type AnalysisSelection} from '../analysis/analysisSelection'
import {PlanFields} from './RequirementSelection'
import RequirementSourcePicker from './RequirementSourcePicker'
import type {AnalysisField} from '../analysis/AnalysisColumnField'
import {sameSource, type PreparedDatasetAnalysisSource} from '../analysis/datasetSource'
import {listedTreatments,longPairs} from './diagnostics'
import PlanIssues from './PlanIssues'

type Props = {
  fields?: AnalysisField[]
  expectedSource?: PreparedDatasetAnalysisSource
  onStart?: () => void
  active?: boolean
  projectId: string
  taskId: string
  blocked?: boolean
  onChanged?: () => void
  onFailed?: (taskId: string) => void
  onPublished?: (id: string, revision: number) => void
}

type Replacement = { source: PreparedDatasetAnalysisSource; revision: number }
type Operation = 'approve' | 'run' | 'revise' | 'continue' | 'source'

export default function RequirementReview(props: Props) {
  return <Panel key={`${props.projectId}:${props.taskId}`} {...props}/>
}

function Panel({ projectId, taskId, fields, expectedSource, blocked = false, onChanged, onFailed, onPublished, onStart, active = true }: Props) {
  const { t } = useI18n()
  const [review, setReview] = useState<Review | null>(null)
  const [research, setResearch] = useState<ResearchRequest | null>(null)
  const [selection, setSelection] = useState<AnalysisSelection | null>(null)
  const [resolutions, setResolutions] = useState<Record<string, string>>({})
  const [sourceNote, setSourceNote] = useState('')
  const [editing, setEditing] = useState(false)
  const [changingSource, setChangingSource] = useState(false)
  const [replacement, setReplacement] = useState<Replacement | null>(null)
  const [preserveOrigin, setPreserveOrigin] = useState(false)
  const [child, setChild] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [session, setSession] = useState(true)
  const action = useRef<AbortController | null>(null)
  const [replay,setReplay] = useState<{body:string;key:string} | null>(null)
  const generation = useRef('')
  const published = useRef('')
  const onPublishedRef = useRef(onPublished)
  useEffect(() => { onPublishedRef.current = onPublished }, [onPublished])

  const draftChanged = !!review && (!sameSelection(research,review.research_request) || !sameSelection(selection,review.selection))
  useAnalysisLeaveGuard(() => !!replay || !!sourceNote || !!replacement || preserveOrigin || draftChanged
    || !!review && !sameSelection(resolutions,review.resolutions), busy)
  useEffect(() => () => action.current?.abort(), [])
  function clearDecision() {
    setEditing(false)
    setChangingSource(false)
    setReplacement(null)
    setPreserveOrigin(false)
    setSourceNote('')
    setReplay(null)
  }

  const revokeAccess = useCallback(() => {
    action.current?.abort()
    generation.current = ''
    clearDecision()
    setBusy(false)
    setReview(null)
    setChild('')
    setResearch(null)
    setSelection(null)
    setResolutions({})
  }, [])

  useEffect(() => onApiSessionChanged(() => {
    setSession(false)
    revokeAccess()
  }), [revokeAccess])

  const base = `/api/v1/tasks/${encodeURIComponent(taskId)}/analysis-plan`
  useEffect(() => {
    if (!active || !session) return
    return pollTaskRead(
      controller => taskRequest(base, controller,
        (value): value is Review => isRequirementReview(value, projectId, taskId), '分析计划读取失败，请重试。'),
      next => {
        const current = `${next.task.revision}:${next.checkpoint_id}:${next.wait_id}`
        if (generation.current !== current) {
          generation.current = current
          setSelection(next.selection)
          setResearch(next.research_request)
          setResolutions(next.resolutions)
          clearDecision()
        }
        setReview(next)
        if (next.task.status === 'failed' || next.task.status === 'cancelled') onFailed?.(taskId)
        setError('')
        if (next.result && published.current !== next.result.id) {
          published.current = next.result.id
          onPublishedRef.current?.(next.result.id, next.result.setup_revision)
        }
        return ['queued', 'running'].includes(next.task.status)
      },
      (cause, reconnecting, unavailable) => {
        if (unavailable) revokeAccess()
        setError(reconnecting ? reconnectMessage : safeError(cause, '分析计划读取失败，请重试。'))
      },
    )
  }, [base, projectId, taskId, refresh, session, active, onFailed, revokeAccess])

  const check = review?.check?.data_check
  const missing = review?.check?.research_missing ?? []
  const confirmation = review?.task.status === 'waiting_confirmation'
  const waiting = confirmation || review?.task.status === 'waiting_input'
  const sourceRequired = !!review?.source && review.input_version.workflow_version === 'analysis_plan_v5'
    && !review.source_resolution
  const listed = confirmation && review.run_after_check ? listedTreatments(check?.issues ?? []) : undefined
  const decisions = {...resolutions,...listed}
  const canPublish = confirmation && !editing && !changingSource && !!review?.source && !!review.selection
    && !sourceRequired && !missing.length && check?.selection_check?.ready
    && check.issues.every(issue => issue.severity !== 'blocking' && (issue.severity !== 'warning'
      || issue.allowed_resolutions.includes(decisions[issue.id])))
  const restart = !!(review?.run_after_check && selection && review.source_resolution
    && !review.origin_recommendation_ref && !review.evidence_versions.length
    && (!review.source_reference || review.source_reference.status === 'matched'))
  const disabled = busy || blocked || !session || !active

  async function submit(operation: Operation) {
    if (!review?.wait_id || disabled || action.current || !isResearchRequest(research)) return
    if ((operation === 'run' || operation === 'approve') && !canPublish) return
    if (operation === 'source' && (!sourceRequired || !sourceNote.trim() || sourceNote.length > 4000)) return
    if (operation === 'continue' && !replacement) return
    const context = {
      expected_task_revision: review.task.revision, input_version: review.input_version,
      checkpoint_id: review.checkpoint_id, wait_id: review.wait_id, plan_revision: review.plan_revision,
    }
    let payload
    if (operation === 'source') {
      payload = { source_resolution: { confirmed: true, note: sourceNote } }
    } else if (operation === 'continue' && replacement) {
      payload = {
        file_id: replacement.source.file_id, dataset_id: replacement.source.dataset_id,
        expected_setup_revision: replacement.revision, selection: null, research_request: research,
        ...(preserveOrigin ? { origin_recommendation_ref: review.recommendation_ref ?? review.origin_recommendation_ref } : {}),
      }
    } else if (operation === 'revise') {
      payload = { operation, resolutions: {}, selection, research_request: research, ...(restart ? {run_after_check:true} : {}) }
    } else {
      payload = { operation: 'approve', resolutions:decisions, ...(operation === 'run' ? { run_after_publish: true } : {}) }
    }
    const body = JSON.stringify({ ...context, ...payload })
    const attempt = replay?.body === body ? replay : {body,key:crypto.randomUUID()}
    setReplay(attempt)
    const request = { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': attempt.key }, body }
    const controller = new AbortController()
    action.current = controller
    const previous = generation.current
    const current = () => !controller.signal.aborted && previous === generation.current
    setBusy(true)
    setError('')
    try {
      if (operation === 'continue') {
        const next = await taskRequest(base + '/continuations', controller,
          (value): value is Continuation => isContinuation(value, projectId, taskId), '需求衔接尚未确认，请重新读取。', request)
        if (current()) setChild(next.task.id)
      } else {
        await taskRequest(base + (operation === 'source' ? '/source-decisions' : '/decisions'), controller,
          (value): value is TaskView => isTask(value, projectId, taskId) && sameInputVersion(value.input_version, review.input_version),
          '分析计划决定尚未确认，请重新读取任务。', request)
      }
      if (!current()) return
      clearDecision()
      if (operation === 'run' || (operation === 'revise' && restart)) onStart?.()
      setReview(null)
      setRefresh(n => n + 1)
      onChanged?.()
    } catch (cause) {
      if (controller.signal.aborted) return
      setError(safeError(cause, '分析计划决定尚未确认，请重新读取任务。'))
      if (cause instanceof TaskRequestError && [401,403,404].includes(cause.status)) revokeAccess()
      if (cause instanceof TaskRequestError && [400,409,410,422].includes(cause.status)) setReplay(null)
      if (cause instanceof TaskRequestError && cause.status === 409) {
        setReview(null)
        setRefresh(n => n + 1)
      }
    } finally {
      if (action.current === controller) action.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  const version5 = review?.input_version.workflow_version === 'analysis_plan_v5'
  const editRequired = waiting && !sourceRequired && (!confirmation || editing)
  const showSourcePicker = waiting && (!review?.source || changingSource)
  const offerRun = !!onStart || version5

  return <section className="preparation-panel" aria-label={t('需求与计划审核')}>
    <h4>{t('需求与计划审核')}</h4>
    <button disabled={busy || !session} onClick={() => setRefresh(n => n + 1)}>{t('重新读取分析计划')}</button>
    {error && (review ? <ActionToast tone="error">{t(error)}</ActionToast> : <p role="alert">{t(error)}</p>)}
    {review && <>
      <p role="status">{t(statusNames[review.task.status])}</p>
      {review.statistics_task && review.result ? <p>
        {t('分析配置 v{revision} 已关联统计任务。', {revision:review.result.setup_revision})}
        <a href={`#project=${encodeURIComponent(projectId)}&section=tasks&view=result&task=${encodeURIComponent(review.statistics_task.id)}`}>
          {t('查看统计任务与结果')}
        </a>
      </p> : review.result && <p>{t('分析计划已发布，分析配置 v{revision} 可执行统计。', {revision:review.result.setup_revision})}</p>}
      {review.source ? <>
        <SourceSummary source={review.source}/>
        <QualityProvenance projectId={projectId} source={review.source}/>
      </> : <p>{t('研究材料；尚无可计算数据。')}</p>}
      {review.evidence_versions.map(version => <MaterialCard key={version.id} value={version}/>)}
      {review.origin_recommendation_ref && <p>{t('原建议仅为起源证据，当前推荐引用为空；方法与字段须按新来源重检。')}</p>}

      {waiting && missing.length > 0 && <div className="warning-panel">
        <p>{t(restart ? '补齐后自动复查，存在警告或歧义时会暂停。' : '请补充以下研究资料；重新检查通过后仍需确认分析计划。')}</p>
        <ul>{missing.map(key => <li key={key}>{t(key === 'source' ? '原始数据及整理版本'
          : key === 'selection' ? '分析方法与字段' : key === 'source_confirmation' ? '明确当前计算来源'
            : researchFieldLabels[key as keyof typeof researchFieldLabels] ?? '待补充资料')}</li>)}</ul>
      </div>}
      {waiting && sourceRequired && !changingSource && <div className="warning-panel">
        <h5>{t('独立来源确认')}</h5>
        <p>{t('F1 当前文件 · S1 当前工作表 · D1 当前整理版本')}</p>
        {review.source_mapping?.map(item => <p key={item.code}>{item.code} ↔ {item.name}</p>)}
        {review.source_reference && <p>{t(({
          matched: '来源引用已匹配，仍须人工确认', unspecified: '未明确来源引用',
          ambiguous: '来源引用存在歧义', other: '引用指向其它材料',
        })[review.source_reference.status])}</p>}
        {review.source_reference?.evidence.map((item, index) => <blockquote key={index}>{item.quote}</blockquote>)}
        <p>{t('请说明本次研究问题确实指向上方冻结来源；如需其它来源，请在下方补交新版本。')}</p>
        <label>{t('来源澄清说明')}
          <textarea maxLength={4000} value={sourceNote} disabled={disabled} onChange={e => setSourceNote(e.target.value)}/>
        </label>
        <button disabled={disabled || !sourceNote.trim()} onClick={() => void submit('source')}>
          {t('确认当前来源并重新检查')}
        </button>
        <p>{t('来源确认仅解决来源对应关系；重新检查通过后仍须独立批准分析计划。')}</p>
      </div>}

      {editRequired && research && !changingSource ? <>
        {review.source ? <PlanFields projectId={projectId} source={review.source} research={research} onResearch={setResearch}
          fields={sameSource(expectedSource,review.source) ? fields : undefined} editRoles={version5} onClear={()=>setSelection(null)}
          value={selection} onChange={setSelection} disabled={disabled}/>
          : <ResearchRequestForm value={research} onChange={setResearch} disabled={disabled}/>}
        <button disabled={disabled || !draftChanged || !isResearchRequest(research) || (selection !== null && !isAnalysisSelection(selection))}
          onClick={() => void submit('revise')}>{t(restart ? '补充并开始分析' : '补充资料并重新检查')}</button>
        {editing && <button disabled={disabled || !!replay} onClick={() => {
          setResearch(review.research_request)
          setSelection(review.selection)
          setEditing(false)
        }}>{t('取消修改')}</button>}
      </> : <details>
        <summary>{t('研究需求与分析字段')}</summary>
        <ResearchRequestSummary value={review.research_request} selection={review.selection ?? undefined}/>
      </details>}

      {review.selection && !editRequired && !changingSource && <AnalysisSelectionSummary selection={review.selection} check={check}/>}
      {check && !editing && !changingSource && <>
        <p>{longPairs(review.selection) && check.selection_check?.ready
          ? t('当前整理保留 {rows} 行，本分析纳入 {pairs} 个完整对。', {rows:check.row_count,pairs:check.selection_check.valid_count/2})
          : t('当前整理保留 {rows} 行；本分析完整记录 {valid} 行。', {rows:check.row_count, valid:check.selection_check?.valid_count ?? 0})}</p>
        <PlanIssues issues={check.issues} fields={check.selected_fields} selection={review.selection ?? undefined}
          resolutions={resolutions} listed={listed} onChange={setResolutions} editable={confirmation} disabled={disabled}/>
      </>}
      {confirmation && !editing && !changingSource && <div className="analysis-actions">
        {offerRun && <button disabled={disabled || !canPublish} onClick={() => void submit('run')}>{t('按上述处理开始分析')}</button>}
        {!review.run_after_check && <button disabled={disabled || !canPublish} onClick={() => void submit('approve')}>
          {t(offerRun ? '仅发布计划，暂不运行' : '确认并发布分析计划')}
        </button>}
        {review.source && <button disabled={disabled} onClick={() => setEditing(true)}>{t('修改研究需求与字段')}</button>}
      </div>}

      {waiting && review.source && !editing && <button disabled={disabled} onClick={() => {
        setChangingSource(open => !open)
        setReplacement(null)
        setPreserveOrigin(false)
      }}>{t(changingSource ? '收起来源选择' : '更换来源')}</button>}
      {showSourcePicker && <section className="analysis-detail">
        <h3>{t('补交或更换计算来源')}</h3>
        <p>{t('确定新的计算来源后，请重新选择分析字段。')}</p>
        <RequirementSourcePicker projectId={projectId} onChange={setReplacement}/>
        {(review.recommendation_ref || review.origin_recommendation_ref) && <label>
          <input type="checkbox" checked={preserveOrigin} disabled={disabled} onChange={e => setPreserveOrigin(e.target.checked)}/>
          {t('明确保留旧建议为起源证据（仅受控派生来源，当前有效建议为空，不调用模型）')}
        </label>}
        <button disabled={disabled || !replacement || !isResearchRequest(research)} onClick={() => void submit('continue')}>
          {t('补交来源并建立新计划任务')}
        </button>
      </section>}
      {review.continuation && <>
        <p>{t('需求已转交，尚不表示计划已确认或统计成功。')}</p>
        {!child && <button onClick={() => setChild(review.continuation!.task.id)}>{t('查看关联的新计划任务')}</button>}
      </>}
    </>}
    {child && <RequirementReview active={active} blocked={blocked} projectId={projectId} taskId={child} onChanged={onChanged}/>}
  </section>
}
