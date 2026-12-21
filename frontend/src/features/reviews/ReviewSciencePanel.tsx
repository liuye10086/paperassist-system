import ActionToast from '../../shared/components/ActionToast'
import DetailDialog from '../../shared/components/DetailDialog'
import ReadableDetails from '../../shared/components/ReadableDetails'
import PagedList from '../../shared/components/PagedList'
import {kindLabels,type FigureKind} from '../figure-workbench/config'
import {customerReviewLocation,reviewSectionTitle} from './customerReviewDisplay'
import {useReviewDraftGuard} from './reviewActivityContext'
import {useEffect,useState} from 'react'
import {safeError,useI18n} from '../../shared/i18n'
import {useDocumentVisible} from '../tasks/useDocumentVisible'
import {isTaskPage,statusNames,taskNames,type TaskPage} from '../tasks/taskTypes'
import {reviewItemLabel,type Round,type Location} from './reviewTypes'
import {object,reviewBase,validRevisionContext,type RevisionContext} from './revisionTypes'
import {EvidenceLabel} from './FixedEvidenceDetails'
import {validFigureAdoption,type FigureAdoption,validScience,validScienceLink,validScienceFiles,validSetupChoice,validAnalysisAdoption,type ScienceView,type AnalysisSetupChoice,type ScienceFiles,type ScienceTaskLink,type AnalysisAdoption} from './scienceTypes'
import {useReviewRequest} from './useReviewRequest'
import {validScienceRuns,validScienceFigureConfigurations,type ScienceRuns,type ScienceFigureConfigurations} from './scienceTypes'
const purposeLabels={retrieval:'文献检索',statistics:'本地统计',projection:'本地数据投影',plot:'绘图',writing:'写作',revision:'改稿'}
type Props={expanded?:boolean;projectId:string;round:Round;active:boolean;disabled:boolean;onOpenTask:(id:string)=>void;onChanged:()=>void}
export default function ReviewSciencePanel(props:Props){return <Panel key={`${props.projectId}:${props.round.id}`} {...props}/>}
function Panel({expanded,projectId,round,active,disabled,onOpenTask,onChanged}:Props){
 const {t}=useI18n(),visible=useDocumentVisible(),{request,run,available,busy,error,setError}=useReviewRequest(),base=reviewBase(projectId),path=base+'/rounds/'+encodeURIComponent(round.id)
 const [open,setOpen]=useState(!!expanded),[refresh,setRefresh]=useState(0),[science,setScience]=useState<ScienceView|null>(null),[context,setContext]=useState<RevisionContext|null>(null),[tasks,setTasks]=useState<TaskPage|null>(null),[files,setFiles]=useState<ScienceFiles|null>(null),[taskPage,setTaskPage]=useState(1),[filePage,setFilePage]=useState(1)
 const [itemId,setItemId]=useState(''),[taskId,setTaskId]=useState(''),[purpose,setPurpose]=useState<keyof typeof purposeLabels>('statistics'),[fileId,setFileId]=useState(''),[setup,setSetup]=useState<AnalysisSetupChoice|null>(null),[linkId,setLinkId]=useState(''),[supersedes,setSupersedes]=useState<string[]>([]),[locations,setLocations]=useState<Location[]>([]),[reason,setReason]=useState('')
 const [plotLinkId,setPlotLinkId]=useState(''),[oldFigureId,setOldFigureId]=useState(''),[figureReason,setFigureReason]=useState('')
 const [runs,setRuns]=useState<ScienceRuns|null>(null),[runId,setRunId]=useState(''),[configs,setConfigs]=useState<ScienceFigureConfigurations|null>(null),[configId,setConfigId]=useState('')
 useEffect(()=>{if(!(expanded||open)||!active||!visible||!available)return;const c=new AbortController();let timer=0;async function load(){try{const [s,ct,ts,fs]=await Promise.all([request(path+'/science',(v):v is ScienceView=>validScience(v,projectId,round.id),undefined,c.signal),request(path+'/revision-context',(v):v is RevisionContext=>validRevisionContext(v,round.id),undefined,c.signal),request(`/api/v1/projects/${encodeURIComponent(projectId)}/tasks?page=${taskPage}&page_size=10`,(v):v is TaskPage=>isTaskPage(v,projectId,taskPage),undefined,c.signal),request(`/api/v1/projects/${encodeURIComponent(projectId)}/files?page=${filePage}&page_size=10`,(v):v is ScienceFiles=>validScienceFiles(v,filePage),undefined,c.signal)]);if(c.signal.aborted)return;setScience(s);setContext(ct);setTasks(ts);setFiles(fs);if(s.task_links.some(l=>['queued','running'].includes(l.task.status)))timer=window.setTimeout(()=>void load(),3000)}catch(cause){if(!c.signal.aborted)setError(safeError(cause,'科学任务与结果读取失败。'))}}void load();return()=>{c.abort();window.clearTimeout(timer)}},[expanded,open,active,visible,available,path,projectId,round.id,round.revision,taskPage,filePage,refresh,request,setError])
 useEffect(()=>{if(!fileId||!(expanded||open)||!active||!visible||!available)return;const c=new AbortController();void request(`/api/v1/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(fileId)}/analysis-setup`,(v):v is AnalysisSetupChoice|null=>validSetupChoice(v,fileId),undefined,c.signal).then(v=>{if(!c.signal.aborted)setSetup(v)}).catch(cause=>{if(!c.signal.aborted)setError(safeError(cause,'已确认分析配置读取失败。'))});return()=>c.abort()},[fileId,projectId,expanded,open,active,visible,available,request,setError])
 useEffect(()=>{if(!fileId||!(expanded||open)||!active||!visible||!available)return;const c=new AbortController();void request(`/api/v1/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(fileId)}/analysis-runs`,validScienceRuns,undefined,c.signal).then(v=>{if(!c.signal.aborted)setRuns(v)}).catch(cause=>{if(!c.signal.aborted)setError(safeError(cause,'固定分析版本读取失败。'))});return()=>c.abort()},[fileId,projectId,expanded,open,active,visible,available,request,setError])
 useEffect(()=>{if(!fileId||!runId||!(expanded||open)||!active||!visible||!available)return;const c=new AbortController();void request(`/api/v1/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(fileId)}/analysis-runs/${encodeURIComponent(runId)}/figure-workbench`,validScienceFigureConfigurations,undefined,c.signal).then(v=>{if(!c.signal.aborted)setConfigs(v)}).catch(cause=>{if(!c.signal.aborted)setError(safeError(cause,'固定图表配置读取失败。'))});return()=>c.abort()},[fileId,runId,projectId,expanded,open,active,visible,available,request,setError])
 const figureVersions=Array.from(new Map((configs?.configurations.flatMap(c=>(c.versions??[c]).map(e=>e.version))??[]).map(v=>[v.id,v])).values())
 const runLabel=(r:ScienceRuns['items'][number])=>t('已确认配置版本 {number}',{number:r.setup_revision})+' · '+r.completed_at
 const configLabel=(v:typeof figureVersions[number])=>(v.config.style.title||t(kindLabels[v.config.figure_kind as FigureKind]??'图表'))+' · '+t('配置版本 {number}',{number:v.revision})
 function fixedInput(link:ScienceTaskLink){
  const input=link.input_snapshot.creation_request??link.input_snapshot.statistics_request
  if(!object(input))return null
  const source=tasks?.items.find(item=>item.task.id===link.task.id)?.source
  const filename=files?.items.find(f=>f.id===input.file_id)?.filename??source?.filename
  const result=runs?.items.find(r=>r.id===input.analysis_run_id)
  const config=figureVersions.find(v=>v.id===input.figure_config_version_id)
  const revision=link.task.input_version.setup_revision
  return <DetailDialog title={t('固定的意见任务输入')} trigger={t('固定的意见任务输入')}>
   <p>{filename||t(taskNames[link.task.task_type])}</p>
   {result?<p>{runLabel(result)}</p>:revision&&<p>{t('已确认配置版本 {number}',{number:revision})}</p>}
   {config&&<p>{configLabel(config)}</p>}
  </DetailDialog>
 }
 const itemLabel=(id:string)=>{const i=round.items.find(i=>i.id===id);return i?reviewItemLabel(i.number,round.sources.find(s=>s.id===i.source_id)?.label,t):t('待补事项')}
 const succeedLinks=science?.task_links.filter(l=>l.item_id===itemId&&l.task.task_type==='statistics_compute'&&l.task.status==='succeeded'&&l.result.available&&!!l.result.execution_receipt)??[]
 const oldSources=context?.evidence.filter(e=>e.kind==='analysis_run'&&!context.analysis_adoptions?.some(a=>a.source.id===e.id))??[]
 const setupReady=setup?.status==='configured'&&setup.check.ready&&!!setup.analysis_plan?.plan_id
 const blocked=disabled||science?.plan_revision!==round.revision||context?.plan_revision!==round.revision
 function changed(){setRefresh(v=>v+1);onChanged()}
 function saveLink(l:ScienceTaskLink){setScience(old=>old?{...old,task_links:[l,...old.task_links.filter(x=>x.id!==l.id)]}:old);changed()}
 useReviewDraftGuard(!!(reason||figureReason||plotLinkId||oldFigureId||locations.length||supersedes.length||taskId||fileId||runId||configId))
 if(!available)return <p role="status">{t('会话或项目不可用，请重新打开项目。')}</p>
 return <section className="review-science manuscript-panel" aria-label={t('科学任务与结果')}><button type="button" onClick={()=>setOpen(v=>!v)} aria-expanded={expanded||open}>{t('关联科学任务与结果')}</button>{(expanded||open)&&<>
 <p>{t('任务关联和补料到达不会完成意见。新外部检索与模型绘图继续等待独立授权；本地投影表示实际数据计算。')}</p>{round.synthetic&&<p className="warning-panel">{t('当前展示合成材料来源；本地计算回执与模型质量验收分别记录。')}</p>}{error&&<ActionToast tone="error">{t(error)}</ActionToast>}{blocked&&<p className="warning-panel">{t('请先保存本轮计划和重要决定，再处理科学任务。')}</p>}
 <fieldset disabled={busy||blocked||!science}><legend>{t('关联已有任务或提交本地统计')}</legend><label>{t('科学任务对应意见')}<select value={itemId} onChange={e=>{setItemId(e.target.value);setLinkId('')}}><option value="">{t('请选择')}</option>{round.items.map(i=><option key={i.id} value={i.id}>{itemLabel(i.id)} · {i.original_text}</option>)}</select></label>
 <label>{t('已有项目任务')}<select value={taskId} onChange={e=>setTaskId(e.target.value)}><option value="">{t('请选择')}</option>{tasks?.items.map(({task,source})=><option key={task.id} value={task.id}>{source.filename||t('研究材料')} · {t(taskNames[task.task_type])} · {t(statusNames[task.status])} · {task.created_at}</option>)}</select></label><div className="review-inline-actions"><button type="button" disabled={taskPage<=1} onClick={()=>{setTaskId('');setTaskPage(v=>v-1)}}>{t('上一页任务')}</button><button type="button" disabled={!tasks||taskPage*tasks.page_size>=tasks.total} onClick={()=>{setTaskId('');setTaskPage(v=>v+1)}}>{t('下一页任务')}</button></div>
 <label>{t('任务用途')}<select value={purpose} onChange={e=>setPurpose(e.target.value as keyof typeof purposeLabels)}>{Object.entries(purposeLabels).map(([key,value])=><option key={key} value={key}>{t(value)}</option>)}</select></label><button type="button" disabled={!itemId||!taskId} onClick={()=>void run(async()=>saveLink(await request(path+'/task-links',(v):v is ScienceTaskLink=>validScienceLink(v,projectId,round.id),{plan_revision:round.revision,item_id:itemId,task_id:taskId,purpose})))}>{t('保存任务关联')}</button>
 <label>{t('已确认分析配置的数据文件')}<select value={fileId} onChange={e=>{setSetup(null);setRuns(null);setRunId('');setConfigs(null);setConfigId('');setFileId(e.target.value)}}><option value="">{t('请选择数据文件')}</option>{files?.items.filter(f=>['xlsx','xls'].includes(f.file_type.toLowerCase())&&f.parse_status==='parsed').map(f=><option key={f.id} value={f.id}>{f.filename}</option>)}</select></label><div className="review-inline-actions"><button type="button" disabled={filePage<=1} onClick={()=>{setSetup(null);setRuns(null);setRunId('');setConfigs(null);setConfigId('');setFileId('');setFilePage(v=>v-1)}}>{t('上一页文件')}</button><button type="button" disabled={!files||filePage*files.page_size>=files.total} onClick={()=>{setSetup(null);setRuns(null);setRunId('');setConfigs(null);setConfigId('');setFileId('');setFilePage(v=>v+1)}}>{t('下一页文件')}</button></div>
 {fileId&&(setupReady?<p>{t('已确认配置版本 {number}',{number:setup!.revision})}</p>:<p className="warning-panel">{t('请先在数据分析中确认数据和分析计划。')}</p>)}<button type="button" disabled={!itemId||!fileId||!setupReady} onClick={()=>void run(async()=>{if(setupReady&&setup)saveLink(await request(path+'/statistics-tasks',(v):v is ScienceTaskLink=>validScienceLink(v,projectId,round.id),{plan_revision:round.revision,item_id:itemId,file_id:fileId,expected_setup_revision:setup.revision}))})}>{t('提交关联的本地统计任务')}</button>
 <label>{t('固定分析结果版本')}<select value={runId} onChange={e=>{setRunId(e.target.value);setConfigs(null);setConfigId('')}}><option value="">{t('请选择')}</option>{runs?.items.map(r=><option key={r.id} value={r.id}>{runLabel(r)}</option>)}</select></label>
 <label>{t('固定图表配置版本')}<select value={configId} onChange={e=>setConfigId(e.target.value)}><option value="">{t('请选择')}</option>{figureVersions.map(v=><option key={v.id} value={v.id}>{configLabel(v)}</option>)}</select></label>
 <p>{t('本地投影不产生PNG，也不授权外部绘图。请在原图表工作台核对并确认投影。')}</p><button type="button" disabled={!itemId||!fileId||!runs?.items.some(r=>r.id===runId)||!figureVersions.some(v=>v.id===configId)} onClick={()=>void run(async()=>saveLink(await request(path+'/projection-tasks',(v):v is ScienceTaskLink=>validScienceLink(v,projectId,round.id),{plan_revision:round.revision,item_id:itemId,file_id:fileId,analysis_run_id:runId,figure_config_version_id:configId})))}>{t('创建关联的本地投影任务')}</button>
 </fieldset>
 {science&&<PagedList items={science.task_links} pageSize={6}>{rows=>rows.map(l=><article key={l.id}>
  <h4>{itemLabel(l.item_id)} · {t(purposeLabels[String(l.input_snapshot.purpose) as keyof typeof purposeLabels]??'已有任务')}</h4>
  <p>{t(taskNames[l.task.task_type])} · {t(statusNames[l.task.status])} · {l.created_at}</p>
  <button type="button" onClick={()=>onOpenTask(l.task.id)}>{t('查看关联实际任务')}</button>
  {fixedInput(l)}
  {l.result.result_analysis_run_id&&<p>{t('实际分析结果')} · {t(l.result.available?'已完成':'待核对')}</p>}
  {!!l.result.execution_receipt&&<DetailDialog title={t('实际执行回执')} trigger={t('实际执行回执')}>
   {object(l.result.execution_receipt)&&l.result.execution_receipt.engine==='local_cpu'&&<p>{t('本地 CPU 计算')}</p>}
   <ReadableDetails value={l.result.execution_receipt} readerView/>
  </DetailDialog>}
 </article>)}</PagedList>}
 <fieldset disabled={busy||blocked||!context}><legend>{t('采用成功的新分析来源')}</legend><label>{t('采用的成功本地统计任务')}<select value={linkId} onChange={e=>setLinkId(e.target.value)}><option value="">{t('请选择')}</option>{succeedLinks.map(l=><option key={l.id} value={l.id}>{itemLabel(l.item_id)} · {t('本地统计')} · {l.created_at}</option>)}</select></label>
 <fieldset><legend>{t('明确替代的旧分析来源')}</legend>{oldSources.map(e=><label key={e.id}><input type="checkbox" checked={supersedes.includes(e.id)} onChange={x=>setSupersedes(old=>x.target.checked?[...old,e.id]:old.filter(id=>id!==e.id))}/>{t('替代旧来源')} · <EvidenceLabel evidence={e}/></label>)}</fieldset>
 <fieldset><legend>{t('固定受影响位置')}</legend><PagedList items={context?.locations.filter(l=>['section','paragraph','figure','table'].includes(l.kind))??[]}>{rows=>rows.map(l=><label key={l.kind+':'+l.id}><input type="checkbox" checked={locations.some(x=>x.kind===l.kind&&x.id===l.id)} onChange={e=>setLocations(old=>e.target.checked?[...old,{kind:l.kind as Location['kind'],id:l.id}]:old.filter(x=>x.kind!==l.kind||x.id!==l.id))}/>{t('受影响位置')} · {customerReviewLocation(l,t)} · {l.text?.slice(0,140)}</label>)}</PagedList></fieldset>
 <label>{t('采用新分析的理由')}<textarea value={reason} onChange={e=>setReason(e.target.value)}/></label><button type="button" disabled={!itemId||!linkId||!locations.length||!reason.trim()||!!oldSources.length&&!supersedes.length} onClick={()=>void run(async()=>{const a=await request(path+'/analysis-adoptions',(v):v is AnalysisAdoption=>validAnalysisAdoption(v,round.id),{plan_revision:round.revision,item_id:itemId,task_link_id:linkId,supersedes_source_ids:supersedes,affected_locations:locations,reason:reason.trim()});setScience(old=>old?{...old,analysis_adoptions:[a,...old.analysis_adoptions.filter(x=>x.id!==a.id)]}:old);changed()})}>{t('保存新分析采用关系')}</button></fieldset>
 <fieldset disabled={busy||blocked||!context}><legend>{t('采用成功的新图')}</legend><label>{t('采用的成功绘图任务')}<select value={plotLinkId} onChange={e=>setPlotLinkId(e.target.value)}><option value="">{t('请选择')}</option>{science?.task_links.filter(l=>l.item_id===itemId&&l.input_snapshot.purpose==='plot'&&l.task.task_type==='figure_workbench'&&l.task.status==='succeeded'&&l.result.available&&l.result.result_figure_id).map(l=><option key={l.id} value={l.id}>{itemLabel(l.item_id)} · {t('绘图')} · {l.created_at}</option>)}</select></label><label>{t('明确替代的固定旧图')}<select value={oldFigureId} onChange={e=>setOldFigureId(e.target.value)}><option value="">{t('请选择')}</option>{context?.locations.filter(l=>l.kind==='figure'&&!context.figure_adoptions?.some(a=>a.source.id===l.id)).map(l=><option key={l.id} value={l.id}>{customerReviewLocation(l,t)} · {l.text}</option>)}</select></label><label>{t('采用新图的理由')}<textarea value={figureReason} onChange={e=>setFigureReason(e.target.value)}/></label><button type="button" disabled={!itemId||!plotLinkId||!oldFigureId||!figureReason.trim()} onClick={()=>void run(async()=>{if(!context)return;const a=await request(path+'/figure-adoptions',(v):v is FigureAdoption=>validFigureAdoption(v,round.id),{plan_revision:round.revision,expected_current_revision:context.expected_current_revision,item_id:itemId,task_link_id:plotLinkId,supersedes_figure_id:oldFigureId,affected_locations:[{kind:'figure',id:oldFigureId}],reason:figureReason.trim()});setScience(old=>old?{...old,figure_adoptions:[a,...(old.figure_adoptions??[]).filter(x=>x.id!==a.id)]}:old);changed()})}>{t('保存新图采用关系')}</button></fieldset>
 {science?.figure_adoptions?.map(a=><article key={a.id}><h4>{a.source.label}</h4><p>{t('新图已固定；需在具体修改中选择采用并另存新稿。')}</p><DetailDialog title={a.source.label} trigger={t('固定证据正文')}><ReadableDetails value={a.source.content} readerView/></DetailDialog></article>)}
 {science?.analysis_adoptions.map(a=><article key={a.id}>
  <h4>{a.source.label}</h4>
  <p>{t('新分析已固定；需在具体修改中选择采用并绑定事实后另存新稿。')}</p>
  {a.pending.map((p,i)=><p key={i} className="warning-panel">{p}</p>)}
  {a.impact.map((impact,i)=><p key={i}>
   {reviewSectionTitle(undefined,impact.section_id,t)||t('稿件位置')} · {impact.reason}
   {impact.locations.length>0&&' · '+impact.locations.map(l=>customerReviewLocation(context?.locations.find(x=>x.kind===l.kind&&x.id===l.id)??l,t)).join('；')}
  </p>)}
  <DetailDialog title={a.source.label} trigger={t('实际分析结果')}>
   <PagedList items={context?.analysis_facts?.filter(f=>f.source_id===a.source.id)??[]}>
    {rows=><dl>{rows.map(f=><div key={f.id}><dt>{f.path}</dt><dd>{f.value}</dd></div>)}</dl>}
   </PagedList>
   <ReadableDetails value={a.source.content} readerView/>
  </DetailDialog>
 </article>)}
 {science?.pending.map((p,i)=><p key={i} className="warning-panel">{p}</p>)}<button type="button" disabled={busy} onClick={()=>setRefresh(v=>v+1)}>{t('刷新科学任务与结果')}</button>
 </>}</section>
}
