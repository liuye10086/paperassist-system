import DelayedStatus from '../../shared/components/DelayedStatus'
import ActionToast from '../../shared/components/ActionToast'
import WritingRecordDetails from './WritingRecordDetails'
import PagedList from '../../shared/components/PagedList'
import {protocolLabel,callStates,sourceKinds} from '../../shared/i18n/protocolLabels'
import {useEffect,useRef,useState} from 'react'
import useResearchDraft from '../research-results/useResearchDraft'
import {useI18n} from '../../shared/i18n'
import type {ClaimFragment} from '../literature/citationApi'
import type {Evidence} from '../literature/evidenceApi'
import {manuscriptBase,type Manuscript} from './manuscriptTypes'
import {object,jsonDigest,bodyProjection,validReviewContext,validScienceReview,validBundle,isTableNumericLocation,sourceTablePosition,type LiveRequest,type ReviewContext,type ScienceReview,type ScienceParagraph,type NumericBinding,type Bundle,type NumericContext} from './writingLiveTypes'
import {useWritingOperation} from './useWritingOperation'
import TaskModelUsage from '../model-usage/TaskModelUsage'
import {dollars} from './writingLiveTypes'
import {useCanViewModelUsage} from '../auth/AuthIdentityContext'
import ManuscriptPreview from './ManuscriptPreview'
import WritingClaimReview from './WritingClaimReview'
import ParagraphReferenceExcerpts from './ParagraphReferenceExcerpts'
import WritingLanguageReview,{type CheckedLanguageItems} from './WritingLanguageReview'
import type {SchoolDraftOptions} from './schoolExportTypes'
import {plannedSectionTitle} from './paperPlan'
import {sectionLabels} from './manuscriptTypes'
import {useProjectEvidenceOptions} from './writingEvidenceOptions'
// `pendingClaim` is a claim created for this exact text but not bound yet; it is read back after a trip to add a source.
type Decision={text:string;classification:ScienceParagraph['classification']|'';basis:string;claim:ClaimFragment|null;evidence:Evidence[];numbers:NumericBinding[];sourceAliases?:string[];pendingClaim?:string}
export type SourceKind='literature'|'materials'
export type ParagraphLocation={section:string;paragraph:number}
// `candidate` is the candidate hash the decisions were made against; a different candidate starts over.
// `sealed` is the science review saved from exactly these decisions; any later edit clears it.
type ScienceDraft={candidate:string|null;decisions:Record<string,Decision>;checks:Record<string,boolean>;titleBasis:string;abstractBasis:string;abstractBases:Record<string,string>;sealed?:string|null}
const emptyScienceDraft=():ScienceDraft=>({candidate:null,decisions:{},checks:{},titleBasis:'',abstractBasis:'',abstractBases:{}})
const researchClaim=(classification:Decision['classification'])=>['study_claim','context_claim','mixed_claim'].includes(classification)
const titleChecks=['subject','direction','strength'] as const,abstractChecks=['objective','methods','key_results','conclusion'] as const
const labels:Record<string,string>={subject:'标题研究对象一致',direction:'标题方向一致',strength:'标题强度一致',objective:'摘要目的一致',methods:'摘要方法一致',key_results:'摘要关键结果一致',conclusion:'摘要结论一致'}
type TitleCheck=Record<(typeof titleChecks)[number],boolean>&{basis:string}
type AbstractCheck=Record<(typeof abstractChecks)[number],boolean>&{basis:string}
function emptyParagraphs(context:ReviewContext):ScienceDraft['decisions']{
 return Object.fromEntries(context.candidate.sections!.flatMap(s=>s.paragraphs)
  .filter(p=>context.required_paragraph_ids.includes(p.id)).map(p=>[p.id,{text:p.text,classification:'',basis:'',claim:null,evidence:[],numbers:[]}]))
}
function reopenScienceDraft(candidate:string,fresh:ScienceDraft['decisions'],sealed?:ScienceReview):ScienceDraft{
 const draft={...emptyScienceDraft(),candidate,decisions:fresh,sealed:sealed?.id}
 if(!sealed)return draft
 const {paragraphs=[],consistency}=sealed.request as {
  paragraphs?:ScienceParagraph[];consistency?:{title:TitleCheck;abstract?:AbstractCheck;abstracts?:Record<string,AbstractCheck>}
 }
 for(const p of paragraphs){
  const original=fresh[p.paragraph_id]
  if(!original)continue
  fresh[p.paragraph_id]={text:p.corrected_text??original.text,classification:p.classification,basis:p.scientific_basis,
   claim:p.claim,numbers:p.numeric_bindings,sourceAliases:p.source_aliases,evidence:[]}
 }
 if(consistency){
  const {title,abstract,abstracts}=consistency
  draft.titleBasis=title.basis
  for(const key of titleChecks)draft.checks[key]=title[key]
  if(abstract){
   draft.abstractBasis=abstract.basis
   for(const key of abstractChecks)draft.checks[key]=abstract[key]
  }
  for(const [id,check] of Object.entries(abstracts??{})){
   draft.abstractBases[id]=check.basis
   for(const key of abstractChecks)draft.checks[id+':'+key]=check[key]
  }
 }
 return draft
}
export default function WritingScienceReview({projectId,manuscriptId,request,onPublished,customerSci=false,customerThesis=false,autoLoad=false,collapseCompleted=false,schoolDraft,baseSavedAt,initialParagraph,onNeedSource}:{customerSci?:boolean;customerThesis?:boolean;autoLoad?:boolean;collapseCompleted?:boolean;schoolDraft?:SchoolDraftOptions;baseSavedAt?:string;initialParagraph?:string;onNeedSource?:(kind:SourceKind,paragraphId:string,location:ParagraphLocation)=>void;projectId:string;manuscriptId:string;request:LiveRequest;onPublished:(v:Manuscript)=>void}){
 const {t,locale}=useI18n(),[usageOpen,setUsageOpen]=useState(false),op=useWritingOperation(),base=`${manuscriptBase(projectId)}/${encodeURIComponent(manuscriptId)}/writing-requests/${encodeURIComponent(request.id)}`,[context,setContext]=useState<ReviewContext|null>(null),[bundle,setBundle]=useState<Bundle|null>(null),[selected,setSelected]=useState<ScienceReview|null>(null)
 // Decisions live in this tab's session draft, so leaving the page keeps them without a discard prompt.
 // useWritingOperation still guards a submission that is running or whose result is unknown.
 const [draft,setDraft]=useResearchDraft<ScienceDraft>(projectId,`writing-science-review:${request.id}`,emptyScienceDraft)
 const {decisions,checks,titleBasis,abstractBasis,abstractBases}=draft
 function field<K extends keyof ScienceDraft>(key:K){return (next:ScienceDraft[K]|((old:ScienceDraft[K])=>ScienceDraft[K]))=>setDraft(old=>({...old,[key]:typeof next==='function'?(next as (value:ScienceDraft[K])=>ScienceDraft[K])(old[key]):next}))}
 const setDecisions=field('decisions'),setChecks=field('checks'),setTitleBasis=field('titleBasis'),setAbstractBasis=field('abstractBasis'),setAbstractBases=field('abstractBases')
 const [visitedReviews,setVisitedReviews]=useState<string[]>([]),[sealedNotice,setSealedNotice]=useState(false),[focusToken,setFocusToken]=useState(0)
 const [scienceExpanded,setScienceExpanded]=useState(false)
 const [languageChecks,setLanguageChecks]=useState<{reviewId:string;checks:CheckedLanguageItems}|null>(null)
 const latestSealed=context?.reviews.findLast(r=>r.candidate_sha256===context.candidate_sha256)
 const latestLanguage=context?.latest_language_review
 const languageScience=context?.reviews.find(r=>r.id===latestLanguage?.review_id&&r.candidate_sha256===context.candidate_sha256)
 // Customers continue with the record they just sealed; internal roles still choose a record explicitly.
 function unseal(){setSelected(null);setSealedNotice(false);setDraft(old=>old.sealed?{...old,sealed:null}:old)}
 function openReview(review:ScienceReview){setSelected(review);setScienceExpanded(false);setVisitedReviews(old=>old.includes(review.id)?old:[...old,review.id])}
 function restoreReview(){
  if(!context||!latestSealed)return
  setDraft(reopenScienceDraft(context.candidate_sha256,emptyParagraphs(context),latestSealed))
  openReview(latestSealed)
  setFocusToken(n=>n+1)
 }
 function chooseReview(id:string){setSelected(context?.reviews.find(r=>r.id===id)??null);setVisitedReviews(old=>old.includes(id)?old:[...old,id])}
 async function load(){
  setSelected(null)
  const result=await op.run(`${base}/review-context`,(v):v is ReviewContext=>validReviewContext(v,projectId,request.id)&&v.base_revision===request.base_revision)
  if(!result)return
  setContext(result)
  const matching=result.reviews.filter(r=>r.candidate_sha256===result.candidate_sha256)
  const local=draft.candidate===result.candidate_sha256
  const sealed=customerSci?(local?matching.find(r=>r.id===draft.sealed):matching.at(-1)):undefined
  const fresh=emptyParagraphs(result)
  setDraft(old=>{
   if(old.candidate===result.candidate_sha256)return {...old,decisions:Object.fromEntries(Object.entries(fresh).map(([id,d])=>[id,old.decisions[id]??d]))}
   return reopenScienceDraft(result.candidate_sha256,fresh,sealed)
  })
  if(sealed)openReview(sealed)
  const id=result.candidate.writing_provenance?.bundle_id
  if(typeof id==='string'){
   const b=await op.run(`${manuscriptBase(projectId)}/${encodeURIComponent(manuscriptId)}/writing-previews/${encodeURIComponent(id)}`,(v):v is Bundle=>validBundle(v,projectId,manuscriptId))
   if(b)setBundle(b)
  }
 }
 // A saved draft or paragraph link restores the review. A new fetch of the same
 // candidate can create another object without changing which review is open.
 const hadSavedDraft=useRef(draft.candidate!==null)
 const returning=!!initialParagraph,candidateReady=!!request.candidate
 // oxlint-disable-next-line react-hooks/exhaustive-deps
 useEffect(()=>{if(candidateReady&&(autoLoad||returning||hadSavedDraft.current))void load()},[autoLoad,returning,candidateReady])
 // After the context arrives, focus the paragraph the customer left from; say so when it is no longer reviewed.
 const [placeGone,setPlaceGone]=useState(false),focused=useRef(false)
 useEffect(()=>{
  if(!initialParagraph||!context||focused.current)return
  focused.current=true
  const target=context.required_paragraph_ids.includes(initialParagraph)?document.getElementById(`writing-paragraph-${initialParagraph}`):null
  // oxlint-disable-next-line react/set-state-in-effect
  if(target)target.focus();else setPlaceGone(true)
 },[context,initialParagraph])
 const projectOptions=useProjectEvidenceOptions(projectId,customerSci&&!!context)
 function setPendingClaim(id:string,claim:string){setDecisions(old=>old[id]?{...old,[id]:{...old[id],pendingClaim:claim}}:old)}
 function change(id:string,patch:Partial<Decision>){
  const reset='text'in patch||'classification'in patch?{claim:null,evidence:[],numbers:[],sourceAliases:undefined,pendingClaim:undefined}:{}
  setDecisions(old=>({...old,[id]:{...old[id],...patch,...reset}}))
  if(patch.text!==undefined&&patch.text!==decisions[id]?.text)setChecks({})
  unseal()
 }
 function sourceAliases(id:string){
  if(!context)return []
  const section=context.candidate.sections?.find(s=>s.paragraphs.some(p=>p.id===id))
  const schoolChapter=Object.values(context.local_manifest.school?.chapters??{}).find(c=>c.chapter_id===section?.id)
  const allowed=schoolChapter?.allowed_source_aliases
  return Object.entries(context.local_manifest.sources).flatMap(([alias,sourceId])=>{
   const source=context.candidate.sources.find(item=>item.id===sourceId)
   if(!source||allowed&&!allowed.includes(alias))return []
   const version=object(source.content.source)?source.content.source.version:source.content.version
   const kind=protocolLabel(sourceKinds,source.kind,'固定来源')
   return [{alias,label:[source.label,kind,typeof version==='number'?t('版本 {number}',{number:version}):null].filter(Boolean).join(' · ')}]
  })
 }
 function explicitSources(id:string,d:Decision){
  if(!researchClaim(d.classification))return undefined
  const original=context?.candidate.sections?.flatMap(s=>s.paragraphs).find(p=>p.id===id)
  return d.sourceAliases??(original&&d.text!==original.text&&(original.source_ids.length||original.suggested_source_aliases?.length)?[]:undefined)
 }
 const school=!!context?.candidate.thesis_context,abstractIds=context?.abstract_chapter_ids??[]
 const abstractKeys=school?abstractIds.flatMap(id=>abstractChecks.map(k=>`${id}:${k}`)):abstractChecks
 const ready=!!context&&context.required_paragraph_ids.every(id=>{const d=decisions[id];return d&&d.classification&&d.basis.trim()&&(!['literature_claim','mixed_claim'].includes(d.classification)||d.claim)})&&[...titleChecks,...abstractKeys].every(k=>checks[k])&&!!titleBasis.trim()&&(school?abstractIds.every(id=>abstractBases[id]?.trim()):!!abstractBasis.trim())
 const editedSections=context?.candidate.sections?.map(s=>({...s,paragraphs:s.paragraphs.map(p=>({...p,text:decisions[p.id]?.text??p.text}))}))
 const edited=context&&editedSections?{...context.candidate,sections:editedSections,title:school?context.candidate.title:editedSections[0].paragraphs[0]?.text??context.candidate.title}:null
 async function save(){if(!context||!ready)return;const paragraphs=await Promise.all(context.required_paragraph_ids.map(async id=>{const d=decisions[id];return {paragraph_id:id,text_sha256:await jsonDigest(d.text),corrected_text:d.text,classification:d.classification,scientific_basis:d.basis,claim:d.claim,numeric_bindings:d.numbers,source_aliases:explicitSources(id,d)}}));const bodyHash=await jsonDigest(bodyProjection(context.candidate,Object.fromEntries(Object.entries(decisions).map(([id,d])=>[id,d.text]))));const result=await op.run(`${base}/reviews`,(v):v is ScienceReview=>validScienceReview(v,projectId,request.id),{schema_version:school?3:2,candidate_sha256:context.candidate_sha256,paragraphs,consistency:{body_sha256:bodyHash,title:{...Object.fromEntries(titleChecks.map(k=>[k,checks[k]])),basis:titleBasis},...(school?{abstracts:Object.fromEntries(abstractIds.map(id=>[id,{...Object.fromEntries(abstractChecks.map(k=>[k,checks[`${id}:${k}`]])),basis:abstractBases[id]}]))}:{abstract:{...Object.fromEntries(abstractChecks.map(k=>[k,checks[k]])),basis:abstractBasis}})}});if(result){setContext(old=>old?{...old,reviews:[...old.reviews.filter(r=>r.id!==result.id),result]}:old);if(customerSci){openReview(result);setDraft(old=>({...old,sealed:result.id}));setSealedNotice(true);setFocusToken(n=>n+1)}else setSelected(null)}}
 // Customers pick a study number by “{来源名} · 数值 {n}”, never by its alias and fact path.
 const sourceName=(alias:string)=>{const id=bundle?.local_manifest.sources[alias]??context?.local_manifest.sources[alias];return context?.candidate.sources.find(item=>item.id===id)?.label??t('研究来源')}
 const facts:{alias:string;fact_path:string;value:string;label:string}[]=[];if(bundle){try{const wire=JSON.parse(bundle.wire_json) as {input:string};const input:unknown=JSON.parse(wire.input);if(object(input)&&Array.isArray(input.sources))for(const s of input.sources)if(object(s)&&typeof s.alias==='string'&&Array.isArray(s.facts)){let index=0;for(const f of s.facts)if(object(f)&&typeof f.fact_path==='string'&&typeof f.value==='string')facts.push({alias:s.alias,fact_path:f.fact_path,value:f.value,label:`${sourceName(s.alias)} · ${t('数值 {number}',{number:++index})}`})}}catch{/* malformed wire cannot supply a fact selection */}}
 // Every customer request, including an old one without writing requirements, uses the readable view.
 const internalUsage=useCanViewModelUsage() && !customerSci && !customerThesis
 const plannedCustomer=customerSci
 const reviewHeading=t(plannedCustomer?'科学核对':'原始候选与科学审核')
 const contextHeading=t(plannedCustomer?'方法和材料中的数值':'已提供方法/上下文数字目录')
 const reviewTime=(r:ScienceReview)=>{const value=(r as {created_at?:unknown}).created_at;return typeof value==='string'&&Number.isFinite(Date.parse(value))?new Date(value).toLocaleString(locale,{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):''}
 const plannedReview=request.candidate?.paper_plan?.kind==='narrative_review'
 const abstractTitle=(id:string)=>context?.candidate.sections?.find(c=>c.id===id)?.title??t('摘要')
 function contextType(c:NumericContext){return t(isTableNumericLocation(c.location)?'原始表格数值':c.location.startsWith('paper_notes[')?'用户提供章节内容':c.location==='reported_results'?'用户报告的结果':c.origin==='user_provided'?'用户提供方法':plannedCustomer?'图表说明':'已冻结图示文字')}
 function contextLabel(c:NumericContext){
  const table=sourceTablePosition(c.location)
  return table?t('{source} · 来源表 {number}',{source:sourceName(table.source),number:table.number})
   :isTableNumericLocation(c.location)?c.text:contextType(c)
 }
 function contextValue(path:string,index:number){
  const row=/^\/rows\/(\d+)\/(\d+)$/.exec(path),column=/^\/columns\/(\d+)$/.exec(path)
  return row?t('第 {row} 行，第 {column} 列',{row:Number(row[1])+1,column:Number(row[2])+1}):column?t('第 {column} 列的表头',{column:Number(column[1])+1}):t('数值 {number}',{number:index+1})
 }
 // An empty chapter title (a thesis chapter may have one) names the place “正文”, like a missing one (B04 task 7).
 const sectionName=(id:string)=>(context&&plannedSectionTitle(context.candidate,id))||(Object.hasOwn(sectionLabels,id)?t(sectionLabels[id as keyof typeof sectionLabels]):t('正文'))
 const locations=new Map(context?context.candidate.sections?.flatMap(s=>s.paragraphs.map((p,index)=>[p.id,{section:sectionName(s.id),paragraph:index+1}] as const)):undefined)
 const paragraphLabels=new Map([...locations].map(([id,place])=>[id,`${place.section} · ${t('段落 {number}',{number:place.paragraph})}`]))
 const suggestedExcerpts=new Map(context?.candidate.sections?.flatMap(section=>section.paragraphs.map(p=>[p.id,p.suggested_evidence_aliases] as const)))
 const needSource=(kind:SourceKind,id:string)=>{const place=locations.get(id);if(onNeedSource&&place)return ()=>onNeedSource(kind,id,place)}
 const reviewed=context?context.required_paragraph_ids.filter(id=>{const d=decisions[id];return d&&d.classification&&d.basis.trim()&&(!['literature_claim','mixed_claim'].includes(d.classification)||d.claim)}).length:0
 const hasNumericContext=context?.local_manifest.numeric_context!==undefined,contextFacts=Object.entries(context?.local_manifest.numeric_context??{}).flatMap(([alias,c])=>c.values.map((f,index)=>({alias,...f,label:`${contextLabel(c)} · ${contextValue(f.fact_path,index)}`})))
 function newNumber(d:Decision):NumericBinding{
  const occurrence=d.numbers.length
  if(d.classification==='literature_claim'||plannedReview&&!hasNumericContext)
   return {occurrence,value:'',kind:'literature',evidence_id:''}
  const contextOnly=plannedCustomer&&d.classification==='context_claim'&&!facts.length&&contextFacts.length>0
  return {occurrence,value:'',kind:plannedReview||contextOnly?'context':'study',source_alias:'',fact_path:''}
 }
 return <section aria-label={reviewHeading}><h4>{reviewHeading}</h4>
 {collapseCompleted&&selected&&<p>
  {t('科学核对已完成。')}{' '}
  <button type="button" aria-expanded={scienceExpanded} onClick={()=>setScienceExpanded(value=>!value)}>{t(scienceExpanded?'收起科学核对':'查看或修改科学核对')}</button>
 </p>}
 <div hidden={collapseCompleted&&!!selected&&!scienceExpanded}>{plannedCustomer?<p>{t('请逐段核对生成的正文，确认每段的依据后完成科学核对。')}</p>:<><p>{t('模型来源')}：{request.candidate?.writing_provenance?.provider_provenance==='openai_live'?t('真实 provider 回执'):request.candidate?.writing_provenance?.provider_provenance==='synthetic_fixture'?t('离线模拟回执 / 演示用量'):t('尚无回执')}</p><p>{t('研究数据来源：请逐项核对冻结资料；真实 provider 不代表真实研究数据。')}</p><p>{t('科学审核：原始候选未通过；选择独立人工审核产物后继续。')}</p></>}{request.model_calls.map(call=>!internalUsage?<article key={call.id}><p>{t('本次写作回执')} · {protocolLabel(callStates,call.status)}</p>{call.provider_provenance==='not_recorded'&&<p>{t('来源未单独记录；不能据模型名确认真实调用。')}</p>}</article>:<article key={call.id}><p>{call.model} · {protocolLabel(callStates,call.status)} · {t(call.provider_provenance==='not_submitted'?'尚未提交；没有供应商回执。':call.provider_provenance==='synthetic_fixture'?'离线模拟回执 / 演示用量':call.provider_provenance==='openai_live'?'真实 provider 回执':'来源未单独记录；不能据模型名确认真实调用。')}</p><p>{call.estimated_cost_micro_usd==null?t(call.status==='released'?'调用已释放，无执行回执。':call.provider_provenance==='not_submitted'?'尚未提交，等待执行。':call.provider_provenance==='synthetic_fixture'?'演示调用的用量未知。':'实际费用未知，请核对原始回执。'):`${t(call.provider_provenance==='synthetic_fixture'?'演示用量':'内部估算，不是供应商账单。')} ${dollars(call.estimated_cost_micro_usd)}`}</p><WritingRecordDetails title={t('核对任务标识')} items={[{label:t('写作任务'),id:call.logical_task_id},{label:t('外发内容预览'),id:call.bundle_id}]}/></article>)}{internalUsage&&<><button type="button" onClick={()=>setUsageOpen(!usageOpen)}>{t('查看调用用量与来源')}</button>{usageOpen&&op.valid&&<TaskModelUsage taskId={request.task.id}/>}</>}{request.candidate?<ManuscriptPreview customerSci={customerSci} customerView={plannedCustomer} snapshot={request.candidate} label="原始模型候选（只读）"/>:<p>{t('任务尚无可预览候选；请查看任务状态。')}</p>}{plannedCustomer&&op.reading&&<DelayedStatus>{t('正在读取逐段核对资料……')}</DelayedStatus>}<fieldset disabled={op.busy||!op.valid}><button type="button" disabled={!request.candidate} onClick={()=>void load()}>{t(plannedCustomer?'开始逐段核对':'读取精确科学审核上下文')}</button></fieldset>{context&&op.valid&&<>{!plannedCustomer&&<WritingRecordDetails title={t('核对候选与审核版本')} items={[
  {label:t('原始模型候选（只读）'),digest:context.candidate_sha256},
  ...context.reviews.map((review,index)=>({label:t('科学审核记录 {number}',{number:index+1}),id:review.id,digest:review.review_sha256})),
 ]}/>}{!plannedCustomer&&facts.length>0&&<WritingRecordDetails title={t('查看数值来源路径')} items={facts.map(f=>({label:f.label+' = '+f.value,id:f.alias+' '+f.fact_path}))}/>}
 {hasNumericContext&&<section aria-label={contextHeading}><h5>{contextHeading}</h5><PagedList items={Object.entries(context.local_manifest.numeric_context??{})}>{page=>page.map(([alias,c])=><article key={alias}><p>{contextType(c)}</p><p style={{whiteSpace:'pre-wrap'}}>{plannedCustomer&&c.origin==='source_table'?t('{table}，使用表头标明的单位。',{table:contextLabel(c)}):c.text}</p><PagedList items={c.values}>{(values,start)=>values.map((f,index)=><p key={f.fact_path}>{contextValue(f.fact_path,start+index)} = {f.value}</p>)}</PagedList>
  {!plannedCustomer&&<WritingRecordDetails title={t('查看数值来源路径')} items={c.values.map((f,index)=>({label:contextValue(f.fact_path,index)+' = '+f.value,id:c.location+'\n'+alias+' '+f.fact_path+' = '+f.value}))}/>}
 </article>)}</PagedList></section>}{placeGone&&<ActionToast tone="info" onDismiss={() => setPlaceGone(false)}>{t('原位置已不可用，已回到逐段核对。')}</ActionToast>}<fieldset disabled={op.busy}><legend>{t('逐段人工科学审核')}</legend>{plannedCustomer&&<p>{t('已核对 {done} / {total} 段',{done:reviewed,total:context.required_paragraph_ids.length})}</p>}{context.required_paragraph_ids.map(id=>{const d=decisions[id];if(!d)return null;const name=plannedCustomer||/[a-f\d]{8}-[a-f\d]{4}-|[a-f\d]{32}/i.test(id)?(paragraphLabels.get(id)??t('正文')):id;return <fieldset key={id} id={`writing-paragraph-${id}`} tabIndex={-1}><legend>{name}</legend><label>{t('精确审后文本')} {name}<textarea value={d.text} maxLength={10000} onChange={e=>change(id,{text:e.target.value})}/></label><label>{t('段落主张分类')} {name}<select value={d.classification} onChange={e=>change(id,{classification:e.target.value as Decision['classification']})}><option value="">{t('尚未判断')}</option><option value="non_claim">{t('非主张')}</option>{!plannedReview&&<option value="study_claim">{t('本研究主张')}</option>}{hasNumericContext&&<option value="context_claim">{t('研究数值与已提供方法/上下文')}</option>}<option value="literature_claim">{t('文献主张')}</option><option value="mixed_claim">{t('研究与文献混合主张')}</option></select></label><label>{t('科学核对理由')} {name}<textarea value={d.basis} onChange={e=>change(id,{basis:e.target.value})}/></label>{researchClaim(d.classification)&&sourceAliases(id).length>0&&<fieldset><legend>{t(plannedCustomer?'本段使用的资料':'本段论述的冻结来源')}</legend>{explicitSources(id,d)?.length===0&&<p>{t('改写原有论述后，请为本段选择实际依据。')}</p>}{sourceAliases(id).map(source=><label key={source.alias}><input type="checkbox" checked={d.sourceAliases?.includes(source.alias)??false} onChange={e=>change(id,{sourceAliases:e.target.checked?[...(d.sourceAliases??[]),source.alias]:(d.sourceAliases??[]).filter(alias=>alias!==source.alias)})}/>{source.label}</label>)}</fieldset>}{researchClaim(d.classification)&&sourceAliases(id).length===0&&needSource('materials',id)&&<button type="button" onClick={needSource('materials',id)}>{t('去补充材料（完成后回到本段）')}</button>}{!['literature_claim','mixed_claim'].includes(d.classification)&&<ParagraphReferenceExcerpts aliases={suggestedExcerpts.get(id)} manifest={context.local_manifest}/>}
 {['literature_claim','mixed_claim'].includes(d.classification)&&<WritingClaimReview suggestedEvidenceAliases={suggestedExcerpts.get(id)} key={`${id}:${d.text}:${d.classification}`} projectId={projectId} text={d.text} context={context.claim_contexts[id]} language={context.paragraph_languages?.[id]??context.candidate.output_language} manifest={context.local_manifest} customerView={plannedCustomer} onBinding={(claim,evidence)=>change(id,{claim,evidence})} pendingClaim={d.pendingClaim} claimFragment={d.claim} onClaimCreated={claim=>setPendingClaim(id,claim.id)} {...(customerSci?{paragraphName:name,projectOptions,onNeedEvidence:needSource('literature',id),returned:initialParagraph===id}:{})}/>}<p>{t(plannedCustomer?'请为这段中的每个数字选择来源。图表编号不算研究数值。':'每次数值出现须逐项归属；occurrence 从 0 开始。图表编号由服务端核对，不能作为研究数值。')}</p>{d.numbers.map((n,i)=><fieldset key={i}><legend>{plannedCustomer?t('第 {number} 个数字',{number:i+1}):<>{t('数值出现')} {i}</>}</legend>{/* Customers count numbers from 1; the submitted occurrence still counts from 0. */}<label>{t(plannedCustomer?'这是本段的第几个数字':'出现序号')}<input type="number" min={plannedCustomer?1:0} value={plannedCustomer?n.occurrence+1:n.occurrence} onChange={e=>change(id,{numbers:d.numbers.map((v,j)=>j===i?{...v,occurrence:Number(e.target.value)-(plannedCustomer?1:0)}:v)})}/></label><label>{t(plannedCustomer?'数值来源类型':'数值归属')}<select value={n.kind} onChange={e=>change(id,{numbers:d.numbers.map((v,j)=>j!==i?v:e.target.value==='literature'?{occurrence:n.occurrence,value:'',kind:'literature',evidence_id:''}:{occurrence:n.occurrence,value:'',kind:e.target.value as 'study'|'context',source_alias:'',fact_path:''})})}>{!plannedReview&&<option value="study">{t(plannedCustomer?'本研究的结果数据':'本研究冻结事实')}</option>}{hasNumericContext&&<option value="context">{t(plannedCustomer?'方法或材料中的数值':'已提供方法/上下文数字')}</option>}<option value="literature">{t('新主张文献证据')}</option></select></label>{n.kind!=='literature'?<label>{t(plannedCustomer?'来源中的数值':n.kind==='context'?'精确上下文路径和值':'精确事实路径和值')}<select value={`${n.source_alias}|${n.fact_path}`} onChange={e=>{const f=(n.kind==='context'?contextFacts:facts).find(x=>`${x.alias}|${x.fact_path}`===e.target.value);if(f)change(id,{numbers:d.numbers.map((v,j)=>j===i?{occurrence:n.occurrence,kind:n.kind,source_alias:f.alias,fact_path:f.fact_path,value:f.value}:v)})}}><option value="|">{t('尚未选择')}</option>{(n.kind==='context'?contextFacts:facts).map(f=><option key={`${f.alias}|${f.fact_path}`} value={`${f.alias}|${f.fact_path}`}>{f.label} = {f.value}</option>)}</select></label>:<><label>{t('文献精确数字文本')}<input value={n.value} onChange={e=>change(id,{numbers:d.numbers.map((v,j)=>j===i?{...v,value:e.target.value}:v)})}/></label><label>{t('新主张已审核证据')}<select value={n.evidence_id} onChange={e=>change(id,{numbers:d.numbers.map((v,j)=>j===i?{...n,evidence_id:e.target.value}:v)})}><option value="">{t('尚未选择')}</option>{d.evidence.map(e=><option key={e.id} value={e.id}>{e.quote}</option>)}</select></label></>}<button type="button" onClick={()=>change(id,{numbers:d.numbers.filter((_,j)=>i!==j)})}>{t(plannedCustomer?'移除这个数字的来源':'移除此数值绑定')}</button></fieldset>)}<button type="button" onClick={()=>change(id,{numbers:[...d.numbers,newNumber(d)]})}>{t(plannedCustomer?'添加数字来源':'添加数值出现绑定')}</button></fieldset>})}</fieldset>{edited&&<ManuscriptPreview customerSci={customerSci} customerView={plannedCustomer} snapshot={edited} label="题摘一致性核对用审后正文"/>}<fieldset disabled={op.busy}><legend>{t('标题与摘要对照审后正文')}</legend>{[...titleChecks,...(school?[]:abstractChecks)].map(k=><label key={k}><input type="checkbox" checked={checks[k]??false} onChange={e=>{setChecks(old=>({...old,[k]:e.target.checked}));unseal()}}/>{t(labels[k])}</label>)}<label>{t('标题一致性依据')}<textarea value={titleBasis} onChange={e=>{setTitleBasis(e.target.value);unseal()}}/></label>{school&&abstractIds.map(id=><fieldset key={id}><legend>{plannedCustomer?abstractTitle(id):`${abstractTitle(id)} · ${id}`}</legend>{abstractChecks.map(k=><label key={k}><input type="checkbox" checked={checks[`${id}:${k}`]??false} onChange={e=>{setChecks(old=>({...old,[`${id}:${k}`]:e.target.checked}));unseal()}}/>{t(labels[k])}</label>)}<label>{t('摘要一致性依据')} {plannedCustomer?abstractTitle(id):id}<textarea value={abstractBases[id]??''} onChange={e=>{setAbstractBases(old=>({...old,[id]:e.target.value}));unseal()}}/></label></fieldset>)}{!school&&<label>{t('摘要一致性依据')}<textarea value={abstractBasis} onChange={e=>{setAbstractBasis(e.target.value);unseal()}}/></label>}<button type="button" disabled={!ready} onClick={()=>void save()}>{t(plannedCustomer?'完成科学核对':'封存本次科学审核')}</button>{customerSci?context.reviews.length>0&&<ul className="writing-review-history" aria-label={t('已完成的科学核对')}>{context.reviews.map(r=><li key={r.id}>{reviewTime(r)?t('科学核对 · {time}',{time:reviewTime(r)}):t('科学核对')}</li>)}</ul>:<label>{t('明确选择科学审核产物')}<select value={selected?.id??''} onChange={e=>chooseReview(e.target.value)}><option value="">{t('尚未选择')}</option>{context.reviews.map((r,index)=><option key={r.id} value={r.id}>{t('科学审核记录 {number}',{number:index+1})}{!plannedCustomer&&reviewTime(r)&&' · '+reviewTime(r)}</option>)}</select></label>}</fieldset>{customerSci&&!selected&&latestSealed&&<button type="button" disabled={op.busy} onClick={restoreReview}>{t('恢复已完成的科学核对')}</button>}
 </>}</div>
 {context&&op.valid&&<>{customerSci&&sealedNotice&&selected&&<ActionToast onDismiss={() => setSealedNotice(false)}>{t('科学核对已完成，已进入语言核对。')}</ActionToast>}{context.reviews.filter(r=>visitedReviews.includes(r.id)).map(r=><div key={r.id} hidden={selected?.id!==r.id}><WritingLanguageReview projectId={projectId} manuscriptId={manuscriptId} baseRevision={request.base_revision} baseSavedAt={baseSavedAt} scienceParagraphs={context.required_paragraph_ids.length} focusToken={selected?.id===r.id?focusToken:0} review={r} customerSci={customerSci} customerThesis={customerThesis}
 schoolDraft={schoolDraft} previousChecks={languageChecks?.reviewId!==r.id?languageChecks?.checks:undefined}
 previousReview={languageScience&&latestLanguage&&languageScience.id!==r.id?{review:languageScience,id:latestLanguage.id}:undefined}
 onChecks={selected?.id===r.id?checks=>setLanguageChecks({reviewId:r.id,checks}):undefined} onPublished={onPublished}/></div>)}</>}{op.error&&<ActionToast tone="error">{t(op.error)}</ActionToast>}</section>
}
