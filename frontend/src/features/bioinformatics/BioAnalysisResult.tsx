import SingleCellRobustness,{type RepeatContext} from './SingleCellRobustness'
import SingleCellDirectStart from './SingleCellDirectStart'
import DelayedStatus from '../../shared/components/DelayedStatus'
import SingleCellAnnotationWorkspace from './SingleCellAnnotationWorkspace'
import SingleCellIntegrationResult from './SingleCellIntegrationResult'
import type {NativeDeliveryTarget} from '../analyst/NativeDeliveryArtifact'
import type {ReportLocation} from '../bio-reader-reports/navigation'
import {useBioReportContext} from '../bio-reader-reports/useBioReportContext'
import ProcessedReaderReport from './ProcessedReaderReport'
import TabularAnalysisResult from './TabularAnalysisResult'
import type {TabularProcessed} from './tabularContracts'
import BioQcSummary from './BioQcSummary'
import SingleCellQcResult from './SingleCellQcResult'
import BioMatrixPreview from './BioMatrixPreview'
import {useBioRead} from './spatialHooks'
import {useState} from 'react'
import {useI18n} from '../../shared/i18n'
import {bioResultTabs,type AnalysisEntryContext,type AnalysisNavigation,type BioResultTab} from '../projects/analysisViews'
import type {RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import {projectBase} from './api'
import BioAdvancedRecords from './BioAdvancedRecords'
import {isProcessedBioSource,type BioProcessed} from './spatialContracts'
import BioResultTable from './BioResultTable'
import BioSpatialResult from './BioSpatialResult'
import {BioFigureComposer} from './BioFigureDetail'
import ModuleViews,{ModuleView} from '../../shared/components/ModuleViews'
import {BioResultDownloads,BioResultFigures,BioResultSteps} from './BioResultPanels'
import {isTechnicalResultFile,resultTableLabels} from './bioPresentation'

const labels={qc:'QC 与过滤',embedding:'PCA / UMAP',clusters:'聚类',markers:'探索性 marker',spatial:'空间与人工注释',methods:'方法与复现'}
const resultKeys={
 qc:/qc|filter|observation|mapping|library_|single_cell_tool|decontx/,
 embedding:/pca|umap|embedding|hvg|integration_/,
 clusters:/cluster|cell_label|cell_sample|pseudobulk/,
 markers:/marker|feature/,
}
export default function BioAnalysisResult({projectId,processedId,tab,onNavigate,registerLeaveGuard,qualityMode=false,allowNewAnalysis=true,deliveryTarget,entry,location,reportContextId,active=true}:{
 projectId:string;processedId:string;entry?:AnalysisEntryContext;deliveryTarget?:NativeDeliveryTarget;tab:BioResultTab;
 onNavigate:(n:AnalysisNavigation)=>void;registerLeaveGuard?:RegisterLeaveGuard;qualityMode?:boolean;allowNewAnalysis?:boolean;
 location?:ReportLocation;reportContextId?:string;active?:boolean
}){
 const {t,locale}=useI18n(),read=useBioRead<BioProcessed|TabularProcessed>(`${projectBase(projectId)}/bio-processed-datasets/${encodeURIComponent(processedId)}`),data=read.value
 const [repeat,setRepeat]=useState<RepeatContext|null>(null)
 const fixed=useBioReportContext(projectId,reportContextId,active,context=>context.selection.kind==='processed'
  &&context.selection.processed_version_id===processedId&&(!context.selection.annotation_version_id||tab==='spatial'))
 const restored=fixed.data??undefined
 const restoredAnnotationId=restored?.selection.kind==='processed'?restored.selection.annotation_version_id:null
 if(fixed.error)return <p role="alert">{t(fixed.error)} <button type="button" onClick={fixed.refresh}>{t('重新读取')}</button></p>
 if(active&&fixed.loading)return <DelayedStatus>{t(fixed.loadingMessage)}</DelayedStatus>
 if(!data)return <section className="bio-workspace"><h2>{t('生信分析处理结果')}</h2>
  {read.error?<><p role="alert">{t(read.error)}</p><button onClick={read.reload}>{t('重新读取')}</button></>:<DelayedStatus>{t('正在读取固定版本……')}</DelayedStatus>}
 </section>
 if(data.id===processedId&&data.source.schema_version===2)return <TabularAnalysisResult {...{qualityMode,projectId,tab,onNavigate,active,location,deliveryTarget,restored}} result={data as TabularProcessed}/>
 if(data.id!==processedId||!isProcessedBioSource(data.source,projectId)||data.source.processed_dataset_version_id!==processedId)return <p role="alert">{t('固定来源身份不匹配，请重新打开。')}</p>
 const singleCell=data.manifest.assay==='single_cell'
 const result=data as BioProcessed
 const keys=tab==='methods'||tab==='spatial'?null:resultKeys[tab]
 const figures=keys?result.figures.filter(figure=>keys.test(figure.config.kind)):[]
 const tables=keys?result.tables.filter(table=>keys.test(table.key)&&!isTechnicalResultFile(table.key)):[]
 const clusterTablesOnly=singleCell&&tab==='clusters'&&!figures.length&&tables.length>0
 if(clusterTablesOnly)tables.sort((a,b)=>Number(b.status==='completed')-Number(a.status==='completed'))
 const summary=data.manifest.summary&&typeof data.manifest.summary==='object'?data.manifest.summary as Record<string,unknown>:{}
 return <section className="bio-workspace bio-fixed-result">
  <header className="bio-fixed-result-heading">
   <div><h2>{t(singleCell?'单细胞分析处理结果':'空间分析处理结果')}</h2>
    <p>{typeof summary.retained_observations==='number'&&typeof summary.retained_features==='number'
      ?t(singleCell?'保留 {observations} 个细胞 · {features} 个基因':'保留 {observations} 个空间位点 · {features} 个基因',
        {observations:summary.retained_observations.toLocaleString(locale),features:summary.retained_features.toLocaleString(locale)})
      :t('基于已导入的研究资料')}</p>
   </div>
  </header>
  <ProcessedReaderReport {...{projectId,result,active,location,deliveryTarget}} restored={restoredAnnotationId?undefined:restored}
   title={singleCell?'单细胞分析报告':'空间分析报告'}/>
  {!allowNewAnalysis&&<p role="status">{t('新分析条件尚未就绪；已有结果仍可查看下载，请先核对材料并保存需求。')}</p>}
  <p className="bio-result-scope">{t(singleCell?'同一供者的多个细胞和技术重复不增加独立供者数。标记基因与人工注释仅供探索。':'空间位点和组织片段不能作为独立供者。标记基因仅提示与区域或聚类的探索性关联。')}</p>
  {!qualityMode&&singleCell&&entry?.scopeItemId==='customer.analysis.single_cell.pseudotime'&&
   <RequestedTrajectory {...{projectId,allowNewAnalysis,onNavigate}} result={result}/>}
  <nav className="bio-fixed-result-nav" aria-label={t('生信结果标签页')}>
   {bioResultTabs.map(v=><button type="button" key={v} aria-current={v===tab?'page':undefined}
    onClick={()=>{if(v!==tab)onNavigate({view:'bio-result',fileId:'',processedId,tab:v})}}>{t(singleCell&&v==='spatial'?'细胞注释与亚群':labels[v])}</button>)}
  </nav>
  {tab==='methods'?<ModuleViews lazy key={tab} label={t('方法与复现')}>
   <ModuleView id="steps" title={t('处理步骤')}><BioResultSteps steps={result.steps}/></ModuleView>
   <ModuleView id="advanced" title={t('高级数据')}>
    <BioAdvancedRecords result={result}/>
   </ModuleView>
   <ModuleView id="files" title={t('结果文件')}><BioResultDownloads {...{projectId,singleCell,processedId,deliveryTarget}} members={result.members}/></ModuleView>
   {singleCell&&<ModuleView id="robustness" title={t('稳健性与重复计算')}>
    <SingleCellRobustness key={data.id} projectId={projectId} result={result} onRepeat={repeat?undefined:setRepeat} allowNewAnalysis={allowNewAnalysis}/>
    {repeat&&<SingleCellDirectStart allowNewAnalysis={allowNewAnalysis} key={data.id+':'+repeat.params.seed} projectId={projectId} source={data.source.raw_source}
     initialParams={repeat.params} observationMapVersionId={repeat.observation_map_version_id} designVersionId={repeat.design_version_id} onNavigate={onNavigate} registerLeaveGuard={registerLeaveGuard}/>}
   </ModuleView>}
   {!qualityMode&&<ModuleView id="next" title={t('继续分析')}>
    <section className="bio-result-block"><h3>{t('继续深入分析（可选）')}</h3><div className="bio-result-toolbar">
     <button type="button" onClick={()=>onNavigate({view:'research-findings',fileId:'',processedId:data.id})}>{t('整理研究发现与报告')}</button>
     <button type="button" onClick={()=>onNavigate({view:'bio-insights',fileId:'',processedId:data.id})}>{t('差异与功能分析')}</button>
     {singleCell&&<>
      <button type="button" onClick={()=>onNavigate({view:'bio-insights',fileId:'',processedId:data.id,intent:'single_cell_topic'})}>{t('轨迹／调控／通讯专题')}</button>
      <button type="button" onClick={()=>onNavigate({view:'bio-candidates',fileId:'',processedId:data.id,intent:'evidence'})}>{t('关联本地证据与实验材料')}</button>
     </>}
    </div></section>
   </ModuleView>}
  </ModuleViews>:tab==='spatial'&&singleCell?<SingleCellAnnotationWorkspace {...{allowNewAnalysis,deliveryTarget,projectId,result,onNavigate,registerLeaveGuard,active,location}} key={data.id+':'+(restored?.id??'')} restored={restoredAnnotationId?restored:undefined}/>
   :tab==='spatial'?<BioSpatialResult allowNewAnalysis={allowNewAnalysis} projectId={projectId} result={result} onNavigate={onNavigate} registerLeaveGuard={registerLeaveGuard}/>
   :<ModuleViews lazy key={tab} label={t(labels[tab])}>
    {tab==='qc'&&<ModuleView id="summary" title={t('QC 概况')}>
     <div className="bio-result-block"><BioQcSummary observationLabel={singleCell?'cell':'spot'} summary={summary}/></div>
    </ModuleView>}
    {!clusterTablesOnly&&<ModuleView id="figures" title={t('图表预览')}>
     {singleCell&&tab==='embedding'&&<SingleCellIntegrationResult summary={summary}/>}
     <BioResultFigures projectId={projectId} figures={figures} onNavigate={onNavigate}/>
    </ModuleView>}
    <ModuleView id="tables" title={t('结果表')}><BioResultTables projectId={projectId} processedId={processedId} tables={tables}/></ModuleView>
    {tab==='qc'&&<ModuleView id="matrix" title={t('矩阵预览')}>
     <BioMatrixPreview projectId={projectId} processedId={processedId}
      layers={data.manifest.layers&&typeof data.manifest.layers==='object'&&'decontx_counts' in data.manifest.layers?['counts','normalized','log1p','decontx_counts']:undefined}/>
    </ModuleView>}
    {tab==='qc'&&singleCell&&Boolean(summary.single_cell_algorithms)&&<ModuleView id="quality-models" title={t('质控模型')}>
     <SingleCellQcResult summary={summary}/>
    </ModuleView>}
    <ModuleView id="files" title={t('结果文件')}><BioResultDownloads {...{projectId,singleCell,processedId,deliveryTarget}}
     members={result.members.filter(member=>resultKeys[tab].test(member.key))}/></ModuleView>
    {allowNewAnalysis&&<ModuleView id="figure-config" title={t('绘图设置')}><BioFigureComposer
     projectId={projectId} result={result} onNavigate={onNavigate} registerLeaveGuard={registerLeaveGuard}/></ModuleView>}
   </ModuleViews>}
 </section>
}

function BioResultTables({projectId,processedId,tables}:{projectId:string;processedId:string;tables:BioProcessed['tables']}){
 const {t}=useI18n(),[tableKey,setTableKey]=useState('')
 const table=tables.find(value=>value.key===tableKey)??tables[0]
 if(!table)return <p className="bio-result-note">{t('此标签页无可用结果表，请查看步骤状态和下载清单。')}</p>
 const title=(value:typeof table)=>t(resultTableLabels[value.key]??value.label)
 return <section className="bio-result-block">
  <div className="bio-result-toolbar"><label>{t('结果表')}<select value={table.key} onChange={e=>setTableKey(e.target.value)}>
   {tables.map(value=><option key={value.key} value={value.key}>{title(value)}</option>)}
  </select></label></div>
  {table.status==='not_computable'?<p>{t('条件不足，未计算此结果表。')}</p>
   :<BioResultTable key={table.key} {...{projectId,processedId}} tableKey={table.key} title={title(table)}/>}
 </section>
}

function RequestedTrajectory({projectId,allowNewAnalysis,onNavigate,result}:{
 projectId:string;allowNewAnalysis:boolean;onNavigate:(n:AnalysisNavigation)=>void;result:BioProcessed
}){
 const {t}=useI18n()
 const summary=result.manifest.summary as {clusters?:number;retained_observations?:number}|undefined
 const compatible=(summary?.clusters??0)>=2&&(summary?.retained_observations??0)>=4&&result.members.some(member=>member.key==='pca')
 const capability=useBioRead<{single_cell_topic_runtimes?:{slingshot?:{available:boolean}}}>(
  compatible&&allowNewAnalysis?`${projectBase(projectId)}/bio-insights/capabilities`:'')
 if(!compatible)return <p>{t('拟时分析需要至少两个固定聚类和可用的 PCA。')}</p>
 if(!allowNewAnalysis)return null
 if(capability.error)return <p role="alert">{t('拟时分析能力读取失败。')} <button type="button" onClick={capability.reload}>{t('重新读取')}</button></p>
 if(!capability.value)return <p role="status">{t('正在核对 Slingshot 运行环境……')}</p>
 if(!capability.value.single_cell_topic_runtimes?.slingshot?.available)return <p>{t('当前环境未验证 Slingshot，可继续查看已有结果。')}</p>
 return <button type="button" onClick={()=>onNavigate({view:'bio-insights',fileId:'',processedId:result.id,intent:'single_cell_topic'})}>{t('配置 Slingshot 拟时分析')}</button>
}
