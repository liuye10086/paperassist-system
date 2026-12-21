import DelayedStatus from '../../shared/components/DelayedStatus'
import PagedList from '../../shared/components/PagedList'
import {isTabularRaw} from './tabularContracts'
import type {BioConfirmationRequest} from './spatialContracts'
import BioQcSummary from './BioQcSummary'
import {useBioRead} from './spatialHooks'
import {apiError,useI18n} from '../../shared/i18n'
import type {AnalysisNavigation} from '../projects/analysisViews'
import type {RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import {projectBase} from './api'
import {BioChecks} from './BioDetails'
import {BioJson,BioMemberImage,BioSource,BioSpatialMembers,BioWriteStatus} from './BioSpatialShared'
import {hasCandidateConfirmation} from './contracts'
import type {BioRun} from './spatialContracts'
import {isRawBioSource} from './spatialContracts'
import useCandidateDecision from './useCandidateDecision'
import ModuleViews,{ModuleView} from '../../shared/components/ModuleViews'
import './bioLayout.css'
const qcCheckLabels:Record<string,string>={raw_hashes:'原始数据一致性',h5ad_roundtrip:'H5AD 读写核对'}
function runStatus(data:BioRun){
 const {status,phase}=data.task
 if(status==='queued')return phase==='parse'?'所选数据的质控任务正在排队。':'排队中，轮到此任务后开始分析。'
 if(status==='running')return phase==='parse'?'正在对所选数据运行质控。':'正在分析，完成后可继续查看结果。'
 if(status==='waiting_confirmation')return 'QC 候选待确认'
 if(status==='succeeded'&&data.result_source)return '处理版本已发布'
 if(status==='failed')return '运行失败；原件和历史版本保留。'
 if(status==='cancelled')return '分析已取消，原件和已有结果保留。'
 return '正在核对任务状态，请稍后重新读取。'
}
export default function BioAnalysisReview({projectId,runId,onNavigate,registerLeaveGuard}:{projectId:string;runId:string;onNavigate:(n:AnalysisNavigation)=>void;registerLeaveGuard?:RegisterLeaveGuard}){
 const {t}=useI18n(),base=projectBase(projectId),read=useBioRead<BioRun>(`${base}/bio-analysis-runs/${encodeURIComponent(runId)}`,v=>['queued','running'].includes(v.task.status)),data=read.value
 const tabular=!!data&&isTabularRaw(data.raw_source),singleCell=data?.raw_source.parser_version==='single_cell_import_v1'
 const current=data?.id===runId&&isRawBioSource(data.raw_source,projectId)?data:null
 function openResult(){
  const result=current?.result_source
  if(result)onNavigate({view:'bio-result',fileId:'',processedId:result.processed_dataset_version_id,tab:'qc'})
 }
 const {writer,key,disabled}=useCandidateDecision(projectId,'confirmation',current,read.reload,openResult,registerLeaveGuard)
 return <section className="bio-workspace bio-module-workspace">
  <header className="bio-workspace-header"><h2>{t(tabular?'定量分析运行与 QC 确认':singleCell?'单细胞分析运行':'空间分析运行与 QC 确认')}</h2><button type="button" disabled={writer.busy} onClick={read.reload}>{t('重新读取')}</button></header>
  {read.error&&<p role="alert">{t(read.error)}</p>}{!data&&!read.error&&<DelayedStatus>{t('正在读取固定版本……')}</DelayedStatus>}
  {data&&(data.id!==runId||!isRawBioSource(data.raw_source,projectId))&&<p role="alert">{t('固定来源身份不匹配，请重新打开。')}</p>}
  {data&&current&&<>
   <div className="bio-workspace-status"><p role="status">{t(runStatus(data))}</p><a href={`#project=${encodeURIComponent(projectId)}&section=tasks&task=${encodeURIComponent(data.task.id)}`}>{t('查看项目任务')}</a></div>
   {data.task.error_code&&<p role="alert">{t(apiError({code:data.task.error_code},'任务暂未完成，请查看处理说明。'))}</p>}
   {data.candidate&&<>
    <ModuleViews lazy label={t('QC 核对模块')}>
     <ModuleView id="overview" title={t('QC 概况')}><BioQcSummary summary={data.candidate.summary} observationLabel={tabular?'样本':singleCell?'细胞':'空间位点'} featureLabel={tabular?'特征':'基因'}/><BioChecks layout="table" checks={Object.entries(data.candidate.checks).map(([code,state])=>({name:qcCheckLabels[code]??'质量核对',status:state==='verified'?'passed':state}))}/></ModuleView>
     <ModuleView id="parameters" title={t('有效参数')}><p>{t('参数已用于本次 QC 候选，完整记录可在高级详情中展开。')}</p><section className="customer-advanced-details"><h4>{t('查看完整参数与 QC 记录')}</h4><BioJson value={data.candidate.effective_params}/><h3>{t('固定来源')}</h3><BioSource source={data.raw_source}/><h3>{t('完整 QC 记录')}</h3><BioJson value={data.candidate.summary}/></section></ModuleView>
     <ModuleView id="images" title={t('QC 图像')}><PagedList items={data.candidate.members.filter(m=>m.format==='png')} pageSize={4}>{page=>page.map(m=><BioMemberImage key={m.id} projectId={projectId} member={m}/>)}</PagedList></ModuleView>
     <ModuleView id="files" title={t('结果文件')}><BioSpatialMembers projectId={projectId} members={data.candidate.members}/></ModuleView>
    </ModuleViews>
    {hasCandidateConfirmation(data)&&<div className="bio-confirmation-actions">
     <p>{t('请核对过滤结果、未明确的设计信息和实际参数。继续后将使用此候选计算。')}</p>
     <button type="button" className="button-primary" key={key} disabled={disabled||!!read.error} onClick={()=>void writer.submit(`${base}/bio-analysis-runs/${encodeURIComponent(runId)}/confirm`,{task_revision:data.task.revision!,checkpoint_id:data.checkpoint_id!,wait_id:data.wait_id!,candidate_sha256:data.candidate!.sha256,expected_setup_revision:data.expected_setup_revision} satisfies BioConfirmationRequest)}>{t('确认此 QC 候选并继续计算')}</button>
    </div>}
   </>}
   {data.result_source&&data.task.status==='succeeded'&&<button type="button" className="button-primary" onClick={openResult}>{t(singleCell?'下一步：查看结果与 Word':'下一步：查看分析结果')}</button>}
  </>}<BioWriteStatus writer={writer}/>
 </section>
}
