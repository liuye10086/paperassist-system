import ActionToast from '../../shared/components/ActionToast'
import {completeModelSelection} from '../analysis/modelSelection'
import {excelGoals,selectionMethod,type ExcelGoal} from '../analysis/excelGoals'
import {PlanFields} from './RequirementSelection'
import {useWorkflowNavigation} from '../analysis/analysisWorkflowContext'
import {useAnalysisLeaveGuard} from '../analysis/analysisActivityContext'
import OriginRecommendation from './OriginRecommendation'
import type {Recommendation} from './recommendationApi'
import RequirementReview from './RequirementReview'
import AnalysisRecommendation from './AnalysisRecommendation'
import type {AnalysisField} from '../analysis/AnalysisColumnField'
import {isAnalysisSelection, sameSelection, type AnalysisSelection} from '../analysis/analysisSelection'
import { emptyResearchRequest, isResearchRequest } from './researchRequest'
import { useEffect, useRef, useState } from 'react'
import { safeError, useI18n } from '../../shared/i18n'
import { isTask, statusNames, type AnalysisPlanInputVersion, type TaskView } from '../tasks/taskTypes'
import { taskRequest, TaskRequestError } from '../tasks/taskApi'
import { sameSource, type PreparedDatasetAnalysisSource } from '../analysis/datasetSource'
import type { Selection } from '../analysis/AnalysisSetup'
import { isPlanPage, type PlanPage } from './analysisPlanApi'
import AnalysisPlanReview from './AnalysisPlanReview'
import {pendingStatisticsKey, saveStatisticsKey, statisticsIdentity, submitStatistics, definitiveRunError} from '../analysis/statisticsRequestIdentity'
import type {ReactNode} from 'react'
import type {ResearchRequest} from './researchRequest'

type SavedStudy = {source: PreparedDatasetAnalysisSource; research: ResearchRequest}
type GoalDraft = {
  candidate?: {value:AnalysisSelection; parent:Selection}
  research?: ResearchRequest
  originRef?: {task_id:string;sha256:string} | null
  advice?: Recommendation | null
}

function studyTextForVersion(saved: SavedStudy, source: PreparedDatasetAnalysisSource, current: ResearchRequest) {
  const original = saved.source
  if (original.dataset_id === source.dataset_id || original.file_id !== source.file_id
    || original.source_sha256 !== source.source_sha256 || original.structure_id !== source.structure_id
    || original.parser_version !== source.parser_version || original.sheet_index !== source.sheet_index
    || original.sheet_name !== source.sheet_name) return
  const next = {...current}
  let changed = false
  for (const key of ['question','population','study_design','observation_unit'] as const) {
    if (!next[key].trim() && saved.research[key].trim()) {
      next[key] = saved.research[key]
      changed = true
    }
  }
  return changed ? next : undefined
}

type Props = {
  savedStudy?: SavedStudy
  defaults?: Pick<ResearchRequest, 'question'|'output_language'>
  descriptiveFields?: ReactNode
  beforeStart?: () => boolean
  savedPlan?: {plan_id:string;sha256:string}
  onDraftChange?: (changed:boolean) => void
  projectId: string; fileId: string; source: PreparedDatasetAnalysisSource; selection: Selection; initialSelection?:AnalysisSelection; fields?:AnalysisField[]; onSelectionChange?:(v:AnalysisSelection)=>void; setupRevision: number; disabled: boolean; onPublished: (id: string, revision: number) => void }
export default function AnalysisPlanLauncher(props: Props) { return <Launcher key={`${props.projectId}:${props.fileId}:${JSON.stringify(props.source)}`} {...props} /> }

function Launcher({ defaults, descriptiveFields, beforeStart, projectId, fileId, source, selection, initialSelection, fields=[], onSelectionChange, onDraftChange, savedPlan, savedStudy, setupRevision, disabled, onPublished }: Props) {
  const { t } = useI18n()
  const navigation = useWorkflowNavigation()
  const taskLayout = !!navigation
  const context = JSON.stringify(['plan',projectId,fileId,source.dataset_id])
  const [initialTask] = useState(() => pendingStatisticsKey(context))
  const [requestedTask, setRequestedTask] = useState(initialTask)
  const [view,setView]=useState<'create'|'recommendations'|'history'|'review'>(initialTask?'review':'create')
  const [recommendationBusy,setRecommendationBusy]=useState(false)
  const goal = excelGoals.find(item=>item.id === navigation?.tableScope)
  // The worksheet stays mounted while the analyst moves between requested goals.
  const [drafts,setDrafts] = useState(new Map<ExcelGoal | undefined,GoalDraft>())
  const savedDrafts = useRef(new Map<ExcelGoal | undefined,string>())
  const [previous] = useState(initialSelection ?? selection)
  const [page, setPage] = useState(1)
  const [list, setList] = useState<PlanPage | null>(null)
  const savedResearch = savedStudy && sameSource(savedStudy.source,source) ? savedStudy.research : undefined
  function updateDraft(patch: GoalDraft) {
    setDrafts(all => new Map(all).set(goal,{...all.get(goal),...patch}))
  }
  function change(value:AnalysisSelection) {
    updateDraft({candidate:{value, parent:selection}})
    onSelectionChange?.(value)
  }
  function setResearch(research:ResearchRequest) { updateDraft({research}) }
  function draftFor(scope:ExcelGoal | undefined) {
    const {candidate, research:editedResearch, originRef=null, advice} = drafts.get(scope) ?? {}
    const recommendationRef = advice ? {task_id:advice.task_id,sha256:advice.sha256} : null
    const differentGoal = !!scope && !scope.methods.includes(selectionMethod(previous))
    const originalSelection = differentGoal ? null : previous
    const current = candidate?.value ?? originalSelection
    const planSelection = current?.task_type === 'descriptive_boxplot'
      && (!recommendationRef || !sameSelection(candidate?.parent, selection))
      ? {...selection, ...(current.data_roles ? {data_roles:current.data_roles} : {})}
      : current
    // Reuse the study context, never the question or assumptions of a different goal.
    const initialResearch = differentGoal && savedResearch ? {
      ...emptyResearchRequest(), question:defaults?.question ?? '',
      population:savedResearch.population, study_design:savedResearch.study_design,
      observation_unit:savedResearch.observation_unit, output_language:savedResearch.output_language,
    } : savedResearch ?? {...emptyResearchRequest(), ...defaults}
    const research = editedResearch ?? initialResearch
    const changed = !sameSelection(planSelection, originalSelection) || !sameSelection(research, initialResearch)
      || !!originRef || !!recommendationRef
    const draft = JSON.stringify([research, planSelection, originRef, recommendationRef])
    return {advice, originRef, recommendationRef, differentGoal, planSelection, research, changed, draft}
  }
  const {advice, originRef, recommendationRef, differentGoal, planSelection, research, changed, draft} = draftFor(goal)
  const suggestedQuestion = advice?.intent?.objective.trim()
  const suggestedStudy = savedStudy && !savedResearch && studyTextForVersion(savedStudy, source, research)
  const [selected, setSelected] = useState<{ taskId: string; inputVersion: AnalysisPlanInputVersion } | null>(
    initialTask ? {taskId:initialTask,inputVersion:{kind:'analysis_plan',source,workflow_version:'analysis_plan_v5'}} : null)
  function follow(taskId:string) {
    setRequestedTask(taskId)
    saveStatisticsKey(context, taskId)
    setView('review')
  }
  function published(taskId:string,id:string,revision:number) {
    if (requestedTask !== taskId) return
    saveStatisticsKey(context,null)
    setRequestedTask(null)
    if (view === 'review') onPublished(id,revision)
  }
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [listError,setListError]=useState('')
  const action = useRef<AbortController | null>(null)
  const replay = useRef<{ signature: string; key: string } | null>(null)
  useEffect(() => onDraftChange?.(changed || differentGoal), [changed, differentGoal, onDraftChange])
  useAnalysisLeaveGuard(() => !!replay.current || [...drafts.keys(),goal].some(scope => {
    const current = draftFor(scope)
    const saved = savedDrafts.current.get(scope)
    return saved === undefined ? current.changed : current.draft !== saved
  }), busy || recommendationBusy)
  const [visitedReviews, setVisitedReviews] = useState<NonNullable<typeof selected>[]>([])
  if (selected && (!taskLayout || view === 'review') && !visitedReviews.some(item => item.taskId === selected.taskId)) setVisitedReviews(items => [...items, selected])
  const fileBase = `/api/v1/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(fileId)}`
  const base = `${fileBase}/analysis-plans`
  useEffect(() => () => action.current?.abort(), [])
  const showHistory = !taskLayout || view === 'history'
  useEffect(() => {
    if (!showHistory) return
    const controller = new AbortController(); let active = true
    taskRequest(`${base}?page=${page}&page_size=5&dataset_id=${encodeURIComponent(source.dataset_id)}`, controller,
      (v): v is PlanPage => isPlanPage(v, projectId, fileId, page), '分析计划列表读取失败，请重试。')
      .then(value => { if (active && !controller.signal.aborted) { setList(value); setListError(''); const first=value.items.find(item=>sameSource(item.task.input_version.source,source)); if (first) setSelected(current => current ?? { taskId: first.task.id, inputVersion: first.task.input_version }) } })
      .catch(cause => { if (active && !controller.signal.aborted) setListError(safeError(cause, '分析计划列表读取失败，请重试。')) })
    return () => { active = false; controller.abort() }
  }, [showHistory, base, projectId, fileId, source, page, refresh])

  const validSelection = isAnalysisSelection(planSelection) && (planSelection.task_type !== 'descriptive_boxplot' || !!planSelection.numeric_column)
  const canPlan = !disabled && !busy && !recommendationBusy && isResearchRequest(research) && validSelection
  const canStart = canPlan && (planSelection.task_type === 'regression' || planSelection.task_type === 'roc' || planSelection.task_type === 'survival'
    ? completeModelSelection(planSelection) : true)
  async function create(run = false) {
    if (action.current || !canPlan || run && (!canStart || beforeStart && !beforeStart())) return
    const controller = new AbortController()
    action.current = controller
    setBusy(true)
    setActionError('')
    const reuse = run && savedPlan && savedResearch && initialSelection && !differentGoal && !changed
    try {
      if (reuse) {
        const current = {base:fileBase,revision:setupRevision,source,plan:savedPlan,language:savedResearch.output_language}
        const signature = statisticsIdentity(current)
        if (replay.current?.signature !== signature) {
          replay.current = {signature,key:pendingStatisticsKey(signature) ?? crypto.randomUUID()}
        }
        await submitStatistics(current,controller,replay.current.key)
        if (controller.signal.aborted) return
        replay.current = null
        savedDrafts.current.set(goal,draft)
        onPublished(savedPlan.plan_id, setupRevision)
        return
      }
      const signature = JSON.stringify({...(run ? {run_after_check:true} : {bind_selected_source:true}), schema_version:5, input_kind:'data',
        file_id:fileId, dataset_id:source.dataset_id, expected_setup_revision:setupRevision, selection:planSelection,
        research_request:research, evidence_version_ids:[], recommendation_ref:recommendationRef,
        origin_recommendation_ref:recommendationRef ? null : originRef})
      if (replay.current?.signature !== signature) replay.current = { signature, key: crypto.randomUUID() }
      const task = await taskRequest(base, controller, (v): v is TaskView => isTask(v, projectId) && v.task_type === 'analysis_plan' && v.input_version.kind === 'analysis_plan' && v.input_version.workflow_version === 'analysis_plan_v5' && sameSource(v.input_version.source, source), '计划创建结果尚未确认，请重新读取列表。',
        { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': replay.current.key }, body: signature })
      if (controller.signal.aborted || task.input_version.kind !== 'analysis_plan') return
      savedDrafts.current.set(goal,draft)
      if (run) follow(task.id)
      else setView('review')
      setActionError('');setSelected({ taskId: task.id, inputVersion: task.input_version }); setPage(1); setRefresh(n => n + 1); replay.current = null
    } catch (cause) {
      if (definitiveRunError(cause)) replay.current = null
      setActionError(cause instanceof TaskRequestError && cause.status === 409 && cause.code !== 'analysis_quality_required' ? '分析配置或数据来源已更新，请重新载入配置后重试。' : safeError(cause, reuse ? '统计提交尚未确认，请核实并继续同一请求。' : '计划创建结果尚未确认，请重新读取列表。'))
      setRefresh(n => n + 1)
    } finally { if (action.current === controller) action.current = null; setBusy(false) }
  }
  async function adoptMissing(r:Recommendation){
    if(disabled||busy||action.current)return
    const candidateResearch={...research,question:research.question.trim()?research.question:r.intent?.objective||'',output_language:r.output_language}
    if(!isResearchRequest(candidateResearch)){setActionError('请先填写研究问题，再采纳待补充需求。');return}
    const body=JSON.stringify({schema_version:5,input_kind:'data',file_id:fileId,dataset_id:source.dataset_id,expected_setup_revision:setupRevision,selection:null,research_request:candidateResearch,evidence_version_ids:[],recommendation_ref:{task_id:r.task_id,sha256:r.sha256},origin_recommendation_ref:null})
    if(replay.current?.signature!==body)replay.current={signature:body,key:crypto.randomUUID()}
    const c=new AbortController();action.current=c;setBusy(true);setActionError('')
    try{const task=await taskRequest(base,c,(v):v is TaskView=>isTask(v,projectId)&&v.input_version.kind==='analysis_plan'&&v.input_version.workflow_version==='analysis_plan_v5'&&sameSource(v.input_version.source,source),'需求创建尚未确认，请使用同一请求重试。',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':replay.current.key},body});if(!c.signal.aborted&&task.input_version.kind==='analysis_plan'){setActionError('');setSelected({taskId:task.id,inputVersion:task.input_version});setResearch(candidateResearch);setView('review');setRefresh(n=>n+1);replay.current=null}}catch(e){if(!c.signal.aborted)setActionError(safeError(e,'需求创建尚未确认，请使用同一请求重试。'))}finally{if(action.current===c)action.current=null;if(!c.signal.aborted)setBusy(false)}
  }
  const visible = list?.items.filter(item => sameSource(item.task.input_version.source, source)) ?? []
  return <section className="preparation-panel" aria-label={t('分析计划')}>
    <h4>{t('分析计划')}</h4><p className="muted">{t('开始分析时锁定当前工作表和参数，检查通过后自动运行。需要补充资料或处理警告时会暂停。')}</p>
    {taskLayout&&<nav className="analysis-workflow-nav" aria-label={t('方案任务')}>
      {([['create','编写方案'],['recommendations','方案建议'],['history','方案历史'],['review','审核所选方案']] as const).map(([key,label])=><button type="button" key={key} aria-current={view===key?'step':undefined} disabled={key==='review'&&!selected} onClick={()=>setView(key)}>{t(label)}</button>)}
    </nav>}
    <div hidden={taskLayout&&view!=='create'}>
    <p>{t('计算来源为工作表 {sheet} · 整理版本 v{version}', {sheet:source.sheet_name,version:source.dataset_version})}</p>
    {suggestedQuestion&&research.question.trim()!==suggestedQuestion&&<div className="warning-panel">
      <p>{t('已保留原研究问题。建议的研究目标如下。')}</p>
      <p>{suggestedQuestion}</p>
      <button type="button" disabled={disabled||busy||recommendationBusy}
        onClick={()=>setResearch({...research,question:suggestedQuestion})}>{t('采用建议的研究目标')}</button>
    </div>}
    <PlanFields goal={goal} research={research} onResearch={setResearch} value={planSelection} source={source} projectId={projectId} disabled={disabled || busy || recommendationBusy}
      suggestion={savedStudy && suggestedStudy ? {version:savedStudy.source.dataset_version, value:suggestedStudy} : undefined}
      descriptive={selection} descriptiveFields={descriptiveFields} fields={fields} onChange={change} editRoles/>
    <div className="analysis-actions">
      <button type="button" className="button-primary" disabled={!canStart} onClick={e => { if(e.detail < 2) void create(true) }}>{t('开始分析')}</button>
      <button type="button" disabled={!canPlan} onClick={() => void create()} title={t('仅保存计划，稍后审核和执行')}>{t('生成分析计划')}</button></div>
    </div>
    {actionError && <ActionToast tone="error">{t(actionError)}</ActionToast>}
    <div hidden={!showHistory}>
    <button type="button" disabled={busy} onClick={() => { setListError(''); setRefresh(n => n + 1) }}>{t('刷新分析计划列表')}</button>
    {listError && <p role="alert" className="error-panel">{t(listError)}</p>}
    {list && <><div className="analysis-actions"><button type="button" disabled={page <= 1} onClick={() => setPage(n => n - 1)}>{t('上一页')}</button><span>{t('共 {total} 项 · 第 {page} / {pages} 页', { total: list.total, page, pages: Math.max(1, Math.ceil(list.total / 5)) })}</span><button type="button" disabled={page * 5 >= list.total} onClick={() => setPage(n => n + 1)}>{t('下一页')}</button></div>
      {visible.map(item => <button type="button" key={item.task.id} onClick={() => { setSelected({ taskId: item.task.id, inputVersion: item.task.input_version }); setView('review') }} aria-pressed={selected?.taskId === item.task.id}>{t('分析计划第 {revision} 版 · {status}', { revision: item.plan_revision, status: t(statusNames[item.task.status]) })}</button>)}</>}
    </div>
    <div hidden={taskLayout&&view!=='recommendations'}>
    {source.schema_version===3&&<OriginRecommendation projectId={projectId} source={source} value={originRef} onChange={originRef=>updateDraft({originRef,advice:null})} disabled={disabled||busy||recommendationBusy}/>}
    <AnalysisRecommendation showHistory={taskLayout?view==='recommendations':undefined} schemaVersion={5} onAdoptRequirement={r=>void adoptMissing(r)} projectId={projectId} fileId={fileId} source={source} fields={fields} language={research.output_language} onBusyChange={setRecommendationBusy} disabled={disabled||busy||recommendationBusy} descriptiveSelection={selection} onAdopt={(value,r)=>{
      change(value)
      updateDraft({advice:r,originRef:null})
      setView('create')
      const objective=r.intent?.objective.trim()
      setResearch({...research,output_language:r.output_language,
        question:research.question.trim()||r.intent?.conflicts.length?research.question:objective||''})
    }}/>
    </div>
    <div hidden={taskLayout&&view!=='review'}>
    {visitedReviews.map(item => <div key={item.taskId} hidden={selected?.taskId !== item.taskId}>{['analysis_plan_v4','analysis_plan_v5'].includes(item.inputVersion.workflow_version) ? <RequirementReview fields={fields} expectedSource={source} active={selected?.taskId === item.taskId && (!taskLayout || view === 'review')} onStart={navigation?() => follow(item.taskId):undefined} blocked={disabled} projectId={projectId} taskId={item.taskId} onChanged={()=>setRefresh(n=>n+1)} onPublished={(id,revision)=>published(item.taskId,id,revision)}/> : <AnalysisPlanReview fields={fields} active={selected?.taskId === item.taskId && (!taskLayout || view === 'review')} onStart={navigation?()=>follow(item.taskId):undefined} blocked={disabled} projectId={projectId} taskId={item.taskId} expectedSource={source} expectedInputVersion={item.inputVersion} onChanged={() => setRefresh(n => n + 1)} onPublished={(id,revision)=>published(item.taskId,id,revision)} />}</div>)}
    </div>
  </section>
}
