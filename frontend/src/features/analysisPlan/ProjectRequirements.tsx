import ActionToast from '../../shared/components/ActionToast'
import {AnalysisActivity} from '../analysis/AnalysisActivity'
import {useAnalysisLeaveGuard} from '../analysis/analysisActivityContext'
import type {RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import {useCallback,useEffect,useRef,useState} from 'react'
import {safeError,useI18n} from '../../shared/i18n'
import {taskRequest} from '../tasks/taskApi'
import {isTask,isTaskPage,statusNames,type TaskView,type TaskPage} from '../tasks/taskTypes'
import type {ProjectFile} from '../files/fileLibraryApi'
import {isMaterialPage,materialBase,type MaterialPage} from '../parsedEvidence/externalEvidenceApi'
import ExternalMaterials from '../parsedEvidence/ExternalMaterials'
import {emptyResearchRequest,isResearchRequest} from './researchRequest'
import ResearchRequestForm from './ResearchRequestForm'
import RequirementReview from './RequirementReview'
import RequirementSourcePicker from './RequirementSourcePicker'
import type {PreparedDatasetAnalysisSource} from '../analysis/datasetSource'
export default function ProjectRequirements({projectId,files,registerLeaveGuard}:{projectId:string;files:ProjectFile[];registerLeaveGuard?:RegisterLeaveGuard}) {
 const {t}=useI18n()
 return <section className="preparation-panel analysis-requirements"><h2>{t('补充统计分析方案')}</h2><p>{t('可从研究问题或外部图片开始；缺原始数据时保存为待补充需求。')}</p><AnalysisActivity registerLeaveGuard={registerLeaveGuard}><Content key={projectId} projectId={projectId} files={files}/></AnalysisActivity></section>
}
function Content({projectId,files}:{projectId:string;files:ProjectFile[]}) {
  const { t } = useI18n()
  const [view, setView] = useState<'create' | 'materials' | 'history' | 'detail'>('create')
  const [research, setResearch] = useState(emptyResearchRequest)
  const [materials, setMaterials] = useState<string[]>([])
  const [list, setList] = useState<MaterialPage | null>(null)
  const [page, setPage] = useState(1)
  const [refresh, setRefresh] = useState(0)
  const [source, setSource] = useState<{source: PreparedDatasetAnalysisSource; revision: number} | null>(null)
  const [kind, setKind] = useState<'materials' | 'data'>('materials')
  const [materialVisited, setMaterialVisited] = useState(false)
  const [sourceVisited, setSourceVisited] = useState(false)
  const [tasks, setTasks] = useState<TaskPage | null>(null)
  const [taskPage, setTaskPage] = useState(1)
  const [task, setTask] = useState('')
  const [visitedTasks, setVisitedTasks] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const action = useRef<AbortController | null>(null)
  const replay = useRef<{body: string; key: string} | null>(null)
  const [saved, setSaved] = useState<{body: string; id: string} | null>(null)
  const data = kind === 'data' ? source : null
  const body = JSON.stringify({
    schema_version: 5, input_kind: kind, file_id: data?.source.file_id ?? null,
    dataset_id: data?.source.dataset_id ?? null, expected_setup_revision: data?.revision ?? 0,
    selection: null, research_request: research, evidence_version_ids: materials,
    recommendation_ref: null, origin_recommendation_ref: null,
  })
  const initial = useRef(body)
  const existing = saved?.body === body ? saved.id : ''
  const ready = isResearchRequest(research) && (kind === 'data' ? !!data : materials.length > 0)
  useAnalysisLeaveGuard(() => !!replay.current || body !== (saved?.body ?? initial.current), busy)
  useEffect(() => () => action.current?.abort(), [])

  useEffect(() => {
    if (view !== 'create') return
    const c = new AbortController()
    taskRequest(`${materialBase(projectId)}?page=${page}`, c, (v): v is MaterialPage => isMaterialPage(v, projectId, page),
      '材料历史读取失败，请重试。').then(v => { if (!c.signal.aborted) setList(v) })
      .catch(e => { if (!c.signal.aborted) setError(safeError(e, '材料历史读取失败，请重试。')) })
    return () => c.abort()
  }, [projectId, view, page, refresh])

  useEffect(() => {
    if (view !== 'history') return
    const c = new AbortController()
    taskRequest(`/api/v1/projects/${encodeURIComponent(projectId)}/tasks?page=${taskPage}&page_size=10&task_type=analysis_plan`,
      c, (v): v is TaskPage => isTaskPage(v, projectId, taskPage), '任务列表读取失败，请重试。')
      .then(v => { if (!c.signal.aborted) setTasks(v) })
      .catch(e => { if (!c.signal.aborted) setError(safeError(e, '任务列表读取失败，请重试。')) })
    return () => c.abort()
  }, [projectId, view, taskPage, refresh])

  function showTask(id: string) {
    if (!visitedTasks.includes(id)) setVisitedTasks(previous => [...previous, id])
    setTask(id)
    setView('detail')
  }
  const allowRetry = useCallback((id: string) => {
    setSaved(previous => previous?.id === id ? { ...previous, id: '' } : previous)
  }, [])

  async function create() {
    if (action.current || !ready || existing) return
    if (replay.current?.body !== body) replay.current = {body, key: crypto.randomUUID()}
    const c = new AbortController()
    action.current = c
    setBusy(true)
    setError('')
    try {
      const value = await taskRequest(`/api/v1/projects/${encodeURIComponent(projectId)}/analysis-plans`, c,
        (v): v is TaskView => isTask(v, projectId) && v.task_type === 'analysis_plan'
          && v.input_version.kind === 'analysis_plan' && v.input_version.workflow_version === 'analysis_plan_v5',
        '需求创建尚未确认，请使用同一请求重试。',
        {method: 'POST', headers: {'Content-Type': 'application/json', 'Idempotency-Key': replay.current.key}, body})
      if (c.signal.aborted) return
      replay.current = null
      setSaved({ body, id: value.id })
      setTaskPage(1)
      showTask(value.id)
    } catch (e) {
      if (!c.signal.aborted) setError(safeError(e, '需求创建尚未确认，请使用同一请求重试。'))
    } finally {
      action.current = null
      if (!c.signal.aborted) setBusy(false)
    }
  }
 return <>
  <nav className="analysis-workflow-nav" aria-label={t('研究需求任务')}>
   <button type="button" disabled={busy} aria-current={view==='create'?'step':undefined} onClick={()=>setView('create')}>{t('创建研究需求')}</button>
   <button type="button" disabled={busy} aria-current={view==='materials'?'step':undefined} onClick={()=>{setView('materials');setMaterialVisited(true)}}>{t('需求材料')}</button>
   <button type="button" disabled={busy} aria-current={view==='history'?'step':undefined} onClick={()=>setView('history')}>{t('研究需求历史')}</button>
  </nav>
  {materialVisited&&<div hidden={view!=='materials'}><ExternalMaterials projectId={projectId} files={files} onSaved={()=>setPage(1)}/></div>}
  <div hidden={view!=='create'} className="analysis-config-form">
   <h4>{t('创建研究需求')}</h4><ResearchRequestForm value={research} onChange={setResearch} disabled={busy}/>
   <label>{t('本次需求来源')}<select value={kind} disabled={busy} onChange={e=>{setKind(e.target.value as typeof kind);setSourceVisited(true)}}><option value="materials">{t('只有材料，等待原始数据')}</option><option value="data">{t('已有明确整理版本')}</option></select></label>
     {sourceVisited && <fieldset disabled={busy} hidden={kind!=='data'}>
     <RequirementSourcePicker projectId={projectId} onChange={setSource}/>
   </fieldset>}
   <fieldset disabled={busy}><legend>{t('冻结关联材料版本（最多10项，仅本地）')}</legend>{list?.items.map(v=><label key={v.id}><input type="checkbox" checked={materials.includes(v.id)} disabled={!materials.includes(v.id)&&materials.length>=10} onChange={e=>setMaterials(e.target.checked?[...materials,v.id]:materials.filter(x=>x!==v.id))}/>{v.title} · v{v.version} · {v.source.filename}</label>)}<p>{t('已选 {count} 项材料版本',{count:materials.length})}</p><div className="analysis-pagination" hidden={!list||list.total<=10}><button disabled={page===1} onClick={()=>setPage(n=>n-1)}>{t('上一页材料版本')}</button><button disabled={!list||page*10>=list.total} onClick={()=>setPage(n=>n+1)}>{t('下一页材料版本')}</button></div></fieldset>
   <button className="button-primary" disabled={busy || !ready || !!existing} onClick={()=>void create()}>{t('冻结需求并检查缺项')}</button>
   {(existing || task) && <button type="button" onClick={()=>showTask(existing || task)}>{t('查看所选研究需求')}</button>}
  </div>
  {error&&(view === 'create' ? <ActionToast tone="error">{t(error)}</ActionToast> : <p role="alert">{t(error)}</p>)}
  <div hidden={view!=='history'}>
   <h4>{t('研究需求历史')}</h4><button onClick={()=>setRefresh(n=>n+1)}>{t('刷新')}</button>
   {tasks?.items.filter(x=>x.task.input_version.kind==='analysis_plan'&&['analysis_plan_v4','analysis_plan_v5'].includes(x.task.input_version.workflow_version)).map((x,i)=><button key={x.task.id} onClick={()=>showTask(x.task.id)}>{t('研究需求 {number} · {status}',{number:(taskPage-1)*10+i+1,status:t(statusNames[x.task.status])})}</button>)}
   <div className="analysis-pagination" hidden={!tasks||tasks.total<=10}><button disabled={taskPage===1} onClick={()=>setTaskPage(n=>n-1)}>{t('上一页')}</button><button disabled={!tasks||taskPage*10>=tasks.total} onClick={()=>setTaskPage(n=>n+1)}>{t('下一页')}</button></div>
  </div>
  <div hidden={view!=='detail'}><button type="button" onClick={()=>setView('history')}>{t('返回需求历史')}</button>
   {visitedTasks.map(id=><div key={id} hidden={task!==id}><RequirementReview projectId={projectId} taskId={id} active={view==='detail' && task===id} onFailed={allowRetry}/></div>)}
  </div>
 </>
}
