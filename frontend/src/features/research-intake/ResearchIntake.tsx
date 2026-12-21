import ActionToast from '../../shared/components/ActionToast'
import {STANDARD_REQUEST_TIMEOUT_MS} from '../../shared/api/requestTimeouts'
import MaterialReferences,{type MaterialSource} from './MaterialReferences'
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {onApiSessionChanged} from '../../shared/api/client'
import {safeError,useI18n} from '../../shared/i18n'
import useDraftLeaveGuard,{type RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import RequirementForm from './RequirementForm'
import useResearchDraft from '../research-results/useResearchDraft'
import DesignForm from './DesignForm'
import AssignedDesignGuide from './AssignedDesignGuide'
import {onlyExcelStatistics} from '../customer/customerRequirementChoices'
import {guidedDesignIssue,hasGuidedDesignFields} from './guidedDesign'
import type {ReactNode} from 'react'
import {assignedDesignContent} from './assignedSampleRegistration'
import DeliveryRegistry from './DeliveryRegistry'
import {IntakeError,intakeRequest,jsonRequest,projectBase} from './api'
import {sameIntakeVersion,cleanMaterialRefs,withSampleMaterialRefs,emptyDesign,emptyRequirement,prepareMaterialRefs,hasMissingMaterialSource,linkSelectedFigureRefs} from './state'
import type {Content,Gap,Intake,MaterialRef,SampleRegistration,Version} from './contracts'
import './intake.css'
import './requirementLayout.css'
import IntakeGaps from './IntakeGaps'
function designMaterialRefs(refs:MaterialRef[],samples:SampleRegistration['samples']){
 // Older local drafts copied entire sample rows into the reference list. Rebuild those links from the current samples.
 const explicit=refs.filter(ref=>!(ref.purpose==='sample_sheet'&&'experiment_id' in ref&&'group_id' in ref))
 return withSampleMaterialRefs(cleanMaterialRefs(explicit),samples)
}
type Panel = 'edit'|'materials'|'gaps'|'history'
type Props={guidedDesign?:boolean;materialRequest?:ReactNode;onDesignSaved?:()=>void;panelRequest?:{panel:'edit'|'materials';sequence:number};onViewChange?:(view:'requirements'|'design')=>void;onRequirementSaved?:(services:import('./contracts').DeliveryKind[],version?:Version)=>void;continueLabel?:string;onContinue?:(services:import('./contracts').DeliveryKind[],version?:Version)=>void;deliveryId?:string;snapshotId?:string;onDeliverySelect?:(delivery:string,snapshot?:string)=>void;projectId:string;active:boolean;view:string;registerLeaveGuard?:RegisterLeaveGuard;analysisOnly?:boolean;designOnly?:boolean}
export default function ResearchIntake(props:Props){return <IntakeScope key={props.projectId} {...props}/>}
function IntakeScope({projectId,active,view,onDesignSaved,panelRequest,onViewChange,registerLeaveGuard,deliveryId,snapshotId,onDeliverySelect,onContinue,onRequirementSaved,analysisOnly=false,designOnly=false,guidedDesign=designOnly,materialRequest}:Props){
 const {t,locale}=useI18n();const [root,setRoot]=useState<Intake|null>(null);const [requirement,setRequirement]=useResearchDraft<Content>(projectId,'intake-requirement',emptyRequirement);const [design,setDesign]=useResearchDraft<Content>(projectId,'intake-design',emptyDesign);const [requirementBase,setRequirementBase]=useResearchDraft(projectId,'intake-requirement-base',()=> '');const [designBase,setDesignBase]=useResearchDraft(projectId,'intake-design-base',()=> '');const [refs,setRefs]=useResearchDraft<{requirements:MaterialRef[];design:MaterialRef[]}>(projectId,'intake-materials',()=>({requirements:[],design:[]}));const [refsBase,setRefsBase]=useResearchDraft(projectId,'intake-materials-base',()=>JSON.stringify({requirements:[],design:[]}));const [error,setError]=useState('');const [notice,setNotice]=useState('');const [busy,setBusy]=useState(false);const [conflict,setConflict]=useState(false);const [valid,setValid]=useState(true);const [history,setHistory]=useState<Version[]>([]);const [historyPage,setHistoryPage]=useState(1);const [historyTotal,setHistoryTotal]=useState(0);const [historical,setHistorical]=useState<Version|null>(null);const [attempt,setAttempt]=useState(0);const [datasets,setDatasets]=useState<MaterialSource[]>([]);const [sourcePage,setSourcePage]=useState(1);const [sourceTotal,setSourceTotal]=useState(0);const [files,setFiles]=useState<{id:string;filename:string;file_type?:string}[]>([]);const [unknown,setUnknown]=useResearchDraft<{key:string;body:unknown;kind:string}|null>(projectId,'intake-save-request',()=>null);const operating=useRef(false),sessionValid=useRef(true),refreshingRoot=useRef(false);const controller=useRef<AbortController|null>(null);const initialized=useRef(!!requirementBase&&(JSON.stringify(requirement)!==requirementBase||JSON.stringify(design)!==designBase||JSON.stringify(refs)!==refsBase||!!unknown))
 const [draftRevision,setDraftRevision]=useResearchDraft<number|null>(projectId,'intake-base-revision',()=>null);const [formStep,setFormStep]=useResearchDraft(projectId,'intake-requirement-step',()=> 'common');
 // A material-list GET may finish after a save has already begun. Read the current guard state without refetching for every draft change.
 const readGuard=useRef({draftRevision,unknown});useLayoutEffect(()=>{readGuard.current={draftRevision,unknown}},[draftRevision,unknown])
 const [savedPanel,setSavedPanel]=useResearchDraft<Panel>(projectId,'intake-panel',()=> 'edit')
 const [guidePanel,setGuidePanel]=useState<Panel|'full'>('edit')
 const [detailModule,setDetailModule]=useState<'experiments'|'samples'>('experiments')
 const panel=guidedDesign?guidePanel:savedPanel
 const setPanel=(next:Panel)=>guidedDesign?setGuidePanel(next):setSavedPanel(next)
 const basic=guidedDesign && panel==='edit'
 const editing=panel==='edit'||panel==='full'
 const panelKind=view==='design'?'design':'requirements';const [panelView,setPanelView]=useState(panelKind);if(panelView!==panelKind){setPanelView(panelKind);setPanel('edit')}
 const seenPanelRequest=useRef<number|null>(null);useEffect(()=>{if(active&&!guidedDesign&&panelRequest&&seenPanelRequest.current!==panelRequest.sequence){seenPanelRequest.current=panelRequest.sequence;setSavedPanel(panelRequest.panel)}},[active,panelRequest,guidedDesign,setSavedPanel])
 const excelOnly=designOnly && root?.current_requirement?.operation==='confirm' && onlyExcelStatistics(root.current_requirement.content)
 const defaultType=excelOnly?t('普通 Excel 统计'):''
 const editableDesign=useMemo(()=>designOnly&&root?assignedDesignContent(design,root.current_requirement,root.current_design,defaultType):design,[designOnly,root,design,defaultType])
 const kind=view==='design'?'design':'requirements';const draft=kind==='design'?editableDesign:requirement;
 const draftRefs=useMemo(()=>kind==='design'?designMaterialRefs(refs.design,(editableDesign.samples??[]) as SampleRegistration['samples']):refs.requirements,[kind,refs,editableDesign.samples])
 const setDraft=kind==='design'?setDesign:setRequirement;const current=kind==='design'?root?.current_design:root?.current_requirement
 const historicalShown=historical&&(kind==='design'?'experiments' in historical.content:'services' in historical.content)?historical:null
 const guideIssue=guidedDesign && !historicalShown ? guidedDesignIssue(editableDesign) : ''
 const guideHasFields=!basic || hasGuidedDesignFields(editableDesign)
 const changedRequirement=(content:Content)=>{setNotice('');setRequirement(content);const ids=(content.figure_request as {existing_file_ids?:string[]})?.existing_file_ids??[];setRefs(old=>({...old,requirements:prepareMaterialRefs(content,linkSelectedFigureRefs(old.requirements,ids))}))}
 const changedDesign=(content:Content)=>{setNotice('');setDesign(content)}

 const savedRefsBase=JSON.parse(refsBase) as {requirements:MaterialRef[];design:MaterialRef[]}
 const dirty=!!root&&!!requirementBase&&(!sameIntakeVersion(requirement,refs.requirements,{content:JSON.parse(requirementBase),material_refs:savedRefsBase.requirements})||!sameIntakeVersion(design,refs.design,{content:JSON.parse(designBase||'{}'),material_refs:savedRefsBase.design}))
 const historyRead=useRef<AbortController|null>(null)
 useEffect(()=>()=>historyRead.current?.abort(),[active,valid,view,panel,historyPage,attempt])
 useDraftLeaveGuard(registerLeaveGuard,valid&&dirty,valid&&(busy||!!unknown))
 useEffect(()=>{
  sessionValid.current=true
  const unsubscribe=onApiSessionChanged(()=>{
   sessionValid.current=false;controller.current?.abort();setValid(false);setRoot(null);setHistory([]);setHistorical(null)
  })
  return()=>{sessionValid.current=false;controller.current?.abort();unsubscribe()}
 },[])
 useEffect(()=>{
  if(!active||!valid)return
  const c=new AbortController()
  void intakeRequest<Intake>(`${projectBase(projectId)}/research-intake`,{signal:c.signal}).then(data=>{
   if(c.signal.aborted||!sessionValid.current)return
   setRoot(data);refreshingRoot.current=false;setError('')
   const latest=readGuard.current
   if(initialized.current){
    if(latest.draftRevision===null)setDraftRevision(data.revision)
    else if(latest.draftRevision!==data.revision&&!latest.unknown)setConflict(true)
    return
   }
   const r=data.current_requirement?.content??{...emptyRequirement(),services:data.deliveries.filter(delivery=>delivery.active).map(delivery=>delivery.kind)}
   const d=data.current_design?.content??emptyDesign()
   const links={requirements:cleanMaterialRefs(data.current_requirement?.material_refs??[]),design:cleanMaterialRefs(data.current_design?.material_refs??[])}
   setDraftRevision(data.revision);setRequirement(r);setDesign(d);setRefs(links)
   setRequirementBase(JSON.stringify(r));setDesignBase(JSON.stringify(d));setRefsBase(JSON.stringify(links))
   initialized.current=true
  }).catch(cause=>{
   if(c.signal.aborted||!sessionValid.current)return
   setError(safeError(cause,'研究资料请求失败，请重试。'))
   if(cause instanceof IntakeError&&[401,403,404].includes(cause.status)){
    sessionValid.current=false;controller.current?.abort();setValid(false);setRoot(null)
   }
  })
  return()=>c.abort()
 },[projectId,active,valid,attempt,sourcePage,setDraftRevision,setRequirement,setDesign,setRefs,setRequirementBase,setDesignBase,setRefsBase])
 useEffect(()=>{
  if(!active||!valid||view==='deliveries')return
  const c=new AbortController()
  void intakeRequest<{items:{id:string;name:string;current_version_id:string|null}[];total:number}>(`${projectBase(projectId)}/bio-datasets?page=${sourcePage}&page_size=5`,{signal:c.signal}).then(data=>{
   if(c.signal.aborted)return
   setSourceTotal(data.total??0)
   const incoming=(data.items??[]).filter(d=>d.current_version_id).map(d=>({kind:'bio' as const,id:d.current_version_id!,name:d.name}))
   setDatasets(old=>[...old,...incoming.filter(d=>!old.some(source=>source.id===d.id))])
  }).catch(()=>{})
  return()=>c.abort()
 },[projectId,active,valid,attempt,sourcePage,view])
 useEffect(()=>{
  if(!active||!valid||view==='deliveries')return
  const c=new AbortController()
  void intakeRequest<{id:string;filename:string}[]>(`${projectBase(projectId)}/files`,{signal:c.signal})
   .then(data=>{if(!c.signal.aborted)setFiles(data)}).catch(()=>{})
  return()=>c.abort()
 },[projectId,active,valid,attempt,view])
 useEffect(()=>{if(!active||!valid||view==='deliveries')return;const c=new AbortController();let live=true;void intakeRequest<{items:Version[];total:number}>(`${projectBase(projectId)}/${kind==='design'?'research-designs':'requirements'}?page=${historyPage}&page_size=5`,{signal:c.signal}).then(data=>{if(live){setHistory(data.items);setHistoryTotal(data.total)}}).catch(()=>{if(live)setHistory([])});return()=>{live=false;c.abort()}},[active,valid,projectId,kind,historyPage,attempt,view])
 async function save(operation:'save'|'confirm',retry=false,continueAfter=false){if(!root||operating.current||busy||!valid||!sessionValid.current||(!retry&&(unknown||conflict||draftRevision===null||refreshingRoot.current)))return;historyRead.current?.abort();if(!retry&&sameIntakeVersion(draft,draftRefs,current)){setNotice(kind==='design'?'实验设计已保存。':'需求已保存。');if(kind==='requirements')onRequirementSaved?.((current!.content.services??[]) as import('./contracts').DeliveryKind[],current!);if(continueAfter)onContinue?.((current!.content.services??[]) as import('./contracts').DeliveryKind[],current!);return}if(!retry&&hasMissingMaterialSource(draft,draftRefs)){setPanel('materials');setError('请在“已提供材料关联”中，为标记“已提供”的材料选择对应文件或数据集。草稿已保留。');return}const payload=retry&&unknown?unknown:{key:crypto.randomUUID(),kind,body:{expected_revision:root.revision,operation,content:draft,material_refs:draftRefs}};operating.current=true;setUnknown(payload);setBusy(true);setError('');const c=new AbortController();controller.current=c;const timer=window.setTimeout(()=>c.abort(),STANDARD_REQUEST_TIMEOUT_MS)
 try{const data=await intakeRequest<{revision:number;version:Version;gaps:Gap[]}>(`${projectBase(projectId)}/${payload.kind==='design'?'research-designs':'requirements'}`,{...jsonRequest(payload.body,payload.key),signal:c.signal});if(c.signal.aborted||!sessionValid.current)return;setUnknown(null);setConflict(false);setDraftRevision(data.revision);const savedRefs=cleanMaterialRefs(data.version.material_refs??(payload.body as {material_refs:MaterialRef[]}).material_refs);setRefs(value=>({...value,[payload.kind]:savedRefs}));setRefsBase(JSON.stringify({...JSON.parse(refsBase),[payload.kind]:savedRefs}));if(payload.kind==='design'){setDesign(data.version.content);setDesignBase(JSON.stringify(data.version.content));onDesignSaved?.()}else{setRequirement(data.version.content);setRequirementBase(JSON.stringify(data.version.content));onRequirementSaved?.((data.version.content.services??[]) as import('./contracts').DeliveryKind[],data.version)}setRoot({...root,revision:data.revision,gaps:data.gaps,[payload.kind==='design'?'current_design':'current_requirement']:data.version});setNotice(payload.kind==='design'?'实验设计已保存。':'需求已保存。');setAttempt(v=>v+1);if(continueAfter)onContinue?.((data.version.content.services??[]) as import('./contracts').DeliveryKind[],data.version)}catch(cause){if(!sessionValid.current)return;if(cause instanceof IntakeError){setError(safeError(cause,'保存失败，草稿已保留。'));if(cause.status===409){setConflict(true);setUnknown(null)}else if(cause.status<500)setUnknown(null);else setUnknown(payload)}else{setUnknown(payload);setError('提交结果尚未核实，请先重新读取；草稿和请求身份已保留。')}}finally{window.clearTimeout(timer);operating.current=false;setBusy(false)}}
 async function readUnknown(){if(!unknown||operating.current||!sessionValid.current)return;operating.current=true;setBusy(true);const c=new AbortController();controller.current=c;try{const version=await intakeRequest<Version>(`${projectBase(projectId)}/${unknown.kind==='design'?'research-designs':'requirements'}/requests/${encodeURIComponent(unknown.key)}`,{signal:c.signal});if(c.signal.aborted||!sessionValid.current)return;refreshingRoot.current=true;setUnknown(null);setDraftRevision(null);setConflict(false);const savedRefs=cleanMaterialRefs(version.material_refs??[]);setRefs(value=>({...value,[unknown.kind]:savedRefs}));setRefsBase(JSON.stringify({...JSON.parse(refsBase),[unknown.kind]:savedRefs}));if(unknown.kind==='design'){setDesign(version.content);setDesignBase(JSON.stringify(version.content));onDesignSaved?.()}else{setRequirement(version.content);setRequirementBase(JSON.stringify(version.content));onRequirementSaved?.((version.content.services??[]) as import('./contracts').DeliveryKind[],version)}setNotice('已核对保存结果。');setAttempt(v=>v+1)}catch(cause){if(cause instanceof IntakeError&&cause.status===404)setNotice('本次请求尚未登记，可保持原请求身份再次核对。');else setError(safeError(cause,'研究资料请求失败，请重试。'))}finally{operating.current=false;setBusy(false)}}
 async function readVersion(id:string){
  if(!active||!sessionValid.current||operating.current)return
  historyRead.current?.abort()
  const c=new AbortController()
  historyRead.current=c;setError('')
  try{
   const version=await intakeRequest<Version>(`${projectBase(projectId)}/${kind==='design'?'research-designs':'requirements'}/${encodeURIComponent(id)}`,{signal:c.signal})
   if(c.signal.aborted||!sessionValid.current)return
   if(version.id!==id)throw Error('Historical version mismatch')
   setHistorical(version)
   if(guidedDesign)setGuidePanel('full');else setPanel('edit')
  }catch(cause){
   if(!c.signal.aborted&&sessionValid.current)setError(safeError(cause,'研究资料请求失败，请重试。'))
  }finally{
   if(historyRead.current===c)historyRead.current=null
  }
 }
 return <section hidden={!active} aria-busy={busy} className={`research-intake${view!=='deliveries'?' intake-workspace':''}`}>
 {view!=='deliveries'&&<nav className="intake-view-nav" aria-label={t('需求与设计')}>
  {(onViewChange?[['requirements',designOnly?'已提交需求':'填写需求'],['design','实验设计']]:[[view,view==='design'?'实验设计':'填写需求']]).map(([key,label])=><button type="button" key={key} aria-pressed={view===key&&panel==='edit'} onClick={()=>{setPanel('edit');if(guidedDesign)setHistorical(null);if(view!==key)onViewChange?.(key as 'requirements'|'design')}}>{t(label)}</button>)}
  {guidedDesign ? <select className="design-tools" aria-label={t('更多设计工具')} value={panel} onChange={e=>{
    setDetailModule('experiments');if(e.target.value==='edit')setHistorical(null);setGuidePanel(e.target.value as typeof guidePanel)
  }}>{([['edit','更多设计工具'],['full','完整设计表'],['materials','材料关联'],['gaps','缺口检查'],['history','历史记录']] as const).map(([key,label])=><option key={key} value={key}>{t(label)}</option>)}</select> :
  ([['materials','材料关联'],['gaps','缺口检查'],['history','历史记录']] as const).map(([key,label])=><button type="button" key={key} aria-pressed={panel===key} onClick={()=>setPanel(key)}>{t(label)}</button>)}
 </nav>}
 <div className="intake-workspace-heading"><h2>{t(view==='deliveries'?'交付登记':editing?(view==='design'?(basic?'实验设计':'实验设计与材料'):'选择需求'):panel==='materials'?'材料关联':panel==='gaps'?'缺口检查':'历史记录')}</h2>
 {view!=='deliveries'&&root&&<><div className="intake-version-banner">{historicalShown?t('历史记录只读'):current?t(current.operation==='confirm'?'已确认':'已保存'):t('尚未保存')} {historicalShown&&<><button type="button" onClick={()=>setHistorical(null)}>{t('返回当前草稿')}</button></>}</div>{!editing&&<span className="intake-context">{t(kind==='design'?'当前：实验设计':'当前：研究需求')}</span>}</>}</div>
 {error&&(root ? <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast> : <p role="alert" className="error-panel">{t(error)}</p>)}{notice&&<ActionToast tone={notice === '本次请求尚未登记，可保持原请求身份再次核对。' ? 'info' : 'success'} onDismiss={() => setNotice('')}>{t(notice)}</ActionToast>}{!valid&&<p role="alert">{t('项目不存在或无权访问。')}</p>}{valid&&!root&&<button type="button" onClick={()=>setAttempt(v=>v+1)}>{t('重新读取')}</button>}
 {valid&&root&&(view==='deliveries'?<DeliveryRegistry projectId={projectId} active={active} selectedId={deliveryId} snapshotId={snapshotId} onSelect={onDeliverySelect} registerLeaveGuard={registerLeaveGuard} items={root.deliveries} capabilities={root.capabilities}/>:<><div className="intake-main-body">
 {!designOnly&&<div className="intake-editor-host" hidden={panel!=='edit'||kind!=='requirements'}><RequirementForm analysisOnly={analysisOnly} step={formStep} onStepChange={setFormStep} files={files} value={historicalShown?.content??requirement} disabled={busy||!!historicalShown||!!unknown} onChange={changedRequirement}/></div>}<div className="intake-editor-host" hidden={!editing||kind!=='design'}>{basic && !historicalShown
  ? <AssignedDesignGuide value={editableDesign} requirement={root.current_requirement} excelOnly={excelOnly} onChange={changedDesign} disabled={busy||!!unknown} materialRequest={materialRequest}
      onSampleDetails={()=>{setDetailModule('samples');setGuidePanel('full')}}/>
  : <DesignForm initialModule={guidedDesign?detailModule:undefined} mode={designOnly?'assignedDesign':undefined} sources={[...files.map(file=>({kind:'file' as const,id:file.id,name:file.filename})),...datasets]} projectId={projectId} value={historicalShown?.content??editableDesign} disabled={busy||!!historicalShown||!!unknown} onChange={changedDesign}/>}</div>
<div className="intake-support-panel" hidden={panel!=='materials'}> {<MaterialReferences value={historicalShown?cleanMaterialRefs(historicalShown.material_refs??[]):draftRefs} sources={[...files.map(file=>({kind:'file' as const,id:file.id,name:file.filename})),...datasets]} disabled={busy||!!unknown||!!historicalShown} onChange={value=>setRefs({...refs,[kind]:value})}/>} {!historicalShown&&sourcePage*5<sourceTotal&&<button type="button" disabled={busy} onClick={()=>setSourcePage(page=>page+1)}>{t('读取更多数据集来源')}</button>}
</div><div className="intake-support-panel" hidden={panel!=='gaps'}><p className="muted">{t('缺口依据最近保存的需求与实验设计，草稿修改需保存后重新核对。')}</p><IntakeGaps gaps={root.gaps}/>{!root.gaps.length&&<p>{t('当前没有已列出的缺口。')}</p>}</div><div className="intake-support-panel" hidden={panel!=='history'}> <section className="intake-history" aria-label={t('历史记录')}>{!history.length&&<p className="muted">{t('暂无历史记录。')}</p>}<div className="intake-history-list">{history.map(v=><button type="button" key={v.id} onClick={()=>void readVersion(v.id)}>{t('历史记录')} · {new Date(v.created_at).toLocaleString(locale)} · {t(v.operation==='confirm'?'已确认':'已保存')}</button>)}</div>{historyTotal>5&&<nav className="intake-pagination" aria-label={t('历史记录')}><button type="button" disabled={historyPage===1} onClick={()=>setHistoryPage(v=>v-1)}>{t('上一页')}</button><span>{historyPage} / {Math.ceil(historyTotal/5)}</span><button type="button" disabled={historyPage*5>=historyTotal} onClick={()=>setHistoryPage(v=>v+1)}>{t('下一页')}</button></nav>}</section></div></div><footer className="intake-workspace-footer"> {conflict&&<div className="warning-panel"><p>{t('服务器已有新版本，草稿已保留。重新读取后核对并合并，再保存。')}</p><button type="button" onClick={()=>setAttempt(v=>v+1)}>{t('读取服务器版本并保留草稿')}</button><button type="button" onClick={()=>{setDraftRevision(root?.revision??null);setConflict(false)}}>{t('保留本地草稿并以新版本保存')}</button><button type="button" onClick={()=>{if(!current)return;setDraft(current.content);if(kind==='design')setDesignBase(JSON.stringify(current.content));else setRequirementBase(JSON.stringify(current.content));setConflict(false)}}>{t('采用已读取的服务器版本')}</button></div>}
 {draftRevision===null&&!busy&&<button type="button" onClick={()=>setAttempt(value=>value+1)}>{t('重新读取')}</button>}
 {unknown&&!busy&&<div className="intake-recovery-actions"><button type="button" disabled={busy} onClick={()=>void readUnknown()}>{t('核对保存结果')}</button><button type="button" disabled={busy} onClick={()=>void save('save',true)}>{t('按原请求再次核对')}</button></div>}
 {!historicalShown&&Boolean(guideHasFields || dirty)&&<div className="intake-actions intake-save-actions">{onContinue&&view==='requirements'&&<button type="button" className="button-primary" disabled={busy||!!unknown||conflict||draftRevision===null} onClick={()=>void save('save',false,true)}>{t('下一步')}</button>}<button type="button" className={onContinue&&view==='requirements'?'':'button-primary'} disabled={busy||!!unknown||conflict||draftRevision===null||!!guideIssue} onClick={()=>void save('save')}>{t(guidedDesign?'保存实验设计':'保存')}</button></div>}
 {!historicalShown&&guideIssue&&<p className="intake-save-help">{t(guideIssue)}</p>}
 {!historicalShown&&!guidedDesign&&<p className="intake-save-help">{t('保存需求或设计不会启动分析或生成稿件。')} {t('后续分析或写作将使用已保存的修改，已有结果保留。')}</p>}
</footer></>)}
 </section>
}
