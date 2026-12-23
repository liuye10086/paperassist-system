import {methodDescription,methodLabel,methodParameters} from './researchDisplay'
import DelayedStatus from '../../shared/components/DelayedStatus'
import {useListResult} from '../../shared/hooks/useListResult'
import {visibleMembers} from './visibleMembers'
import ReportFacts from './ReportFacts'
import PagedList from '../../shared/components/PagedList'
import {statisticsView,methodTitle} from './statisticsHandoff'
import {hasPendingReportNarrative,hasPendingResult,pendingNewReportScope,savedNewReportScope,useResultSelection} from './resultPending'
import {hasPdfPackageMembers} from '../../shared/pdfDelivery'
import type {WritingSource} from '../projects/projectNavigation'
import type {AnalysisNavigation} from '../projects/analysisViews'
import {bioReportLink,bioReportTaskLink} from '../bio-reader-reports/navigation'
import ReadableDetails from '../../shared/components/ReadableDetails'
import TaskCheckpointProgress from '../tasks/TaskCheckpointProgress'
import {RESEARCH_LOADING_MESSAGE} from './api'
import ResearchSourceChanges from './ResearchSourceChanges'
import useResearchCompletion from './useResearchCompletion'
import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {onApiSessionChanged} from '../../shared/api/client'
import type {ReportFinding} from './ResearchFindings'
import {useI18n} from '../../shared/i18n'
import {projectBase,useResearchRead} from './api'
import type {Report,ReportRequest,Figure,FindingRoot,Finding,Page} from './contracts'
import useResearchDraft from './useResearchDraft'
import useResearchOperation from './useResearchOperation'
import useDraftLeaveGuard,{type RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import {OperationStatus,Paging,Members,TaskStatus,Notices} from './ResearchShared'
import {CompleteReportButton,NarrativePreparation,ReportNarrativeView} from './ResearchReportNarrative'
import {useReportNarrative,type NarrativeBinding} from './useReportNarrative'
import {statisticsReportTaskHref} from '../reports/statisticsReaderExport'
type Draft=ReportRequest&{reader?:NarrativeBinding}
function methodDetails(description:string):unknown{
 const start=description.trimStart()[0]
 if(start!=='{'&&start!=='[')return description
 try{return JSON.parse(description)}catch{return description}
}
export default function ResearchReport({projectId,active,selectedId:incomingId,onSelect,onWriting,readerView=false,canCreate=!readerView,registerLeaveGuard,initialFinding,reportReturn}:{initialFinding?:ReportFinding;projectId:string;active:boolean;selectedId:string;onSelect:(id:string)=>void;onWriting?:(source:WritingSource)=>void;readerView?:boolean;canCreate?:boolean;registerLeaveGuard?:RegisterLeaveGuard;reportReturn?:AnalysisNavigation}){
 const selectedId=useResultSelection(projectId,'report',incomingId,active)
 const{t,locale}=useI18n(),base=projectBase(projectId),[page,setPage]=useState(1),[editingId,setEditingId]=useState(()=>!canCreate?'':selectedId?(hasPendingResult(projectId,'report',selectedId)?selectedId:''):pendingNewReportScope(projectId)??(initialFinding?`new:${initialFinding.id}`:savedNewReportScope(projectId)??'')),[editorBlocked,setEditorBlocked]=useState(false),[editorRoute,setEditorRoute]=useState(selectedId);const list=useResearchRead<Page<Report>>(`${base}/research-reports?page=${page}`,active,v=>v.items.some(r=>['queued','running'].includes(r.task.status))),detail=useResearchRead<Report>(selectedId?`${base}/research-reports/${selectedId}`:'',active&&!!selectedId,v=>['queued','running'].includes(v.task.status))
 if(editorRoute!==selectedId){setEditorRoute(selectedId);setEditingId(!canCreate?'':selectedId?(hasPendingResult(projectId,'report',selectedId)?selectedId:''):pendingNewReportScope(projectId)??'')}
 const entrySeen=useRef<ReportFinding|undefined>(undefined)
 useEffect(()=>{if(canCreate&&active&&!selectedId&&initialFinding&&entrySeen.current!==initialFinding&&!pendingNewReportScope(projectId)){entrySeen.current=initialFinding;setEditingId(`new:${initialFinding.id}`)}},[canCreate,active,selectedId,initialFinding,projectId])
 const [detailPanel,setDetailPanel]=useState('preview'),current=detail.data?.id===selectedId?detail.data:null
 const word=current?.task.status==='succeeded'?current.members.filter(member=>member.format==='docx'
  &&member.download_url===base+'/research-reports/'+encodeURIComponent(current.id)+'/members/'+encodeURIComponent(member.id)+'/download'):[]
 const nativeSource=current?.content.finding.content.sources?.find(source=>source.source_kind==='bio_report_context')
 const statisticsContext=current?.content.finding.content.sources?.some(source=>source.source_kind==='statistics_report_context')
 const taskType=current?.task.task_type
 const legacyStatistics=taskType==='word_report'||taskType==='collection_word_report'
 const native=legacyStatistics||!!nativeSource||statisticsContext
  ||current?.content.figures?.some(figure=>!!figure.native_source||!!figure.statistics_source)
 const legacyTaskLink=legacyStatistics&&current?.task.id
  ?statisticsReportTaskHref(projectId,current.task.id,current.task.status==='failed'?'actions':'result')
  :undefined
 const sourceLink=nativeSource?bioReportLink(projectId,nativeSource.source_id,reportReturn?.reportContextId===nativeSource.source_id?reportReturn:undefined):''
 const finding=current?.content.finding.content
 const statistics=finding&&statisticsView(projectId,finding.sources,finding.facts,locale)
 const notices=finding&&<><Notices title="来源缺口" items={finding.gaps}/>{!statistics&&<Notices title="解释限制" items={finding.limitations}/>}
  <Notices title="研究主张（需人工核实）" items={finding.claims.map(c=>`${t(({exploratory:'探索性假设',descriptive:'描述性结果',supported:'有依据支持',unresolved:'未解决'} as const)[c.strength])} · ${c.statement}`)}/></>
 const editing=!native&&canCreate&&!!selectedId&&editingId===selectedId&&!!current,creating=canCreate&&!selectedId&&editingId.startsWith('new'),listing=!selectedId&&!creating
 const displayed=useListResult(list,active&&listing,base)
 return <section hidden={!active} className="research-panel result-module">{(!current||editing)&&<header className="result-panel-heading"><h2>{t('分析报告与成果包')}</h2><div>{listing?<><button type="button" onClick={()=>{list.refresh();detail.refresh()}}>{t('刷新报告版本')}</button>{canCreate&&<button type="button" className="button-primary" onClick={()=>setEditingId(savedNewReportScope(projectId)??'new')}>{t('新建研究报告')}</button>}</>:<button type="button" disabled={editorBlocked} onClick={()=>{onSelect('');setEditingId('')}}>{t('返回报告版本列表')}</button>}</div></header>}
 {listing&&<div className="result-module-body">{list.error&&<p role="alert">{t(list.error)}</p>}{list.loading&&!displayed&&<DelayedStatus>{t(RESEARCH_LOADING_MESSAGE)}</DelayedStatus>}{displayed&&!displayed.items.length&&<p className="summary-empty">{t('暂无研究报告，可从已保存的研究发现创建。')}</p>}<ul className="research-version-list" aria-busy={list.loading} inert={displayed!==list.data}>{displayed?.items.map(r=><li key={r.id}><button type="button" onClick={()=>{onSelect(r.id);setEditingId('');setDetailPanel('preview')}}>{r.content.title}{readerView&&r.task.updated_at&&' · '+new Date(r.task.updated_at).toLocaleString(locale)} · {t(({queued:'待执行',running:'运行中',succeeded:'已完成',failed:'执行失败'} as Record<string,string>)[r.task.status]??r.task.status)}</button></li>)}</ul>{displayed&&<Paging page={displayed.page} total={displayed.total} size={20} onPage={setPage}/>}</div>}
 {selectedId&&detail.loading&&!current&&<DelayedStatus>{t(RESEARCH_LOADING_MESSAGE)}</DelayedStatus>}{selectedId&&detail.error&&<p role="alert">{t(detail.error)} <button type="button" onClick={detail.refresh}>{t('重新读取')}</button></p>}
 {current&&!editing&&<article className="research-result-detail result-detail-workspace"><header className="result-detail-header"><div className="result-detail-title"><h3>{current.content.title}</h3><TaskStatus projectId={projectId} task={current.task} href={legacyTaskLink??(sourceLink?bioReportTaskLink(projectId,current.task.id,sourceLink):undefined)}/></div><div className="result-detail-actions"><button type="button" onClick={()=>{onSelect('');setEditingId('')}}>{t('返回报告版本列表')}</button>{onWriting&&current.task.status==='succeeded'&&<button type="button" onClick={()=>onWriting({kind:'research_report_version',id:current.id})}>{t('用于写作')}</button>}{sourceLink&&<a href={sourceLink}>{t(canCreate?'以此报告另存新版本':'返回报告选材')}</a>}{canCreate&&!native&&<button type="button" onClick={()=>setEditingId(selectedId)}>{t('以此报告另存新版本')}</button>}</div></header>
 <nav className="result-view-tabs" aria-label={t('研究报告详情视图')}>{[['preview','内容预览'],['downloads','下载文件'],['sources','来源与方法'],['activity','处理记录']].map(([key,label])=><button type="button" key={key} aria-pressed={detailPanel===key} onClick={()=>setDetailPanel(key)}>{t(label)}</button>)}</nav>
 <div className="result-module-body" hidden={detailPanel!=='preview'}>
 {detailPanel==='preview'&&word.length>0&&<Members items={word} report={{project:projectId,id:current.id}} title={readerView?current.content.title||t('分析报告'):undefined} showDetails={false}/>}
 {current.content.reader_report&&<ReportNarrativeView result={current.content.reader_report} draft={false}/>} {!native&&<><section><h5>{t('结果')}</h5><ReportFacts facts={current.content.finding.content.facts} statistics={statistics} sourceLimitations={statistics?finding?.limitations:undefined}/><h5>{t('材料与方法')}</h5><PagedList items={current.content.finding.content.methods} pageSize={6}>{rows=>rows.map(m=><p key={m.id}>{methodLabel(methodTitle(m,statistics),t)} · {methodDescription(m,locale,t)}</p>)}</PagedList></section>{notices}</>}</div>
 <div className="result-module-body" hidden={detailPanel!=='downloads'}><h4>{t('报告成员')}</h4>{!current.members.length&&<p>{t('任务成功后显示真实成员与下载。')}</p>}<Members items={current.members} report={{project:projectId,id:current.id}} title={readerView?current.content.title||t("分析报告"):undefined} showDetails={false} containsPdf={!!current.content.included_pdf||hasPdfPackageMembers((current.manifest?.package_manifest as {members?:unknown}|undefined)?.members)}/></div>
 {detailPanel==='sources'&&<div className="result-module-body">
  <ResearchSourceChanges readerView={readerView} key={current.id} projectId={projectId} sources={[{source_kind:'research_report_version',source_id:current.id,locator:{kind:'object'}}]}/>
  {native&&notices}
  <h4>{t('原始结果表与行数')}</h4>
  <PagedList items={current.content.tables} pageSize={12}>{(rows,start)=><ul>{rows.map((v,i)=><li key={start+i}>
   {t('结果表 {number}',{number:start+i+1})} · {String(v.expected_rows??'—')} {t('行')}
  </li>)}</ul>}</PagedList>
  <PagedList items={current.content.finding.content.methods} pageSize={3}>{rows=>rows.map(m=><section className="research-detail-block" key={m.id}>
   <h4>{t(readerView?'分析方法与设置':'完整方法参数与追溯信息')}</h4><p>{methodLabel(methodTitle(m,statistics),t)}</p>
   {native&&<ReadableDetails value={methodDetails(methodDescription(m,locale,t))} readerView/>}
   <ReadableDetails value={methodParameters(m.parameters,locale)} readerView/>
  </section>)}</PagedList>
  <h4>{t('结果')}</h4>
  <ReportFacts facts={current.content.finding.content.facts} statistics={statistics} sourceLimitations={statistics?finding?.limitations:undefined} showLocations/>
  <PagedList items={visibleMembers(current.members,!!current.content.included_pdf||hasPdfPackageMembers((current.manifest?.package_manifest as {members?:unknown}|undefined)?.members)).filter(m=>m.properties||m.properties_json)} pageSize={4}>
   {rows=>rows.map(m=><section key={m.id} className="research-detail-block">
    <h4>{t('文件信息')} · {m.format.toUpperCase()}</h4>
    <ReadableDetails value={m.properties??m.properties_json} readerView/>
   </section>)}
  </PagedList>
 </div>}
 <div className="result-module-body result-processing-records" hidden={detailPanel!=='activity'}>{legacyStatistics?<a href={statisticsReportTaskHref(projectId,current.task.id,'events')}>{t('查看任务事件')}</a>:<TaskCheckpointProgress projectId={projectId} taskId={current.task.id} taskType="research_report" active={active&&detailPanel==='activity'}/>}</div></article>}
 {(creating||editing&&current)&&<ReportEditor onBlockedChange={setEditorBlocked} scope={editing?current!.id:editingId} initialFinding={!editing&&editingId===`new:${initialFinding?.id}`?initialFinding:undefined} key={editing?current!.id:editingId} existing={editing?current:null} projectId={projectId} active={active} onSaved={id=>{list.refresh();onSelect(id);setEditingId('');setDetailPanel('preview')}} registerLeaveGuard={registerLeaveGuard}/>}</section>
}

function ReportEditor({projectId,active,existing,onSaved,registerLeaveGuard,onBlockedChange,initialFinding,scope}:{scope:string;initialFinding?:ReportFinding;projectId:string;active:boolean;existing:Report|null;onSaved:(id:string)=>void;registerLeaveGuard?:RegisterLeaveGuard;onBlockedChange:(blocked:boolean)=>void}){
 const{t}=useI18n(),base=projectBase(projectId),[page,setPage]=useState(1),roots=useResearchRead<{items:FindingRoot[]}>(`${base}/research-findings`,active),figures=useResearchRead<Page<Figure>>(`${base}/research-figures?page=${page}&page_size=20`,active)
 const figureChoices=useListResult(figures,active,base+'/'+scope)
 const initial={title:existing?.content.title??initialFinding?.title??'',finding_version_id:existing?.content.finding.id??initialFinding?.id??'',figure_version_ids:existing?.content.figures.filter(f=>!f.native_source).map(f=>f.id)??[],language:existing?.content.language??initialFinding?.language??'zh-CN',root_id:existing?.root_id??null,expected_revision:existing?.revision??0} satisfies ReportRequest
 const [draft,setDraft]=useResearchDraft<Draft>(projectId,`report:${scope}`,()=>initial),operation=useResearchOperation<Report>(projectId,'report',scope)
 const root=roots.data?.items.find(r=>r.current_version_id===draft.finding_version_id),findingSet=existing?.content.finding.id===draft.finding_version_id?existing.content.finding.set_id:initialFinding?.id===draft.finding_version_id?initialFinding.setId:root?.id,finding=useResearchRead<Finding>(findingSet?`${base}/research-findings/${findingSet}/versions/${draft.finding_version_id}`:'',active&&!!findingSet)
 const projection:ReportRequest={title:draft.title.trim()||root?.title||initialFinding?.title||existing?.content.title||(draft.language==='en'?'Research report':'研究报告'),finding_version_id:draft.finding_version_id,figure_version_ids:draft.figure_version_ids,language:draft.language,root_id:draft.root_id,expected_revision:draft.expected_revision}
 const preparation=useReportNarrative(projectId,scope,active,projection,draft.reader,update=>setDraft(old=>({...old,title:old.title.trim()?old.title:projection.title,reader:update(old.reader)})))
 const locked=operation.busy||operation.unknown||preparation.blocking
 useEffect(()=>{onBlockedChange(locked||hasPendingResult(projectId,'report',scope));return()=>onBlockedChange(false)},[locked,onBlockedChange,projectId,scope])
 function saved(id:string){setDraft(old=>({...old,reader:undefined}));onSaved(id)}
 useResearchCompletion(operation.value?.id??operation.found?.id,saved)
 useDraftLeaveGuard(registerLeaveGuard,JSON.stringify(draft)!==JSON.stringify(initial),locked)
 const sending=useRef(false),live=useRef(true),context=useRef({active,generation:0})
 useLayoutEffect(()=>{context.current={active,generation:context.current.generation+1}},[active])
 useEffect(()=>{live.current=true;return()=>{live.current=false}},[])
 useEffect(()=>onApiSessionChanged(()=>{live.current=false}),[])
 async function generate(){
  if(sending.current||!live.current||!context.current.active||locked||!operation.valid||!preparation.ready||hasPendingResult(projectId,'report',scope))return
  sending.current=true
  const generation=context.current.generation
  // Persist this exact source draft before the request can become unknown.
  setDraft(d=>({...d}))
  try{const report=await operation.submit(existing?`${base}/research-reports/${existing.root_id}/versions`:`${base}/research-reports`,{...projection,reader_narrative_id:preparation.ready.id},{silent:true});if(report&&live.current&&context.current.active&&generation===context.current.generation)saved(report.id)}finally{sending.current=false}
 }
 const [start,setStart]=useState(false)
 function selectStep(next:number,complete=false){setStart(complete);setStep(next)}
 const [step,setStep]=useState(()=>draft.reader?.id||hasPendingReportNarrative(projectId,scope)?1:0)
 const change=(p:Partial<ReportRequest>)=>{preparation.cancelPreview();setDraft(d=>({...d,...p,reader:undefined}))};function move(i:number,n:number){const ids=[...draft.figure_version_ids];[ids[i],ids[i+n]]=[ids[i+n],ids[i]];change({figure_version_ids:ids})}
 return <div className="project-form research-result-editor result-editor-workspace"><nav className="result-view-tabs" aria-label={t('研究报告制作顺序')}>{['选择内容','材料与生成'].map((label,index)=><button type="button" key={label} aria-current={step===index?'step':undefined} disabled={locked||index>0&&!draft.finding_version_id} onClick={()=>selectStep(index)}>{index+1}. {t(label)}</button>)}</nav><div className="result-editor-body"><fieldset disabled={locked||!operation.valid}><div hidden={step!==0}>
 {(roots.loading&&!roots.data||figures.loading&&!figureChoices)&&<DelayedStatus>{t(RESEARCH_LOADING_MESSAGE)}</DelayedStatus>}
 <div className="result-basic-fields"><label>{t('已保存研究发现')}<select value={draft.finding_version_id} onChange={e=>change({finding_version_id:e.target.value})}><option value="">{t('请选择已保存研究发现')}</option>{draft.finding_version_id&&!roots.data?.items.some(r=>r.current_version_id===draft.finding_version_id)&&<option value={draft.finding_version_id}>{existing?.content.finding.content.title??initialFinding?.title??t('固定发现记录')}</option>}{roots.data?.items.map(r=><option key={r.id} value={r.current_version_id}>{r.title} · {t('已保存')}</option>)}</select></label></div>{roots.error&&<p role="alert">{t(roots.error)}</p>}{roots.data&&!roots.data.items.length&&!draft.finding_version_id&&<p className="muted">{t('先保存研究发现，再生成报告。')} <a href={`#project=${encodeURIComponent(projectId)}&section=analysis&view=research-findings`}>{t('前往研究发现与核对')}</a></p>}{finding.data&&<p>{finding.data.content.facts.length} {t('事实')} · {finding.data.content.gaps.length} {t('来源缺口')}</p>}{(figureChoices?.items.some(f=>f.task.status==='succeeded')||draft.figure_version_ids.length>0)&&<h4>{t('选择已保存研究图')}</h4>}{figures.error&&<p role="alert">{t(figures.error)}</p>}{figureChoices?.items.filter(f=>f.task.status==='succeeded').map(f=><label key={f.id}><input type="checkbox" disabled={figureChoices!==figures.data} checked={draft.figure_version_ids.includes(f.id)} onChange={e=>change({figure_version_ids:e.target.checked?[...draft.figure_version_ids,f.id]:draft.figure_version_ids.filter(id=>id!==f.id)})}/>{f.config.title} · {t('已保存')}</label>)}{figureChoices&&<Paging page={figureChoices.page} total={figureChoices.total} size={20} onPage={setPage}/>}<ol>{draft.figure_version_ids.map((id,i)=><li key={id}>{figureChoices?.items.find(f=>f.id===id)?.config.title||t('未命名图件 {number}',{number:i+1})}<button type="button" disabled={!i} onClick={()=>move(i,-1)}>{t('上移')}</button><button type="button" disabled={i===draft.figure_version_ids.length-1} onClick={()=>move(i,1)}>{t('下移')}</button><button type="button" onClick={()=>change({figure_version_ids:draft.figure_version_ids.filter(v=>v!==id)})}>{t('移除')}</button></li>)}</ol></div><div><label>{t('报告标题')}<input maxLength={200} value={draft.title} onChange={e=>change({title:e.target.value})}/></label><p className="muted">{t('标题留空时自动命名，可按需修改。')}</p><label>{t('报告语言')}<select value={draft.language} onChange={e=>change({language:e.target.value as Draft['language']})}><option value="zh-CN">{t('简体中文')}</option><option value="en">English</option></select></label>
 {'include_pdf_id'in draft&&<p className="warning-panel">{t('旧草稿中的 PDF 选项不再支持；本次仅移除此选项，其余报告内容保留。')}</p>}</div></fieldset>
 {step===1&&<><fieldset disabled={operation.busy||operation.unknown||!operation.valid}><NarrativePreparation projectId={projectId} enabled={active&&!!draft.finding_version_id&&operation.valid&&!operation.unknown&&!operation.busy}
  preparation={preparation} complete={{start,exportLocal:generate,onSaved:saved}}/></fieldset><button type="button" className="button-primary" disabled={locked||!operation.valid||!preparation.ready} onClick={()=>void generate()}>{t('生成固定报告与成果包')}</button></>}
 <OperationStatus operation={operation}/></div><footer className="result-editor-footer">{step>0?<button type="button" disabled={locked} onClick={()=>selectStep(0)}>{t('上一步')}</button>:<>
  <CompleteReportButton disabled={!draft.finding_version_id||locked||!operation.valid||!active||roots.loading} onClick={()=>selectStep(1,true)}/>
  <button type="button" disabled={!draft.finding_version_id||locked} onClick={()=>selectStep(1)}>{t('查看报告材料与费用')}</button>
 </>}</footer></div>
}
