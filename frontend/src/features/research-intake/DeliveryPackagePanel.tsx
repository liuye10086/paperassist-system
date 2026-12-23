import ActionToast from '../../shared/components/ActionToast'
import DelayedStatus from '../../shared/components/DelayedStatus'
import '../research-results/researchLayout.css'
import ModuleViews,{ModuleView} from '../../shared/components/ModuleViews'
import PagedList from '../../shared/components/PagedList'
import {deliveryMemberContainsPdf as retiredCandidate} from '../../shared/pdfDelivery'
import ReadableDetails from '../../shared/components/ReadableDetails'
import ReviewedRelease from '../analyst/ReviewedRelease'
import {reportFiles,type ReportDelivery,type ReviewedPublication} from '../analyst/reportDelivery'
import {useEffect,useRef,useState,type ReactNode} from 'react'
import {onApiSessionChanged} from '../../shared/api/client'
import {safeError,useI18n} from '../../shared/i18n'
import ProjectDownloadLink from '../../shared/components/ProjectDownloadLink'
import {AnalystZip,PackageAndAcceptance} from './SnapshotPackage'
import useDraftLeaveGuard,{type RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import useResearchDraft from '../research-results/useResearchDraft'
import useEmbeddedDraftGuard from '../research-results/useEmbeddedDraftGuard'
import {Notices,OperationStatus} from '../research-results/ResearchShared'
import {intakeRequest,jsonRequest} from './api'
import useDeliveryOperation from './useDeliveryOperation'
import useDeliveryRead from './useDeliveryRead'
import {DeliveryMemberDetails, DeliverySourceNotices} from './DeliverySourceNotices'
import {completenessLabels,deliveryBase,deliveryHref,selectionKey,singleDeliveryTitle,stageName,type Candidate,type DeliveryCandidates,type DeliveryPreview,type DeliverySnapshot,type SnapshotWrite} from './deliveryPackageContracts'
type Props={
 reportDelivery?:ReportDelivery
 publishedSnapshotId?:string
 publishReviewed?:(value:ReviewedPublication,done:(id:string)=>void)=>void
 publishing?:boolean
 publicationError?:string
 projectId:string;deliveryId:string;active:boolean;snapshotId?:string;onSelect:(id:string)=>void;registerLeaveGuard?:RegisterLeaveGuard;analysisOnly?:boolean;requiredVersionId?:string;renderSnapshotActions?:(snapshot:DeliverySnapshot)=>ReactNode;publicationHistory?:ReactNode}
const modeName=(mode:string)=>mode==='blind'?'盲审交付':'普通交付'
const formatName=(format:string)=>({docx:'Word 文档',pdf:'PDF 文档',png:'PNG 图片',tiff:'TIFF 图片',jpg:'JPG 图片',jpeg:'JPEG 图片',svg:'SVG 矢量图',zip:'ZIP 压缩包',csv:'CSV 数据表',tsv:'TSV 数据表',xlsx:'Excel 数据表'}[format]??'其他格式文件')
const reviewName=(mode?:string)=>mode==='blind'?'盲审版':mode==='identified'?'署名版':mode?'审阅模式待核对':''
const languageName=(language?:string)=>language?({'zh-CN':'简体中文',zh:'中文',en:'英文','en-US':'英文'}[language]??'其他语言'):''
const noticeLabels:Record<string,string>={
 required_format:'缺少必需格式：',font_verification:'字体核对：',mapping_status:'图号对应状态：',
 figure_mapping:'图号与面板对应待核对：',text_verification:'图中文字待核对：',semantic_verification:'科学含义待核对：',
 source_alignment:'来源对应关系待核对：',source_quality:'来源质量待核对：',
}
const emptyDraft=():SnapshotWrite=>({stage:'first',parent_snapshot_id:null,expected_revision:0,requirement_version_id:'',change_note:'',opinion_round:'',opinion_round_id:null,opinion_round_event_id:null,mode:'complete',required_formats:[],quality_items:[],members:[]})
const lines=(value:string)=>value.split(/[,，\n]/).map(s=>s.trim()).filter(Boolean)
function revisionDraft(s:DeliverySnapshot,analysisOnly:boolean,requirement=s.requirement_version_id):SnapshotWrite{
 const binding=analysisOnly?undefined:s.opinion_round_binding
 const fixed=binding?.status==='fixed_existing_event'
 const sameRequirement=requirement===s.requirement_version_id
 return {
  stage:'revision',parent_snapshot_id:s.id,expected_revision:s.revision,
  requirement_version_id:requirement,change_note:'',
  opinion_round:analysisOnly?'分析交付':s.opinion_round,
  opinion_round_id:fixed?String(binding.round_id):null,
  opinion_round_event_id:fixed?String(binding.event_id):null,
  mode:'complete',required_formats:sameRequirement?s.required_formats:[],
  quality_items:sameRequirement?s.manual_quality_items??s.quality_items:[],
  members:sameRequirement?s.members.map(m=>m.selection):[],
 }
}
export default function DeliveryPackagePanel(props:Props){return <Panel key={`${props.projectId}:${props.deliveryId}`} {...props}/>}
function Panel({reportDelivery,publishedSnapshotId,publishReviewed,publishing=false,publicationError,projectId,deliveryId,active,snapshotId='',onSelect,registerLeaveGuard,analysisOnly=false,requiredVersionId,renderSnapshotActions,publicationHistory}:Props){
 const {t,locale}=useI18n(),base=deliveryBase(projectId,deliveryId)
 const [valid,setValid]=useState(true),[reload,setReload]=useState(0),[editing,setEditing]=useState(false)
 const destination=JSON.stringify([snapshotId,reportDelivery])
 const [readId,setReadId]=useState(snapshotId),[route,setRoute]=useState(destination)
 const [view,setDeliveryView]=useState('')
 if(route!==destination){
  setRoute(destination);setReadId(snapshotId);setDeliveryView('')
 }else if(analysisOnly&&!active&&snapshotId&&view){
  // Reopening a link to the same delivery should show its record, even after browsing other tabs.
  setDeliveryView('')
 }
 const child=useEmbeddedDraftGuard(registerLeaveGuard)
 const [savedDraft,setDraft]=useResearchDraft(projectId,`delivery:${deliveryId}`,emptyDraft)
 const [checked,setChecked]=useState<{signature:string;catalog:DeliveryCandidates;snapshot:DeliveryPreview}|null>(null)
 const [checking,setChecking]=useState(false),[checkError,setCheckError]=useState('')
 const previewController=useRef<AbortController|null>(null)
 function showSaved(id:string) {
  setDraft(emptyDraft());setChecked(null);setEditing(false);setCheckError('')
  setReload(r=>r+1)
  if(active){setReadId(id);setDeliveryView('snapshot');onSelect(id)}
 }
 const freeze=useDeliveryOperation<DeliverySnapshot>(projectId,deliveryId,'freeze',result=>showSaved(result.id))
 useEffect(()=>onApiSessionChanged(()=>{previewController.current?.abort();setValid(false);setChecked(null)}),[])
 const enabled=active&&valid&&freeze.valid
 const retain=valid&&freeze.valid&&(analysisOnly||active)
 const catalog=useDeliveryRead(retain?JSON.stringify([base,reload]):null,async signal=>{
  const [candidates,snapshots]=await Promise.all([
   intakeRequest<DeliveryCandidates>(base+'/candidates',{signal}),
   intakeRequest<{items:DeliverySnapshot[]}>(base+'/snapshots',{signal}),
  ])
  return {candidates,history:snapshots.items}
 },'交付来源读取失败，请重试。',undefined,active)
 const detail=useDeliveryRead(retain&&readId?JSON.stringify([base,reload,readId]):null,async signal=>{
  const value=await intakeRequest<DeliverySnapshot>(base+'/snapshots/'+encodeURIComponent(readId),{signal})
  if(value.id!==readId)throw Error('Snapshot identity mismatch')
  return value
 },'固定快照读取失败，请重新核对。',undefined,active)
 const history=catalog.data?.history??[],latest=history[0],candidates=catalog.data?.candidates
 const selected=candidates&&detail.data?.id===readId?detail.data:null
 const hasDraft=JSON.stringify(savedDraft)!==JSON.stringify(emptyDraft())
 const first=analysisOnly&&!hasDraft&&!latest&&requiredVersionId
 const currentRequirement=requiredVersionId&&candidates?.requirements.some(item=>item.id===requiredVersionId)
 // A confirmed snapshot may still be awaiting publication. Never choose it as a parent implicitly.
 const revision=analysisOnly&&!hasDraft&&!readId&&!freeze.unknown&&!publicationError&&currentRequirement
  &&history.length===1&&latest.id===publishedSnapshotId&&latest.mode==='complete'
  ?revisionDraft(latest,true,requiredVersionId):null
 const linked=(first||revision) && currentRequirement && candidates && reportDelivery?.forRequirement===requiredVersionId
  ? reportFiles(reportDelivery,candidates.items) : null
 const deliveryView=view || (!analysisOnly || snapshotId ? 'snapshot' : first&&linked ? 'draft' : 'candidates')
 // An incoming report is a suggestion until the analyst edits or releases it.
 const draft:SnapshotWrite=revision?{...revision,members:reportDelivery?linked?.members??[]:revision.members}:{...savedDraft,mode:'complete',
  ...(first ? {requirement_version_id:first,opinion_round:'分析交付'} : {}),
  ...(linked ? {members:linked.members,change_note:t('首次交付 {name}',{name:linked.name})} : {})}
 const signature=JSON.stringify([draft,requiredVersionId,readId])
 const initial=useDeliveryRead(enabled&&!catalog.loading&&first&&linked&&!freeze.unknown?JSON.stringify([base,signature,reload]):null,
  signal=>intakeRequest<DeliveryPreview>(base+'/snapshots/preview',{...jsonRequest(draft),signal}),
  '核对失败，草稿已保留。')
 const preview=checked?.signature===signature&&checked.catalog===candidates?checked.snapshot:initial.data
 useEffect(()=>()=>previewController.current?.abort(),[signature,enabled,reload])
 useDraftLeaveGuard(registerLeaveGuard,(analysisOnly||editing)&&hasDraft,freeze.busy||freeze.unknown)
 const loading=checking||catalog.loading||detail.loading||initial.loading
 const busy=loading||freeze.busy||freeze.unknown||publishing
 const blocked=busy||!enabled||!candidates||detail.denied
 function edit(p:Partial<SnapshotWrite>){if(linked)setDeliveryView(deliveryView);setDraft({...draft,...p});setChecked(null);setCheckError('');freeze.clearError()}
 function derive(s:DeliverySnapshot){
  if(blocked)return
  setDraft(revisionDraft(s,analysisOnly))
  setEditing(true);setChecked(null);setCheckError('')
 }
 function toggle(c:Candidate,checked:boolean){edit({members:checked?[...draft.members,c.selection]:draft.members.filter(m=>selectionKey(m)!==selectionKey(c.selection))})}
 const knownMembers=[...history.flatMap(s=>s.members),...(selected?.members??[]),...(preview?.members??[])]
 // Historical blind exports never enter an ordinary delivery.
 const eligible=(c:Candidate)=>(!analysisOnly||c.selection.kind!=='manuscript_export')&&!retiredCandidate(c)&&!knownMembers.some(m=>selectionKey(m.selection)===selectionKey(c.selection)&&retiredCandidate(m))&&(c.status==='succeeded'||c.status==='existing_upload')&&c.review_mode!=='blind'
 const retiredPdf=draft.members.some(m=>m.kind==='pdf_export'||[...(candidates?.items??[]),...knownMembers].some(c=>selectionKey(c.selection)===selectionKey(m)&&retiredCandidate(c)))
 const pdfRequired=draft.required_formats.some(format=>format.toLowerCase()==='pdf')
 const pendingFreeze=freeze.pendingBody as Partial<SnapshotWrite>|undefined
 const retiredFreeze=pendingFreeze?.required_formats?.some(format=>format.toLowerCase()==='pdf')||pendingFreeze?.members?.some(m=>m.kind==='pdf_export'||[...(candidates?.items??[]),...knownMembers].some(c=>selectionKey(c.selection)===selectionKey(m)&&retiredCandidate(c)))
 const retryCheck=useDeliveryRead(enabled&&freeze.retryable&&!freeze.busy&&!retiredFreeze&&candidates&&!loading&&freeze.pendingBody
  ?JSON.stringify([base,reload,freeze.pendingBody]):null,async signal=>{
   const result=await intakeRequest<DeliverySnapshot>(base+'/snapshots/preview',{...jsonRequest(freeze.pendingBody),signal})
   return {containsPdf:result.members.some(retiredCandidate)}
  },'固定交付快照读取失败，请重试。')
 const freezeCheck=retryCheck.data
 const error=catalog.error||detail.error||retryCheck.error||checkError||(!preview&&initial.error)
 const ready=!retiredPdf&&!pdfRequired&&!!draft.requirement_version_id&&(requiredVersionId===undefined||draft.requirement_version_id===requiredVersionId)&&!!draft.change_note.trim()&&!!draft.opinion_round.trim()&&!!draft.members.length&&(!draft.opinion_round_id||!!draft.opinion_round_event_id)&&(!analysisOnly||!draft.members.some(member=>member.kind==='manuscript_export'))
 async function check(){
  if(blocked||!ready||!candidates||previewController.current)return
  const c=new AbortController()
  previewController.current=c
  const input=signature
  setChecked(null);freeze.clearError();setChecking(true);setCheckError('')
  try{
   const value=await intakeRequest<DeliveryPreview>(base+'/snapshots/preview',{...jsonRequest(draft),signal:c.signal})
   if(!c.signal.aborted)setChecked({snapshot:value,signature:input,catalog:candidates})
  }catch(e){
   if(!c.signal.aborted)setCheckError(safeError(e,'核对失败，草稿已保留。'))
  }finally{
   if(previewController.current===c){previewController.current=null;setChecking(false)}
  }
 }
 const round=candidates?.opinion_rounds?.find(r=>r.id===draft.opinion_round_id)
 if(!valid||!freeze.valid)return <p role="alert">{t('会话已改变，请重新打开项目。')}</p>
 const refresh=<button type="button" disabled={busy} aria-label={analysisOnly?t('刷新交付记录'):undefined} onClick={()=>{if(!child.canReplace())return;setChecked(null);setCheckError('');setReload(r=>r+1)}}>{t(analysisOnly?'刷新':'读取服务器历史并保留草稿')}</button>
 const countLabel=t(analysisOnly?'已选文件':'已选择成员数')
 const count=<span>{countLabel} <output aria-label={countLabel}>{draft.members.length}</output></span>
 const snapshotLabel=(s:DeliverySnapshot)=>[t(stageName(s.stage)),!analysisOnly&&`${t('版本')} ${s.revision}`,new Date(s.created_at).toLocaleString(locale)].filter(Boolean).join(' · ')
 const openSnapshot=(id:string)=>{
  if(busy||!child.canReplace())return false
  setReadId(id);onSelect(id)
  return true
 }
 const visibleSnapshot=selected
 // A historical blind snapshot stays readable but is never the parent of a new snapshot.
 const startRevision=visibleSnapshot&&visibleSnapshot.mode!=='blind'&&<button type="button" disabled={blocked} onClick={()=>{derive(visibleSnapshot);setDeliveryView(analysisOnly?'candidates':'draft')}}>{t(analysisOnly?'沿用这次交付进行修订':'从此快照派生新版本')}</button>
 const olderSnapshot=visibleSnapshot&&latest&&visibleSnapshot.id!==latest.id&&<p className="warning-panel">{t('正在查看历史交付。修订前请核对最近的交付：')}{snapshotLabel(latest)}</p>
 const freezeFields=<>
   <label>{t('交付阶段')}<select value={draft.stage} onChange={e=>edit({stage:e.target.value as SnapshotWrite['stage']})}><option value="first" disabled={!!draft.parent_snapshot_id}>{t('首次交付')}</option><option value="revision" disabled={!draft.parent_snapshot_id}>{t('修订交付')}</option><option value="final" disabled={!draft.parent_snapshot_id}>{t('最终阶段（不等于接受）')}</option></select></label>
   {!analysisOnly&&<p>{t('固定父快照')} {draft.parent_snapshot_id?t('已选定原交付版本'):t('首次交付，无原版本')} · {t('期望修订号')} {draft.expected_revision}</p>}
   {latest&&<div className={analysisOnly?'analyst-delivery-actions':undefined}>
    <span>{analysisOnly?`${t('最近确认')}: ${snapshotLabel(latest)}`:`${t('服务器当前父快照')} · ${t('版本')} ${latest.revision}`}</span>
    {(!analysisOnly||draft.parent_snapshot_id!==latest.id||draft.expected_revision!==latest.revision)&&
     <button type="button" onClick={()=>edit({parent_snapshot_id:latest.id,expected_revision:latest.revision,stage:draft.stage==='first'?'revision':draft.stage})}>{t(analysisOnly?'采用最近的交付（保留选择）':'已比较，明确采用此父快照与修订号（保留选择）')}</button>}
   </div>}
   <label>{t(analysisOnly?'关联客户需求':'固定需求版本')}<select value={draft.requirement_version_id} onChange={e=>edit({requirement_version_id:e.target.value})}><option value="">{t(analysisOnly?'请选择客户需求':'请选择需求版本')}</option>{candidates?.requirements.filter(r=>requiredVersionId===undefined||r.id===requiredVersionId).map(r=><option key={r.id} value={r.id}>{analysisOnly?[t('客户最新提交'),r.created_at&&new Date(r.created_at).toLocaleString(locale)].filter(Boolean).join(' · '):`${t('已保存需求')} · ${t('版本')} ${r.version}`}</option>)}</select></label>
   {retiredPdf&&<p role="alert">{t('新交付不再支持 PDF 成果，请移除此原选择；其他草稿内容保留。')}</p>}{pdfRequired&&<p role="alert">{t('交付不再支持 PDF 必需格式，请移除后继续；其他草稿内容保留。')}<button type="button" onClick={()=>edit({required_formats:draft.required_formats.filter(format=>format.toLowerCase()!=='pdf')})}>{t('移除 PDF 格式')}</button></p>}<label>{t(analysisOnly?'本次必需格式':'本次必需格式（逗号分隔）')}<DelimitedInput placeholder={analysisOnly?t('用逗号分隔，例如 png, docx'):undefined} value={draft.required_formats} onChange={value=>edit({required_formats:value.map(v=>v.toLowerCase())})}/></label>
   <label>{t('本次修改说明')}<textarea rows={2} maxLength={8000} value={draft.change_note} onChange={e=>edit({change_note:e.target.value})}/></label>
   {!analysisOnly&&<><label>{t('意见轮次说明或不适用原因')}<input maxLength={200} value={draft.opinion_round} onChange={e=>edit({opinion_round:e.target.value})}/></label>
   <label>{t('绑定已有意见轮次')}<select value={draft.opinion_round_id??''} onChange={e=>edit({opinion_round_id:e.target.value||null,opinion_round_event_id:null})}><option value="">{t('不绑定；上述说明仅为人工标签')}</option>{candidates?.opinion_rounds?.map(r=><option key={r.id} value={r.id}>{t('第')} {r.round_number} {t('轮')} · {r.label}</option>)}</select></label>
   {round&&<label>{t('固定意见事件')}<select value={draft.opinion_round_event_id??''} onChange={e=>edit({opinion_round_event_id:e.target.value||null})}><option value="">{t('请选择已保存事件')}</option>{round.events.map(e=><option key={e.id} value={e.id}>{t('已保存事件')} · {t('版本')} {e.revision}</option>)}</select></label>}</>}
   <label>{t(analysisOnly?'人工未决质量项':'人工未决质量项（每行一项）')}<textarea rows={2} placeholder={analysisOnly?t('选填，每行一项'):undefined} value={draft.quality_items.join('\n')} onChange={e=>edit({quality_items:e.target.value.split('\n')})}/></label>
 </>
 const available=candidates?.items.filter(eligible)??[]
 function candidate(c:Candidate){
  const key=selectionKey(c.selection),chosen=draft.members.find(m=>selectionKey(m)===key)
  const date=analysisOnly&&c.created_at?new Date(c.created_at).toLocaleString(locale):''
  const version=c.report_revision===undefined?'':`${t('版本')} ${c.report_revision}`
  const sourceLabel=[c.label,c.report_title,version].filter(Boolean).join(' · ')
  const label=[sourceLabel,t(formatName(c.format)),c.review_mode&&t(reviewName(c.review_mode)),date].filter(Boolean).join(' · ')
  function updateMapping(figure_mapping:NonNullable<SnapshotWrite['members'][number]['figure_mapping']>){
   edit({members:draft.members.map(m=>selectionKey(m)===key?{...m,figure_mapping}:m)})
  }
  const mapping=chosen?.figure_mapping
  return <div key={key} className={analysisOnly?'analyst-delivery-candidate':undefined}>
   {analysisOnly?<label className="analyst-delivery-candidate-row">
    <strong>{sourceLabel}</strong><span>{date||t(formatName(c.format))}{c.language&&' · '+t(languageName(c.language))}</span>
    <input aria-label={label} type="checkbox" checked={!!chosen} onChange={e=>toggle(c,e.target.checked)}/>
   </label>:<>
    <label><input type="checkbox" checked={!!chosen} onChange={e=>toggle(c,e.target.checked)}/>{label}</label>
    <small>{t(languageName(c.language))} · {t('已保存成果')}</small>
   </>}
   {chosen&&['png','tiff','jpg','jpeg','svg'].includes(c.format)&&<fieldset className={analysisOnly?'analyst-delivery-fields analyst-delivery-mapping':undefined}>
    <legend>{t('图号与面板声明')}{!analysisOnly&&' · '+c.label}</legend>
    <label>{t('图号')}<input value={mapping?.figure_number??''} onChange={e=>updateMapping({figure_number:e.target.value,panel_order:mapping?.panel_order??[],caption:mapping?.caption??'',confirmed:mapping?.confirmed??false})}/></label>
    {mapping&&<>
     <label>{t('面板顺序（逗号分隔）')}<DelimitedInput value={mapping.panel_order} onChange={panel_order=>updateMapping({...mapping,panel_order})}/></label>
     <label>{t('图注')}<textarea rows={2} value={mapping.caption} onChange={e=>updateMapping({...mapping,caption:e.target.value})}/></label>
     <label className={analysisOnly?'analyst-delivery-check':undefined}><input type="checkbox" checked={mapping.confirmed} onChange={e=>updateMapping({...mapping,confirmed:e.target.checked})}/>{t('明确确认此图号与面板对应（不确认字体、文字或科学语义）')}</label>
    </>}
   </fieldset>}
  </div>
 }
 const availableKeys=new Set(available.map(c=>selectionKey(c.selection)))
 const missing=draft.members.filter(m=>!availableKeys.has(selectionKey(m))).map(m=>
  <p key={selectionKey(m)} className="warning-panel">{t('原选择当前不可选，请明确移除或核对来源')} {t('此前选定的成果')} {draft.members.indexOf(m)+1} <button type="button" onClick={()=>edit({members:draft.members.filter(s=>selectionKey(s)!==selectionKey(m))})}>{t('移除此原选择')}</button></p>)
 const canFreeze=preview&&ready&&!freeze.error
 const unresolved=preview?.completeness==='quality_unresolved' && preview.quality_items.length>0
 const releaseHash=canFreeze && publishReviewed && (preview.completeness==='complete' || unresolved) && !missing.length &&
  preview.requirement_version_id===requiredVersionId && preview.members.length===draft.members.length &&
  draft.members.every(m=>preview.members.some(p=>selectionKey(m)===selectionKey(p.selection))) &&
  preview.preview_sha256?.match(/^[a-f0-9]{64}$/)?.[0]
 const checkButton=<button type="button" className={analysisOnly&&!canFreeze?'button-primary':undefined} disabled={blocked||!ready} onClick={()=>void check()}>{t(analysisOnly?'核对文件':'核对所选成员与缺口')}</button>
 const freezeButton=canFreeze&&<button type="button" className={analysisOnly&&!releaseHash?'button-primary':undefined} disabled={blocked} onClick={()=>{if(child.canReplace())void freeze.submit('freeze',base+'/snapshots',draft,base+'/snapshots/requests/{key}')}}>{t(releaseHash?'仅保存交付版本':analysisOnly?'确认交付内容':'冻结本次交付快照')}</button>
 const operationStatus=<>{freeze.unknown&&(retiredFreeze||freezeCheck?.containsPdf)&&<p>{t('此历史交付包含 PDF，仅保留状态与原请求查询。')}</p>}<OperationStatus operation={{...freeze,retryable:freeze.retryable&&!retiredFreeze&&!loading&&!!candidates&&!!freezeCheck&&!freezeCheck.containsPdf}}/></>

 if(analysisOnly){
  const canEdit=!!candidates&&(!latest||hasDraft||editing||!!revision)
  const waitForRequirement=requiredVersionId===''
  const moveToPublication=<button type="button" onClick={()=>setDeliveryView('snapshot')}>{t('查看已确认的交付内容')}</button>
  return <section hidden={!active} className="analyst-delivery-panel admin-selects" aria-busy={loading||freeze.busy} inert={!!(catalog.stale||detail.stale)}>
   {error&&(error === checkError ? <ActionToast tone="error">{t(error)}</ActionToast> : <p role="alert" className="error-panel">{t(error)}</p>)}
   {revision&&deliveryView==='candidates'&&<p className="analyst-delivery-hint">{t(latest.requirement_version_id!==requiredVersionId
    ?'已关联客户最新需求，未沿用旧需求的文件和说明。':'正在准备修订交付，已发布的文件保持不变。')}</p>}
   {reportDelivery && candidates && !linked && !view && <p className="analyst-delivery-hint">{t(hasDraft
     ? '已保留交付草稿，请手动选择要追加的文件。' : latest&&!revision ? '已有交付版本，请核对后准备修订交付。'
     : '需求或报告已变化，请重新选择文件。')}</p>}
   {initial.loading && <DelayedStatus>{t('正在核对交付内容……')}</DelayedStatus>}
   <ModuleViews label={t('交付流程')} value={deliveryView} onChange={setDeliveryView}>
    <ModuleView id="candidates" title={t('选择文件')}>
     <div className="analyst-delivery-bar">{count}{refresh}</div>
     {!candidates&&loading&&<DelayedStatus>{t('正在读取交付文件……')}</DelayedStatus>}
     {candidates&&!available.length&&<p className="analyst-delivery-hint">{t('暂无可选的交付文件。')}</p>}
     {candidates&&(available.length>0||missing.length>0)&&<fieldset className="analyst-delivery-candidates" disabled={blocked||!canEdit||waitForRequirement}>
      {(['succeeded','existing_upload'] as const).map(status=>{
       const items=available.filter(c=>c.status===status)
       return items.length>0&&<div className="analyst-delivery-candidate-group" key={status}>
        <h3>{t(status==='succeeded'?'分析成果':'已上传文件')}</h3>
        <PagedList items={items} pageSize={12}>{rows=>rows.map(candidate)}</PagedList>
       </div>
      })}
      {missing}
     </fieldset>}
     {waitForRequirement?<p className="analyst-delivery-hint">{t('客户尚未提交需求。')}</p>:candidates&&
      <div className="analyst-delivery-bar analyst-delivery-footer">{canEdit
       ?<button type="button" className="button-primary" disabled={blocked||!draft.members.length} onClick={()=>setDeliveryView('draft')}>{t('下一步：核对交付内容')}</button>
       :moveToPublication}</div>}
    </ModuleView>
    <ModuleView id="draft" title={t('核对交付内容')}>
     {canEdit&&!waitForRequirement?<div className="analyst-delivery-module">
      <div className="analyst-delivery-freeze">
       <fieldset className="analyst-delivery-fields" disabled={blocked}>{freezeFields}</fieldset>
       {canFreeze&&<SnapshotFacts snapshot={preview} candidates={available}/>}
      </div>
      <div className="analyst-delivery-bar">
       <span>{count}{!ready&&<small> · {t('请选择文件并填写修改说明。')}</small>}</span>
       <div className="analyst-delivery-actions">{!canFreeze&&checkButton}{freezeButton}</div>
      </div>
      {releaseHash && preview && <ReviewedRelease key={releaseHash} disabled={blocked} unresolved={unresolved}
       name={linked?.name || singleDeliveryTitle(preview.members) || t('分析交付（{count} 个文件）',{count:preview.members.length})}
       onRelease={title=>{if(child.canReplace())publishReviewed?.({
        delivery_id:deliveryId,preview_sha256:releaseHash,snapshot:draft,title,
        ...(unresolved?{reviewed_quality_items:true}:{}),
       },showSaved)}}/>}
     </div>:candidates&&<div className="analyst-delivery-bar">
      <p>{t(waitForRequirement?'客户尚未提交需求。':'沿用已确认的交付内容后，可调整本次要交付的文件。')}</p>
      {!waitForRequirement&&moveToPublication}
     </div>}
    </ModuleView>
    <ModuleView id="snapshot" title={t('发布交付')}>
     <div className="analyst-delivery-module">
      {history.length>0?<div className="analyst-delivery-row">
       <label>{t('交付版本')}<select value={readId} onChange={e=>openSnapshot(e.target.value)} disabled={blocked}>
        <option value="" disabled>{t('请选择交付内容')}</option>
        {history.map(s=><option key={s.id} value={s.id}>{snapshotLabel(s)}</option>)}
       </select></label>
       {startRevision}
      </div>:candidates&&<div className="analyst-delivery-bar"><p>{t('请先确认交付内容。')}</p>
       <button type="button" onClick={()=>setDeliveryView('draft')}>{t('去核对交付内容')}</button></div>}
      {readId&&!visibleSnapshot&&!error&&<DelayedStatus>{t('正在读取交付记录……')}</DelayedStatus>}
      {visibleSnapshot&&<>
       {renderSnapshotActions?.(visibleSnapshot)}
       {olderSnapshot}
       <div className="analyst-delivery-bar">
        <AnalystZip key={visibleSnapshot.id+':'+visibleSnapshot.sha256} projectId={projectId}
         deliveryId={deliveryId} snapshot={visibleSnapshot} active={active&&valid&&deliveryView==='snapshot'}
         registerLeaveGuard={child.register}/>
        <a href={deliveryHref(projectId,deliveryId,visibleSnapshot.id)}>{t('交付链接')}</a>
       </div>
       <SnapshotFacts snapshot={visibleSnapshot} candidates={available}/>
      </>}
      {publicationHistory&&<div className="analyst-delivery-history">{publicationHistory}</div>}
     </div>
    </ModuleView>
   </ModuleViews>
   {operationStatus}
  </section>
 }

 return <section hidden={!active} aria-label={t('固定交付快照')} className="project-form research-panel" aria-busy={loading||freeze.busy}>
  <h3>{t('固定交付快照与接受记录')}</h3>{refresh}{error&&<p role="alert">{t(error)}</p>}
  <ModuleViews label={t('固定交付快照与接受记录')} value={deliveryView} onChange={setDeliveryView}>
   <ModuleView id="snapshot" title={t('固定交付快照')}>
   <h4>{t('历史快照')}</h4><PagedList items={history} pageSize={8}>{rows=><ul className="research-record-list">{rows.map(s=><li key={s.id}><a href={deliveryHref(projectId,deliveryId,s.id)} onClick={e=>{if(!openSnapshot(s.id))e.preventDefault()}}>{t(stageName(s.stage))} · {t('版本')} {s.revision} · {t(modeName(s.mode))} · {new Date(s.created_at).toLocaleString(locale)}</a></li>)}</ul>}</PagedList>
    {!history.length&&candidates&&<button type="button" disabled={blocked||requiredVersionId===''} onClick={()=>{setEditing(true);setDeliveryView('draft')}}>{t('准备首次交付')}</button>}
    {!editing&&hasDraft&&<button type="button" disabled={blocked} onClick={()=>{setEditing(true);setDeliveryView('draft')}}>{t('继续已保留的交付草稿')}</button>}
    {selected&&<><SnapshotFacts snapshot={selected}/><p><a href={deliveryHref(projectId,deliveryId,selected.id)}>{t('此快照的固定链接')}</a></p>{startRevision}{olderSnapshot}{renderSnapshotActions?.(selected)}</>}
   </ModuleView>
   <ModuleView id="draft" title={t('交付草稿')}>
    {editing&&<><fieldset disabled={blocked}><legend>{t('本次固定交付输入')}</legend>{freezeFields}
     <h4>{t('选择已有成员')}</h4><PagedList items={available} pageSize={12}>{rows=>rows.map(candidate)}</PagedList><p>{count}</p>{missing}{checkButton}
    </fieldset>{canFreeze&&<><SnapshotFacts snapshot={preview}/>{freezeButton}</>}</>}
   </ModuleView>
   <ModuleView id="package" title={t('封包与接受')}>{selected&&<PackageAndAcceptance key={selected.id+':'+selected.sha256} projectId={projectId}
    deliveryId={deliveryId} snapshot={selected} active={active&&valid} registerLeaveGuard={child.register}/>}</ModuleView>
  </ModuleViews>
  {operationStatus}
 </section>
}
function SnapshotFacts({snapshot:s,candidates}:{snapshot:DeliverySnapshot;candidates?:Candidate[]}){
 const{t}=useI18n()
 const memberLabel=(member:DeliverySnapshot['members'][number])=>member.display_name??candidates?.find(c=>selectionKey(c.selection)===selectionKey(member.selection))?.label??(candidates?t('交付文件'):member.name)
 function displayNotice(text:string){
  if(s.manual_quality_items?.includes(text))return text
  const [kind,value]=text.split(':',2)
  if(!value||!Object.hasOwn(noticeLabels,kind))return text
  const member=s.members.find(m=>m.id===value||m.name===value)
  const detail=kind==='required_format'?value:member?memberLabel(member)
   :value==='unknown'?t('未知'):value==='pending_verification'?t('待核对'):t('交付文件')
  return t(noticeLabels[kind])+detail
 }
 const review=<>
  <Notices title="必需格式缺口" items={s.gaps.map(displayNotice)}/>
  <Notices title="质量待核对事项" items={s.quality_items.map(displayNotice)}/>
  {!!s.source_notices?.length&&<div className="analyst-delivery-records"><DeliverySourceNotices snapshot={s} memberLabel={memberLabel}/></div>}
 </>
 if(candidates)return <section aria-label={t('交付内容与缺口核对')} className="analyst-delivery-review">
  <div className="analyst-delivery-bar">
   <h3>{t(s.sha256?'交付文件':'交付内容尚未确认')} · {s.members.length}</h3>
   <span className={`status-badge analyst-delivery-completeness${s.completeness==='complete'?' is-complete':''}`}>{t(completenessLabels[s.completeness])}</span>
  </div>
  <PagedList items={s.members} pageSize={8}>{rows=><ul className="analyst-delivery-members">{rows.map(m=><li key={m.id}>
   <strong>{memberLabel(m)}</strong><span>{t(formatName(m.format))}</span>
   {m.download_url&&!retiredCandidate(m)&&<ProjectDownloadLink href={m.download_url} filename={memberLabel(m)} ariaLabel={`${t('下载已有成员')} ${memberLabel(m)}`}>{t('下载')}</ProjectDownloadLink>}
  </li>)}</ul>}</PagedList>
  {review}
  {s.sha256&&<ModuleViews label={t('交付详情')} lazy>
   <ModuleView id="changes" title={t('本次调整')}>
    <p>{s.change_note}</p>
    {s.stage!=='first'&&<p>{[s.changes.added.length&&`${t('新增')} ${s.changes.added.length}`,
      s.changes.removed.length&&`${t('移除')} ${s.changes.removed.length}`,
      s.changes.replaced.length&&`${t('替换')} ${s.changes.replaced.length}`].filter(Boolean).join(' · ')}</p>}
   </ModuleView>
   <ModuleView id="source" title={t('质量与限制')}>
    <p>{t('本次必需格式')} {s.required_formats.map(format=>t(formatName(format))).join(t('、'))||t('未指定')}</p>
    <PagedList items={s.members} pageSize={4}>{rows=>rows.map(m=><div key={m.id} className="analyst-delivery-records">
     <h4>{memberLabel(m)}</h4><DeliveryMemberDetails snapshot={s} member={m}/>
    </div>)}</PagedList>
   </ModuleView>
  </ModuleViews>}
 </section>
 return <section aria-label={t('冻结成员与缺口核对')}><h4>{t(completenessLabels[s.completeness])}</h4><p>{t('版本')} {s.revision} · {t(stageName(s.stage))} · {t(modeName(s.mode))} · {t(s.sha256?'交付记录已保存':'预览尚未冻结')}</p>
 {review}
 <ModuleViews label={t('冻结成员与缺口核对')} lazy><ModuleView id="members" title={t('所选成员')}><PagedList items={s.members} pageSize={8}>{rows=><ul>{rows.map(m=><li key={m.id}><strong>{memberLabel(m)}</strong> · {t(formatName(m.format))} · {t(languageName(m.language))} {t(reviewName(m.review_mode))}{m.download_url&&!retiredCandidate(m)&&<ProjectDownloadLink href={m.download_url} filename={memberLabel(m)}>{t('下载已有成员')} {memberLabel(m)}</ProjectDownloadLink>}<DeliveryMemberDetails snapshot={s} member={m}/></li>)}</ul>}</PagedList></ModuleView>
 <ModuleView id="quality" title={t('质量与限制')}><p>{t('本次必需格式')} {s.required_formats.map(format=>t(formatName(format))).join(t('、'))||t('未指定')}</p><p>{t('最终交付阶段、任务成功与格式齐备均不自动代表客户接受。')}</p></ModuleView>
 <ModuleView id="changes" title={t('版本变更')}><p>{s.change_note} · {s.opinion_round}</p><p>{t('新增')} {s.changes.added.length} · {t('移除')} {s.changes.removed.length} · {t('替换')} {s.changes.replaced.length}</p><p>{s.changes.reason}</p>{s.opinion_round_binding&&<><h4>{t('意见轮次绑定说明')}</h4><ReadableDetails value={s.opinion_round_binding}/></>}</ModuleView></ModuleViews></section>
}

function DelimitedInput({value,onChange,placeholder}:{value:string[];onChange:(value:string[])=>void;placeholder?:string}){
 const canonical=value.join(',')
 const [input,setInput]=useState({raw:canonical,canonical})
 const displayed=input.canonical===canonical?input.raw:canonical
 if(input.canonical!==canonical)setInput({raw:canonical,canonical})
 return <input value={displayed} placeholder={placeholder} onChange={e=>{
  const raw=e.target.value,parts=lines(raw)
  setInput({raw,canonical:parts.map(v=>v.toLowerCase()).join(',')})
  onChange(parts)
 }}/>
}
