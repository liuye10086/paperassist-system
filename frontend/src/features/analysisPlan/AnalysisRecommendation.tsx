import ActionToast from '../../shared/components/ActionToast'
import {useAnalysisLeaveGuard} from '../analysis/analysisActivityContext'
import {typeLabels} from '../datasetProfile/profileLabels'
import {initialModelSelection,modelMethods,type ModelMethod} from '../analysis/modelSelection'
import { type ChangeEvent, useEffect, useEffectEvent, useRef, useState } from 'react'
import { safeError, useI18n } from '../../shared/i18n'
import { onApiSessionChanged } from '../../shared/api/client'
import { pollTaskRead, reconnectMessage, taskRequest, TaskRequestError } from '../tasks/taskApi'
import { isTask, isWorkspace, isTaskPage, sameInputVersion, statusNames, type TaskView, type TaskWorkspace, type TaskPage } from '../tasks/taskTypes'
import type { PreparedDatasetAnalysisSource } from '../analysis/datasetSource'
import { sameSource } from '../analysis/datasetSource'
import type { AnalysisField } from '../analysis/AnalysisColumnField'
import { initialCorrelation, initialComparison, comparisonMethods, type ComparisonMethod, type AnalysisSelection } from '../analysis/analysisSelection'
import type { Selection } from '../analysis/AnalysisSetup'
import { isRecommendationPreview, isRecommendationReview, validExternalText, type Recommendation, type RecommendationPreview, type RecommendationRequest, type RecommendationReview } from './recommendationApi'

const intentRoles:Record<string,string>={outcome:'结局',exposure:'暴露',group:'分组',covariate:'协变量',identifier:'标识字段',time:'时间',status:'状态',score:'评分',other:'其他'}
const intentCharts:Record<string,string>={boxplot:'箱线图',correlation_heatmap:'相关热力图',scatter:'散点图',line:'折线图',bar:'柱状图',violin:'小提琴图',forest:'森林图',roc_curve:'ROC 曲线',kaplan_meier:'Kaplan–Meier 曲线'}

const adviceMethods: Record<NonNullable<Recommendation['method']>,string> = {
 ...modelMethods,...comparisonMethods,descriptive:'描述统计',pearson:'Pearson',spearman:'Spearman',
}

function Notes({title,items}:{title:string;items:string[]}) {
 if(!items.length)return null
 return <div><h6>{title}</h6><ul>{items.map((item,i)=><li key={i}>{item}</li>)}</ul></div>
}

function RecommendationDetails({value,labels}:{value:Recommendation;labels:Record<string,string>}) {
 const {t}=useI18n()
 const {method,columns,source_reference:reference,intent}=value
 return <>
  <p><strong>{t(method?adviceMethods[method]:'待补充研究资料')}</strong>
   {columns.length>0&&' · '+columns.map(c=>labels['field:'+c]).join(' · ')}</p>
  <Notes title={t('建议理由')} items={value.rationale}/>
  <Notes title={t('需要核对的前提')} items={value.assumptions}/>
  <Notes title={t('待补充资料')} items={value.missing_information}/>
  {reference&&<div>
   <h6>{t('来源识别候选')}</h6>
   <p>{t(({matched:'来源引用已匹配，仍须人工确认',unspecified:'未明确来源引用',ambiguous:'来源引用存在歧义',other:'引用指向其它材料'})[reference.status])}</p>
   {reference.evidence.map((x,i)=><blockquote key={i}>{x.quote}</blockquote>)}
  </div>}
  {intent&&<div className="warning-panel">
   <h6>{t('研究识别候选（待校对）')}</h6>
   {intent.objective&&<p>{t('研究目标')}{t('：')}{intent.objective}</p>}
   {intent.material_relationship&&<p>{t('材料对应关系')}{t('：')}{intent.material_relationship}</p>}
   {intent.field_roles.length>0&&<p>{t('字段角色')}{t('：')}{intent.field_roles.map(x=>
    [x.column,labels['field:'+x.column],t(intentRoles[x.role]??'其他')].join(' · ')).join(' / ')}</p>}
   <Notes title={t('筛选草案（尚未应用）')} items={intent.population_conditions}/>
   <Notes title={t('图型偏好')} items={intent.chart_preferences.map(k=>t(intentCharts[k]??'图型偏好'))}/>
   <Notes title={t('说明重点')} items={intent.explanation_focus}/>
   <p>{t('输出语言')}{t('：')}{t(intent.output_language==='en'?'英文':'中文')}</p>
   <Notes title={t('冲突需明确校对，不自动更换文件、字段或语言。')} items={intent.conflicts}/>
   <p>{t('依据仅来自实际外发摘要，未读取本地原文或关联材料。')}</p>
   {intent.evidence.map((e,i)=><blockquote key={i}>{e.quote} ({e.start+1}–{e.end})</blockquote>)}
  </div>}
 </>
}

function candidateSelection(
 r:Recommendation, sheet:string, fields:AnalysisField[], descriptive:Selection,
):AnalysisSelection {
 const unit=(column?:string|null)=>fields.find(f=>f.column===column)?.unit??''
 const {roles,columns,method}=r
 if(method==='descriptive')return {
  ...descriptive,numeric_column:columns[0],group_column:columns[1]??null,unit:unit(columns[0]),
 }
 if(roles&&Object.hasOwn(modelMethods,String(method))){
  const draft=initialModelSelection(sheet,method as ModelMethod)
  const {outcome_column=null,id_column=null}=roles
  if(draft.task_type==='regression')return {
   ...draft,outcome_column,id_column,covariates:(roles.covariate_columns??[]).map(column=>({
    column,type:'continuous',unit:unit(column),levels:[],reference:null,
   })),
  }
  if(draft.task_type==='roc')return {...draft,outcome_column,score_column:roles.score_column??null}
  return {...draft,id_column,time_column:roles.time_column??null,status_column:roles.status_column??null,group_column:roles.group_column}
 }
 if(roles&&Object.hasOwn(comparisonMethods,String(method))){
  const {numeric_column,group_column,pair_id_column,before_column,after_column}=roles
  return {...initialComparison(sheet,method as ComparisonMethod),
   numeric_column,group_column,pair_id_column,before_column,after_column,unit:unit(numeric_column??before_column)}
 }
 return {...initialCorrelation(sheet,columns),method:method as 'pearson'|'spearman',mode:r.mode as 'pair'|'matrix',
  units:Object.fromEntries(columns.map(c=>[c,unit(c)]))}
}

type ResultProps = {
 active?:boolean
 projectId:string
 taskId:string
 source?:PreparedDatasetAnalysisSource
 disabled?:boolean
 onAdopt?:(r:Recommendation)=>void
 onStateChange?:(value:RecommendationReview,unknown:boolean)=>void
}

function uncertainSubmission(workspace:TaskWorkspace){
 const {task,wait}=workspace
 return task.error_code==='model_submission_unknown'||task.reason_code==='submission_unknown'
  ||(wait?.status==='open'&&(wait.kind==='submission_unknown'||wait.error_code==='model_submission_unknown'))
}

const readingFailed='分析建议读取失败，请重试。'
const resumeFailed='建议恢复结果尚未确认，请重新读取。'

export function RecommendationResult({
 projectId,taskId,source,disabled=false,onAdopt,onStateChange,active=true,
}:ResultProps) {
 const {t}=useI18n()
 const [result,setResult]=useState<{review:RecommendationReview;workspace:TaskWorkspace}|null>(null)
 const [error,setError]=useState('')
 const [refresh,setRefresh]=useState(0)
 const [busy,setBusy]=useState(false)
 const [validSession,setValidSession]=useState(true)
 const action=useRef<AbortController|null>(null)
 const replay=useRef<{body:string;key:string;revision:number}|null>(null)
 const path='/api/v1/tasks/'+encodeURIComponent(taskId)
 const notify=useEffectEvent((value:RecommendationReview,unknown:boolean)=>onStateChange?.(value,unknown))
 useAnalysisLeaveGuard(()=>!!replay.current,busy)
 useEffect(()=>onApiSessionChanged(()=>{
  action.current?.abort()
  replay.current=null
  setResult(null)
  setValidSession(false)
 }),[])
 useEffect(()=>()=>action.current?.abort(),[])
 useEffect(()=>{
  if(!active||!validSession||busy)return
  return pollTaskRead(
   c=>Promise.all([
    taskRequest(path+'/analysis-recommendation',c,
     (v):v is RecommendationReview=>isRecommendationReview(v,projectId,taskId,source),readingFailed),
    taskRequest(path+'/workspace',c,(v):v is TaskWorkspace=>isWorkspace(v,projectId,taskId),readingFailed),
   ]),
   ([review,workspace])=>{
    const task=review.task
    if(!sameInputVersion(task.input_version,workspace.task.input_version))throw new Error(readingFailed)
    // An intervening Worker transition can give the two reads different revisions.
    if(task.revision!==workspace.task.revision){
     setResult(null)
     return true
    }
    if(replay.current&&task.revision!==null&&task.revision>replay.current.revision)replay.current=null
    setResult({review,workspace})
    setError(replay.current?resumeFailed:'')
    notify(review,uncertainSubmission(workspace))
    return task.status==='queued'||task.status==='running'
   },
   (cause,reconnecting,unavailable)=>{
    if(unavailable)replay.current=null
    if(!reconnecting)setResult(null)
    setError(reconnecting?reconnectMessage:safeError(cause,readingFailed))
   },
  )
 },[projectId,taskId,path,source,refresh,validSession,active,busy])

 async function resume(operation:'resume'|'retry') {
  if(!active||action.current||!result||disabled||!validSession)return
  const {workspace}=result
  if(uncertainSubmission(workspace)||!workspace.allowed_actions.includes(operation))return
  const {revision,input_version}=workspace.task
  if(revision===null)return
  const body=JSON.stringify({operation,expected_task_revision:revision,wait_id:workspace.wait?.id??null,input_version})
  if(replay.current?.body!==body)replay.current={body,key:crypto.randomUUID(),revision}
  const c=new AbortController()
  action.current=c
  setBusy(true)
  try {
   await taskRequest(path+'/resume',c,
    (v):v is TaskView=>isTask(v,projectId,taskId)&&sameInputVersion(v.input_version,input_version),
    resumeFailed,{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':replay.current.key},body})
   replay.current=null
   setResult(null)
   setError('')
  } catch(e) {
   if(c.signal.aborted)return
   if(e instanceof TaskRequestError&&[400,403,404,409,410,422].includes(e.status))replay.current=null
   setError(safeError(e,resumeFailed))
  } finally {
   action.current=null
   setBusy(false)
   setRefresh(n=>n+1)
  }
 }
 if(!validSession)return <p role="alert">{t('会话已失效，请重新登录。')}</p>
 const review=result?.review
 const recommendation=review?.recommendation
 const unknown=result&&uncertainSubmission(result.workspace)
 return <section className="preparation-panel" aria-label={t('受限分析建议')}>
  <h5>{t('受限分析建议')}</h5>
  <button type="button" disabled={busy} onClick={()=>setRefresh(n=>n+1)}>{t('重新读取分析建议')}</button>
  {error&&<p role="alert">{t(error)}</p>}
  {review&&<>
   <p role="status">{t(statusNames[review.task.status])}</p>
   <p>{t('建议仅使用已确认的候选字段与外发摘要，不能直接执行分析。')}</p>
   <p>{review.request.candidate_columns.map(c=>review.external_processing.labels['field:'+c]).join(' · ')}</p>
   <p style={{whiteSpace:'pre-wrap'}}>{review.external_processing.labels.research_summary}</p>
  </>}
  {unknown&&<p className="warning-panel">{t('提交结果尚未核实，请联系管理员核对；不能重新发送模型请求。')}</p>}
  {!unknown&&result&&result.workspace.task.revision!==null&&result.workspace.allowed_actions.map(a=>(a==='resume'||a==='retry')&&
   <button key={a} type="button" disabled={busy||disabled} onClick={()=>void resume(a)}>
    {t(a==='retry'?'重试原任务':'继续原任务')}
   </button>)}
  {recommendation&&review&&<>
   <RecommendationDetails value={recommendation} labels={review.external_processing.labels}/>
   {onAdopt&&(recommendation.schema_version===5||!recommendation.intent?.conflicts.length)&&
    <button type="button" disabled={disabled||busy} onClick={()=>onAdopt(recommendation)}>
     {t(recommendation.method?'采纳为候选计划，仍需独立确认':'采纳为待补充需求')}
    </button>}
  </>}
 </section>
}

type RecommendationProps = {
 showHistory?:boolean
 projectId:string
 fileId:string
 source:PreparedDatasetAnalysisSource
 fields:AnalysisField[]
 language:'zh-CN'|'en'
 disabled:boolean
 descriptiveSelection:Selection
 schemaVersion?:3|4|5
 onAdoptRequirement?:(r:Recommendation)=>void
 onBusyChange?:(v:boolean)=>void
 onAdopt:(selection:AnalysisSelection,advice:Recommendation)=>void
}

type Observed = Record<string,{task:TaskView;blocked:boolean}>

function observe(previous:Observed,task:TaskView,unknown?:boolean):Observed {
 const prior=previous[task.id]
 if(prior){
  const change=(task.revision??0)-(prior.task.revision??0)
  if(change<0||(!change&&unknown===undefined))return previous
 }
 const blocked=!!unknown||['queued','running','waiting_input','waiting_confirmation'].includes(task.status)
  ||task.reason_code==='submission_unknown'||task.error_code==='model_submission_unknown'
 return {...previous,[task.id]:{task,blocked}}
}

export default function AnalysisRecommendation({
 projectId,fileId,source,fields,language,disabled,onAdopt,descriptiveSelection,onBusyChange,
 schemaVersion=3,onAdoptRequirement,showHistory,
}:RecommendationProps) {
 const {t}=useI18n()
 const [list,setList]=useState<TaskPage|null>(null)
 const [historyRequest,setHistoryRequest]=useState<{page:number}|null>(null)
 const [historyError,setHistoryError]=useState('')
 const page=historyRequest?.page??1
 const historyVisible=showHistory??!!historyRequest
 const [observed,setObserved]=useState<Observed>({})
 const taskGuard=Object.values(observed).some(v=>v.blocked)
 function observeTask(task:TaskView,unknown?:boolean) {
  setObserved(previous=>observe(previous,task,unknown))
 }
 const [columns,setColumns]=useState<string[]>([])
 const [summary,setSummary]=useState('')
 const [preview,setPreview]=useState<{value:RecommendationPreview;request:RecommendationRequest}|null>(null)
 const [labels,setLabels]=useState<Record<string,string>>({})
 const [saved,setSaved]=useState<{draft:string; labels:Record<string,string>}>({draft:JSON.stringify([[], '']),labels:{}})
 const [taskId,setTaskId]=useState<string|null>(null)
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const [unconfirmed,setUnconfirmed]=useState(false)
 const [sessionValid,setSessionValid]=useState(true)
 const action=useRef<AbortController|null>(null)
 const identity=useRef<{body:string;key:string;labels:Record<string,string>}|null>(null)
 const active=useRef(true)
 function initialLabel(label:{key:string;value:string}) {
  return label.key==='research_summary' ? label.value : saved.labels[label.key] ?? label.value
 }
 const editedLabels=preview?.value.labels.some(label=>labels[label.key]!==initialLabel(label))
 const dirty=JSON.stringify([columns,summary])!==saved.draft || !!editedLabels || unconfirmed
 const restoreTask=useRef<string|null>(null)
 useAnalysisLeaveGuard(dirty,busy)
 function reviewLoaded(value:RecommendationReview,unknown:boolean) {
  observeTask(value.task,unknown)
  if(restoreTask.current!==value.task.id)return
  restoreTask.current=null
  if(dirty||preview||action.current)return
  const selected=value.request.candidate_columns
  if(!selected.every(c=>fields.some(f=>f.column===c)))return
  // The original research summary may contain text that was never cleared for model use.
  const disclosed=value.external_processing.labels
  setColumns(selected)
  setSummary(disclosed.research_summary)
  setSaved({draft:JSON.stringify([selected,disclosed.research_summary]),labels:disclosed})
 }
 useEffect(()=>{active.current=true;return()=>{active.current=false;action.current?.abort();action.current=null}},[])
 useEffect(()=>onApiSessionChanged(()=>{action.current?.abort();identity.current=null;setPreview(null);setSessionValid(false)}),[])
 useEffect(()=>{onBusyChange?.(busy);return()=>onBusyChange?.(false)},[busy,onBusyChange])
 useEffect(()=>{if(!identity.current)setPreview(null)},[language])
 const base=`/api/v1/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(fileId)}/analysis-recommendations`
 function loadList(next=page){
  setHistoryRequest({page:next})
 }
 const receiveHistory=useEffectEvent((value:TaskPage)=>{
  const items=value.items.filter(i=>i.source.file_id===fileId&&i.task.input_version.kind==='analysis_recommendation'
   &&sameSource(i.task.input_version.source,source))
  setList({...value,items})
  setHistoryError('')
  setObserved(previous=>items.reduce((all,{task})=>observe(all,task),previous))
  // The selected suggestion already has a live detail reader.
  return items.some(({task})=>task.id!==taskId&&['queued','running'].includes(task.status))
 })
 useEffect(()=>{
  if(!historyVisible||!sessionValid)return
  const query=new URLSearchParams({page:String(page),page_size:'10',task_type:'analysis_recommendation',dataset_id:source.dataset_id})
  const url='/api/v1/projects/'+encodeURIComponent(projectId)+'/tasks?'+query
  return pollTaskRead(
   c=>taskRequest(url,c,(v):v is TaskPage=>isTaskPage(v,projectId,page),readingFailed),
   value=>receiveHistory(value),
   (cause,reconnecting,unavailable)=>{
    if(unavailable)setList(null)
    setHistoryError(reconnecting?reconnectMessage:safeError(cause,readingFailed))
   },
  )
 },[projectId,source.dataset_id,historyRequest,page,historyVisible,sessionValid])
 function cancel(){
  if(action.current||unconfirmed)return
  setPreview(null)
  setLabels({})
  setError('')
 }
 function validLabels(values:Record<string,string>) {
  return Object.entries(values).every(([k,v])=>validExternalText(v,k==='research_summary'?'summary':'name'))
 }
 const editingLocked=disabled||busy||!!preview||unconfirmed||taskGuard||!sessionValid
 const canPrepare=!editingLocked&&columns.length>0&&validExternalText(summary,'summary')
 async function requestAdvice(mode:'preview'|'start'|'send'|'replay') {
  if(disabled||busy||action.current||!sessionValid)return
  if(taskGuard&&mode!=='replay')return
  const preparing=mode==='preview'||mode==='start'
  if(preparing&&!canPrepare)return
  const c=new AbortController()
  action.current=c
  setBusy(true)
  setError('')
  try{
   if(mode!=='replay'){
    let material=preview
    let externalLabels=labels
    // An edited summary must be bound to its own preview digest before the one submission.
    const outgoing=mode==='send'?labels.research_summary:summary
    if(preparing||outgoing!==summary){
     const request:RecommendationRequest={schema_version:schemaVersion,dataset_id:source.dataset_id,sheet_name:source.sheet_name,candidate_columns:columns,output_language:language,research_summary:outgoing}
     const value=await taskRequest(`${base}/preview`,c,(v):v is RecommendationPreview=>isRecommendationPreview(v,source,request),'外发建议资料读取失败，请重试。',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request)})
     if(!active.current||c.signal.aborted)return
     material={value,request}
     if(preparing)externalLabels=Object.fromEntries(value.labels.map(l=>[l.key,initialLabel(l)]))
     if(mode==='preview'||!validLabels(externalLabels)){
      setPreview(material)
      setLabels(externalLabels)
      return
     }
    }
    if(!material||!validLabels(externalLabels))return
    const external_processing={version:1,confirmed:true,source_digest:material.value.source_digest,labels:externalLabels}
    identity.current={key:crypto.randomUUID(),labels:externalLabels,body:JSON.stringify({...material.request,external_processing})}
   }
   if(!identity.current)return
   const task=await taskRequest(base,c,(v):v is TaskView=>isTask(v,projectId)&&v.task_type==='analysis_recommendation'&&v.input_version.kind==='analysis_recommendation'&&v.input_version.workflow_version===`analysis_recommendation_v${schemaVersion}`&&sameSource(v.input_version.source,source),'建议提交尚未确认，请重新读取。',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':identity.current.key},body:identity.current.body})
   if(active.current&&!c.signal.aborted){
    const sent=identity.current.labels
    setSaved(previous=>({draft:JSON.stringify([columns,sent.research_summary]),labels:{...previous.labels,...sent}}))
    setSummary(sent.research_summary)
    setTaskId(task.id)
    observeTask(task)
    if(historyVisible&&!list?.items.some(i=>i.task.id===task.id))loadList(1)
    setPreview(null)
    setLabels({})
    identity.current=null
    setUnconfirmed(false)
   }
  }catch(e){
   if(!active.current||c.signal.aborted)return
   setError(safeError(e,identity.current?'建议提交尚未确认，请重新读取。':'外发建议资料读取失败，请重试。'))
   if(e instanceof TaskRequestError&&[400,403,404,409,410,422].includes(e.status)){
    identity.current=null
    setUnconfirmed(false)
    setPreview(null)
   }else if(identity.current)setUnconfirmed(true)
  }finally{
   if(action.current===c){action.current=null;setBusy(false)}
  }
 }
 if(!sessionValid)return <p role="alert">{t('会话已失效，请重新登录。')}</p>
 return <section className="preparation-panel"><h5>{t('受限模型建议')}</h5><p className="muted">{t('只发送选定字段的描述和本次摘要；不发送逐行数值、原始研究资料或未选字段。')}</p>
 {historyError&&<p role="alert">{t(historyError)}</p>}
 <div className="analysis-actions">
  <button type="button" disabled={busy} onClick={()=>loadList()}>{t('读取已保存建议')}</button>
  {list&&list.total>10&&<>
   <button type="button" disabled={busy||page<=1} onClick={()=>loadList(page-1)}>{t('上一页')}</button>
   <button type="button" disabled={busy||page*10>=list.total} onClick={()=>loadList(page+1)}>{t('下一页')}</button>
  </>}
 </div>
 {list?.items.map(({task},index)=>{
  const current=observed[task.id]?.task??task
  return <button type="button" key={task.id} disabled={busy||unconfirmed} aria-pressed={taskId===task.id}
   onClick={()=>{restoreTask.current=task.id;setTaskId(task.id)}}>
   {t('建议 {number} · {status}',{number:(list.page-1)*10+index+1,status:t(statusNames[current.status])})}
  </button>
 })}
 <fieldset disabled={editingLocked}>
  <legend>{t('允许模型查看的候选字段')}</legend>
  {fields.map(f=>{
   const selected=columns.includes(f.column)
   const name=saved.labels['field:'+f.column]
   return <label key={f.column}>
    <input aria-label={t('候选字段 {column} · {name}',{column:f.column,name:f.name})}
     type="checkbox" checked={selected} disabled={!selected&&columns.length>=10}
     onChange={e=>setColumns(e.target.checked?[...columns,f.column]:columns.filter(c=>c!==f.column))}/>
    {f.column} · {f.name}
    {name&&name!==f.name&&<> · <small>{t('外发名 {name}',{name})}</small></>}
   </label>
  })}
 </fieldset>
 <label>{t('本次外发研究摘要')}
  <textarea value={summary} maxLength={4000} rows={3} disabled={editingLocked} onChange={e=>setSummary(e.target.value)}/>
 </label>
 <p className="muted">{t('生成建议会使用项目额度。外发内容包括所选字段名、类型、单位、缺失计数和本次摘要，可先预览并修改名称。')}</p>
 {!preview&&!unconfirmed&&<div className="analysis-actions">
  <button type="button" disabled={!canPrepare} onClick={e=>{if(e.detail<2)void requestAdvice('start')}}>
   {t('获取分析建议')}
  </button>
  <button type="button" disabled={!canPrepare} onClick={()=>void requestAdvice('preview')}>
   {t('预览受限模型建议资料')}
  </button>
 </div>}
 {error&&<ActionToast tone="error">{t(error)}</ActionToast>}
 {unconfirmed&&<>
  <p className="warning-panel">{t('建议提交尚未确认；确认上次提交会复用同一请求。')}</p>
  <button type="button" disabled={disabled||busy} onClick={()=>void requestAdvice('replay')}>
   {t('确认上次建议提交')}
  </button>
 </>}
 {preview&&<div className="external-send-review">
  <h5>{t('发送前检查')}</h5>
  <p>{t('允许方法：描述统计、相关、组间比较、OLS、Logistic、ROC/AUC 与 Kaplan–Meier；编码及推断前提须用户确认。')}</p>
  <p>{t('输出语言')}{t('：')}{t(preview.value.output_language==='en'?'英文':'中文')}</p>
  {preview.value.source_mapping&&<div>
   <h6>{t('本地来源与外发代号对照')}</h6>
   {preview.value.source_mapping.map(x=><p key={x.code}>{x.code} ↔ {x.name}</p>)}
   <p>{t('摘要请用 F1/S1/D1 明确指向当前文件、工作表及整理版本；真实名称仅在本地对照。')}</p>
  </div>}
  {preview.value.fields.map(f=><p key={f.column}>
   {f.column} · {f.name} · {t(f.type==='mixed'?'混合类型':typeLabels[f.type]??'其他类型')} · {f.unit.status==='confirmed'?f.unit.value||t('无单位'):t('未知')} · {' '}
   {t('缺失 {missing}；非缺失 {present}',{missing:f.missing_count,present:f.non_missing_count})}
  </p>)}
  {preview.value.labels.map(({key})=>{
   const input={
    value:labels[key],disabled:disabled||busy||unconfirmed,
    onChange:(e:ChangeEvent<HTMLInputElement|HTMLTextAreaElement>)=>setLabels({...labels,[key]:e.target.value}),
   }
   return key==='research_summary'
    ? <label key={key}>{t('确认外发摘要')}<textarea {...input} maxLength={4000}/></label>
    : <label key={key}>{t('确认外发字段 {column}',{column:key.slice(6)})}<input {...input} maxLength={160}/></label>
  })}
  <p className="muted">{t('请自行核对脱敏内容；软件不能保证完全脱敏。此次确认仅授权获取建议，不批准分析计划。')}</p>
  <button type="button" disabled={disabled||busy||unconfirmed||taskGuard||!validLabels(labels)}
   onClick={()=>void requestAdvice('send')}>{t('确认外发并获取建议')}</button>
  <button type="button" disabled={busy||unconfirmed} onClick={cancel}>{t('取消外发')}</button>
 </div>}
 {list?.total===0&&!taskId&&<p className="muted">{t('此数据版本暂无已保存建议。')}</p>}
 {taskId&&<RecommendationResult active={showHistory!==false} key={taskId} projectId={projectId} taskId={taskId} source={source} disabled={disabled} onStateChange={reviewLoaded}
  onAdopt={r=>{
   if(r.method===null)onAdoptRequirement?.(r)
   else onAdopt(candidateSelection(r,source.sheet_name,fields,descriptiveSelection),r)
  }}/>}
 </section>
}
