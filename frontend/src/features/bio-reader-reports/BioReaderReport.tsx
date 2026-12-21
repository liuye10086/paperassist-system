import DetailDialog from '../../shared/components/DetailDialog'
import {useListResult} from '../../shared/hooks/useListResult'
import './reportControls.css'
import PagedList from '../../shared/components/PagedList'
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react'
import {translateForLocale,useI18n} from '../../shared/i18n'
import ProjectDownloadLink from '../../shared/components/ProjectDownloadLink'
import type {NativeDeliveryTarget} from '../analyst/NativeDeliveryArtifact'
import ReportDeliveryLink from '../analyst/ReportDeliveryLink'
import {projectBase,RESEARCH_LOADING_MESSAGE,RESEARCH_TIMEOUT_MS,useResearchRead} from '../research-results/api'
import type {Report,ReportRequest} from '../research-results/contracts'
import {CompleteReportButton,NarrativePreparation} from '../research-results/ResearchReportNarrative'
import {Members,OperationStatus,Paging,TaskStatus} from '../research-results/ResearchShared'
import useResearchDraft from '../research-results/useResearchDraft'
import useResearchOperation from '../research-results/useResearchOperation'
import {useReportNarrative,type NarrativeBinding} from '../research-results/useReportNarrative'
import {bioReportLink,bioReportTaskLink,type ReportLocation} from './navigation'
import {
 bioReportsBase,matchesRequest,reportIdentityError,validContext,type BioReportContext,type BioReportExport,
 type BioReportExportPage,type BioReportRequest,type BulkSelection,type FigureChoice,type NativeSelection,type ReportLanguage,
} from './contracts'

type Common={projectId:string;active?:boolean;title:string;location?:ReportLocation;deliveryTarget?:NativeDeliveryTarget}
type Props=Common&{
 selection:NativeSelection|BulkSelection
 figures?:FigureChoice[]
 initialLanguage?:ReportLanguage
 restored?:BioReportContext
 figureLimit?:number
 renderSelection?:(ids:string[])=>ReactNode
 onPrepareBlocked?:(blocked:boolean)=>void
 fixedEditing?:boolean
}
type Draft={language:ReportLanguage;figureIds:string[];prepared:{id:string;signature:string}|null;refreshing?:string}

function sourceScope(selection:Props['selection']){
 switch(selection.kind){
  case 'processed':return `processed:${selection.processed_version_id}:${selection.annotation_version_id??'base'}`
  case 'insight':return `insight:${selection.result_version_id}`
  case 'bulk':return `bulk:${selection.delivery.comparison_version_id}:${selection.delivery.facts_digest}`
 }
}

export default function BioReaderReport(props:Props) {
 if(props.active===false)return null
 const scope=`bio-reader:${sourceScope(props.selection)}${props.restored?':'+props.restored.id:''}`
 return <SelectionPanel key={props.projectId+':'+scope} {...props} scope={scope}/>
}

export function ReportSelectionToggle({editing,onToggle}:{editing:boolean;onToggle:()=>void}){
 const {t}=useI18n()
 return <button type="button" onClick={onToggle}>{t(editing?'查看固定报告选材':'编辑报告选材草稿')}</button>
}

function SelectionPanel({projectId,active=true,title,selection,figures=[],initialLanguage,restored,scope,location,deliveryTarget,
 figureLimit=50,renderSelection,onPrepareBlocked,fixedEditing}:Props&{scope:string}){
 const {t,locale}=useI18n()
 const bulk=selection.kind==='bulk'
 const [editing,setEditing]=useState(false)
 const [start,setStart]=useState('')
 const editSelection=fixedEditing??editing
 const showFixed=!!restored&&!editSelection
 function initialDraft():Draft{
  const language=restored?.language??initialLanguage??locale
  const source=restored?.selection
  const figureIds=source?.kind==='bulk'
   ?selection.kind==='insight'?source.delivery.result_version_ids.slice(source.delivery.comparison_version_id===selection.result_version_id?0:1):[]
   :source?.figure_version_ids??[]
  return {language,figureIds,prepared:null}
 }
 const [savedDraft,saveDraft]=useResearchDraft<Draft>(projectId,scope,initialDraft)
 const draft=showFixed?initialDraft():savedDraft
 const language=bulk?(selection.delivery.language==='en'?'en':'zh-CN'):draft.language
 const body:BioReportRequest={
  title:translateForLocale(title,language),language,
  selection:bulk?selection:{...selection,figure_version_ids:draft.figureIds},
 }
 const signature=JSON.stringify(body)
 const prepare=useResearchOperation<BioReportContext>(projectId,'bio_report_context',scope,{
  onResolved:result=>{
   if(!validContext(result as BioReportContext))return
   const context=result as BioReportContext
   if(matchesRequest(context,body))saveDraft(old=>({...old,refreshing:undefined,prepared:{id:context.id,signature}}))
  },
 })
 const last=prepare.value&&validContext(prepare.value)&&matchesRequest(prepare.value,body)?prepare.value:null
 const restoredContext=restored&&matchesRequest(restored,{...body,title:restored.title})?restored:null
 const savedId=draft.prepared?.signature===signature?draft.prepared.id:''
 const refreshing=draft.refreshing===signature
 const readSaved=!!savedId&&savedId!==restoredContext?.id
 const read=useResearchRead<BioReportContext>(!showFixed&&!refreshing&&!last&&readSaved?`${bioReportsBase(projectId)}/${encodeURIComponent(savedId)}`:'',active)
 const saved=validContext(read.data,savedId)&&matchesRequest(read.data,body)?read.data:null
 const context=showFixed?restored:refreshing?null:last??(readSaved?saved:restoredContext)
 const locked=prepare.busy||prepare.unknown||!prepare.valid
 useLayoutEffect(()=>{
  onPrepareBlocked?.(locked)
  return ()=>onPrepareBlocked?.(false)
 },[onPrepareBlocked,locked])
 const byId=new Map(figures.map(figure=>[figure.id,figure.title]))
 const missing=draft.figureIds.some(id=>!byId.has(id))

 async function submit(complete=false){
  setStart('')
  if(context)saveDraft(old=>({...old,refreshing:signature}))
  const result=await prepare.submit(bioReportsBase(projectId)+'/prepare',body)
  if(complete&&validContext(result)&&matchesRequest(result,body))setStart(result.id)
 }
 function setFigures(ids:string[]){
  setStart('')
  prepare.clear()
  saveDraft(old=>({...old,figureIds:ids}))
 }
 function move(index:number,direction:-1|1){
  const ids=[...draft.figureIds]
  ;[ids[index],ids[index+direction]]=[ids[index+direction],ids[index]]
  setFigures(ids)
 }
 const disabled=!active||locked||showFixed
 return <section className="bio-report" aria-label={t('详细分析报告')}>
  <div className="bio-report-bar">
   <h3>
    <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
     <path d="M5 3h9l5 5v13H5zM14 3v6h5M8 13h8M8 17h6"/>
    </svg>
    {t('详细分析报告')}
   </h3>
   {restored&&fixedEditing===undefined&&<ReportSelectionToggle editing={editSelection} onToggle={()=>setEditing(value=>!value)}/>}
   {!bulk&&<>
    <select aria-label={t('报告语言')} disabled={disabled} value={draft.language} onChange={event=>{
     setStart('')
     prepare.clear()
     saveDraft(old=>({...old,language:event.target.value as ReportLanguage}))
    }}><option value="zh-CN">{t('简体中文')}</option><option value="en">English</option></select>
    {(figures.length>0||draft.figureIds.length>0)&&<DetailDialog title={t('报告图件')}
      trigger={draft.figureIds.length?t('已选 {count} 张图',{count:draft.figureIds.length}):t(showFixed?'使用原结果图件':'选择报告图件')}
      description={t(showFixed?'此版本的图件及顺序已固定。':'默认使用原结果图件。勾选后仅使用所选图件，调整顺序会自动保存。')}>
     <fieldset disabled={disabled} className="bio-report-figures">
      {!showFixed&&<PagedList items={figures} pageSize={12} searchText={figure=>figure.title}>{rows=><div className="report-figure-grid">
       {rows.map(figure=><label key={figure.id}>
        <input type="checkbox" checked={draft.figureIds.includes(figure.id)}
         disabled={!draft.figureIds.includes(figure.id)&&draft.figureIds.length>=figureLimit}
         onChange={event=>setFigures(event.target.checked?[...draft.figureIds,figure.id]:draft.figureIds.filter(id=>id!==figure.id))}/>
        {figure.title}
       </label>)}
      </div>}</PagedList>}
      {draft.figureIds.length?<div className="report-figure-order">
       <div><strong>{t('使用所选重绘图')}</strong>
        {!showFixed&&<button type="button" onClick={()=>setFigures([])}>{t('使用原结果图件')}</button>}
       </div>
       <PagedList items={draft.figureIds} pageSize={10}>{(ids,start)=><ol start={start+1}>{ids.map((id,i)=>{
        const index=start+i
        return <li key={id}>
         <div><span>{byId.get(id)??t('选定图件当前不可用')}</span>
          {!showFixed&&<>
           <button type="button" disabled={!index} onClick={()=>move(index,-1)}>{t('上移')}</button>
           <button type="button" disabled={index===draft.figureIds.length-1} onClick={()=>move(index,1)}>{t('下移')}</button>
           <button type="button" onClick={()=>setFigures(draft.figureIds.filter(value=>value!==id))}>{t('移除')}</button>
          </>}
         </div>
        </li>
       })}</ol>}</PagedList>
      </div>:<p>{t('使用原结果图件')}</p>}
     </fieldset>
    </DetailDialog>}
   </>}
   {!showFixed&&!context&&<CompleteReportButton disabled={disabled||missing||read.loading} onClick={()=>void submit(true)}/>}
   {!showFixed&&<button type="button" className="bio-report-source" disabled={disabled||missing||read.loading} onClick={()=>void submit()}>{t(context||refreshing?'按当前需求重新准备':'查看报告材料与费用')}</button>}
  </div>
  {missing&&!showFixed&&<p role="alert">{t('选定图件当前不可用')}</p>}
  {!showFixed&&<>
   <OperationStatus operation={prepare}/>
   {prepare.busy&&<button type="button" onClick={prepare.cancelWaiting}>{t('取消等待')}</button>}
   {read.loading&&<p role="status">{t(RESEARCH_LOADING_MESSAGE)}</p>}
   {read.error&&<p role="alert">{t(read.error)} <button type="button" onClick={read.refresh}>{t('重新读取')}</button></p>}
   {(prepare.value&&!last||read.data&&!saved)&&<p role="alert">{t(reportIdentityError)}</p>}
  </>}
  {context&&<FixedBioReaderReport key={context.id} start={!showFixed&&start===context.id} consume={()=>setStart('')} {...{projectId,context,active,location,deliveryTarget}}/>}
  {renderSelection?.(draft.figureIds.filter(id=>byId.has(id)))}
 </section>
}

export function FixedBioReaderReport({projectId,context,start=false,consume,active=true,location,deliveryTarget,recovered,standalone=false}:{
 projectId:string;context:BioReportContext;start?:boolean;consume?:()=>void;active?:boolean;location?:ReportLocation;deliveryTarget?:NativeDeliveryTarget;
 recovered?:NarrativeBinding&{report:ReportRequest};standalone?:boolean
}){
 const {t,locale}=useI18n(),[page,setPage]=useState(1)
 const base=projectBase(projectId)
 const contextUrl=`${bioReportsBase(projectId)}/${encodeURIComponent(context.id)}`
 const history=useResearchRead<BioReportExportPage>(`${contextUrl}/reports?page=${page}`,active,
  value=>value.export_state==='active'||value.items.some(item=>item.task?.status==='queued'||item.task?.status==='running'))
 useEffect(()=>{
  if(start&&!history.loading&&(history.data||history.error))consume?.()
 },[start,consume,history.loading,history.data,history.error])
 const latestHistory=useRef(history.data)
 useLayoutEffect(()=>{latestHistory.current=history.data},[history.data])
 const [historyBeforeExport,setHistoryBeforeExport]=useState<BioReportExportPage|null>(null)
 const report=recovered?.report??context.report
 const separateProjection=recovered&&(report.title!==context.report.title||report.root_id!==null)
 const scope='bio-reader:'+context.id+(separateProjection?':narrative:'+recovered.id:'')
 const operation=useResearchOperation<Report>(projectId,'report',scope,{onResolved:()=>{
  // Reconcile a newly accepted request against fresh history before allowing another export.
  setHistoryBeforeExport(latestHistory.current)
  history.refresh()
 }})
 const valid=(item:BioReportExport)=>item.task?.project_id===projectId&&item.task.id===item.task_id&&item.task.task_type==='research_report'
 const items=history.data?.items.filter(valid)??[]
 const validHistory=history.data?.items.length===items.length
 const retained=useListResult(history,active&&(!history.data||validHistory),contextUrl)
 const displayed=history.data??retained
 const canCreate=history.data?.export_state==='available'&&validHistory
  &&items.every(item=>['failed','cancelled'].includes(item.task.status))
 const canSubmit=active&&validHistory&&history.valid&&!history.error&&!history.loading&&history.data!==historyBeforeExport
  &&!operation.busy&&!operation.unknown&&operation.valid
 const updateExpression=history.data?.export_state==='completed'&&history.data.can_update_expression===true
  &&validHistory&&!separateProjection&&context.selection.kind==='insight'
 const reportUrl=report.root_id?`${base}/research-reports/${encodeURIComponent(report.root_id)}/versions`:base+'/research-reports'
 const reportReturn=bioReportLink(projectId,context.id,location)
 const taskLink=(id:string)=>bioReportTaskLink(projectId,id,reportReturn)
 const navigateReport=(id:string)=>'#'+new URLSearchParams({project:projectId,section:'artifacts',view:'research-reports',artifact:id,
  reportReturn})
 return <section className="research-detail-block" aria-label={t('已固定的报告选材')}>
  <h4>{report.title}</h4>
  {context.report_question&&<dl>
   <dt>{t(context.report_question.source==='project_goal'?'研究目标':'委托问题')}</dt><dd>{context.report_question.question}</dd>
   {context.report_question.comparisons&&<><dt>{t('比较对象')}</dt><dd>{context.report_question.comparisons}</dd></>}
   {!!context.report_question.focus_objects?.length&&<><dt>{t('重点对象')}</dt>
    <dd><ul>{context.report_question.focus_objects.map((item,index)=><li key={index}>{item}</li>)}</ul></dd></>}
  </dl>}
  {context.workbook_limited&&<p className="muted">{t('Word 可单独下载。大表可在原分析结果中按需下载。')}</p>}
  {!standalone&&<a href={bioReportLink(projectId,context.id,location)}>{t('打开固定报告选材')}</a>}
  {history.error&&<p role="alert">{t(history.error)}</p>}
  {history.loading&&!displayed&&<p role="status">{t(RESEARCH_LOADING_MESSAGE)}</p>}
  <button type="button" disabled={history.loading||!history.valid} onClick={history.refresh}>{t('刷新报告版本')}</button>
  {history.data&&history.data.items.length!==items.length&&<p role="alert">{t(reportIdentityError)}</p>}
  {(history.data?items:retained?.items)?.map(item=>{
   const prefix=`${contextUrl}/reports/${encodeURIComponent(item.id)}`
   const members=item.task.status==='succeeded'?item.members.filter(member=>
    ['docx','xlsx','zip'].includes(member.role)&&member.format===member.role&&member.download_url===`${prefix}/members/${member.role}/download`):[]
   return <article key={item.id} className="bio-result-block" inert={displayed!==history.data}>
    {item.task.updated_at&&<time dateTime={item.task.updated_at}>{new Date(item.task.updated_at).toLocaleString(locale)}</time>}
    <TaskStatus {...{projectId}} task={item.task} href={taskLink(item.task_id)}/>
    <a href={navigateReport(item.id)}>{t('打开正式报告')}</a>
    {history.data?.export_state==='completed'&&item.task.status==='succeeded'&&item.reexport_narrative_id&&
     <button type="button" disabled={!canSubmit} onClick={()=>void operation.submit(base+'/research-reports',
      {...context.report,reader_narrative_id:item.reexport_narrative_id})}>{t('复用原解读更新排版')}</button>}
    {!!members.length&&<Members items={members} title={context.title} showDetails={false} zipLabel="报告复现成果包"/>}
    {members.length!==item.members.length&&<p role="alert">{t(reportIdentityError)}</p>}
    {context.selection.kind==='bulk'&&members.some(member=>member.role==='docx')&&members.some(member=>member.role==='xlsx')&&
     <ProjectDownloadLink nativePrepared href={prefix+'/bulk-reproduction/prepare'}
      preparedFactsDigest={context.selection.delivery.facts_digest} filename={t('Bulk 完整分析复现资料')+'.zip'} timeoutMs={RESEARCH_TIMEOUT_MS}>
      {t('下载 Bulk 完整分析复现包')}
     </ProjectDownloadLink>}
    {members.some(member=>member.role==='docx'||member.role==='xlsx')&&
     <ReportDeliveryLink project={projectId} report={item.id} items={members.length===item.members.length?members:[]}
      onOpen={deliveryTarget?.onDeliveries}/>}
   </article>
  })}
  {displayed&&<Paging page={displayed.page} total={displayed.total} size={displayed.page_size} onPage={setPage}/>}
  {(canCreate||updateExpression)&&<GenerateReport key={updateExpression?'expression':scope}
   {...{projectId,active,taskLink,updateExpression}} enabled={canSubmit} start={start&&!updateExpression}
   scope={updateExpression?scope+':expression':scope} recovered={updateExpression?undefined:recovered}
   report={updateExpression?context.report:report} onSaved={()=>history.refresh()}
   onExport={request=>void operation.submit(reportUrl,request)}/>}
  <OperationStatus operation={operation}/>
  {operation.busy&&<button type="button" onClick={operation.cancelWaiting}>{t('取消等待')}</button>}
 </section>
}

function GenerateReport({projectId,active,scope,report,recovered,start,enabled,taskLink,updateExpression,onSaved,onExport}:{
 projectId:string;active:boolean;scope:string;report:ReportRequest;recovered?:NarrativeBinding;start:boolean;enabled:boolean
 taskLink:(id:string)=>string;updateExpression:boolean;onSaved:()=>void;onExport:(request:ReportRequest&{reader_narrative_id:string})=>void
}){
 const {t}=useI18n()
 const [requested,setRequested]=useState(false)
 const [binding,saveBinding]=useResearchDraft<NarrativeBinding|undefined>(projectId,scope+':narrative',()=>undefined)
 const [changedRecovered,setChangedRecovered]=useState(false)
 const preparation=useReportNarrative(projectId,scope,active,report,(!changedRecovered&&recovered)||binding,update=>{
  saveBinding(update)
  setChangedRecovered(true)
 })
 if(updateExpression&&!requested&&!preparation.matching&&!preparation.operation.unknown)return <>
  <p className="muted">{t('旧版解读未使用差异结果表。更新将优先复用已有解读，否则向外部模型发送差异结果摘要、研究问题和图件，并使用项目额度。旧报告仍可下载。')}</p>
  <button type="button" disabled={!enabled||preparation.blocking} onClick={()=>setRequested(true)}>{t('用差异结果表更新解读')}</button>
 </>
 function exportLocal(){
  if(enabled&&preparation.ready&&!preparation.blocking)onExport({...report,reader_narrative_id:preparation.ready.id})
 }
 return <>
  <NarrativePreparation {...{projectId,enabled,preparation,taskLink}} complete={{start:start||requested,exportLocal,onSaved}}/>
  <button type="button" className="button-primary" disabled={!enabled||preparation.blocking||!preparation.ready} onClick={exportLocal}>
   {t('生成固定报告与成果包')}
  </button>
 </>
}
