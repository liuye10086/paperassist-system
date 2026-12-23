import {methodDescription,methodLabel,methodParameters} from './researchDisplay'
import DelayedStatus from '../../shared/components/DelayedStatus'
import './researchLayout.css'
import ModuleViews,{ModuleView} from '../../shared/components/ModuleViews'
import type {WritingSource} from '../projects/projectNavigation'
import ReadableDetails from '../../shared/components/ReadableDetails'
import {RESEARCH_LOADING_MESSAGE} from './api'
import ResearchSourceChanges from './ResearchSourceChanges'
import useResearchCompletion from './useResearchCompletion'
import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {takeResearchSource,type ResearchHandoff} from '../bio-insights/researchHandoff'
import {savedContent} from '../../shared/savedContent'
import {onApiSessionChanged} from '../../shared/api/client'
import {useI18n} from '../../shared/i18n'
import {projectBase,useResearchRead} from './api'
import useResearchOperation from './useResearchOperation'
import useResearchDraft from './useResearchDraft'
import useEmbeddedDraftGuard from './useEmbeddedDraftGuard'
import useDraftLeaveGuard,{type RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import {selectionOnly,findingDiff} from './state'
import {isStatisticsHandoff,statisticsLanguage,statisticsPreview,statisticsView,methodTitle} from './statisticsHandoff'
import ReportFacts from './ReportFacts'
import {factLocationLabel} from './factLabels'
import PagedList from '../../shared/components/PagedList'
import type {Finding,FindingRoot,FindingContent,Source,Catalog,Claim,Conflict,Review} from './contracts'
import ResearchSources from './ResearchSources'
import {OperationStatus,Notices} from './ResearchShared'
export type ReportFinding={id:string;setId:string;title:string;language?:'zh-CN'|'en'}
type Draft={title:string;sources:Source[];selected_fact_ids:string[];claims:Claim[];conflicts:Conflict[];reviews:Review[];notes:string;savedFinding?:Finding;selectionInitialized?:boolean;statisticsSha?:string}
type FindingProps={projectId:string;active:boolean;readerView?:boolean;initialProcessedId?:string;initialFindingSetId?:string;initialFindingVersionId?:string;onWriting?:(source:WritingSource)=>void;onReport?:(source:ReportFinding)=>void;registerLeaveGuard?:RegisterLeaveGuard}
export default function ResearchFindings(props:FindingProps){
 return <FindingScope key={props.projectId} {...props}/>
}
function FindingScope({projectId,active,readerView=false,initialProcessedId,initialFindingSetId,initialFindingVersionId,onWriting,onReport,registerLeaveGuard}:FindingProps){
 const {t}=useI18n(),base=projectBase(projectId),roots=useResearchRead<{items:FindingRoot[]}>(`${base}/research-findings`,active)
 const editor=useEmbeddedDraftGuard(registerLeaveGuard)
 const route=JSON.stringify([initialProcessedId,initialFindingSetId,initialFindingVersionId])
 const requested=initialFindingSetId&&initialFindingVersionId?{set:initialFindingSetId,version:initialFindingVersionId}:null
 const [entry,setEntry]=useState(route),[chosen,setChosen]=useState(requested)
 const [incoming,setIncoming]=useState<ResearchHandoff|null>(null)
 if(active&&route!==entry){
  setEntry(route);setChosen(requested);setIncoming(null)
 }
 useEffect(()=>{if(active){const next=takeResearchSource(projectId);if(next)queueMicrotask(()=>{setIncoming(next);setChosen(null)})}},[active,projectId])
 const detail=useResearchRead<Finding>(chosen?`${base}/research-findings/${encodeURIComponent(chosen.set)}/versions/${encodeURIComponent(chosen.version)}`:'',active&&!!chosen)
 const creating=!chosen
 const existing=detail.data?.set_id===chosen?.set&&detail.data?.id===chosen?.version?detail.data:null
 return <section className="research-panel" hidden={!active}><header><h2>{t('研究发现与人工核对')}</h2><button type="button" onClick={()=>{if(editor.canReplace()){setChosen(null);setIncoming(null)}}}>{t('新建研究发现')}</button><button type="button" onClick={()=>{roots.refresh();detail.refresh()}}>{t('刷新并比较当前记录')}</button></header>{roots.error&&<p role="alert">{t(roots.error)}</p>}{roots.loading&&!roots.data&&<DelayedStatus>{t(RESEARCH_LOADING_MESSAGE)}</DelayedStatus>}<ul className="research-record-list">{roots.data?.items.map(r=><li key={r.id}><button type="button" onClick={()=>{if(editor.canReplace())setChosen({set:r.id,version:r.current_version_id})}}>{r.title} · {t('已保存')}</button></li>)}</ul>{detail.loading&&!detail.data&&<DelayedStatus>{t(RESEARCH_LOADING_MESSAGE)}</DelayedStatus>}{detail.error&&<p role="alert">{t(detail.error)}</p>}{detail.data&&!existing&&<p role="alert">{t('研究成果读取失败，请刷新。')}</p>}{(creating||existing)&&<FindingEditor readerView={readerView} key={creating?`new:${incoming?.id??initialProcessedId??''}`:existing!.id} projectId={projectId} active={active} initialProcessedId={initialProcessedId} incoming={incoming} existing={existing} onWriting={onWriting} onReport={onReport} registerLeaveGuard={editor.register} onSaved={v=>{roots.refresh();setChosen({set:v.set_id,version:v.id})}}/>}</section>
}
function FindingEditor({projectId,active,readerView=false,initialProcessedId,incoming,existing,onSaved,onWriting,onReport,registerLeaveGuard}:{projectId:string;active:boolean;readerView?:boolean;initialProcessedId?:string;incoming:ResearchHandoff|null;existing:Finding|null;onSaved:(v:Finding)=>void;onWriting?:(source:WritingSource)=>void;onReport?:(source:ReportFinding)=>void;registerLeaveGuard?:RegisterLeaveGuard}){
 const{t,locale}=useI18n(),base=projectBase(projectId);const[draft,setDraft]=useResearchDraft<Draft>(projectId,`finding:${existing?.id??`new:${incoming?.id??initialProcessedId??''}`}`,()=>({title:existing?.content.title??'',sources:existing?.content.sources.map(selectionOnly)??(incoming?[incoming.source]:initialProcessedId?[{source_kind:'bio_processed_dataset_version',source_id:initialProcessedId,locator:{kind:'object'}}]:[]),selected_fact_ids:existing?.content.facts.map(f=>f.id)??[],claims:existing?.content.claims??[],conflicts:existing?.content.conflicts??[],reviews:[],notes:existing?.content.notes??'',selectionInitialized:!!existing}));const[catalogs,setCatalogs]=useState<Catalog[]>([]),[priorVersion,setPriorVersion]=useState(''),[reviewTarget,setReviewTarget]=useState(''),[reviewBasis,setReviewBasis]=useState(''),[reviewDecision,setReviewDecision]=useState<Review['decision']>('checked')
 const operation=useResearchOperation<Finding>(projectId,'finding',existing?.id??`new:${incoming?.id??initialProcessedId??''}`,{retainFound:true}),old=useResearchRead<Finding>(existing&&priorVersion?`${base}/research-findings/${existing.set_id}/versions/${encodeURIComponent(priorVersion)}`:'',active&&!!priorVersion)
 const recovered=useResearchRead<Finding>(operation.found?.set_id?`${base}/research-findings/${operation.found.set_id}/versions/${operation.found.id}`:'',active&&!!operation.found)
 function rememberSaved(saved:Finding){setDraft(d=>({...d,title:saved.content.title,sources:saved.content.sources.map(selectionOnly),selected_fact_ids:saved.content.facts.map(f=>f.id),claims:saved.content.claims,conflicts:saved.content.conflicts,notes:saved.content.notes,savedFinding:saved,reviews:[]}))}
 useResearchCompletion(operation.value,v=>{rememberSaved(v);onSaved(v)});useResearchCompletion(recovered.data,v=>{if(v.id!==operation.found?.id||v.set_id!==operation.found?.set_id)return;rememberSaved(v);operation.acceptFound(v.id);onSaved(v)})
 const savedFinding=draft.savedFinding??existing
 const direct=!savedFinding&&isStatisticsHandoff(incoming?.source,draft.sources)
 const selected=direct&&draft.statisticsSha?[{...draft.sources[0],sha256:draft.statisticsSha}]:draft.sources
 const projection={title:draft.title,sources:selected.map(selectionOnly),selected_fact_ids:draft.selected_fact_ids,claims:draft.claims,conflicts:draft.conflicts,reviews:draft.reviews,notes:draft.notes},sameSaved=!!savedFinding&&savedContent(projection)===savedContent({title:savedFinding.content.title,sources:savedFinding.content.sources.map(selectionOnly),selected_fact_ids:savedFinding.content.facts.map(f=>f.id),claims:savedFinding.content.claims,conflicts:savedFinding.content.conflicts,reviews:[],notes:savedFinding.content.notes})
 const historical=old.data,action=useRef(false),live=useRef(true),context=useRef({active,generation:0}),[handoffBusy,setHandoffBusy]=useState(false)
 useLayoutEffect(()=>{context.current={active,generation:context.current.generation+1}},[active])
 useEffect(()=>{live.current=true;return()=>{live.current=false}},[])
 useEffect(()=>onApiSessionChanged(()=>{live.current=false}),[])
 const dirty=!!reviewBasis.trim()||(!sameSaved&&!!(savedFinding||draft.title||draft.notes||draft.sources.length||draft.claims.length||draft.conflicts.length||draft.reviews.length))
 useDraftLeaveGuard(registerLeaveGuard,dirty,handoffBusy||operation.busy||operation.unknown||!!operation.found,!reviewBasis.trim())
 const facts=catalogs.length?catalogs.flatMap(c=>c.facts):draft.selectionInitialized===false?[]:savedFinding?.content.facts??[],locked=handoffBusy||operation.busy||operation.unknown||!!operation.found||!operation.valid
 const [showSource,setShowSource]=useState(false)
 const data=catalogs.length?catalogs[0]:savedFinding?.content
 const statistics=statisticsView(projectId,catalogs.length?catalogs.map(c=>c.source):savedFinding?.content.sources??[],facts,locale)
 const change=(patch:Partial<Draft>)=>setDraft(d=>({...d,...patch}))
 const editedTitle=useRef(false)
 function readCatalogs(value:Catalog[]){
  const suggestion=direct?statisticsPreview(projectId,selected[0],value,locale):undefined
  if(direct&&!suggestion)return false
  setCatalogs(value)
  setDraft(old=>{
   if(old.selectionInitialized??!!existing)return old
   return {...old,selected_fact_ids:value.flatMap(c=>c.facts.map(f=>f.id)),selectionInitialized:true,
    ...(suggestion?{statisticsSha:suggestion.sha256,title:editedTitle.current||old.title?old.title:suggestion.title}:{})}
  })
 }
 function toggleFact(id:string,checked:boolean){
  const ids=draft.selected_fact_ids
  change({selected_fact_ids:checked?[...ids,id]:ids.filter(value=>value!==id),selectionInitialized:true})
 }
 function claimChange(id:string,patch:Partial<Claim>){change({claims:draft.claims.map(c=>c.id===id?{...c,...patch}:c)})}
 const selectedIds=new Set(draft.selected_fact_ids)
 const selectedFacts=facts.filter(f=>selectedIds.has(f.id))
 const factById=new Map(facts.map(f=>[f.id,f]))
 const reviewTargets=[...draft.selected_fact_ids,...draft.claims.map(c=>c.id),...draft.conflicts.map(c=>c.id)]
 const targetLabel=(id:string)=>factById.get(id)?.display_value??draft.claims.find(c=>c.id===id)?.statement??draft.conflicts.find(c=>c.id===id)?.note??t('已记录核对对象')
 const invalid=draft.conflicts.some(c=>c.decision!=='unresolved'&&!c.basis.trim())||draft.claims.some(c=>c.review_decision==='adopt'&&draft.conflicts.some(x=>x.decision==='unresolved'&&(c.conflicts.includes(x.id)||x.fact_ids.some(f=>c.fact_ids.includes(f)))))
 const canSave=sameSaved||!!draft.title.trim()&&!!draft.sources.length&&!!draft.selected_fact_ids.length&&!invalid
 async function ensureSaved():Promise<Finding|undefined>{
  if(!live.current||!context.current.active||locked||operation.unresolved()||!canSave)return
  if(sameSaved&&savedFinding)return savedFinding
  const saved=await operation.submit(savedFinding?`${base}/research-findings/${savedFinding.set_id}/versions`:`${base}/research-findings`,{...projection,set_id:savedFinding?.set_id??null,expected_revision:savedFinding?.revision??0},{silent:true})
  if(saved&&live.current)rememberSaved(saved)
  return saved
 }
 async function proceed(next:'save'|'writing'|'report'){
  if(action.current||!live.current||!context.current.active||locked||operation.unresolved())return
  action.current=true;setHandoffBusy(true)
  const generation=context.current.generation
  try{const saved=sameSaved&&savedFinding?savedFinding:await ensureSaved();if(!saved||!live.current||!context.current.active||generation!==context.current.generation)return
   if(next==='writing')onWriting?.({kind:'research_finding_version',id:saved.id,setId:saved.set_id})
   else if(next==='report'){
    const language=statisticsLanguage(saved.content.sources)
    onReport?.({id:saved.id,setId:saved.set_id,title:saved.content.title,...(language?{language}:{})})
   }
   else onSaved(saved)
  }finally{action.current=false;if(live.current)setHandoffBusy(false)}
 }
 const currentContent={facts,claims:draft.claims} as unknown as FindingContent
 return <div className="project-form"><fieldset disabled={locked}><legend>{t(existing?'另存研究发现新版本':'研究发现草稿')}</legend><label>{t('发现集合标题')}<input maxLength={200} value={draft.title} onChange={e=>{editedTitle.current=true;change({title:e.target.value})}}/></label></fieldset><ModuleViews label={t('研究发现与人工核对')}><ModuleView id="facts" title={t('来源与事实')}><fieldset disabled={locked}>
 {statistics&&<><h3>{statistics.title}</h3>
  <button type="button" aria-expanded={showSource} onClick={()=>setShowSource(value=>!value)}>{t(showSource?'收起来源与方法':'查看来源与方法')}</button>
  <Notices title="来源缺口" items={data?.gaps}/><Notices title="来源警告" items={data?.warnings}/>
 </>}
 <div hidden={!!statistics&&!showSource}>
 <ResearchSources statistics={statistics} readerView={readerView} projectId={projectId} active={active} value={draft.sources}
  autoPreview={direct&&!locked&&!draft.selectionInitialized}
  onChange={sources=>{change({sources,selected_fact_ids:[],selectionInitialized:false,statisticsSha:undefined});setCatalogs([])}}
  onCatalogs={readCatalogs}/>
 {statistics&&showSource&&!catalogs.length&&data?.methods.map(method=><section key={method.id}>
  <h4>{methodLabel(methodTitle(method,statistics),t)}</h4><p>{methodDescription(method,locale,t)}</p>
  <ReadableDetails value={methodParameters(method.parameters,locale)} readerView={readerView}/>
 </section>)}
 </div>
 <h3>{t('选定事实')}</h3>{!facts.length&&<p>{t('选择可引用的事实；来源数值不能在此修改。')}</p>}<div className="field-table-scroll">
 <p>{t('已选 {count} / {total} 项事实',{count:draft.selected_fact_ids.length,total:facts.length})}</p>
  <ReportFacts facts={facts} statistics={statistics} sourceLimitations={data?.limitations} selection={{ids:draft.selected_fact_ids,toggle:toggleFact}} showLocations={!statistics||showSource}/>
 </div>
</fieldset></ModuleView><ModuleView id="claims" title={t('研究主张与冲突')}><fieldset disabled={locked}> <h3>{t('研究主张')}</h3>{draft.claims.map(c=><fieldset key={c.id}><legend>{t('核对记录')} {draft.claims.some(item=>item.id===c.id)?draft.claims.findIndex(item=>item.id===c.id)+1:draft.conflicts.findIndex(item=>item.id===c.id)+1}</legend><label>{t('主张文字')}<textarea value={c.statement} onChange={e=>claimChange(c.id,{statement:e.target.value})}/></label><label>{t('主张来源')}<select value={c.origin} onChange={e=>claimChange(c.id,{origin:e.target.value as Claim['origin']})}>{(['user_text','system_candidate','public_reanalysis','external_result','literature'] as const).map(o=><option key={o} value={o}>{t(({user_text:'用户主张',system_candidate:'系统候选',public_reanalysis:'公开资料再分析',external_result:'外部结果',literature:'文献'} as const)[o])}</option>)}</select></label><label>{t('结论强度')}<select value={c.strength} onChange={e=>claimChange(c.id,{strength:e.target.value as Claim['strength']})}>{(['exploratory','descriptive','supported','unresolved'] as const).map((s,i)=><option value={s} key={s}>{t(['探索性假设','描述性结果','有依据支持','未解决'][i])}</option>)}</select></label><label>{t('核对决定')}<select value={c.review_decision} onChange={e=>claimChange(c.id,{review_decision:e.target.value as Claim['review_decision']})}>{(['pending','adopt','exclude','needs_evidence'] as const).map((v,i)=><option key={v} value={v}>{t(['待核对','采用','排除','需补证据'][i])}</option>)}</select></label><div><PagedList items={selectedFacts}>{(rows,start)=>rows.map((f,index)=><label key={f.id}><input type="checkbox" checked={c.fact_ids.includes(f.id)} onChange={e=>claimChange(c.id,{fact_ids:e.target.checked?[...c.fact_ids,f.id]:c.fact_ids.filter(id=>id!==f.id)})}/>{factLocationLabel(f.locator,start+index,t)} · {f.display_value} {f.unit}</label>)}</PagedList></div><label>{t('主张限制（每行一项）')}<textarea value={c.limitations.join('\n')} onChange={e=>claimChange(c.id,{limitations:e.target.value.split('\n').filter(Boolean)})}/></label><button type="button" onClick={()=>change({claims:draft.claims.filter(v=>v.id!==c.id)})}>{t('移除主张')}</button></fieldset>)}<button type="button" onClick={()=>change({claims:[...draft.claims,{id:crypto.randomUUID(),statement:'',origin:'user_text',strength:'exploratory',fact_ids:[],figure_refs:[],conflicts:[],limitations:[],review_decision:'pending'}]})}>{t('添加研究主张')}</button>
 <h3>{t('事实冲突')}</h3>{draft.conflicts.map(c=><fieldset key={c.id}><legend>{t('核对记录')} {draft.claims.some(item=>item.id===c.id)?draft.claims.findIndex(item=>item.id===c.id)+1:draft.conflicts.findIndex(item=>item.id===c.id)+1}</legend><PagedList items={selectedFacts}>{(rows,start)=>rows.map((f,index)=><label key={f.id}><input type="checkbox" checked={c.fact_ids.includes(f.id)} onChange={e=>change({conflicts:draft.conflicts.map(v=>v.id===c.id?{...v,fact_ids:e.target.checked?[...v.fact_ids,f.id]:v.fact_ids.filter(id=>id!==f.id)}:v)})}/>{factLocationLabel(f.locator,start+index,t)} · {f.display_value} {f.unit}</label>)}</PagedList><label>{t('冲突说明')}<textarea value={c.note} onChange={e=>change({conflicts:draft.conflicts.map(v=>v.id===c.id?{...v,note:e.target.value}:v)})}/></label><label>{t('冲突处理')}<select value={c.decision} onChange={e=>change({conflicts:draft.conflicts.map(v=>v.id===c.id?{...v,decision:e.target.value as Conflict['decision']}:v)})}>{(['unresolved','use_first','use_second','exclude','explained'] as const).map((v,i)=><option key={v} value={v}>{t(['未解决','采用第一项','采用第二项','排除','已解释'][i])}</option>)}</select></label><label>{t('处理依据')}<textarea value={c.basis} onChange={e=>change({conflicts:draft.conflicts.map(v=>v.id===c.id?{...v,basis:e.target.value}:v)})}/></label><button type="button" onClick={()=>change({conflicts:draft.conflicts.filter(v=>v.id!==c.id)})}>{t('移除冲突记录')}</button></fieldset>)}<button type="button" onClick={()=>change({conflicts:[...draft.conflicts,{id:crypto.randomUUID(),fact_ids:[],note:'',decision:'unresolved',basis:''}]})}>{t('添加冲突记录')}</button>
</fieldset></ModuleView><ModuleView id="review" title={t('人工核对意见')}><fieldset disabled={locked}> <h3>{t('人工核对意见')}</h3>{savedFinding?.content.reviews.map((r,i)=><p key={i}>{targetLabel(r.target_id)} · {t(({checked:'已核对',adopt:'采用',exclude:'排除',needs_evidence:'需补证据'} as const)[r.decision])} · {r.basis} · {!readerView&&r.reviewed_by&&<><ReadableDetails value={r.reviewed_by}/> · </>}{r.reviewed_at}</p>)}<PagedList items={reviewTargets} pageSize={50}>{(ids,start)=><label>{t('核对对象')}
  <select value={reviewTarget} onChange={e=>setReviewTarget(e.target.value)}>
   <option value="">{t('请选择核对对象')}</option>
   {reviewTarget&&!ids.includes(reviewTarget)&&reviewTargets.includes(reviewTarget)&&<option value={reviewTarget}>{targetLabel(reviewTarget)}</option>}
   {ids.map((id,index)=>{
    const fact=factById.get(id)
    return <option key={id} value={id}>{fact?factLocationLabel(fact.locator,start+index,t)+' · ':''}{targetLabel(id)}</option>
   })}
  </select>
 </label>}</PagedList><label>{t('核对意见决定')}<select value={reviewDecision} onChange={e=>setReviewDecision(e.target.value as Review['decision'])}>{(['checked','adopt','exclude','needs_evidence'] as const).map(v=><option key={v} value={v}>{t(({checked:'已核对',adopt:'采用',exclude:'排除',needs_evidence:'需补证据'} as const)[v])}</option>)}</select></label><label>{t('核对依据与意见')}<textarea value={reviewBasis} onChange={e=>setReviewBasis(e.target.value)}/></label><button type="button" disabled={!reviewTarget||!reviewBasis.trim()} onClick={()=>{change({reviews:[...draft.reviews,{target_id:reviewTarget,decision:reviewDecision,basis:reviewBasis,evidence:[]}]});setReviewBasis('')}}>{t('记录本次核对意见')}</button>{draft.reviews.map((r,i)=><p key={i}>{targetLabel(r.target_id)} · {t(({checked:'已核对',adopt:'采用',exclude:'排除',needs_evidence:'需补证据'} as const)[r.decision])} · {r.basis}</p>)}<label>{t('研究备注')}<textarea value={draft.notes} onChange={e=>change({notes:e.target.value})}/></label>
</fieldset></ModuleView><ModuleView id="history" title={t('记录历史')}>{existing&&<section><ResearchSourceChanges readerView={readerView} key={existing.id} projectId={projectId} sources={existing.content.sources}/><p>{t('当前记录已保存')}</p>{existing.parent_id&&<button type="button" onClick={()=>setPriorVersion(existing.parent_id!)}>{t('查看上一条记录并比较')}</button>}{old.error&&<p role="alert">{t(old.error)}</p>}{historical&&<><h4>{t('上一条记录')}</h4><ReadableDetails value={findingDiff(historical.content as unknown as Parameters<typeof findingDiff>[0],currentContent as unknown as Parameters<typeof findingDiff>[0])}/><Notices title="历史事实" items={historical.content.facts.map(f=>`${f.display_value} ${f.unit}`)}/><Notices title="历史主张" items={historical.content.claims.map(c=>c.statement)}/><FindingHistoryAudit content={historical.content} readerView={readerView}/></>}</section>}</ModuleView></ModuleViews>
 <fieldset disabled={locked}>{invalid&&<p role="alert">{t('已解决冲突必须填写依据；未解决冲突不能采用为确定结论。')}</p>}<button type="button" disabled={!canSave} onClick={()=>void proceed('save')}>{t('保存研究发现')}</button>{onWriting&&<button type="button" disabled={!canSave} onClick={()=>void proceed('writing')}>{t('用于写作')}</button>}{onReport&&<button type="button" disabled={!canSave} onClick={()=>void proceed('report')}>{t('生成研究报告')}</button>}<p className="muted">{t('接续写作或报告前会先保存本次修改；内容未变时使用已有研究发现。')}</p></fieldset><OperationStatus operation={operation}/>{operation.found&&<section aria-label={t('核对已保存的研究发现')}>{recovered.loading&&!recovered.data&&<DelayedStatus>{t(RESEARCH_LOADING_MESSAGE)}</DelayedStatus>}{recovered.error&&<p role="alert">{t(recovered.error)}</p>}<p>{t('已找到保存记录，请完成读取后再继续。')}</p><button type="button" disabled={recovered.loading} onClick={recovered.refresh}>{t('重新读取已保存的研究发现')}</button></section>}

 </div>
}

/** Saved audit fields are displayed directly, never copied into the editor draft. */
function FindingHistoryAudit({content,readerView}:{content:FindingContent;readerView:boolean}){
 const{t}=useI18n()
 const conflictLabels:Record<Conflict['decision'],string>={unresolved:'未解决',use_first:'采用第一项',use_second:'采用第二项',exclude:'排除',explained:'已解释'}
 const reviewLabels:Record<Review['decision'],string>={checked:'已核对',adopt:'采用',exclude:'排除',needs_evidence:'需补证据'}
 return <section aria-label={t('历史版本核对记录')}>
  <h4>{t('历史冲突')}</h4>
  {content.conflicts.length?<ul>{content.conflicts.map(c=><li key={c.id}>
   <strong>{t(conflictLabels[c.decision])}</strong> · {t('冲突记录')}
   <p>{c.note}</p><p>{t('关联事实')}：{c.fact_ids.map(id=>content.facts.find(f=>f.id===id)?.display_value??t('已记录事实')).join(' · ')}</p>
   <p>{t('处理依据')}：{c.basis||t('未记录处理依据')}</p>
  </li>)}</ul>:<p>{t('本版本未记录冲突。')}</p>}
  <h4>{t('历史核对意见')}</h4>
  {content.reviews.length?<ul>{content.reviews.map((r,index)=><li key={`${r.target_id}:${index}`}>
   <p>{t('核对对象')}：{content.facts.find(f=>f.id===r.target_id)?.display_value??content.claims.find(c=>c.id===r.target_id)?.statement??content.conflicts.find(c=>c.id===r.target_id)?.note??t('已记录核对对象')} · {t(reviewLabels[r.decision])}</p><p>{r.basis}</p>
   <dl>{!readerView&&<div><dt>{t('核对人')}</dt><dd><ReadableDetails value={r.reviewed_by??'—'}/></dd></div>}<div><dt>{t('核对时间')}</dt><dd>{r.reviewed_at?<time dateTime={r.reviewed_at}>{r.reviewed_at}</time>:'—'}</dd></div></dl>
   {readerView?r.evidence.map((s,i)=><ReadableDetails key={i} value={s.locator} readerView/>):<Notices title="历史核对证据" items={r.evidence.map(s=>({locator:s.locator}))}/>}
  </li>)}</ul>:<p>{t('本版本未记录人工核对意见。')}</p>}
  <h4>{t('历史备注')}</h4><p style={{whiteSpace:'pre-wrap'}}>{content.notes||t('本版本未记录备注。')}</p>
  <Notices title="历史来源缺口" items={content.gaps}/><Notices title="历史限制" items={content.limitations}/>
 </section>
}
