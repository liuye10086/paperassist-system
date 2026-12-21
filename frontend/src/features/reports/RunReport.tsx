import {useEffect,useRef,useState} from 'react'
import {useI18n} from '../../shared/i18n'
import type {Result} from '../analysis/StatisticsResults'
import {projectBase,RESEARCH_LOADING_MESSAGE,useResearchRead} from '../research-results/api'
import type {FrozenReportRequest,Member,Page,Report,ResearchTask} from '../research-results/contracts'
import {CompleteReportButton,NarrativePreparation} from '../research-results/ResearchReportNarrative'
import {Members,OperationStatus,Paging,TaskStatus} from '../research-results/ResearchShared'
import useResearchDraft from '../research-results/useResearchDraft'
import {useListResult} from '../../shared/hooks/useListResult'
import useResearchOperation from '../research-results/useResearchOperation'
import {useReportNarrative,type NarrativeBinding} from '../research-results/useReportNarrative'

type Request = {title:string;language:'zh-CN'|'en';selection:
  {kind:'analysis';file_id:string;analysis_run_id:string;figure_id:null;explanation_id:null} |
  {kind:'statistics_summary';file_id:string;analysis_run_id:string;setup_revision:number}
}
type Context = Request & {id:string;report:FrozenReportRequest;local_reuse?:{available:boolean;origin?:string;adapter_version?:string};source:{
  source_kind:string;source_id:string;sha256:string;supporting_sources:{id:string;sha256:string}[]
};report_question?:{question:string}}
type Export = {id:string;task_id:string;task:ResearchTask & {project_id:string};members:Member[]}
const mismatch = '固定来源身份不匹配，请重新打开。'

function matches(value:Context,request:Request) {
  const {selection,report,source}=value
  return !!value.id && value.title===request.title && value.language===request.language
    && selection?.kind===request.selection.kind && selection.file_id===request.selection.file_id
    && selection.analysis_run_id===request.selection.analysis_run_id
    && (selection.kind==='analysis'?selection.figure_id===null && selection.explanation_id===null:
      request.selection.kind==='statistics_summary' && selection.setup_revision===request.selection.setup_revision
      && !('figure_id' in selection) && !('explanation_id' in selection) && value.report_question===null
      && value.local_reuse?.available===true && value.local_reuse.origin==='statistics_summary'
      && value.local_reuse.adapter_version==='statistics_summary_v1')
    && source?.source_kind==='statistics_report_context' && source.source_id===value.id && /^[a-f0-9]{64}$/.test(source.sha256)
    && source.supporting_sources?.length===1 && source.supporting_sources[0]?.id===selection.analysis_run_id
    && /^[a-f0-9]{64}$/.test(source.supporting_sources[0].sha256)
    && report?.schema_version===1 && report.language===value.language && report.title===value.title && !!report.finding_version_id
    && report.root_id===null && report.expected_revision===0 && report.reader_narrative_id===null && report.figure_version_ids?.length===0
}

export default function RunReport({base,result,disabled,summaryOnly=false}:{base:string;result:Result;disabled:boolean;summaryOnly?:boolean}){
  const path=/^\/api\/v1\/projects\/([^/]+)\/files\/([^/]+)$/.exec(base)
  if(!path)return null
  const project=decodeURIComponent(path[1]), file=decodeURIComponent(path[2])
  if(result.file_id && result.file_id!==file || result.source && result.source.file_id!==file)return null
  const language=result.analysis_context?.plan.research_request?.output_language??'zh-CN'
  const request:Request={title:language==='en'?'Statistical analysis report':'统计分析报告',language,
    selection:{kind:'analysis',file_id:file,analysis_run_id:result.id,figure_id:null,explanation_id:null}}
  const summary:Request={title:language==='en'?'Statistical results summary':'统计结果摘要',language,
    selection:{kind:'statistics_summary',file_id:file,analysis_run_id:result.id,setup_revision:result.setup_revision}}
  return <>
    <RunMaterials key={JSON.stringify([project,summary])} project={project} request={summary} disabled={disabled}/>
    {!summaryOnly&&<RunMaterials key={JSON.stringify([project,request])} project={project} request={request} disabled={disabled}/>}
  </>
}

function RunMaterials({project,request,disabled}:{project:string;request:Request;disabled:boolean}){
  const {t}=useI18n()
  const base=projectBase(project)+'/statistics-reader-reports'
  const summary=request.selection.kind==='statistics_summary'
  const scope=(request.selection.kind==='statistics_summary'?'statistics-summary:'+request.selection.setup_revision+':':'statistics-reader:')+request.selection.analysis_run_id+':'+request.language
  const [start,setStart]=useState('')
  const [saved,remember]=useResearchDraft<string>(project,scope,()=>'')
  const prepare=useResearchOperation<Context>(project,'statistics_report_context',scope,{onResolved:value=>{
    if('selection' in value && matches(value,request))remember(value.id)
  }})
  const restored=useResearchRead<Context>(saved?base+'/'+encodeURIComponent(saved):'',!!saved&&!prepare.value&&!disabled)
  const context=prepare.value??restored.data
  const valid=context&&context.id===saved&&matches(context,request)
  const restoringSummary=summary&&!!saved&&!context&&!restored.error
  const locked=disabled||!prepare.valid||prepare.busy||prepare.unknown||restored.loading
  const heading=summary?'统计结果摘要':'仅用统计结果生成报告'
  async function submit(complete=false){
    setStart('')
    const prepared=await prepare.submit(base+'/prepare',request)
    if((summary||complete)&&prepared&&matches(prepared,request))setStart(prepared.id)
  }
  return <section className="research-detail-block" aria-label={t(heading)}>
    <h3>{t(heading)}</h3>
    <p>{t(summary?'仅整理本次运行的纳入排除、方法、结果和局限，不调用模型，不包含图件或模型解读。':
      '使用当前统计结果与研究问题，无需先生成图表。')}</p>
    <div className="intake-actions">
    {!summary&&!valid&&<CompleteReportButton statistics disabled={locked} onClick={()=>void submit(true)}/>}
    {(!summary||!valid&&!restoringSummary)&&<button type="button" disabled={locked} onClick={()=>void submit()}>
      {t(summary?'生成统计摘要 Word':context?'按当前需求重新准备':'查看报告材料与费用')}
    </button>}
    </div>
    <OperationStatus operation={prepare}/>
    {restored.loading&&<p role="status">{t(RESEARCH_LOADING_MESSAGE)}</p>}
    {restored.error&&<p role="alert">{t(restored.error)}</p>}
    {context&&!valid&&<p role="alert">{t(mismatch)}</p>}
    {valid&&<RunExport key={context.id} project={project} context={context} active={!locked&&!restored.error} start={start===context.id} consume={()=>setStart('')}/>}
  </section>
}

function RunExport({project,context,active,start,consume}:{project:string;context:Context;active:boolean;start:boolean;consume:()=>void}){
  const {t}=useI18n()
  const [page,setPage]=useState(1)
  const summary=context.selection.kind==='statistics_summary'
  const consumed=useRef(false)
  const base=projectBase(project)
  const url=base+'/statistics-reader-reports/'+encodeURIComponent(context.id)+'/reports'
  const history=useResearchRead<Page<Export>>(url+'?page='+page,active,
    value=>value.items?.some(item=>['queued','running'].includes(item.task?.status)),0,{maxDelayMs:8000})
  const scope='statistics-reader:'+context.id
  const [binding,saveBinding]=useResearchDraft<NarrativeBinding|undefined>(project,scope+':narrative',()=>undefined)
  const [before,setBefore]=useState<Page<Export>|null>(null)
  const operation=useResearchOperation<Report>(project,'report',scope,{onResolved:()=>{
    setBefore(history.data)
    history.refresh()
  }})
  const items=history.data?.items?.filter(item=>item.task?.project_id===project&&item.task.id===item.task_id
    && item.task.task_type==='research_report'&&Array.isArray(item.members))??[]
  const invalid=history.data&&(history.data.page!==page||history.data.items?.length!==items.length)
  const retained=useListResult(history,active&&!invalid,url)
  const displayed=history.data??retained
  const canCreate=history.data&&!invalid&&page===1&&items.every(item=>['failed','cancelled'].includes(item.task.status))
  const enabled=!!canCreate&&active&&history.valid&&!history.error&&!history.loading&&history.data!==before
    &&!operation.busy&&!operation.unknown&&operation.valid
  const preparation=useReportNarrative(project,scope,enabled&&!summary,context.report,binding,saveBinding)
  const ready=preparation.ready
  function exportLocal(){
    if(enabled&&ready&&!preparation.blocking)
      void operation.submit(base+'/research-reports',{...context.report,reader_narrative_id:ready.id})
  }
  useEffect(()=>{
    // Only follow the current click, after the verified context has no live or completed export.
    // Restoring a draft or looking up an unknown write never starts another operation.
    if(!start||consumed.current||history.loading||(!history.data&&!history.error))return
    consumed.current=true
    consume()
    if(summary&&enabled&&!operation.unresolved())void operation.submit(base+'/research-reports',context.report)
  },[summary,start,consume,history.loading,history.data,history.error,enabled,operation,base,context.report])
  return <>
    {context.report_question&&<p>{context.report_question.question}</p>}
    {history.loading&&!displayed&&<p role="status">{t(RESEARCH_LOADING_MESSAGE)}</p>}
    {history.error&&<p role="alert">{t(history.error)}</p>}
    {invalid&&<p role="alert">{t(mismatch)}</p>}
    <button type="button" disabled={history.loading||!history.valid||!active||operation.busy} onClick={history.refresh}>{t('刷新报告版本')}</button>
    {(history.data?items:retained?.items)?.map(item=>{
      const prefix=url+'/'+encodeURIComponent(item.id)+'/members/'
      const members=item.task.status==='succeeded'?item.members.filter(member=>
        ['docx','xlsx','zip'].includes(member.role)&&member.format===member.role&&member.download_url===prefix+member.role+'/download'):[]
      if(members.length!==item.members.length||item.task.status==='succeeded'&&members.filter(m=>m.role==='docx').length!==1)
        return <p key={item.id} role="alert">{t(mismatch)}</p>
      return <article className="bio-result-block" key={item.id} inert={displayed!==history.data}>
        <TaskStatus projectId={project} task={item.task}/>
        <a href={'#'+new URLSearchParams({project,section:'artifacts',view:'research-reports',artifact:item.id})}>{t(summary?'打开统计摘要':'打开正式报告')}</a>
        {!!members.length&&<Members items={members} report={{project,id:item.id}} title={context.title} showDetails={false} zipLabel="报告复现成果包"/>}
      </article>
    })}
    {displayed&&<Paging page={displayed.page} total={displayed.total} size={displayed.page_size} onPage={setPage}/>}
    {canCreate&&summary&&<button type="button" disabled={!enabled} onClick={()=>void operation.submit(base+'/research-reports',context.report)}>
      {t('生成统计摘要 Word')}
    </button>}
    {canCreate&&!summary&&<>
      <NarrativePreparation projectId={project} enabled={enabled} preparation={preparation}
        complete={{start,exportLocal,onSaved:()=>history.refresh()}}/>
      <button type="button" className="button-primary" disabled={!enabled||!ready||preparation.blocking} onClick={exportLocal}>
        {t('生成 Word 与成果包')}
      </button>
    </>}
    <OperationStatus operation={operation}/>
    {operation.busy&&<button type="button" onClick={operation.cancelWaiting}>{t('取消等待')}</button>}
  </>
}
