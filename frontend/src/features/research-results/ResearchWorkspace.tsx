import './researchLayout.css'
import type {WritingSource} from '../projects/projectNavigation'
import {useEffect,useRef,useState} from 'react'
import {onApiSessionChanged} from '../../shared/api/client'
import {useI18n,type Locale} from '../../shared/i18n'
import type {AnalysisNavigation,ArtifactNavigation} from '../projects/analysisViews'
import type {ManuscriptView,SchoolTemplateNavigation} from '../projects/manuscriptViews'
import type {ProjectSection} from '../projects/WorkspaceShell'
import type {RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import type {Intake} from '../research-intake/contracts'
import {deliveryLabels} from '../research-intake/contracts'
import {projectBase,useResearchRead} from './api'
import { SchoolTemplates } from '../projects/projectPanels'
import ResearchFindings, { type ReportFinding } from './ResearchFindings'
import ResearchReport from './ResearchReport'
import ResearchPublished from './ResearchPublished'
import ResearchCandidateReview from './ResearchCandidateReview'
import useResearchDraft from './useResearchDraft'
import { deferredPanel } from '../../shared/components/deferredPanel'
import { OnFirstVisit } from '../../shared/components/OnFirstVisit'
import './research.css'

const ResearchFigureComposer = deferredPanel(() => import('./ResearchFigureComposer'), p => !!p.active)
const ResearchWritingHandoff = deferredPanel(() => import('./ResearchWritingHandoff'), p => !!p.active)

type Props={outputLanguage?:Locale;analysisOnly?:boolean;writingSource?:WritingSource;writingDeliveryId?:string;onWritingSource?:(source:WritingSource)=>void;onWritingDelivery?:(id:string)=>void;onReturnSource?:()=>void;onOpenTask?:(id:string)=>void;sectionBlocked?:(section:ProjectSection)=>string;preferredDeliveryKind?:'sci_draft'|'thesis_draft';onManageServices?:()=>void;projectId:string;projectType:'research'|'sci'|'thesis';active:boolean;section:ProjectSection;analysis:AnalysisNavigation;artifact:ArtifactNavigation;manuscriptView:ManuscriptView;candidateId?:string;manuscriptId:string;revision:number;onAnalysis:(v:AnalysisNavigation)=>void;onArtifact:(v:ArtifactNavigation)=>void;onManuscriptView:(v:ManuscriptView)=>void;onCandidate:(id:string)=>void;onPublished:(id:string,revision:number,view?:ManuscriptView)=>void;registerLeaveGuard?:RegisterLeaveGuard;schoolNavigation:SchoolTemplateNavigation;onSchoolNavigate:(v:SchoolTemplateNavigation)=>void}
export default function ResearchWorkspace(props: Props) {
  const artifacts = props.section === 'artifacts'
  return <div className={artifacts ? 'result-research-host' : undefined}
    hidden={artifacts && (!props.active || !props.artifact.view.startsWith('research-'))}>
    <Content key={props.projectId} {...props} />
  </div>
}
function Content(p:Props){
 const {t}=useI18n()
 const [valid,setValid]=useState(true),[candidate,setCandidate]=useState(p.candidateId??'')
 const [candidateRoute,setCandidateRoute]=useState(p.candidateId)
 if(p.candidateId!==candidateRoute){
  setCandidateRoute(p.candidateId)
  if(p.candidateId)setCandidate(p.candidateId)
 }
 useEffect(()=>onApiSessionChanged(()=>setValid(false)),[])
 const [reportFinding,setReportFinding]=useResearchDraft<ReportFinding|null>(p.projectId,'report-finding-entry',()=>null)
 const writingEnabled=!p.analysisOnly&&p.projectType==='research'
 const findings=p.active&&p.section==='analysis'&&p.analysis.view==='research-findings'
 const figures=p.active&&p.section==='artifacts'&&p.artifact.view==='research-figures'
 const reports=p.active&&p.section==='artifacts'&&p.artifact.view==='research-reports'
 const writing=writingEnabled&&p.active&&p.section==='manuscripts'&&p.manuscriptView==='research-selection'
 const review=!p.analysisOnly&&p.active&&p.section==='manuscripts'&&p.manuscriptView==='research-candidates'
 const published=!p.analysisOnly&&p.active&&p.section==='manuscripts'&&!p.manuscriptView.startsWith('research-')
 const schools=p.active&&writingEnabled&&p.section==='school-templates'
 const intake=useResearchRead<Intake>(`${projectBase(p.projectId)}/research-intake`,valid&&(writing||schools))
 const deliveries=writingEnabled&&!intake.error?intake.data?.deliveries?.filter(d=>d.active&&d.kind!=='analysis')??[]:[]
 const {writingDeliveryId,onWritingDelivery,preferredDeliveryKind}=p
 const preferred=writing&&!writingDeliveryId&&preferredDeliveryKind?deliveries.find(d=>d.kind===preferredDeliveryKind)?.id:undefined
 const [localDelivery,setLocalDelivery]=useState('')
 // A restored writing link controls its own selection. School settings reuse the most recent explicit choice.
 const requested=writing&&onWritingDelivery?writingDeliveryId||preferred:localDelivery||writingDeliveryId||preferred
 const delivery=deliveries.find(d=>d.id===requested),deliveryId=delivery?.id??''
 if(writing&&deliveryId!==localDelivery&&intake.data&&!intake.error)setLocalDelivery(deliveryId)
 const notified=useRef<string|undefined>(undefined)
 useEffect(()=>{
  if(notified.current===preferred)return
  notified.current=preferred
  if(preferred)onWritingDelivery?.(preferred)
 },[preferred,onWritingDelivery])
 const schoolDelivery = deliveries.find(d => d.kind === 'thesis_draft')
 const schoolActive = schools && delivery?.kind === 'thesis_draft'
 if(!valid)return <p role="alert">{t('会话已改变，请重新打开项目。')}</p>
 return <><nav hidden={!p.active||!['analysis','manuscripts'].includes(p.section)||p.section==='analysis'&&!findings} className="research-flow-nav" aria-label={t(p.analysisOnly?'分析成果':'分析成果到论文')}><button type="button" disabled={!!p.sectionBlocked?.('analysis')} title={t(p.sectionBlocked?.('analysis')||'')} onClick={()=>p.onAnalysis({view:'research-findings',fileId:''})}>{t('研究发现与核对')}</button><button type="button" disabled={!!p.sectionBlocked?.('artifacts')} title={t(p.sectionBlocked?.('artifacts')||'')} onClick={()=>p.onArtifact({view:'research-figures',artifactId:'',kind:'',page:1})}>{t('研究单图与组图')}</button><button type="button" disabled={!!p.sectionBlocked?.('artifacts')} title={t(p.sectionBlocked?.('artifacts')||'')} onClick={()=>p.onArtifact({view:'research-reports',artifactId:'',kind:'',page:1})}>{t('分析报告与成果包')}</button>{writingEnabled&&<><button type="button" disabled={!!p.sectionBlocked?.('manuscripts')} title={t(p.sectionBlocked?.('manuscripts')||'')} onClick={()=>p.onManuscriptView('research-selection')}>{t('研究成果写作材料')}</button><button type="button" disabled={!!p.sectionBlocked?.('manuscripts')} title={t(p.sectionBlocked?.('manuscripts')||'')} onClick={()=>p.onManuscriptView('research-candidates')}>{t('核对事实候选')}</button><button type="button" disabled={!!p.sectionBlocked?.('manuscripts')} title={t(p.sectionBlocked?.('manuscripts')||'')} onClick={()=>p.onManuscriptView('list')}>{t('正式稿件')}</button></>}</nav>
 {(writing||schools)&&<section className="research-panel research-delivery-toolbar">{intake.error&&<p role="alert">{t(intake.error)}</p>}<button type="button" onClick={intake.refresh}>{t('刷新交付登记')}</button><label>{t('已启用的稿件交付')}<select value={deliveryId} onChange={e=>{setLocalDelivery(e.target.value);if(writing)onWritingDelivery?.(e.target.value)}}><option value="">{t('请选择稿件交付')}</option>{deliveries.map(d=><option key={d.id} value={d.id}>{t(deliveryLabels[d.kind])}</option>)}</select></label>{!intake.loading&&!intake.error&&intake.data&&(!deliveries.length||p.preferredDeliveryKind&&!deliveries.some(d=>d.kind===p.preferredDeliveryKind))&&<div className="journey-intro"><p>{t('先在需求中勾选需要的 SCI 或毕业论文服务并保存，再回来选择写作材料。')}</p>{p.onManageServices&&<button type="button" onClick={p.onManageServices}>{t('添加或调整写作需求')}</button>}</div>}</section>}

 <OnFirstVisit active={findings}>
   <ResearchFindings readerView={p.analysisOnly} projectId={p.projectId} active={findings} initialProcessedId={p.analysis.processedId} initialFindingSetId={p.analysis.findingSetId} initialFindingVersionId={p.analysis.findingVersionId} onWriting={writingEnabled?p.onWritingSource:undefined} onReport={source=>{if(p.sectionBlocked?.('artifacts'))return;setReportFinding(source);p.onArtifact({view:'research-reports',artifactId:'',kind:'',page:1})}} registerLeaveGuard={p.registerLeaveGuard}/>
 </OnFirstVisit>
 <ResearchFigureComposer readerView={p.analysisOnly} onWriting={writingEnabled?p.onWritingSource:undefined} projectId={p.projectId} active={figures} selectedId={p.artifact.view==='research-figures'?p.artifact.artifactId:''} onSelect={id=>p.onArtifact({view:'research-figures',artifactId:id,kind:'',page:1})} registerLeaveGuard={p.registerLeaveGuard}/>
 <OnFirstVisit active={reports}>
   <ResearchReport reportReturn={p.artifact.reportReturn} readerView={p.analysisOnly} canCreate initialFinding={reportFinding??undefined} onWriting={writingEnabled?p.onWritingSource:undefined} projectId={p.projectId} active={reports} selectedId={p.artifact.view==='research-reports'?p.artifact.artifactId:''} onSelect={id=>p.onArtifact({view:'research-reports',artifactId:id,kind:'',page:1})} registerLeaveGuard={p.registerLeaveGuard}/>
 </OnFirstVisit>
 {deliveries.map(d=><ResearchWritingHandoff outputLanguage={p.outputLanguage} incomingSource={p.writingSource} onReturnSource={p.onReturnSource} key={d.id} projectId={p.projectId} deliveryId={d.id} active={writing&&deliveryId===d.id} onCandidate={id=>{setCandidate(id);p.onCandidate(id)}} registerLeaveGuard={p.registerLeaveGuard}/>)}
 {review&&!candidate&&<p>{t('生成事实候选后在这里核对，正式稿件在显式发布后建立。')}</p>}{candidate&&<OnFirstVisit active={review}>
   <ResearchCandidateReview key={candidate} projectId={p.projectId} candidateId={candidate} active={review} onPublished={p.onPublished} registerLeaveGuard={p.registerLeaveGuard}/>
 </OnFirstVisit>}
 {p.projectType==='research'&&<OnFirstVisit active={published}>
   <ResearchPublished projectId={p.projectId} active={published} manuscriptId={p.manuscriptId} revision={p.revision} view={p.manuscriptView} onView={p.onManuscriptView} onSelect={p.onPublished} onOpenTask={p.onOpenTask} registerLeaveGuard={p.registerLeaveGuard}/>
 </OnFirstVisit>}
 {schools&&delivery?.kind!=='thesis_draft'&&<p className="warning-panel">{t('请先明确选择已启用的毕业论文交付，再配置学校模板。')}</p>}
 {schoolDelivery && <OnFirstVisit active={schoolActive}>
   <SchoolTemplates key={schoolDelivery.id} projectId={p.projectId} active={schoolActive}
     navigation={p.schoolNavigation} onNavigate={p.onSchoolNavigate} registerLeaveGuard={p.registerLeaveGuard}/>
 </OnFirstVisit>}
 </>
}
