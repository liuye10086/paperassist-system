import DelayedStatus from '../../shared/components/DelayedStatus'
import { OnFirstVisit } from '../../shared/components/OnFirstVisit'
import { AnalysisSetup, BioImports, BioInsightsWorkspace, ProjectRequirements } from './projectPanels'
import BulkWorkflowWorkspace,{BulkWorkflowNav} from '../bio-insights/BulkWorkflowWorkspace'
import {bulkRoute,continueBulkRoute} from '../bio-insights/bulkWorkflow'
import {isInsightView} from '../bio-insights/state'
import {STANDARD_REQUEST_TIMEOUT_MS} from '../../shared/api/requestTimeouts'
import BioUpload from '../bioinformatics/BioUpload'
import BioReaderReportWorkspace from '../bio-reader-reports/BioReaderReportWorkspace'
import type { AnalysisNavigation } from './analysisViews'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { onApiSessionChanged } from '../../shared/api/client'
import { useI18n } from '../../shared/i18n'
import BatchUpload from '../files/BatchUpload'
import ExcelPreview from '../files/ExcelPreview'
import type { SavedPreviewState } from '../files/ExcelPreview'
import ProjectFileLibrary from '../files/ProjectFileLibrary'
import { fileRequest, isAnalysisWorkbook } from '../files/fileLibraryApi'
import type { ProjectFile } from '../files/fileLibraryApi'
import type { PreparedDatasetAnalysisSource } from '../analysis/datasetSource'
import { PreparedAnalysisContext } from '../datasetPreparation/preparedAnalysisContext'
import type { ProjectSection } from './WorkspaceShell'
import type { ResourceNavigation } from './resourceViews'
import type { RegisterLeaveGuard } from './useDraftLeaveGuard'
import {singleCellMtxFiles} from '../bioinformatics/singleCellMtxFiles'
import AnalysisGuide from './AnalysisGuide'
import AnalysisEntryContext from './AnalysisEntryContext'
import {analysisScopes,filePreparation} from './analysisEntryState'
import type {Intake,Version} from '../research-intake/contracts'
import {projectBase,useResearchRead} from '../research-results/api'
import useResearchDraft from '../research-results/useResearchDraft'
import useEntryImports from './useEntryImports'
import './projectUpload.css'
import './projectAnalysis.css'
import UploadQuality from './UploadQuality'
import { AnalystMaterialsRequest } from '../analyst/AnalystProgress'
import type { AnalystWorkspace } from '../analyst/useAnalystWorkspace'
import type { NativeDeliveryTarget } from '../analyst/NativeDeliveryArtifact'

type Props = { researchTopic?:string; analysisOnly?:boolean; assigned?:boolean; assignmentRevision?:number; onDeliveries?:()=>void; analystWorkspace?:AnalystWorkspace; headerAction?:ReactNode; allowNewAnalysis?:boolean; savedRequirement?:Version|null; onRequirements?: (panel?:'materials') => void; projectId: string; onSaved: () => void; section: ProjectSection; onSectionChange: (section: ProjectSection) => void; active?: boolean; outputLanguage?:'zh-CN'|'en'; bulkOverviewRevision?:number
  onBackToResults?: () => void
  navigationSequence?: number
  analysisNavigation?: AnalysisNavigation; onAnalysisNavigate?: (next:AnalysisNavigation)=>void; resourceNavigation?: ResourceNavigation; onResourceNavigate?: (next: ResourceNavigation) => void; registerLeaveGuard?: RegisterLeaveGuard }

function ResourceScope({ projectId, onSaved, section, onSectionChange, active = true, ...navigationProps }: Props) {
  const { t } = useI18n()
  const [unavailable, setUnavailable] = useState(false)
  const denied = useCallback(() => setUnavailable(true), [])
  useEffect(() => onApiSessionChanged(denied), [denied])
  if (unavailable) return <p role="alert" className="error-panel">{t('项目不存在或无权访问。')}</p>
  return <ResourceContent projectId={projectId} onSaved={onSaved} section={section} onSectionChange={onSectionChange} active={active} onUnavailable={denied} {...navigationProps} />
}

function ResourceContent({ researchTopic, projectId, onSaved, section, onSectionChange, onUnavailable, active, resourceNavigation, onResourceNavigate, registerLeaveGuard, analysisNavigation, onAnalysisNavigate, onRequirements, onDeliveries, analystWorkspace, headerAction, onBackToResults, assignmentRevision, savedRequirement, allowNewAnalysis=true, outputLanguage, bulkOverviewRevision=0, navigationSequence=0, analysisOnly=false, assigned=false }: Props & { onUnavailable: () => void }) {
  const { t } = useI18n()
  const [localNavigation, setLocalNavigation] = useState<ResourceNavigation>({ view: 'list', fileId: '' })
  const [uploadKind, setUploadKind] = useResearchDraft<'documents'|'bio'>(projectId,'resource-upload-kind',()=> 'documents')
  const navigation = resourceNavigation ?? localNavigation
  function navigate(next: ResourceNavigation) { if (onResourceNavigate) onResourceNavigate(next); else setLocalNavigation(next) }
  function openMaterials() { navigate({ view: 'list', fileId: '' }) }
  const [localAnalysis,setLocalAnalysis]=useState<AnalysisNavigation>({view:'overview',fileId:''})
  const analysis=analysisNavigation??localAnalysis
  function navigateAnalysis(next:AnalysisNavigation){(onAnalysisNavigate??setLocalAnalysis)(continueBulkRoute(analysis,next))}
  const analysisActive=!!active&&section==='analysis'
  const [requestedSource, setRequestedSource] = useState<PreparedDatasetAnalysisSource>()
  const consumeRequestedSource = useCallback(() => setRequestedSource(undefined), [])
  // Routing and the explicit version choice are batched. Drop the choice immediately
  // if a leave guard rejected the route, or the user opened another file or view.
  if (requestedSource && (!analysisActive || analysis.view !== 'setup' || analysis.fileId !== requestedSource.file_id)) {
    setRequestedSource(undefined)
  }
  const bulkHome=analysis.view==='bulk-workflow'
  const intake=useResearchRead<Intake>(`${projectBase(projectId)}/research-intake`,Boolean(active)&&(section==='analysis'||section==='files'))
  const fixed=useResearchRead<Version>(analysis.entry?`${projectBase(projectId)}/requirements/${encodeURIComponent(analysis.entry.requirementVersionId)}`:'',analysisActive&&!!analysis.entry)
  const eligible=(version:Version|null|undefined)=>version&&(!assigned||version.operation==='confirm')&&(!version.project_id||version.project_id===projectId)?version:null
  const saved=eligible(savedRequirement),read=eligible(intake.data?.current_requirement)
  const current=saved&&saved.version>=(read?.version??0)?saved:read
  const fixedVersion=fixed.data?.id===analysis.entry?.requirementVersionId?eligible(fixed.data):null
  const fixedError=fixed.error||(fixed.data&&!fixedVersion?'固定需求读取失败，请重试。':'')
  const requirement=analysis.entry?fixedVersion:current
  const requirementPending=analysis.entry ? !fixedVersion&&!fixedError : !current&&!intake.data&&!intake.error
  const entryAvailable=!analysis.entry||!!fixedVersion&&!fixedError&&analysisScopes(fixedVersion).some(s=>s.id===analysis.entry?.scopeItemId)
  const deliveryTarget:NativeDeliveryTarget|undefined=assigned&&assignmentRevision!==undefined?{assignmentRevision,onDeliveries}:undefined
  function openResource(next: ResourceNavigation) {
    if (!onResourceNavigate) onSectionChange('files')
    navigate(next)
  }
  function openFile(id: string) { openResource({view:'detail',fileId:id}) }
  const insightView=isInsightView(analysis.view)
  const readerReportView=analysis.view==='bio-reader-report'
  const bioView=analysis.view.startsWith('bio-')&&!insightView&&!readerReportView
  const researchView=analysis.view==='research-findings'
  const filesActive = Boolean(active) && section === 'files'
  const qualityBioActive = filesActive && navigation.view === 'quality' && !!navigation.bio
  const sharedBioActive = qualityBioActive || analysisActive && bioView && entryAvailable
  const desiredBio = qualityBioActive ? navigation.bio! : analysis
  const [retainedBio, setRetainedBio] = useState({ navigation: desiredBio, qualityMode: qualityBioActive })
  if (sharedBioActive && (retainedBio.navigation !== desiredBio || retainedBio.qualityMode !== qualityBioActive)) {
    setRetainedBio({ navigation: desiredBio, qualityMode: qualityBioActive })
  }
  function navigateBio(next: AnalysisNavigation) {
    if (section === 'files' && next.view === 'bio-insight-result' && next.bulkPanel) {
      if (onAnalysisNavigate) onAnalysisNavigate(next)
      else { setLocalAnalysis(next); onSectionChange('analysis') }
      return
    }
    if (section === 'files') navigate({view:'quality',fileId:'',bio:next})
    else navigateAnalysis(next)
  }
  const [attempt, setAttempt] = useState(0)
  const needsFiles = filesActive || analysisActive
  const fileRead = useMemo(() => ({ projectId, needsFiles, attempt }), [projectId, needsFiles, attempt])
  const [settled, setSettled] = useState<{
    request: typeof fileRead; section: ProjectSection; files: ProjectFile[]; error: string
  } | null>(null)
  const files = settled?.request.projectId === projectId ? settled.files : []
  // Materials and analysis share a verified list. Parsing and failed reads need another check on entry.
  const incomplete = files.some(file => file.parse_status !== 'parsed' && file.parse_status !== 'stored')
  const loading = needsFiles && (settled?.request !== fileRead || (settled.section !== section && (incomplete || !!settled.error)))
  const error = !loading && settled?.request === fileRead ? settled.error : ''
  const imports=useEntryImports(projectId,Boolean(active)&&(section==='files'||section==='analysis')&&files.some(file=>file.parse_status==='stored'),section==='analysis'?analysis.view:navigation.view)
  const requestedTypes=current?analysisScopes(current).filter(scope=>scope.id.startsWith('customer.type.')):[]
  const assignedOverview=assigned && section==='analysis' && !analysis.entry && analysis.view==='overview'
  const guidedRna=assignedOverview && requestedTypes.some(({id})=>id==='customer.type.single_cell'||id==='customer.type.bulk')
  const guidedOverview=assignedOverview && requestedTypes.length===1 && (guidedRna||requestedTypes[0].id==='customer.type.excel_statistics')
  const linkedOriginal=analysis.entry&&entryAvailable&&['bio','single_cell_import'].includes(analysis.intent??'')&&
    fixedVersion?.material_refs?.some(ref=>ref.file_id===analysis.fileId&&ref.availability==='provided')&&
    files.some(file=>file.id===analysis.fileId&&file.parse_status==='stored')
  const suggestTriplet=assigned&&analysis.intent==='single_cell_import'&&!analysis.fileId&&entryAvailable
  const initialFileIds=linkedOriginal?[analysis.fileId]:suggestTriplet?singleCellMtxFiles(files).map(file=>file.id):undefined
  const mappingFiles=assigned?files.filter(file=>
    isAnalysisWorkbook(file) ||
    file.file_type==='bio_component'&&/\.(csv|tsv)$/i.test(file.filename)&&!/^(features|genes|barcodes)\.tsv$/i.test(file.filename)
  ):undefined
  const design=intake.data?.current_design
  const sampleDesignId=Array.isArray(design?.content.samples)&&design.content.samples.length?design.id:undefined
  const [uploadVersion, setUploadVersion] = useState(0)
  const [busy, setBusy] = useState(false)
  const [requestView, setRequestView] = useState<{section:ProjectSection; sequence:number} | null>(null)
  const atRequest = requestView?.section === section && requestView.sequence === navigationSequence
  const [opened, setOpened] = useState<{ id: string; request: number } | null>(null)
  const [previewState, setPreviewState] = useState<SavedPreviewState | null>(null)
  const openSequence = useRef(0)
  if (navigation.view === 'preview' && navigation.fileId && opened?.id !== navigation.fileId) {
    setPreviewState({ id: navigation.fileId, status: 'loading' })
    setOpened({ id: navigation.fileId, request: 0 })
  }

  function refresh() { setAttempt(value => value + 1) }
  useEffect(() => {
    if (!loading) return
    const controller = new AbortController()
    let live = true
    const timeout = window.setTimeout(() => controller.abort(), STANDARD_REQUEST_TIMEOUT_MS)
    void fileRequest<ProjectFile[]>(`/api/v1/projects/${fileRead.projectId}/files`, controller.signal, onUnavailable)
      .then(result => {
        if (!Array.isArray(result)) throw new Error('format')
        if (!live || controller.signal.aborted) return
        setSettled({ request: fileRead, section, files: result, error: '' })
      })
      .catch(() => {
        if (live) setSettled(previous => ({
          request: fileRead, section, files: previous?.request.projectId === fileRead.projectId ? previous.files : [],
          error: '文件列表读取失败，请确认后端服务正常后重试。',
        }))
      })
      .finally(() => window.clearTimeout(timeout))
    return () => { live = false; controller.abort(); window.clearTimeout(timeout) }
  }, [fileRead, loading, section, onUnavailable])

  function batchChanged() { setUploadVersion(value => value + 1); refresh(); onSaved() }
  function refreshMaterials(){refresh();imports.refresh()}
  function openUpload(){openResource({view:'upload',fileId:''})}
  function openBulkUpload(){setUploadKind('bio');openUpload()}
  const canContinueMaterials=!loading&&!error&&files.some(file=>file.parse_status==='stored'||file.parse_status==='parsed')
  function openTableQuality(fileId: string) {
    const tableEntry = analysis.intent === 'table' ? analysis.entry : undefined
    openResource({view:'quality', fileId, tableEntry})
  }
  function tableSetup(): AnalysisNavigation {
    const {fileId, tableEntry} = navigation
    return tableEntry ? {view:'setup', fileId, entry:tableEntry, intent:'table'} : {view:'setup', fileId}
  }
  const mayOpenTable = filesActive && allowNewAnalysis && !onBackToResults && !loading && !error
    && (navigation.tableEntry || !analysis.entry || analysis.intent === 'table') && files.some(file =>
      file.id === navigation.fileId && isAnalysisWorkbook(file))
  function openPreparedAnalysis(source: PreparedDatasetAnalysisSource) {
    if (!mayOpenTable || source.file_id !== navigation.fileId) return
    const next = tableSetup()
    setRequestedSource(source)
    if (onAnalysisNavigate) onAnalysisNavigate(next)
    else { setLocalAnalysis(next); onSectionChange('analysis') }
  }
  const canRequestMaterials = analystWorkspace && analystWorkspace.value?.status !== 'delivered'
    && (analystWorkspace.value?.requirement || atRequest)
  const materialsRequestOpen = !onBackToResults && atRequest && !!canRequestMaterials
  const qualityPanel = <UploadQuality analysisOnly={analysisOnly} files={files} loading={loading} error={error} onReload={refreshMaterials} onNavigate={openResource}/>
  const materialActions = analysisOnly && !onBackToResults && <nav className="analyst-material-actions" aria-label={t('分析员工作视图')}>
    {materialsRequestOpen
      ? <button type="button" onClick={() => setRequestView(null)}>{t(section === 'files' ? '返回客户资料' : '返回执行分析')}</button>
      : <>
        {section === 'files'
          ? <button type="button" onClick={() => navigateAnalysis(navigation.tableEntry ? tableSetup() : analysis)}>{t('返回执行分析')}</button>
          : <button type="button" onClick={openMaterials}>{t('查看客户资料')}</button>}
        {canRequestMaterials && <button type="button" onClick={() => setRequestView({section,sequence:navigationSequence})}>{t('填写补料说明')}</button>}
      </>}
    {!guidedOverview && headerAction}
  </nav>
  return <div className={section === 'files' ? 'project-files-page' : `project-analysis-page analysis-workspace${bulkHome&&analysis.bulkView==='design'?' bulk-workflow-design':''}`} hidden={!active || !['files','analysis'].includes(section)}>
    {onBackToResults ? <header className="analyst-project-details-heading">
      <h1>{t('查看结果')}</h1>
      <div className="analyst-material-actions">
        <button type="button" className="button-quiet" onClick={onBackToResults}>{t('返回成果列表')}</button>
        {headerAction}
      </div>
    </header> : analysisOnly && <>
      <h1 className="visually-hidden">{t('执行分析')}</h1>
      {(materialsRequestOpen || section === 'analysis' && analysis.view !== 'overview') && materialActions}
    </>}
    {(analysisActive || filesActive) && materialsRequestOpen && analystWorkspace &&
      <AnalystMaterialsRequest projectId={projectId} workspace={analystWorkspace}/>}
    <OnFirstVisit active={filesActive}>
    <section hidden={section !== 'files' || materialsRequestOpen} aria-label={analysisOnly ? t('客户资料') : undefined}>
      <div className={analysisOnly ? 'analyst-execution-toolbar' : undefined}>
        <nav className="material-view-actions resource-view-nav" aria-label={t('材料视图')}>
          {!analysisOnly && <button type="button" aria-current={navigation.view === 'upload' ? 'page' : undefined} onClick={openUpload}>{t('上传文件')}</button>}
          <button type="button" aria-current={['list','detail','preview'].includes(navigation.view) ? 'page' : undefined} onClick={openMaterials}>{t('已上传文件')}</button>
          <button type="button" aria-current={navigation.view === 'quality' ? 'page' : undefined} onClick={() => navigate({view:'quality',fileId:''})}>{t('质量控制')}</button>
          {!analysisOnly && analysis.bulkView&&<button type="button" onClick={()=>navigateAnalysis(bulkRoute('data'))}>{t('返回 Bulk RNA-seq 工作流')}</button>}
        </nav>
        {!materialsRequestOpen && section === 'files' && materialActions}
      </div>
      <div className="resource-module-body" hidden={qualityBioActive}>
      {navigation.view === 'preview' && navigation.fileId && <div className="resource-subview-actions">
          <button type="button" onClick={() => navigate({ view: 'detail', fileId: navigation.fileId })}>{t('文件详情')}</button>
          <button type="button" disabled={busy} onClick={() => { setPreviewState({ id: navigation.fileId, status: 'loading' }); setOpened({ id: navigation.fileId, request: ++openSequence.current }) }}>{t('重新读取预览')}</button>
      </div>}
      {filesActive && navigation.view==='quality' && !navigation.fileId && !navigation.bio && qualityPanel}
      {navigation.view==='list'&&<section className="upload-preparation-summary" aria-label={t('材料准备状态')}>{imports.error&&<p role="alert">{t(imports.error)}</p>}{loading&&!files.length?<DelayedStatus>{t('正在核对材料状态……')}</DelayedStatus>:error?<p role="alert">{t(error)} <button type="button" onClick={refreshMaterials}>{t('重新读取材料')}</button></p>:<ul>{Object.entries(files.reduce<Record<string,number>>((counts,file)=>{const label=file.parse_status==='stored'&&imports.unknown?'材料状态尚未核实':filePreparation(file,imports.data??[]).label;counts[label]=(counts[label]??0)+1;return counts},{})).map(([label,count])=><li key={label}>{t(label)} · {count}</li>)}</ul>}</section>}
      {!analysisOnly && <OnFirstVisit active={filesActive && navigation.view === 'upload'}>
      <div className="upload-mode-bar" hidden={navigation.view !== 'upload'}>
        <div className="upload-kind-options" role="group" aria-label={t('选择上传材料类型')}>{([['documents','表格、报告与图片'],['bio','组学与生信数据包']] as const).map(([kind,label])=><button type="button" key={kind} aria-pressed={uploadKind===kind} onClick={()=>setUploadKind(kind)}>{t(label)}</button>)}</div>
      </div>
      <div className="resource-upload-panel" hidden={navigation.view !== 'upload' || uploadKind !== 'documents'}><BatchUpload embedded projectId={projectId} active={filesActive && navigation.view === 'upload' && uploadKind==='documents'} onUnavailable={onUnavailable} onChanged={batchChanged} registerLeaveGuard={registerLeaveGuard} /></div>
      <div className="resource-upload-panel" hidden={!filesActive||navigation.view!=='upload'||uploadKind!=='bio'}><BioUpload embedded active={filesActive&&navigation.view==='upload'&&uploadKind==='bio'} projectId={projectId} onChanged={batchChanged} registerLeaveGuard={registerLeaveGuard}/></div>
      </OnFirstVisit>}
      <PreparedAnalysisContext.Provider value={mayOpenTable ? openPreparedAnalysis : null}>
      <ProjectFileLibrary projectId={projectId} active={filesActive} allowLifecycle={!assigned} uploadVersion={uploadVersion} busy={busy} resourceNavigation={navigation} onResourceNavigate={navigate} registerLeaveGuard={registerLeaveGuard} onReloadMaterials={refreshMaterials}
        previewState={previewState} onUnavailable={onUnavailable} onPreview={id => {
          setPreviewState({ id, status: 'loading' }); setOpened({ id, request: ++openSequence.current })
          navigate({ view: 'preview', fileId: id })
        }} />
      </PreparedAnalysisContext.Provider>
      <div className="resource-upload-panel" hidden={navigation.view !== 'preview'}>
        <OnFirstVisit active={filesActive && navigation.view === 'preview'}><ExcelPreview embedded projectId={projectId} savedFile={opened} uploadVisible={false} onUnavailable={onUnavailable} onBusyChange={setBusy} onSavedPreviewChange={setPreviewState} /></OnFirstVisit>
      </div>
      {!analysisOnly && ['upload','list','detail','preview'].includes(navigation.view)&&<footer className="upload-preparation-summary" aria-label={t('上传后的下一步')}>
        {loading?<DelayedStatus>{t('正在核对材料状态……')}</DelayedStatus>:error?<p>{t('材料状态尚未核实，请重新读取材料后继续。')}</p>:canContinueMaterials?<>
          <p>{t(files.some(file=>file.parse_status==='stored')?'原件已保存，待导入核对；先选择分析，再继续核对材料与参数。':'材料已保存，可以选择本次分析并核对参数。')}</p>
          <div className="intake-actions">{current&&analysisScopes(current).length>0
            ? <button type="button" className="button-primary" onClick={()=>{navigateAnalysis(analysis);onSectionChange('analysis')}}>{t('继续本次分析')}</button>
            : onRequirements&&<button type="button" className="button-primary" onClick={()=>onRequirements?.()}>{t('下一步：选择分析')}</button>}</div>
        </>:<p>{t(files.length?'材料仍在解析或解析失败，请先查看材料状态。':'请先上传本次分析所需材料。')}</p>}
      </footer>}
      </div>
    </section>
    </OnFirstVisit>
    <OnFirstVisit active={analysisActive}>
    <div className={bioView?'analysis-content analysis-bio-header':'analysis-content'} hidden={section !== 'analysis' || materialsRequestOpen}>
      <nav hidden={!!onBackToResults||analysis.view==='overview'||!!analysis.entry} className="analysis-overview-nav" aria-label={t('分析工作区')}>
        <button type="button" onClick={()=>navigateAnalysis({view:'overview',fileId:analysis.fileId,entry:analysis.entry,intent:analysis.intent})}>← {t('返回分析入口')}</button>
      </nav>
      <div className={analysis.bulkView&&entryAvailable&&!bulkHome?'bulk-step-context':'analysis-context-row'}>
        {analysis.bulkView&&entryAvailable&&<BulkWorkflowNav view={analysis.bulkView} nested={!bulkHome} onNavigate={navigateAnalysis}/>}
        <AnalysisEntryContext navigation={analysis} version={fixedVersion} current={current} loading={fixed.loading} error={fixedError} files={files} filesUnknown={loading||!!error||imports.unknown} imports={imports.data??[]} onReload={fixed.refresh} onNavigate={navigateAnalysis} onFile={openFile}/>
      </div>
      <div className="analysis-module-body" hidden={bioView}>
      {analysis.bulkView&&entryAvailable&&<BulkWorkflowWorkspace key={bulkOverviewRevision} {...{projectId,analysisOnly,allowNewAnalysis,files,outputLanguage,deliveryTarget}}
        navigation={analysis} active={analysisActive&&bulkHome} onNavigate={navigateAnalysis} onUpload={analysisOnly ? undefined : openBulkUpload}/>}
      <BioInsightsWorkspace analysisOnly={analysisOnly} allowExternalEvidenceRegistration={!assigned} allowNewAnalysis={allowNewAnalysis} deliveryTarget={deliveryTarget} projectId={projectId} navigation={analysis} onNavigate={navigateAnalysis} active={analysisActive&&insightView&&entryAvailable} registerLeaveGuard={registerLeaveGuard}/>
      {analysisActive&&readerReportView&&entryAvailable&&<BioReaderReportWorkspace key={projectId+':'+analysis.reportContextId}
       {...{projectId,deliveryTarget}} navigation={analysis}/>}
      <div className="analysis-overview-body" hidden={analysis.view!=='overview'}>
        <AnalysisGuide guidedRna={guidedRna} guidedOverview={guidedOverview}
          actions={analysisActive && analysis.view === 'overview' && !materialsRequestOpen && materialActions}
          quality={analysisOnly && analysisActive && analysis.view==='overview' && !analysis.entry && qualityPanel}
          embedded={analysisOnly} assigned={assigned} projectId={projectId} onUpload={analysisOnly ? undefined : openUpload} version={requirement} scopeId={analysis.entry?.scopeItemId} loading={analysisActive&&requirementPending} error={analysis.entry?fixedError:intake.error} onRefresh={analysis.entry?fixed.refresh:intake.refresh} files={files} filesLoading={loading} filesError={error} onReloadFiles={refreshMaterials} imports={imports.data??[]} importsUnknown={imports.unknown} importsError={imports.error} onFile={openFile} onNavigate={navigateAnalysis} onRequirements={onRequirements} onDeliveries={onDeliveries}/>
      </div>
      {!assigned&&<div hidden={analysis.view!=='research-request'}><OnFirstVisit active={analysisActive && analysis.view === 'research-request'}><ProjectRequirements projectId={projectId} files={files.filter((file):file is ProjectFile & {parse_status:'queued'|'parsing'|'parsed'|'failed'}=>file.parse_status!=='stored')} registerLeaveGuard={registerLeaveGuard}/></OnFirstVisit></div>}
      <div hidden={!entryAvailable||analysis.view==='overview'||analysis.view==='research-request'||bioView||insightView||researchView||readerReportView||bulkHome}>
      <AnalysisSetup tableScope={entryAvailable && analysis.intent==='table' ? analysis.entry?.scopeItemId : undefined}
        defaults={{question:researchTopic??'',output_language:outputLanguage??'zh-CN'}}
        requestedSource={allowNewAnalysis ? requestedSource : undefined} onRequestedSourceConsumed={consumeRequestedSource}
        active={analysisActive&&entryAvailable&&['setup','plan','profile','statistics','figure','explanation','report'].includes(analysis.view)} analysisOnly={analysisOnly} requireQuality={assigned} onOpenQuality={openTableQuality} projectId={projectId} files={files.filter((file):file is ProjectFile & {parse_status:'queued'|'parsing'|'parsed'|'failed'}=>file.parse_status!=='stored'&&file.file_type==='xlsx')} filesLoading={loading} filesError={error} onReloadFiles={refresh}
        onOpenFiles={analysisOnly ? undefined : () => onSectionChange('files')} stage={analysis.view==='overview'||analysis.view==='research-request'||analysis.view==='research-findings'||analysis.view.startsWith('bio-')||bulkHome?'setup':analysis.view as import('../analysis/analysisWorkflowContext').AnalysisStage} onStageChange={view=>navigateAnalysis({...analysis,view})} fileId={analysis.fileId} onFileChange={fileId=>navigateAnalysis({...analysis,fileId})} registerLeaveGuard={registerLeaveGuard} />
      </div>
    </div>
    </div>
    </OnFirstVisit>
    <div className={section==='files'?'resource-bio-body':'analysis-bio-body'} hidden={!sharedBioActive || materialsRequestOpen}>
      {qualityBioActive && navigation.bio?.view!=='bio-datasets' && <div className="resource-subview-actions"><button type="button" onClick={()=>navigateBio({view:'bio-datasets',fileId:''})}>{t('返回数据集与记录')}</button></div>}
      <BioImports sampleDesignId={sampleDesignId} mappingFiles={mappingFiles} analysisOnly={analysisOnly} allowCloud={!assigned} allowNewAnalysis={allowNewAnalysis} deliveryTarget={sharedBioActive?deliveryTarget:undefined}
        projectId={projectId} navigation={retainedBio.navigation} onNavigate={navigateBio} active={sharedBioActive} sectioned qualityMode={retainedBio.qualityMode}
        initialFileIds={qualityBioActive?undefined:initialFileIds} entryKey={qualityBioActive?undefined:analysis.entry?`${analysis.entry.requirementVersionId}:${analysis.entry.scopeItemId}`:undefined} registerLeaveGuard={registerLeaveGuard}/>
    </div>
  </div>
}

export default function ProjectResources(props: Props) { return <ResourceScope key={props.projectId} {...props} /> }
