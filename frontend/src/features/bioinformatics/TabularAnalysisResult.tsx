import {useState} from 'react'
import {useI18n} from '../../shared/i18n'
import type {AnalysisNavigation,BioResultTab} from '../projects/analysisViews'
import type {TabularProcessed} from './tabularContracts'
import {assayLabels,isTabularProcessedSource} from './tabularContracts'
import ModuleViews,{ModuleView} from '../../shared/components/ModuleViews'
import {BioSpatialMembers} from './BioSpatialShared'
import BioResultTable from './BioResultTable'
import BioMatrixPreview from './BioMatrixPreview'
import BioQcSummary from './BioQcSummary'
import BioReproducibility from './BioReproducibility'
import BulkQcDetails from './BulkQcDetails'
import {BioResultSteps,BioResultFigures} from './BioResultPanels'
import {isTechnicalResultFile,resultTableLabels} from './bioPresentation'
import {bulkPanels, bulkPanelTab, hasBulkPanel, isTranscriptomeAssay, type BulkPanel} from '../bio-insights/bulk'
import BioReaderReport from '../bio-reader-reports/BioReaderReport'
import type {ReportLocation} from '../bio-reader-reports/navigation'
import type {BioReportContext} from '../bio-reader-reports/contracts'
import type {NativeDeliveryTarget} from '../analyst/NativeDeliveryArtifact'

const tabs={qc:'QC 与过滤',embedding:'样本 PCA',clusters:'样本聚类',methods:'方法与复现'}
export default function TabularAnalysisResult({projectId,result,tab,onNavigate,qualityMode=false,active:reportActive=true,location,deliveryTarget,restored}:{
 projectId:string;result:TabularProcessed;tab:BioResultTab;onNavigate:(n:AnalysisNavigation)=>void;qualityMode?:boolean;
 active?:boolean;location?:ReportLocation;deliveryTarget?:NativeDeliveryTarget;restored?:BioReportContext
}) {
 const {t,locale}=useI18n(),[tableKey,setTableKey]=useState('')
 if(!isTabularProcessedSource(result.source,projectId)||result.source.processed_dataset_version_id!==result.id)return <p role="alert">{t('固定来源身份不匹配，请重新打开。')}</p>
 const supported=tab in tabs,active=supported?tab as keyof typeof tabs:'qc'
 const relevant=(key:string)=>active==='qc'?/qc|sample|feature|expression|correlation|distance|heatmap|distribution/.test(key)&&!key.includes('clustering'):active==='embedding'?key.startsWith('pca'):active==='clusters'?key.includes('clustering'):false
 const summary=result.manifest.summary&&typeof result.manifest.summary==='object'?result.manifest.summary as Record<string,unknown>:{}
 const tables=result.tables.filter(table=>relevant(table.key)&&!isTechnicalResultFile(table.key))
 const bulk=result.source.assay==='bulk_rna_counts'
 const preferredTableKey=bulk&&active==='embedding'?'pca_scores':summary.sample_qc_table
 const selected=tables.find(table=>table.key===tableKey)??tables.find(table=>table.key===preferredTableKey)??tables[0]
 const jsonMemberKey=bulk?(active==='qc'?'qc_missing_data':active==='embedding'?'pca_data':undefined):undefined
 const correlationUnavailable=result.source.assay==='bulk_rna_counts'&&result.members.some(member=>member.key==='sample_correlation')&&
  !result.figures.some(figure=>figure.config.kind==='correlation_heatmap')
 const panels = !qualityMode&&isTranscriptomeAssay(result.source.assay)
  ?(Object.keys(bulkPanels) as BulkPanel[]).filter(panel=>bulkPanelTab(panel)===active&&hasBulkPanel(result,panel))
  :[]
 const layers=(result.manifest.value_layers??result.manifest.layers??{}) as Record<string,unknown>
 const figures=result.figures.filter(figure=>relevant(figure.config.kind))
 const files=result.members.filter(member=>relevant(member.key))
 const issues=result.steps.filter(step=>!['completed','not_requested'].includes(step.status))
 const redraw=panels.length>0&&<div className="bio-result-toolbar" aria-label={t('基于固定处理版本重绘')}>
  {panels.map(panel=><button type="button" key={panel} onClick={()=>onNavigate({view:'bio-insight-result',fileId:'',processedId:result.id,bulkPanel:panel})}>
   {t('重绘{panel}',{panel:t(bulkPanels[panel])})}
  </button>)}
 </div>
 const table=tables.length>0&&<section className="bio-result-block">
  <div className="bio-result-toolbar">
   <label>{t('结果表')}<select value={selected?.key??''} onChange={e=>setTableKey(e.target.value)}>
    {tables.map(item=><option key={item.key} value={item.key}>{t(resultTableLabels[item.key]??item.label)}</option>)}
   </select></label>
  </div>
  {selected?.status==='not_computable'?<p>{t('条件不足，未计算此结果表。')}</p>:selected&&
   <BioResultTable key={selected.key} projectId={projectId} processedId={result.id} tableKey={selected.key} title={t(resultTableLabels[selected.key]??selected.label)}/>}
 </section>
 return <section className="bio-workspace bio-fixed-result">
  <header className="bio-fixed-result-heading">
   <div><h2>{t('定量分析处理结果')}</h2><p>{bulk?'Bulk RNA-seq':t(assayLabels[result.source.assay])}
    {typeof summary.retained_observations==='number'&&typeof summary.retained_features==='number'&&
     ' · '+t('保留 {observations} 个样本 · {features} 个特征',
      {observations:summary.retained_observations.toLocaleString(locale),features:summary.retained_features.toLocaleString(locale)})}</p></div>
   {!qualityMode&&<div className="bio-result-toolbar">
    <button type="button" onClick={()=>onNavigate({view:'bio-insights',fileId:'',processedId:result.id,...(bulk?{bulkView:'differential'}:{})})}>{t('差异与功能分析')}</button>
    <button type="button" onClick={()=>onNavigate({view:'research-findings',fileId:'',processedId:result.id})}>{t('整理研究发现与报告')}</button>
   </div>}
  </header>
  <BioReaderReport {...{projectId,location,deliveryTarget,restored}} active={reportActive} title="定量分析报告"
   selection={{kind:'processed',processed_version_id:result.id,annotation_version_id:null}}/>
  <p className="bio-result-scope">{t('统计观察单位：样本；独立性与技术重复须结合样本设计判断。')}</p>
  <nav className="bio-fixed-result-nav" aria-label={t('生信结果标签页')}>
   {Object.entries(tabs).map(([key,label])=><button type="button" key={key} aria-current={key===active?'page':undefined}
    onClick={()=>onNavigate({view:'bio-result',fileId:'',processedId:result.id,tab:key as BioResultTab})}>{t(label)}</button>)}
  </nav>
  {!supported&&<p role="status">{t('此非空间版本不提供该标签页，当前显示样本 QC。')}</p>}
  {active!=='methods'&&issues.length>0&&<BioResultSteps steps={issues}/>}
  {active==='qc'&&correlationUnavailable&&<p role="status">{t('Pearson 相关性需要至少两个共同特征和两个具有变化的样本。')}</p>}
  {bulk&&active==='embedding'&&tables.some(item=>item.key==='pca_scores'&&item.status==='completed')&&
   <p className="bio-result-note">{t('PCA 用于探索样本分布，组间差异需另行检验。')}</p>}
  {active==='methods'?<BioReproducibility projectId={projectId} result={result}/>:<ModuleViews key={active} lazy label={t(tabs[active])}>
   {active==='qc'&&<ModuleView id="qc" title={t('QC 概况')}>
    <BioQcSummary summary={summary} observationLabel="样本" featureLabel="特征"/>
    <BulkQcDetails summary={summary} layers={layers} analysisObject={summary.analysis_object??result.manifest.analysis_object}
     setupId={result.source.setup_id} isBulk={bulk} onNavigate={onNavigate}/>
    {summary.sample_qc_table==='sample_qc'&&<p className="bio-result-note">{t('可在结果表中分页查看样本质控明细。')}</p>}
   </ModuleView>}
   {table&&<ModuleView id="table" title={t('结果表')}>{table}</ModuleView>}
   {figures.length>0&&<ModuleView id="figures" title={t('图表预览')}>
    <BioResultFigures projectId={projectId} figures={figures} onNavigate={onNavigate} showFiles/>
   </ModuleView>}
   {active==='qc'&&<ModuleView id="matrix" title={t('矩阵预览')}>
    <BioMatrixPreview projectId={projectId} processedId={result.id} layers={Object.keys(layers).length?Object.keys(layers):['analysis','display']}/>
   </ModuleView>}
   {redraw&&<ModuleView id="plot" title={t('绘图设置')}>{redraw}</ModuleView>}
   <ModuleView id="files" title={t('结果文件')}>
    {!tables.length&&<p>{t('此标签页无可用结果表，请查看步骤状态和下载清单。')}</p>}
    <BioSpatialMembers projectId={projectId} members={files} jsonMemberKey={jsonMemberKey}/>
   </ModuleView>
  </ModuleViews>}
 </section>
}
