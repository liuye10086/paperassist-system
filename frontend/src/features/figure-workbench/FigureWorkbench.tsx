import DelayedStatus from '../../shared/components/DelayedStatus'
import ActionToast from '../../shared/components/ActionToast'
import WorkbenchGeneration from './WorkbenchGeneration'
import ProjectionExclusions from './ProjectionExclusions'
import FigureDescription from './FigureDescription'
import ExplanationVerificationNotice from '../tasks/ExplanationVerificationNotice'
import SendAnalysisToWriting from '../manuscripts/SendAnalysisToWriting'
import useDraftLeaveGuard, {type RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import {useEffect,useRef,useState} from 'react'
import {useI18n,safeError,apiError,message,type Locale} from '../../shared/i18n'
import {onApiSessionChanged} from '../../shared/api/client'
import {ArtifactRequestError,isArtifactSourceConflict} from '../../shared/api/artifactSubmission'
import {sameSource,type DatasetAnalysisSource} from '../analysis/datasetSource'
import {isTask,statusNames,type TaskView} from '../tasks/taskTypes'
import ProjectDownloadLink from '../../shared/components/ProjectDownloadLink'
import ConfigurationEditor,{type Field} from './ConfigurationEditor'
import {defaultConfig,configurationIssues,compatibleKinds,kindLabels,type FigureKind,type FigureConfig} from './config'
import DetailDialog from '../../shared/components/DetailDialog'
import ReadableDetails from '../../shared/components/ReadableDetails'
import PagedList from '../../shared/components/PagedList'
import {workbenchRequest} from './api'
import {object,text,identifier,hash,isConfiguredFigure,isBoundExplanation,type ConfiguredFigure,type BoundExplanation} from './contracts'
import './workbench.css'
type Version={id:string;configuration_id:string;revision:number;config:FigureConfig;source:unknown;sha256?:string}
type Projection={id:string;config_version_id:string;sha256:string;result:unknown}
type Entry={compatible_explanation_ids?:string[];reusable_explanation_id?:string;explanation_reuse_blocked?:boolean;projection_task?:TaskView|null;projection_check?:Check|null;id:string;revision:number;version:Version;projection:Projection|null;figure:ConfiguredFigure|null;task:TaskView|null;explanation?:BoundExplanation|null;explanation_task?:TaskView|null;versions?:Entry[]}
type State={configurations:Entry[];available_kinds:FigureKind[];language:Locale;fields:Field[]}
type Check={version_id:string;input_sha256:string|null;task?:TaskView|null;status?:string;retryable?:boolean;requires_confirmation:boolean;diagnostics?:{label:string;reason:string}[];check:{population_n:number;valid_n:number;excluded_n:number;missing_y_n:number;original_statistical_n?:number;population_excluded?:{row:number;reason:string}[];excluded:{row:number;reason:string}[];method:unknown}|null}
type ProjectionBinding={analysis_run_id:string;setup_revision:number;figure_config_version_id:string;configuration_sha256:string;projection_id:string;projection_sha256:string}
type Preview={payload_sha256:string;payload:unknown;requires_confirmation:true;effective_instructions?:string;
 projection_binding?:ProjectionBinding;
 figure_binding?:{id:string;sha256:string};
 skills_snapshot?:{instructions:string;trace:{skills:{name:string;version:string}[]}}}
type Review={entry:Entry;kind:'figure'|'explanation';value:Preview;invalidated?:boolean}
type Props={view?:'figure'|'explanation';registerLeaveGuard?:RegisterLeaveGuard;base:string;runId:string;setupRevision:number;source:DatasetAnalysisSource;language:Locale;resultType?:string;mode?:string;disabled:boolean;onChanged?:()=>void}
const projectionConflictNotice='图表配置版本 {number} 的投影来源已变化。请重新读取此版本，确认本地投影后重新预览外发材料。'
function matchesProjection(reviewed:Entry,entries:Entry[]){
 const current=entries.find(e=>e.version.id===reviewed.version.id),frozen=reviewed.projection
 return !!current?.projection&&!!frozen&&current.version.sha256===reviewed.version.sha256
  &&current.projection.id===frozen.id&&current.projection.sha256===frozen.sha256&&current.projection.config_version_id===frozen.config_version_id
}
function isProjectionSourceConflict(cause:unknown){
 return isArtifactSourceConflict(cause)||cause instanceof ArtifactRequestError&&cause.status===409&&cause.code==='task_input_invalid'
}
function validPreview(v:unknown):v is Preview{
 if(!object(v)||!hash(v.payload_sha256)||!object(v.payload)||v.requires_confirmation!==true)return false
 const binding=v.projection_binding
 if(binding!==undefined&&(!object(binding)||Object.keys(binding).length!==6||!identifier(binding.analysis_run_id)||
    !Number.isSafeInteger(binding.setup_revision)||Number(binding.setup_revision)<1||!identifier(binding.figure_config_version_id)||
    !hash(binding.configuration_sha256)||!identifier(binding.projection_id)||!hash(binding.projection_sha256)))return false
 if(!('skills_snapshot' in v)&&!('effective_instructions' in v)&&!('figure_binding' in v))return true
 const skills=v.skills_snapshot
 if(v.payload.figure_explanation_contract!==5||!object(v.figure_binding)||!identifier(v.figure_binding.id)||
    !hash(v.figure_binding.sha256)||!object(skills)||skills.schema_version!==1||
    !text(skills.instructions)||!skills.instructions.trim()||!hash(skills.instructions_sha256)||
    !text(v.effective_instructions)||!v.effective_instructions.includes(skills.instructions))return false
 const trace=skills.trace
 return object(trace)&&trace.workflow==='statistical_explanation'&&trace.step==='explain_fixed_figure'&&
  object(trace.tool)&&trace.tool.id==='figure_explanation'&&hash(trace.manifest_sha256)&&
  Array.isArray(trace.skills)&&trace.skills.length===1&&trace.skills.every(ref=>
   object(ref)&&ref.name==='statistical-reading'&&identifier(ref.version)&&hash(ref.sha256))
}
const validCheck=(v:unknown):v is Check=>object(v)&&identifier(v.version_id)&&typeof v.requires_confirmation==='boolean'&&(v.retryable===undefined||typeof v.retryable==='boolean')&&(v.check===null?v.input_sha256===null&&object(v.task):hash(v.input_sha256)&&object(v.check)&&['population_n','valid_n','excluded_n','missing_y_n'].every(k=>Number.isSafeInteger(object(v.check)?v.check[k]:null))&&Array.isArray(v.check.excluded))&&(v.diagnostics===undefined||Array.isArray(v.diagnostics)&&v.diagnostics.every(d=>object(d)&&text(d.label)&&text(d.reason)&&Object.keys(d).every(k=>['label','reason'].includes(k))))
const validProjection=(v:unknown):v is Projection=>object(v)&&identifier(v.id)&&identifier(v.config_version_id)&&hash(v.sha256)&&object(v.result)
export default function FigureWorkbench(props:Props){return <Workbench key={JSON.stringify([props.base,props.runId,props.setupRevision,props.source,props.language])} {...props}/>}
function Workbench({base,runId,setupRevision,source,language,resultType,mode,disabled,onChanged,view,registerLeaveGuard}:Props){
 const {t}=useI18n(),projectId=decodeURIComponent(base.split('/')[4]),endpoint=`${base}/analysis-runs/${encodeURIComponent(runId)}/figure-workbench`
 const [state,setState]=useState<State|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[session,setSession]=useState(true),[attempt,setAttempt]=useState(0)
 const [draft,setDraft]=useState<FigureConfig>(()=>defaultConfig('boxplot',language)),[editing,setEditing]=useState<Entry|null>(null),[checks,setChecks]=useState<Record<string,Check>>({})
 const [taskView,setTaskView]=useState<'list'|'detail'|'edit'|'export'>('list'),[selectedId,setSelectedId]=useState<string|null>(null),[draftDirty,setDraftDirty]=useState(false),[pendingIds,setPendingIds]=useState<string[]>([])
 const draftInitialized=useRef(false)
 const [selectedVersions,setSelectedVersions]=useState<Record<string,string>>({})
 const [preview,setPreview]=useState<Review|null>(null)
 const alive=useRef(true),controllers=useRef(new Set<AbortController>()),action=useRef(false),replay=useRef(new Map<string,{review:Review;key:string}>())
 function sameTaskSource(task:TaskView){
  return task.input_version.kind==='dataset_analysis'&&sameSource(task.input_version.source,source)
   &&task.input_version.output_language===language&&task.input_version.setup_revision===setupRevision
 }
 function samePreviewSource(entry:Entry,binding?:ProjectionBinding){
  return !!binding&&!!entry.projection&&binding.analysis_run_id===runId&&binding.setup_revision===setupRevision
   &&binding.figure_config_version_id===entry.version.id&&binding.configuration_sha256===entry.version.sha256
   &&binding.projection_id===entry.projection.id&&binding.projection_sha256===entry.projection.sha256
 }
 function validEntry(v:unknown):v is Entry{
  if(!object(v)||!identifier(v.id)||!Number.isSafeInteger(v.revision)||!object(v.version)||!identifier(v.version.id)||v.version.configuration_id!==v.id||!object(v.version.config)||v.version.config.language!==language||!text(v.version.config.figure_kind)||!Object.hasOwn(kindLabels,v.version.config.figure_kind)||!object(v.version.config.style))return false
  if(!sameSource(v.version.source as DatasetAnalysisSource,source))return false
  if(v.version.sha256!==undefined&&!hash(v.version.sha256))return false
  if(v.projection!==null&&!validProjection(v.projection))return false
  if(v.reusable_explanation_id!==undefined&&(!identifier(v.reusable_explanation_id)||!v.projection||v.explanation||v.explanation_reuse_blocked))return false
  if(v.compatible_explanation_ids!==undefined&&(!Array.isArray(v.compatible_explanation_ids)
    ||!v.compatible_explanation_ids.every(identifier)||v.reusable_explanation_id||v.explanation))return false
  if(v.projection_task!=null&&(!isTask(v.projection_task,projectId)||v.projection_task.task_type!=='figure_projection'))return false
  if(v.projection_check!=null&&(!validCheck(v.projection_check)||v.projection_check.version_id!==v.version.id))return false
  if(v.figure!==null&&(!isConfiguredFigure(v.figure,source,language,runId,v.version.id)||v.figure.setup_revision!==setupRevision))return false
  if(v.explanation!=null&&(!v.figure||!isBoundExplanation(v.explanation,v.figure as ConfiguredFigure)))return false
  return (v.versions===undefined||Array.isArray(v.versions)&&v.versions.every(item=>object(item)&&item.id===v.id&&!('versions' in item)&&validEntry(item)))&&[v.task,v.explanation_task,v.projection_task].every(task=>task==null||isTask(task,projectId)&&sameTaskSource(task))
 }
 useDraftLeaveGuard(registerLeaveGuard,session&&(draftDirty||pendingIds.length>0),session&&busy)
 function mayReplaceDraft(){return !draftDirty||window.confirm(t('当前项目有未保存的修改。离开并放弃这些修改？'))}
 function createDraft(){if(!mayReplaceDraft())return;setEditing(null);setDraft(defaultConfig(kinds[0],language));setDraftDirty(false);setPreview(null);setTaskView('edit')}
 function editDraft(entry:Entry,current:Entry){if(editing?.version.id===entry.version.id){setTaskView('edit');return}if(!mayReplaceDraft())return;setEditing({...entry,revision:current.revision});setDraft({...entry.version.config,projection:entry.version.config.projection??defaultConfig(entry.version.config.figure_kind,language).projection});setDraftDirty(false);setPreview(null);setTaskView('edit')}
 const validState=(v:unknown):v is State=>object(v)&&v.language===language&&Array.isArray(v.configurations)&&v.configurations.every(validEntry)&&Array.isArray(v.available_kinds)&&v.available_kinds.length>0&&v.available_kinds.every(k=>text(k)&&Object.hasOwn(kindLabels,k))&&Array.isArray(v.fields)&&v.fields.every(f=>object(f)&&text(f.column)&&text(f.name)&&text(f.unit)&&text(f.type))
 useEffect(()=>{alive.current=true;const activeControllers=controllers.current;const stop=onApiSessionChanged(()=>{activeControllers.forEach(c=>c.abort());setSession(false);setState(null);setPreview(null)});return()=>{alive.current=false;activeControllers.forEach(c=>c.abort());stop()}},[])
 useEffect(()=>{
  if(!session)return
  const c=new AbortController();const activeControllers=controllers.current;activeControllers.add(c);let timer=0
  async function read(){
   if(action.current){timer=window.setTimeout(()=>void read(),3000);return}
   try{
    const value=await workbenchRequest(endpoint,c.signal,validState)
    if(!alive.current||c.signal.aborted)return
    const entries=value.configurations.flatMap(e=>e.versions??[e])
    setState(value)
    setPreview(old=>old?.kind==='figure'&&!old.invalidated&&!matchesProjection(old.entry,entries)?{...old,invalidated:true}:old)
    setChecks(old=>({...old,...Object.fromEntries(entries.filter(e=>e.projection_check?.check).map(e=>[e.version.id,e.projection_check!]))}))
    setError('')
    if(!draftInitialized.current){draftInitialized.current=true;setDraft(defaultConfig(compatibleKinds(resultType,mode,value.available_kinds)[0],language))}
    if(entries.some(e=>[e.task,e.explanation_task,e.projection_task].some(task=>task&&['queued','running'].includes(task.status))))timer=window.setTimeout(()=>void read(),3000)
   }catch(e){
    if(alive.current&&!c.signal.aborted){
     if(isProjectionSourceConflict(e))setPreview(old=>old?.kind==='figure'?{...old,invalidated:true}:old)
     setError(safeError(e,'图表与报告请求失败，请重新读取后重试。'))
    }
   }
  }void read();return()=>{c.abort();activeControllers.delete(c);window.clearTimeout(timer)}
  // The component key freezes project, source and language. Reads do not create work.
  // oxlint-disable-next-line react/exhaustive-deps
 },[attempt,session])
 async function perform(work:(signal:AbortSignal)=>Promise<void>){if(action.current||disabled||!session)return;const c=new AbortController();controllers.current.add(c);action.current=true;setBusy(true);setError('');const timeout=window.setTimeout(()=>c.abort(),30000);try{await work(c.signal)}catch(e){if(alive.current)setError(c.signal.aborted?'请求未确认，请重新读取后核对，勿重复创建任务。':safeError(e,'图表与报告请求失败，请重新读取后重试。'))}finally{window.clearTimeout(timeout);controllers.current.delete(c);action.current=false;if(alive.current)setBusy(false)}}
 function refresh(){setAttempt(x=>x+1);onChanged?.()}
 async function save(checkNow=false){await perform(async signal=>{
  const config={...draft,projection:['line','bar','violin'].includes(draft.figure_kind)||draft.figure_kind==='scatter'&&draft.projection?.group_column?draft.projection:null,style:{...draft.style,aliases:Object.fromEntries(Object.entries(draft.style.aliases).filter(([,v])=>v.trim()))}}
  const value=await workbenchRequest(`${endpoint}/configurations`,signal,validEntry,{config,...(editing?{configuration_id:editing.id,expected_revision:editing.revision}:{})})
  if(!alive.current||signal.aborted)return
  if(value.revision!==(editing?.revision??0)+1||value.version.revision!==value.revision
    ||editing&&(value.id!==editing.id||value.version.id===editing.version.id))
   throw new Error('数据来源或版本不一致，请重新载入配置。')
  setEditing(value);setDraftDirty(false);setPreview(null)
  try{
   if(checkNow&&!value.projection&&!value.projection_task)await checkVersion(value,signal)
  }finally{
   if(alive.current&&!signal.aborted){
    // The previous list predates the saved version and cannot establish that it is missing.
    setState(null)
    setSelectedId(value.id)
    setSelectedVersions(old=>({...old,[value.id]:value.version.id}))
    if(view)setTaskView('detail')
    refresh()
   }
  }
 })}
 async function checkVersion(entry:Entry,signal:AbortSignal){
  const value=await workbenchRequest(`${endpoint}/versions/${encodeURIComponent(entry.version.id)}/check`,signal,validCheck,{})
  if(value.version_id!==entry.version.id||value.task&&(!isTask(value.task,projectId)||value.task.task_type!=='figure_projection'||!sameTaskSource(value.task)))
   throw new Error('数据来源或版本不一致，请重新载入配置。')
  if(alive.current&&!signal.aborted)setChecks(old=>({...old,[entry.version.id]:value}))
 }
 async function check(entry:Entry){
  await perform(async signal=>{await checkVersion(entry,signal);if(alive.current&&!signal.aborted)refresh()})
 }
 async function confirm(entry:Entry){const checked=checks[entry.version.id];if(!checked)return;await perform(async signal=>{const value=await workbenchRequest(`${endpoint}/versions/${encodeURIComponent(entry.version.id)}/confirm`,signal,(v):v is Projection|{task:TaskView}=>validProjection(v)||object(v)&&isTask(v.task,projectId)&&v.task.task_type==='figure_projection'&&sameTaskSource(v.task),{input_sha256:checked.input_sha256,approved:true});if('config_version_id' in value&&value.config_version_id!==entry.version.id)throw new Error('数据来源或版本不一致，请重新载入配置。');if(alive.current&&!signal.aborted)refresh()})}
 function canRetryProjection(entry:Entry){
  const task=entry.projection_task
  return entry.projection_check?.retryable===true&&task?.status==='failed'&&task.error_code==='numeric_timeout'&&task.revision!==null
 }
 async function retryProjection(entry:Entry){
  const task=entry.projection_task
  if(!task||!canRetryProjection(entry))return
  await perform(async signal=>{
   await workbenchRequest(`/api/v1/tasks/${encodeURIComponent(task.id)}/retry`,signal,(v):v is TaskView=>
    isTask(v,projectId,task.id)&&v.task_type==='figure_projection'&&v.status==='queued'&&sameTaskSource(v),{expected_revision:task.revision})
   if(alive.current&&!signal.aborted)refresh()
  })
 }
 function submissionId(entry:Entry,kind:Review['kind']){
  return JSON.stringify([entry.version.id,kind,entry.figure?.id,entry.figure?.sha256,entry.projection?.id,entry.projection?.sha256])
 }
 async function review(entry:Entry,kind:Review['kind'],submit=false){
  await perform(async signal=>{
   const id=submissionId(entry,kind)
   const pending=replay.current.get(id)
   const inspected=preview&&submissionId(preview.entry,preview.kind)===id&&!preview.invalidated?preview:null
   const retained=pending?.review??inspected
   if(submit&&retained){
    await generate(retained,signal)
    return
   }
   const path=kind==='figure'?`versions/${encodeURIComponent(entry.version.id)}/external-preview`:`figures/${encodeURIComponent(entry.figure!.id)}/explanation-preview`
   let value:Preview
   try{
    value=await workbenchRequest(`${endpoint}/${path}`,signal,validPreview,{})
   }catch(e){
    if(kind==='figure'&&isProjectionSourceConflict(e)&&alive.current&&!signal.aborted){
     setPreview(null)
     throw new Error(message(projectionConflictNotice,{number:entry.revision}))
    }
    throw e
   }
   if(!alive.current||signal.aborted)return
   if(value.figure_binding&&(kind!=='explanation'||value.figure_binding.id!==entry.figure?.id||value.figure_binding.sha256!==entry.figure?.sha256))
    throw new Error('数据来源或版本不一致，请重新载入配置。')
   const frozen={entry,kind,value}
   if(kind==='figure'&&!samePreviewSource(entry,value.projection_binding)){
    setPreview({...frozen,invalidated:true})
    return
   }
   if(submit)await generate(frozen,signal)
   else setPreview(frozen)
  })
 }
 async function generate(frozen:Review,signal:AbortSignal){
  if(signal.aborted||!alive.current||frozen.invalidated||frozen.kind==='figure'&&!matchesProjection(frozen.entry,allEntries))return
  const id=submissionId(frozen.entry,frozen.kind)
  const key=replay.current.get(id)?.key??crypto.randomUUID()
  replay.current.set(id,{review:frozen,key})
  setPendingIds([...replay.current.keys()])
  function resolved(){replay.current.delete(id);setPendingIds([...replay.current.keys()]);setPreview(null)}
  const path=frozen.kind==='figure'?`versions/${encodeURIComponent(frozen.entry.version.id)}/generate`:`figures/${encodeURIComponent(frozen.entry.figure!.id)}/explanations`
  try{
   await workbenchRequest(`${endpoint}/${path}`,signal,(v):v is {task:TaskView|null}=>object(v)&&(isTask(v.task,projectId)
    &&v.task.task_type===(frozen.kind==='figure'?'figure_workbench':'figure_explanation')&&sameTaskSource(v.task)
    ||v.task===null&&frozen.kind==='explanation'&&!!frozen.entry.figure&&isBoundExplanation(v.explanation,frozen.entry.figure)),{
     idempotency_key:key,external_processing:{payload_sha256:frozen.value.payload_sha256,confirmed:true},
     ...(frozen.kind==='figure'?{projection_binding:frozen.value.projection_binding}:{})})
   if(alive.current&&!signal.aborted){resolved();refresh()}
  }catch(e){
   if(alive.current&&!signal.aborted&&e instanceof ArtifactRequestError&&e.status>=400&&e.status<500)resolved()
   if(frozen.kind==='figure'&&isProjectionSourceConflict(e))throw new Error(message(projectionConflictNotice,{number:frozen.entry.revision}))
   throw e
  }
 }
 async function reuse(entry:Entry,sourceId:string){
  const figure=entry.figure
  if(!figure)return
  await perform(async signal=>{
   await workbenchRequest(`${endpoint}/versions/${encodeURIComponent(entry.version.id)}/reuse-explanation`,signal,
    (v):v is BoundExplanation=>isBoundExplanation(v,figure),{source_explanation_id:sourceId})
   if(alive.current&&!signal.aborted)refresh()
  })
 }
 const allEntries=state?.configurations.flatMap(e=>e.versions??[e])??[]
 const invalidatedPreview=preview?.kind==='figure'&&(preview.invalidated||!matchesProjection(preview.entry,allEntries))
 const visibleTaskView=view==='explanation'&&(taskView==='edit'||taskView==='export')?(selectedId?'detail':'list'):taskView
 function localExplanations(entry:Entry,locked:boolean){
  const sourceId=entry.reusable_explanation_id
  if(sourceId){
   return <section className="artifact-details">
    <p>{t('只有图表样式变化，沿用已核验的解释。无需外发或付费。')}</p>
    <button className="button-primary" type="button" disabled={locked} onClick={()=>void reuse(entry,sourceId)}>
     {t('查看六节解释')}
    </button>
   </section>
  }
  const ids=entry.compatible_explanation_ids
  if(!ids?.length)return null
  const matches=allEntries.filter(item=>item.explanation&&ids.includes(item.explanation.id)&&
   !(entry.explanation_reuse_blocked&&item.explanation.engine?.id==='figure_explanation_v5'))
  if(!matches.length)return null
  return <section className="artifact-details">
   <p>{t('仅样式变化可复用兼容解释，仍建立指向新图的新记录。')}</p>
   {matches.map(item=>{
    const saved=item.explanation!
    const summary=saved.sections.find(s=>s.key==='results')?.text??saved.sections[0].text
    return <button key={saved.id} type="button" disabled={locked} onClick={()=>void reuse(entry,saved.id)}>
     {matches.length===1?t('复用兼容六节解释'):<>{t('配置版本 {number}',{number:item.revision})} · {summary}</>}
    </button>
   })}
  </section>
 }
 function generation(entry:Entry,kind:Review['kind']){
  if(view&&(view!==kind||selectedId!==entry.id||visibleTaskView!=='detail'))return null
  const task=kind==='figure'?entry.task:entry.explanation_task
  const updated=kind==='explanation'&&!!entry.explanation
  const locked=!!task&&!(task.status==='failed'||updated&&task.status==='succeeded')
  const pending=pendingIds.includes(submissionId(entry,kind))
  if(kind==='explanation'&&!pending&&!updated){
   const local=localExplanations(entry,disabled||busy||locked)
   if(local)return local
  }
  return <WorkbenchGeneration key={submissionId(entry,kind)} kind={kind} updated={updated} disabled={busy||disabled||locked}
   pending={pending}
   blocked={kind==='figure'&&preview?.entry.version.id===entry.version.id&&!!invalidatedPreview}
   generate={()=>void review(entry,kind,true)} preview={()=>void review(entry,kind)}/>
 }
 const kinds=state?compatibleKinds(resultType,mode,state.available_kinds):[],issues=configurationIssues(draft)
 return <section className="figure-workbench" aria-label={t('图表工作台')} aria-busy={busy}>
 <h3>{t('图表工作台')}</h3><p>{t('新图保存为独立版本，历史成果保持原样。')}</p>
 {error&&<ActionToast tone="error">{t(error)}</ActionToast>}<button type="button" disabled={busy||!session} onClick={refresh}>{t('重新读取图表版本')}</button>
 {!state&&!error&&<DelayedStatus>{t('正在读取图表配置……')}</DelayedStatus>}
 {state&&session&&<>
 {view&&<div className="output-task-toolbar">{visibleTaskView!=='list'&&<button type="button" onClick={()=>setTaskView('list')}>{t('返回图表列表')}</button>}{view==='figure'&&<button type="button" disabled={busy||disabled} onClick={createDraft}>{t('新建独立图表')}</button>}{view==='figure'&&draftDirty&&visibleTaskView!=='edit'&&<button type="button" onClick={()=>setTaskView('edit')}>{t('继续编辑图表草稿')}</button>}</div>}
 {view&&visibleTaskView==='list'&&<div className="output-result-list">{state.configurations.length===0&&<p>{t('暂无可加入的新图版本。旧图若带固定编号，请主动生成兼容版本；历史报告仍可下载。')}</p>}{state.configurations.map(entry=><button className="output-result-row" type="button" key={entry.id} aria-label={`${t('打开图表')} ${entry.version.config.style.title||t(kindLabels[entry.version.config.figure_kind])}`} onClick={()=>{setSelectedId(entry.id);setSelectedVersions(old=>({...old,[entry.id]:old[entry.id]??entry.version.id}));setTaskView('detail')}}><strong>{entry.version.config.style.title||t(kindLabels[entry.version.config.figure_kind])}</strong><span>{t('配置版本 {number}',{number:entry.revision})} · {t(entry.projection?'已确认计算口径':'草稿尚未确认计算口径')}</span></button>)}</div>}
 <div hidden={!!view&&(view!=='figure'||visibleTaskView!=='edit')}><ConfigurationEditor methodVariant={resultType==='group_comparison'?(mode==='paired'?'配对连接图':'组间箱线图'):undefined} value={draft} onChange={c=>{setDraft(c);setDraftDirty(true);setPreview(null)}} fields={state.fields} kinds={kinds} disabled={busy||disabled}/>
 {issues.length>0&&<ul className="warning-panel">{issues.map(i=><li key={i}>{t(i)}</li>)}</ul>}
 <div className="analysis-actions">
 <button type="button" className="button-primary" disabled={busy||disabled||!!issues.length} onClick={()=>void save(true)}>{t('保存并检查计算')}</button>
 <button type="button" disabled={busy||disabled} onClick={()=>void save()}>{t('保存配置草稿')}</button>{editing&&!view&&<button type="button" disabled={busy} onClick={createDraft}>{t('新建独立图表')}</button>}</div></div>
 {state.configurations.map(current=>{const versions=current.versions??[current];const entry=selectedVersions[current.id]?versions.find(v=>v.version.id===selectedVersions[current.id]):current;if(!entry)return <article key={current.id} hidden={!!view&&(selectedId!==current.id||visibleTaskView==='list'||visibleTaskView==='edit')}><p role="alert">{t('所选配置版本当前不可用，请重新读取；不会自动替换为最新版本。')}</p></article>;return <article className="figure-version" key={current.id} hidden={!!view&&(selectedId!==current.id||visibleTaskView==='list'||visibleTaskView==='edit')}>{versions.length>1&&<label>{t('查看配置版本')}<select value={entry.version.id} disabled={busy} onChange={event=>{setSelectedVersions(old=>({...old,[current.id]:event.target.value}));setPreview(null)}}>{versions.map(version=><option key={version.version.id} value={version.version.id}>{t('配置版本 {number}',{number:version.revision})}{version.version.id===current.version.id?` · ${t('最新配置')}`:''}</option>)}</select></label>}{entry.version.id!==current.version.id&&<p className="warning-panel">{t('当前操作绑定所选历史版本，不会更换报告集合已冻结的引用。')}</p>}<h4>{entry.version.config.style.title||t(kindLabels[entry.version.config.figure_kind])} · {t('配置版本 {number}',{number:entry.revision})}</h4>
 <p>{t(entry.projection?'已确认计算口径':'草稿尚未确认计算口径')}</p>
 <div hidden={view==='explanation'||!!view&&visibleTaskView==='export'}><div className="analysis-actions"><button type="button" disabled={busy||disabled} onClick={()=>editDraft(entry,current)}>{t('编辑为新配置版本')}</button>{!entry.projection&&!entry.projection_task&&<button type="button" disabled={busy||disabled} onClick={()=>void check(entry)}>{t('检查计算与缺项')}</button>}{canRetryProjection(entry)&&<button type="button" disabled={busy||disabled} onClick={()=>void retryProjection(entry)}>{t('重试本地投影')}</button>}</div>
 {checks[entry.version.id]?.check&&<div className="warning-panel"><p>{t('投影人群 {population} 条，有效 {valid} 条，排除 {excluded} 条，纵轴缺失 {missing} 条。',{population:checks[entry.version.id].check!.population_n,valid:checks[entry.version.id].check!.valid_n,excluded:checks[entry.version.id].check!.excluded_n,missing:checks[entry.version.id].check!.missing_y_n})}</p>{checks[entry.version.id].check!.original_statistical_n!==undefined&&<p>{t('原统计有效记录 {count} 条；投影人数单独计算。',{count:checks[entry.version.id].check!.original_statistical_n!})}</p>}{checks[entry.version.id].diagnostics?.map((d,i)=><p key={i}>{d.label}：{d.reason}</p>)}<ProjectionExclusions check={checks[entry.version.id].check!}/><p>{t('此确认只批准图表计算，不改写分析计划，也不授权外发。')}</p>{!entry.projection&&<button type="button" disabled={busy||disabled||!!entry.projection_task&&entry.projection_task.status!=='waiting_confirmation'} onClick={()=>void confirm(entry)}>{t('独立确认并保存计算')}</button>}</div>}

 {entry.projection_task&&<p role="status">{t('本地投影任务')}：{t(statusNames[entry.projection_task.status])}</p>}
 {entry.projection_task?.error_code&&<p role="alert">{canRetryProjection(entry)
  ?t('本地投影超过执行时限，未保存图表计算。可重试此版本的本地投影。')
  :t(apiError({detail:{code:entry.projection_task.error_code,params:entry.projection_task.execution_receipt?.params}},'图表与报告请求失败，请重新读取后重试。'))}</p>}

 {entry.projection&&!entry.figure&&generation(entry,'figure')}
 </div>
 {[{task:entry.task,label:'图表任务',view:'figure'},{task:entry.explanation_task,label:'解释任务',view:'explanation'}].filter(item=>item.task&&(!view||view===item.view)).map(({task,label},i)=><p role="status" key={i}>{t(label)}：{t(statusNames[task!.status])}{task!.reason_code==='submission_unknown'?` · ${t('提交结果尚未核实，请在任务中心核对。')}`:['waiting_confirmation','failed','waiting_input'].includes(task!.status)?` · ${t('请在任务中心查看处理说明。')}`:''}</p>)}
 {view!=='figure'&&entry.explanation_task&&<ExplanationVerificationNotice task={entry.explanation_task}/>}
 {view==='explanation'&&!entry.figure&&<p>{t('请先在图表任务中生成所选版本的图表。')}</p>}
 {view==='figure'&&entry.figure&&<nav className="output-task-toolbar" aria-label={t('图表任务')}><button type="button" aria-current={visibleTaskView==='detail'?'page':undefined} onClick={()=>setTaskView('detail')}>{t('图表')}</button><button type="button" aria-current={visibleTaskView==='export'?'page':undefined} onClick={()=>setTaskView('export')}>{t('下载')}</button></nav>}
 {entry.figure&&<><SendAnalysisToWriting key={entry.figure.id} fileId={source.file_id} runId={runId} figureId={entry.figure.id} disabled={disabled||busy}/><div hidden={view==='explanation'||!!view&&visibleTaskView==='export'}><img src={`${endpoint}/figures/${encodeURIComponent(entry.figure.id)}/png`} alt={entry.figure.title}/><FigureDescription title={entry.figure.title} caption={entry.figure.caption} presentation={entry.figure.presentation} number={1}/><p className="muted">{t('单图说明使用图1；集合图号由各集合独立冻结。')}</p></div><div hidden={!!view&&visibleTaskView!=='export'} className="analysis-actions"><ProjectDownloadLink href={`${endpoint}/figures/${encodeURIComponent(entry.figure.id)}/package`} filename="figure-package.zip">{t('下载 PNG 与绑定说明')}</ProjectDownloadLink><ProjectDownloadLink href={`${endpoint}/figures/${encodeURIComponent(entry.figure.id)}/png`} filename="figure.png">{t('仅下载原始 PNG')}</ProjectDownloadLink></div><div hidden={view==='figure'}>{(!entry.explanation||entry.figure.engine.id==='openai_figure_workbench_v3'&&['figure_explanation_v3','figure_explanation_v4'].includes(entry.explanation.engine?.id??''))&&generation(entry,'explanation')}</div></>}
 {entry.explanation&&<section hidden={view==='figure'} className="artifact-details"><h4>{t('查看绑定此图的六节解释')}</h4><p className="warning-panel">{t('AI 草稿，需人工审核。')}</p>{entry.explanation.sections.map(s=><section key={s.key}><h5>{s.title}</h5><p>{s.text}</p>{s.evidence&&s.evidence.length>0&&<div><h6>{t('事实依据')}</h6><PagedList items={s.evidence}>{(rows,start)=><dl>{rows.map((e,i)=><div key={start+i}><dt>{e.label}</dt><dd>{e.value===null?t('未提供或无法计算'):typeof e.value==='boolean'?t(e.value?'是':'否'):String(e.value)}</dd></div>)}</dl>}</PagedList></div>}</section>)}{entry.explanation.limitations.map((s,i)=><p key={i}>{s}</p>)}</section>}
 </article>})}
 {view&&selectedId&&!state.configurations.some(e=>e.id===selectedId)&&visibleTaskView!=='list'&&visibleTaskView!=='edit'&&<p role="alert">{t('所选配置版本当前不可用，请重新读取；不会自动替换为最新版本。')}</p>}
 {preview&&invalidatedPreview&&<p role="alert" hidden={!!view&&(view!=='figure'||visibleTaskView==='list'||visibleTaskView==='edit'||preview.entry.id!==selectedId)} className="error-panel">{t(projectionConflictNotice,{number:preview.entry.revision})}</p>}
 {preview&&!invalidatedPreview&&<section hidden={!!view&&(preview.kind!==view||visibleTaskView==='list'||visibleTaskView==='edit'||preview.entry.id!==selectedId)} className="warning-panel" aria-label={t('本次外发材料')}><h4>{t('本次外发材料')}</h4>
 {preview.kind==='figure'&&<p>{t('配置版本 {number}',{number:preview.entry.revision})} · {t('统计配置修订 {number}',{number:setupRevision})}</p>}
 <p>{t(preview.kind==='figure'?'本次生成调用收费绘图服务，自动核验后保存新图。':'本次解释调用收费服务，使用所选图与核验事实。')}</p><p>{t('标题、类别标签和日期也可能包含敏感信息，请逐项核对。')}</p>
 <DetailDialog title={t('本次外发材料')} trigger={t('查看外发材料明细')}>
 <ReadableDetails value={preview.value.payload} readerView/>
 {preview.value.skills_snapshot&&<section><h5>{t('本次统计解释规则')}</h5>
 <p>{preview.value.skills_snapshot.trace.skills.map(rule=>rule.name+' '+rule.version).join(', ')}</p>
 <pre className="external-payload">{preview.value.skills_snapshot.instructions}</pre>
 <details><summary>{t('查看完整外发指令')}</summary><pre className="external-payload">{preview.value.effective_instructions}</pre></details></section>}
 </DetailDialog>
 <div className="analysis-actions"><button type="button" disabled={busy} onClick={()=>setPreview(null)}>{t('返回修改')}</button></div></section>}
 </>}
 </section>
}
