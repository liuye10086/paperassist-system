import {bulkEnrichmentReason} from './bulkEnrichment'
import ModuleViews,{ModuleView} from '../../shared/components/ModuleViews'
import PagedList from '../../shared/components/PagedList'
import {apiError,useI18n} from '../../shared/i18n'
import type {NativeDeliveryTarget} from '../analyst/NativeDeliveryArtifact'
import {stepLabels} from '../bioinformatics/bioPresentation'
import {bulkWorkflowViews, type AnalysisNavigation, type BulkWorkflowView} from '../projects/analysisViews'
import type {ProjectFile} from '../files/fileLibraryApi'
import useResearchDraft from '../research-results/useResearchDraft'
import {kindLabels} from './contracts'
import {useInsightRead} from './hooks'
import {ReadState} from './InsightShared'
import BulkSensitivity from './BulkSensitivity'
import BulkDelivery from './BulkDelivery'
import {
  bulkRoute, bulkWorkflowBase, bulkWorkflowLabels, bulkWorkflowStatuses, publishedBulkComparisons,
  type BulkSensitivityRequest, type BulkWorkflowItem, type BulkWorkflowOverview, type BulkWorkflowRefs,
} from './bulkWorkflow'
import './bulkWorkflow.css'

type Props = {
  projectId:string
  navigation:AnalysisNavigation
  active:boolean
  analysisOnly?:boolean
  allowNewAnalysis:boolean
  files:ProjectFile[]
  outputLanguage?:'zh-CN'|'en'
  onNavigate:(navigation:AnalysisNavigation)=>void
  onUpload?:()=>void
  deliveryTarget?:NativeDeliveryTarget
}

export function BulkWorkflowNav({view,nested,onNavigate}:{
  view:BulkWorkflowView; nested:boolean; onNavigate:(navigation:AnalysisNavigation)=>void
}) {
  const {t}=useI18n()
  if(nested)return <nav className="bulk-step-switch" aria-label={t('Bulk RNA-seq 工作流')}>
    <select aria-label={t('切换分析步骤')} value={view} onChange={event=>onNavigate(bulkRoute(event.target.value as BulkWorkflowView))}>
      {bulkWorkflowViews.map(key=><option key={key} value={key}>{t(bulkWorkflowLabels[key])}</option>)}
    </select>
    <button type="button" className="button-quiet" onClick={()=>onNavigate(bulkRoute(view))}>{t('返回步骤概览')}</button>
  </nav>
  return <nav className="analysis-page-tabs bulk-workflow-nav" aria-label={t('Bulk RNA-seq 工作流')}>
    {bulkWorkflowViews.map((key,index)=><button key={key} type="button" aria-current={key===view?'page':undefined}
      aria-pressed={key===view} onClick={()=>onNavigate(bulkRoute(key))}>
      <span aria-hidden="true">{index+1}</span>{t(bulkWorkflowLabels[key])}
    </button>)}
  </nav>
}

export default function BulkWorkflowWorkspace({projectId,navigation,active,analysisOnly,allowNewAnalysis,files,outputLanguage,onNavigate,onUpload,deliveryTarget}:Props) {
  const {t}=useI18n()
  const [reviewed,setReviewed]=useResearchDraft<BulkSensitivityRequest|{byComparison:Record<string,BulkSensitivityRequest>}|null>(
    projectId,'bulk-workflow-reviewed-sensitivity',()=>null)
  const sensitivity=reviewed?'byComparison' in reviewed?reviewed.byComparison:{[reviewed.baseline_version_id]:reviewed}:{}
  const overview=useInsightRead<BulkWorkflowOverview>(bulkWorkflowBase(projectId),active,false,
    data=>data.stages.some(stage=>[stage,...stage.items].some(item=>['queued','running'].includes(item.status))))
  const data=overview.data?.project_id===projectId?overview.data:null
  const view=navigation.bulkView??'design'
  const stage=data?.stages.find(item=>item.key===view)
  const dataStage=data?.stages.find(item=>item.key==='data')
  const qcStage=data?.stages.find(item=>item.key==='qc')
  const guided=analysisOnly&&!!navigation.entry
  const importRoute:AnalysisNavigation={view:'bio-datasets',fileId:'',bulkView:'data',...(guided?{intent:'bulk_import'}:{})}
  const pendingImport=guided&&dataStage&&['queued','running','waiting_confirmation'].includes(dataStage.status)&&dataStage.refs.import_id
  const publishedData=guided&&dataStage?.status==='succeeded'&&!!dataStage.refs.dataset_version_id&&!dataStage.stale
  const reusableQc=qcStage?.reusable_processed_refs?.processed_version_id
  const differentialSource=reusableQc??(!qcStage?.stale?qcStage?.refs.processed_version_id:null)
  const comparisons=publishedBulkComparisons(data?.comparisons??[])
  const comparison=comparisons.find(item=>!item.stale&&item.refs.result_version_id===data?.stages.find(s=>s.key==='delivery')?.refs.result_version_id)
  if(!active) return null
  const versions=stage&&<StageVersions {...{projectId,view,stage,onNavigate}}/>
  const readyDelivery=view==='delivery'&&comparisons.some(item=>!item.stale)
  return <section className="bulk-workflow-body">
    <header className="analysis-section-heading">
      <h2>{t(bulkWorkflowLabels[view])}</h2>
      <button type="button" disabled={overview.loading} onClick={overview.refresh}>{t('刷新步骤状态')}</button>
    </header>
    <ReadState {...overview}/>
    {overview.data&&!data&&<p role="alert">{t('固定来源身份不匹配，请重新打开。')}</p>}
    {!readyDelivery&&versions}
    {guided&&view==='data'&&<div className="intake-actions bulk-data-actions">
      <button type="button" className={publishedData||pendingImport?'button-quiet':'button-primary'} disabled={overview.loading||!allowNewAnalysis} onClick={()=>onNavigate(importRoute)}>{t('导入并核对 Bulk 矩阵')}</button>
      {publishedData&&<button type="button" className="button-primary" onClick={()=>onNavigate(bulkRoute('qc'))}>{t('继续到样本质控')}</button>}
      {pendingImport&&<button type="button" className="button-primary" onClick={()=>onNavigate({view:'bio-import',fileId:'',bulkView:'data',importId:pendingImport})}>{t('继续核对本次导入')}</button>}
    </div>}
    <div className="intake-actions">
      {view==='data'&&!guided&&<>
        {onUpload && <button type="button" onClick={onUpload}>{t('上传 counts 矩阵与样本表')}</button>}
        <button type="button" onClick={()=>onNavigate(importRoute)}>{t('导入并核对 Bulk 矩阵')}</button>
      </>}
      {view==='qc'&&differentialSource&&
        <button type="button" className="button-primary" onClick={()=>onNavigate(bulkRoute('differential'))}>{t('继续到差异分析')}</button>}
      {view==='qc'&&dataStage?.refs.dataset_id&&dataStage.refs.dataset_version_id&&allowNewAnalysis&&
        <button type="button" className={guided&&!differentialSource&&!qcStage?.refs.analysis_run_id?'button-primary':undefined} onClick={()=>onNavigate({view:'bio-dataset',fileId:'',bulkView:'qc',
          datasetId:dataStage.refs.dataset_id!,versionId:dataStage.refs.dataset_version_id!})}>{t('从当前数据集配置质控')}</button>}
      {view==='differential'&&differentialSource&&allowNewAnalysis&&
        <button type="button" className={guided?'button-primary':undefined} onClick={()=>onNavigate({view:'bio-insights',fileId:'',bulkView:'differential',
          processedId:differentialSource})}>{t('从当前质控版本配置差异分析')}</button>}
      {view==='functional'&&<>
        {comparison&&allowNewAnalysis&&<button type="button" onClick={()=>onNavigate({view:'bio-insight-result',fileId:'',bulkView:'functional',
          resultVersionId:comparison.refs.result_version_id!})}>{t('从当前比较配置 ORA 或 GSEA')}</button>}
        <button type="button" onClick={()=>onNavigate({view:'bio-resources',fileId:'',bulkView:'functional'})}>{t('管理固定功能与注释资源')}</button>
      </>}
    </div>
    {view==='differential'&&data&&<BulkSensitivity key={navigation.resultVersionId??'default'} projectId={projectId} comparisons={comparisons}
      initialId={navigation.resultVersionId} onReviewed={value=>setReviewed({byComparison:{...sensitivity,[value.baseline_version_id]:value}})}/>}
    {view==='delivery'&&data&&<BulkDelivery {...{projectId,comparisons,files,outputLanguage,onNavigate,sensitivity,deliveryTarget}}
      descendants={data.descendants} initialId={navigation.resultVersionId} location={navigation} reportContextId={navigation.reportContextId}/>}
    {readyDelivery&&versions}
  </section>
}

const versionKey = (refs:BulkWorkflowRefs) => refs.result_version_id??refs.insight_run_id??refs.plan_version_id??
  refs.processed_version_id??refs.analysis_run_id??refs.recipe_version_id??refs.observation_map_version_id??refs.dataset_version_id??
  refs.import_id??refs.setup_id??refs.design_version_id??refs.resource_version_id??refs.task_id??refs.dataset_id
const staleLabels:Record<string,string>={dataset_version:'数据集版本已变更',design_version:'研究设计版本已变更',
  observation_map_version:'样本对应版本已变更',recipe_version:'质控设置已变更',plan_version:'分析计划版本已变更',resource_version:'功能资源版本已变更'}
const workflowItemLabels:Record<string,string>={...kindLabels,design:'研究设计',import:'导入与检查',observation_map:'样本对应表',
  analysis:'质控运行',recipe:'质控设置',resource:'功能与注释资源'}
const workflowStepLabels:Record<string,string>={...stepLabels,filter:'样本与特征过滤'}
const workflowStepLabel=(key:string)=>workflowStepLabels[key]??(/[\u4e00-\u9fff]/.test(key)?key:'其他处理步骤')
const qcReasons:Record<string,string>={
  insufficient_complete_nonconstant_features_or_samples:'样本不足，或没有足够的非恒定完整特征。',
  insufficient_complete_features:'完整特征数量不足',
  insufficient_samples:'可用样本数量不足',
}
function workflowReason(reason:string){
  const label=qcReasons[reason]??bulkEnrichmentReason(reason)
  return /^[a-z][a-z0-9_]+$/i.test(label)?'请在任务详情中核对原因。':label
}
const statusLabel=(item:{status:string;operation?:'save'|'confirm'}) => item.operation==='save'?'已保存':
  item.operation==='confirm'?'已确认':bulkWorkflowStatuses[item.status]??'待核对'

function StageVersions({projectId,view,stage,onNavigate}:{
  projectId:string;view:BulkWorkflowView;stage:BulkWorkflowOverview['stages'][number];onNavigate:Props['onNavigate']
}) {
  const {t,locale}=useI18n()
  const currentId=versionKey(stage.refs)
  const current=stage.items.find(item=>currentId&&versionKey(item.refs)===currentId)
  const history=stage.items.filter(item=>item!==current)
  return <section className="analysis-detail bulk-stage-summary" aria-label={t('当前流程状态')}>
    <h3>{t('当前流程状态')} <span data-state={stage.status}>{t(statusLabel(stage))}</span></h3>
    <ModuleViews key={view} lazy label={t('步骤状态视图')}>
      <ModuleView id="current" title={t('当前版本')}>
        <VersionFreshness stale={stage.stale} reasons={stage.stale_reasons}/>
        {current?.label&&<p>{current.label}</p>}
        {current?.created_at&&<p>{t('记录时间')} · <time dateTime={current.created_at}>{new Date(current.created_at).toLocaleString(locale)}</time></p>}
        <Outcome reason={stage.reason} errorCode={current?.error_code}/>
        {stage.status==='dependency_blocked'&&stage.depends_on.length>0&&<div className="intake-actions">
          {stage.depends_on.map(key=><button type="button" key={key} onClick={()=>onNavigate(bulkRoute(key))}>{t(bulkWorkflowLabels[key])}</button>)}
        </div>}
        <VersionActions {...{projectId,view,onNavigate}} refs={stage.refs}/>
        {view==='qc'&&stage.reusable_processed_refs?.processed_version_id&&stage.reusable_processed_refs.processed_version_id!==stage.refs.processed_version_id&&<>
          <p>{t('已有可继续使用的质控结果。')}</p>
          <VersionActions {...{projectId,view,onNavigate}} refs={stage.reusable_processed_refs}/>
        </>}
      </ModuleView>
      {!!current?.steps?.length&&<ModuleView id="steps" title={t('实际步骤状态和缺口')}>
        <PagedList items={current.steps}>{rows=><ul>{rows.map(step=><li key={step.key}>{t(workflowStepLabel(step.key))} · {t(bulkWorkflowStatuses[step.status]??'待核对')}
          {step.reason&&<> · {t(workflowReason(step.reason))}</>}
        </li>)}</ul>}</PagedList>
      </ModuleView>}
      {history.length>0&&<ModuleView id="history" title={`${t('固定版本与历史记录')} · ${history.length}`}>
        <PagedList items={history} pageSize={6}>{(rows,start)=><ul className="bulk-history-list">{rows.map((item,index)=><li key={`${item.kind}:${versionKey(item.refs)??start+index}`}>
          <strong>{item.label||t(workflowItemLabels[item.kind]??'历史记录')}</strong>
          {' · '}{t(statusLabel(item))}
          {item.created_at&&<> · <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString(locale)}</time></>}
          <VersionFreshness stale={item.stale} reasons={item.stale_reasons} historical/>
          <Outcome reason={item.reason} errorCode={item.error_code}/>
          <VersionActions {...{projectId,view,onNavigate}} refs={item.refs}/>
        </li>)}</ul>}</PagedList>
      </ModuleView>}
    </ModuleViews>
  </section>
}

function Outcome({reason,errorCode}:{reason?:string|null;errorCode?:string|null}) {
  const {t}=useI18n()
  if(errorCode) return <p role="status">{t(apiError({code:errorCode},'执行失败'))}</p>
  return reason?<p>{t(workflowReason(reason))}</p>:null
}

function VersionFreshness({stale,reasons,historical=false}:{stale:boolean;reasons:BulkWorkflowItem['stale_reasons'];historical?:boolean}) {
  const {t}=useI18n()
  if(!stale) return null
  return <div className="warning-panel"><p>{t(historical?'此历史版本使用旧依赖，固定结果仍可读取。':'当前流程已过期，原固定版本仍可读取。')}</p>
    {reasons.length>0&&<ul>{reasons.map(reason=><li key={`${reason.kind}:${reason.version_id}`}>
      {t(staleLabels[reason.kind]??'分析来源已变更')}
    </li>)}</ul>}
  </div>
}

function VersionActions({projectId,view,refs,onNavigate}:{
  projectId:string;view:BulkWorkflowView;refs:BulkWorkflowRefs;onNavigate:Props['onNavigate']
}) {
  const {t}=useI18n()
  const route=(next:Omit<AnalysisNavigation,'fileId'|'bulkView'>)=>onNavigate({...next,fileId:'',bulkView:view})
  return <div className="intake-actions">
    {view==='data'&&refs.import_id&&<button type="button" onClick={()=>route({view:'bio-import',importId:refs.import_id!})}>{t('打开导入核对记录')}</button>}
    {view==='data'&&refs.dataset_id&&refs.dataset_version_id&&<button type="button" onClick={()=>route({view:'bio-dataset',datasetId:refs.dataset_id!,versionId:refs.dataset_version_id!})}>{t('打开固定数据集版本')}</button>}
    {view==='qc'&&refs.setup_id&&<button type="button" onClick={()=>route({view:'bio-analysis-setup',setupId:refs.setup_id!})}>{t('打开质控设置')}</button>}
    {view==='qc'&&refs.analysis_run_id&&<button type="button" onClick={()=>route({view:'bio-analysis',runId:refs.analysis_run_id!})}>{t('打开质控运行')}</button>}
    {view==='qc'&&refs.processed_version_id&&<button type="button" onClick={()=>route({view:'bio-result',processedId:refs.processed_version_id!,tab:'qc'})}>{t('打开固定质控结果')}</button>}
    {view==='functional'&&refs.resource_version_id&&<button type="button" onClick={()=>route({view:'bio-resources',resourceVersionId:refs.resource_version_id!})}>{t('打开固定资源版本')}</button>}
    {['differential','functional','delivery'].includes(view)&&refs.plan_id&&refs.plan_version_id&&
      <button type="button" onClick={()=>route({view:'bio-insight-plan',planId:refs.plan_id!,planVersionId:refs.plan_version_id!})}>{t('打开固定计划')}</button>}
    {refs.insight_run_id&&<button type="button" onClick={()=>route({view:'bio-insight-plan',runId:refs.insight_run_id!})}>{t('打开分析运行')}</button>}
    {refs.result_version_id&&<button type="button" onClick={()=>route({view:'bio-insight-result',resultVersionId:refs.result_version_id!})}>{t('查看固定结果')}</button>}
    {refs.task_id&&<a href={`#project=${encodeURIComponent(projectId)}&section=tasks&task=${encodeURIComponent(refs.task_id)}`}>{t('查看任务进度与恢复')}</a>}
  </div>
}
