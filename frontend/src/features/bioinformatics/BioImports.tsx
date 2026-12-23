import DelayedStatus from '../../shared/components/DelayedStatus'
import {BULK_TABULAR_LIMITS,format,type TabularDraft,newTabularDraft,prepareTabularImport,restoreTabularDraft} from './tabularImport'
import PagedList from '../../shared/components/PagedList'
import {cellSamplesBody,type CellSampleDraft} from './singleCellSamples'
import BioCloudWorkspace from '../bio-cloud/BioCloudWorkspace'
import SingleCellSampleFields from './SingleCellSampleFields'
import TabularImportFields from './TabularImportFields'
import BioAnalysisRuns from './BioAnalysisRuns'
import BioSpatialWorkspace from './BioSpatialWorkspace'
import {useCallback,useEffect,useMemo,useState} from 'react'
import {getApiUserId} from '../../shared/api/client'
import useResearchDraft from '../research-results/useResearchDraft'
import {useI18n} from '../../shared/i18n'
import type {AnalysisNavigation,BioResultTab} from '../projects/analysisViews'
import type {NativeDeliveryTarget} from '../analyst/NativeDeliveryArtifact'
import type {RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import useDraftLeaveGuard from '../projects/useDraftLeaveGuard'
import BioImportReview from './BioImportReview'
import BioDatasetDetail from './BioDatasetDetail'
import {projectBase} from './api'
import {useBioList,useBioRead} from './spatialHooks'
import {BioWriteStatus} from './BioSpatialShared'
import useBioWrite from './useBioWrite'
import type {BioDataset,BioImport} from './contracts'
import '../research-intake/intake.css'
const singleCellEntry=(navigation:AnalysisNavigation)=>navigation.intent==='single_cell_import'||navigation.intent==='single_cell_results'
type ImportView = 'datasets'|'import'|'history'

function BioImportsContent({sampleDesignId,mappingFiles,analysisOnly=false,allowCloud=true,allowNewAnalysis=true,deliveryTarget,projectId,navigation,onNavigate,active,registerLeaveGuard,initialFileIds,entryKey,sectioned=false,qualityMode=sectioned}:{sampleDesignId?:string;mappingFiles?:{id:string;filename:string}[];analysisOnly?:boolean;allowCloud?:boolean;allowNewAnalysis?:boolean;deliveryTarget?:NativeDeliveryTarget;projectId:string;navigation:AnalysisNavigation;onNavigate:(n:AnalysisNavigation)=>void;active:boolean;registerLeaveGuard?:RegisterLeaveGuard;initialFileIds?:string[];entryKey?:string;sectioned?:boolean;qualityMode?:boolean}){
 const {t}=useI18n()
 const bulkWorkflow=!!navigation.bulkView&&!qualityMode
 const analystBulk=analysisOnly&&bulkWorkflow
 const bulkImportEntry=analystBulk&&navigation.view==='bio-datasets'&&navigation.intent==='bulk_import'
 const singleCellWorkflow=!qualityMode&&singleCellEntry(navigation)
 const assay=bulkWorkflow?'bulk_rna_counts':singleCellWorkflow?'single_cell':undefined
 const scope=`bio-import:${bulkWorkflow?'bulk-workflow':singleCellWorkflow?'single-cell':qualityMode?'quality':'analysis'}`
 const [cloudOpen,setCloudOpen]=useState(false)
 const [savedView,setSavedView]=useResearchDraft<ImportView>(projectId,`${scope}:view`,()=>bulkWorkflow||navigation.fileId||initialFileIds?.length?'import':'datasets')
 const entryViewKey=`${navigation.intent??''}:${entryKey??''}`
 const [entryView,setEntryView]=useState<{key:string;view:ImportView}|null>(null)
 const defaultEntryView:ImportView|null=bulkImportEntry||entryKey&&initialFileIds?.length?'import':singleCellWorkflow?(navigation.intent==='single_cell_import'?'import':'history'):null
 const preferredView=defaultEntryView?(entryView?.key===entryViewKey?entryView.view:defaultEntryView):savedView
 const setWorkspaceView=useCallback((view:ImportView)=>{
  if(defaultEntryView)setEntryView({key:entryViewKey,view})
  else setSavedView(view)
 },[defaultEntryView,entryViewKey,setSavedView])
 if(entryView&&bulkWorkflow&&(!active||!bulkImportEntry))setEntryView(null)
 const scopeId=navigation.entry?.scopeItemId
 const resultTab:BioResultTab=scopeId==='customer.figure.single_cell.heatmap'?'markers':
  scopeId==='customer.figure.single_cell.umap'||scopeId==='customer.analysis.single_cell.pseudotime'?'embedding':'qc'
 const navigate=(next:AnalysisNavigation)=>onNavigate({...next,...(navigation.entry?{entry:next.entry??navigation.entry,intent:next.intent??navigation.intent}:{})})
 const [page,setPage]=useState(1)
 const reading=active&&navigation.view==='bio-datasets'&&preferredView!=='history'
 const base=projectBase(projectId)
 const datasetList=useBioList<{items:BioDataset[];total:number}>(reading?`${base}/bio-datasets?page=${page}&page_size=5${assay?'&assay='+assay:''}`:'',base+'/'+scope)
 const originals=useBioRead<{id:string;filename:string;file_type:string}[]>(reading?`${base}/files`:'')
 const files=useMemo(()=>originals.value?.filter(file=>['bio_bundle','bio_component'].includes(file.file_type))??[],[originals.value])
 const datasets=datasetList.displayed?.items??[],total=datasetList.displayed?.total??0
 const error=datasetList.error||originals.error,valid=datasetList.valid&&originals.valid
 const loading=reading&&!error&&(!datasetList.displayed||!originals.value)
 const retry=()=>{
  if(datasetList.error)void datasetList.reload()
  if(originals.error)void originals.reload()
 }
 const [selected,setSelected]=useResearchDraft<string[]>(projectId,`${scope}:selected`,()=>[]),[name,setName]=useResearchDraft(projectId,`${scope}:name`,()=> ''),[target,setTarget]=useResearchDraft<BioDataset|null>(projectId,`${scope}:target`,()=>null),[roles,setRoles]=useResearchDraft<Record<string,string>>(projectId,`${scope}:roles`,()=>({}))
 const [selectedImportVersion,setImportVersion]=useResearchDraft<'v1'|'v2'|'v3'|'v4'>(projectId,`${scope}:workflow`,()=> 'v1'),[representation,setRepresentation]=useResearchDraft<'mtx'|'10x_h5'>(projectId,`${scope}:representation`,()=> 'mtx'),[compare,setCompare]=useResearchDraft(projectId,`${scope}:compare`,()=>true)
 const importVersion=bulkWorkflow?'v3':singleCellWorkflow?'v4':selectedImportVersion
 const [cellRepresentation,setCellRepresentation]=useResearchDraft<'mtx'|'10x_h5'|'h5ad'>(projectId,`${scope}:cell-representation`,()=> 'mtx'),[cellMatrix,setCellMatrix]=useResearchDraft(projectId,`${scope}:cell-matrix`,()=> 'X'),[obsIndex,setObsIndex]=useResearchDraft(projectId,`${scope}:obs-index`,()=> '_index'),[varIndex,setVarIndex]=useResearchDraft(projectId,`${scope}:var-index`,()=> '_index'),[symbolColumn,setSymbolColumn]=useResearchDraft(projectId,`${scope}:symbol-column`,()=> ''),[twoColumnRna,setTwoColumnRna]=useResearchDraft(projectId,`${scope}:two-column-rna`,()=>false)
 const [savedTabularDraft,setTabularDraft]=useResearchDraft(projectId,`${scope}:tabular`,newTabularDraft)
 const tabularDraft=restoreTabularDraft(savedTabularDraft)
 const matrix=files.find(file=>file.id===tabularDraft.files.quantitative_matrix)
 const metadata=files.find(file=>file.id===tabularDraft.files.sample_metadata)
 const headerUrl=(file:typeof matrix)=>reading&&preferredView==='import'&&importVersion==='v3'&&file&&['csv','tsv'].includes(format(file)??'')
  ?`${base}/files/${file.id}/tabular-header`:''
 const matrixUrl=headerUrl(matrix)
 const metadataUrl=tabularDraft.assay==='bulk_rna_counts'?headerUrl(metadata):''
 const header=useBioRead<{columns:string[]}>(matrixUrl)
 const metadataHeader=useBioRead<{columns:string[]}>(metadataUrl)
 const columns=header.value?.columns??[],metadataColumns=metadataHeader.value?.columns??[]
 const readingHeaders=tabularDraft.assay==='bulk_rna_counts'&&(
  (matrixUrl&&!header.value&&!header.error)||(metadataUrl&&!metadataHeader.value&&!metadataHeader.error))
 function updateTabular(next:TabularDraft) {
  const changedMatrix=next.files.quantitative_matrix!==tabularDraft.files.quantitative_matrix
  if(next.assay==='bulk_rna_counts'&&tabularDraft.files.sample_metadata&&next.files.sample_metadata!==tabularDraft.files.sample_metadata){
   next={...next,metadataMapping:{}}
  }
  if(next.assay==='bulk_rna_counts'&&changedMatrix&&tabularDraft.files.quantitative_matrix){
   next={...next,samples:'',clearedMatrix:undefined,previousFeature:next.featureColumn,featureColumn:undefined}
  }
  if(!target&&changedMatrix){
   const originalName=(filename='')=>filename.replace(/\.[^.]+$/,'').trim().slice(0,200)
   if(!name||name===originalName(matrix?.filename)){
    setName(originalName(files.find(file=>file.id===next.files.quantitative_matrix)?.filename))
   }
  }
  setTabularDraft(next)
 }
 const [cellSamples,setCellSamples]=useResearchDraft<CellSampleDraft[]>(projectId,`${scope}:samples`,()=>[])
 const sampleBody=cellSamplesBody(cellSamples,selected)
 const tabularPreparation=importVersion==='v3'&&!readingHeaders?prepareTabularImport(tabularDraft,files,name,target,columns,metadataColumns):null
 const tabularBody=tabularPreparation?.body??null
 const bulkRequestTooLarge=tabularBody?.assay==='bulk_rna_counts'&&
  new TextEncoder().encode(JSON.stringify(tabularBody)).byteLength>BULK_TABULAR_LIMITS.maxImportBytes
 const [entryDraft,setEntryDraft]=useResearchDraft<{usedEntry:string|null;everSelected:boolean;suggested?:string[]}>(projectId,`${scope}:entry`,()=>({usedEntry:null,everSelected:false}))
 const finish=(id:string)=>{
  setSelected([]);setName('');setTarget(null);setRoles({});setTabularDraft(newTabularDraft());setCellSamples([])
  if(singleCellWorkflow){
   setEntryDraft({...entryDraft,suggested:[]})
   setCellRepresentation('mtx');setCellMatrix('X');setObsIndex('_index');setVarIndex('_index');setSymbolColumn('');setTwoColumnRna(false)
  }
  navigate({view:'bio-import',fileId:'',importId:id})
 }
 const writer=useBioWrite<BioImport>(projectId,'import',v=>finish(v.id),v=>finish(v.id)),busy=writer.busy,unknown=writer.unknown
 const hasTabularDraft=JSON.stringify(tabularDraft)!==JSON.stringify(newTabularDraft())
 const suggested=entryDraft.suggested??(entryDraft.usedEntry===entryKey&&selected.length?initialFileIds:undefined)??[]
 const filesEdited=selected.length!==suggested.length||selected.some(id=>!suggested.includes(id))
 const cellEdited=singleCellWorkflow&&(filesEdited||!!name||!!target||cellSamples.length>0||Object.values(roles).some(role=>role!=='auto')
  ||cellRepresentation!=='mtx'||twoColumnRna||cellMatrix!=='X'||obsIndex!=='_index'||varIndex!=='_index'||!!symbolColumn)
 const chooseDataset=sectioned&&singleCellWorkflow&&navigation.intent==='single_cell_import'&&!navigation.fileId
  &&entryView?.key!==entryViewKey&&!cellEdited&&datasets.filter(dataset=>dataset.current_version_id||dataset.current_version?.id).length>1
 const workspaceView=chooseDataset?'datasets':preferredView
 useEffect(()=>{
  const fresh=active&&navigation.view==='bio-datasets'&&entryKey&&entryKey!==entryDraft.usedEntry&&initialFileIds?.length&&files.length
  if(!fresh){
   if(selected.length&&!entryDraft.everSelected)setEntryDraft({...entryDraft,everSelected:true})
   return
  }
  const hasDraft=entryDraft.everSelected||selected.length||name||hasTabularDraft||Object.keys(roles).length||target||cellEdited
  const ids=hasDraft?[]:[...new Set(initialFileIds.filter(id=>files.some(f=>f.id===id)))]
  if(ids.length)setSelected(ids)
  setEntryDraft({usedEntry:entryKey,everSelected:entryDraft.everSelected||selected.length>0||ids.length>0,
   suggested:singleCellWorkflow&&ids.length?ids:entryDraft.suggested})
 },[active,navigation.view,entryKey,entryDraft,initialFileIds,files,selected,name,hasTabularDraft,roles,target,cellEdited,singleCellWorkflow,setEntryDraft,setSelected])
 const dirty=singleCellWorkflow?navigation.view==='bio-datasets'&&cellEdited:selected.length>0||!!name||hasTabularDraft
 useDraftLeaveGuard(registerLeaveGuard,dirty&&!writer.completed,busy||unknown)
 const includesMappingFile=singleCellWorkflow&&files.some(file=>/^cell_mapping\.csv$/i.test(file.filename)&&selected.includes(file.id))
 function start(){if(blocked||bulkRequestTooLarge||includesMappingFile)return;if(importVersion==='v3'){if(!busy&&!unknown&&valid&&tabularBody)void writer.submit(`${projectBase(projectId)}/bio-imports`,tabularBody);return}if(busy||unknown||!valid||!name.trim()||!selected.length||(importVersion==='v4'&&sampleBody===null))return;void writer.submit(`${projectBase(projectId)}/bio-imports`,{file_ids:selected,assay:importVersion==='v4'?'single_cell':'visium',name:name.trim(),dataset_id:target?.id??null,expected_dataset_revision:target?.revision??0,roles:Object.fromEntries(Object.entries(roles).filter(([id,role])=>selected.includes(id)&&role!=='auto')),...(importVersion==='v4'?{workflow_version:'bio_import_v4',samples:sampleBody,matrix_representation:cellRepresentation,two_column_feature_type:twoColumnRna?'Gene Expression':null,h5ad:cellRepresentation==='h5ad'?{matrix:cellMatrix,obs_index:obsIndex,var_index:varIndex,symbol_column:symbolColumn||null}:null}:importVersion==='v2'?{matrix_representation:representation,compare_alternate:compare}:{})})}
 function selectCloudMatrix(next:Record<'matrix'|'features'|'barcodes',string>){
  if(busy||unknown||!valid||!writer.valid)return
  if((selected.length||name||hasTabularDraft||Object.keys(roles).length||target)&&!window.confirm(t('当前矩阵导入有未保存草稿。是否用云产物替换所选文件和参数？')))return
  const ids=Object.values(next);setSelected(ids);setRoles(Object.fromEntries(Object.entries(next).map(([role,id])=>[id,role])));setImportVersion('v4');setCellRepresentation('mtx');setTwoColumnRna(false);setCellSamples([]);setName('');setTarget(null);setTabularDraft(newTabularDraft());setWorkspaceView('import');void originals.reload()
 }
 function selectFile(id:string,checked:boolean){
  setSelected(current=>checked?[...current,id]:current.filter(value=>value!==id))
  setCellSamples(current=>current.map(row=>({...row,file_ids:checked?(current.length===1?[...row.file_ids.filter(value=>value!==id),id]:row.file_ids):row.file_ids.filter(value=>value!==id)})))
 }
 const materialsReady=valid&&!loading&&!error
 const blocked=(bulkWorkflow||singleCellWorkflow)&&!allowNewAnalysis||busy||unknown||!valid||!writer.valid||loading||datasetList.refreshing||!!error||selected.some(id=>!files.some(file=>file.id===id))
 const pagination=<div className="analysis-pagination" hidden={total<=5} aria-busy={datasetList.refreshing}><button type="button" disabled={datasetList.refreshing||page===1} onClick={()=>setPage(p=>p-1)}>{t('上一页')}</button><button type="button" disabled={datasetList.refreshing||page*5>=total} onClick={()=>setPage(p=>p+1)}>{t('下一页')}</button></div>
 return <div hidden={!active}>{['bio-analysis-setup','bio-analysis','bio-result','bio-annotation','bio-figure'].includes(navigation.view)?<BioSpatialWorkspace active={active} allowNewAnalysis={allowNewAnalysis} deliveryTarget={deliveryTarget} qualityMode={qualityMode} projectId={projectId} navigation={navigation} onNavigate={navigate} registerLeaveGuard={registerLeaveGuard}/>:navigation.view==='bio-import'&&navigation.importId?<BioImportReview key={navigation.importId} projectId={projectId} importId={navigation.importId} onNavigate={navigate} registerLeaveGuard={registerLeaveGuard}/>:navigation.view==='bio-dataset'&&navigation.datasetId&&navigation.versionId?<BioDatasetDetail sampleDesignId={sampleDesignId} mappingFiles={analysisOnly&&!qualityMode?mappingFiles:undefined} allowNewAnalysis={allowNewAnalysis} key={navigation.versionId} projectId={projectId} datasetId={navigation.datasetId} versionId={navigation.versionId} onNavigate={navigate} registerLeaveGuard={registerLeaveGuard}/>:<section className="bio-workspace">
 <h2>{t(bulkWorkflow?'导入并核对 Bulk 矩阵':singleCellWorkflow?'导入并核对单细胞矩阵':'生信数据集')}</h2>{!assay&&<p>{t('支持 Visium、单细胞与 bulk、蛋白、代谢、微生物组矩阵的固定版本导入；计算能力以环境核对结果为准。')}</p>}{error&&<p role="alert" className="error-panel">{t(error)} <button type="button" disabled={busy||!valid} onClick={retry}>{t('重新读取导入材料')}</button></p>}{sectioned&&<nav className="quality-module-nav" aria-label={t(qualityMode?'生信质控视图':'生信数据视图')}>{([['datasets','已发布数据集'],['import','导入与检查'],['history',qualityMode?'质控与结果':'处理记录']] as const).map(([view,label])=><button type="button" key={view} aria-pressed={workspaceView===view} onClick={()=>setWorkspaceView(view)}>{t(label)}</button>)}</nav>}<section className="bio-dataset-list" hidden={sectioned&&workspaceView!=='datasets'}><header className="analysis-section-heading"><h3>{t('已发布数据集')}</h3><button type="button" onClick={datasetList.reload} disabled={!valid||busy}>{t('刷新数据集')}</button></header>
 {analysisOnly&&!qualityMode&&mappingFiles&&datasets.some(dataset=>(singleCellWorkflow||dataset.assay==='single_cell')&&(dataset.current_version_id||dataset.current_version))&&
  <p>{t('补充样本或批次时，打开“查看数据集”中的“关联细胞分组表”，无需重新导入矩阵。')}</p>}
 <ul inert={datasetList.refreshing}>{datasets.map(dataset=>{const id=dataset.current_version_id??dataset.current_version?.id;return <li key={dataset.id}><strong>{dataset.name}</strong> · {id?<button type="button" onClick={()=>navigate({view:'bio-dataset',fileId:'',datasetId:dataset.id,versionId:id})}>{t('查看数据集')}</button>:t('尚未完成数据导入')}</li>})}</ul>{materialsReady&&!datasets.length&&<p>{t('暂无已发布数据集')}</p>}
 {pagination}</section>
 <div hidden={sectioned&&workspaceView!=='import'}>{allowCloud&&!assay&&<button type="button" disabled={blocked} onClick={()=>setCloudOpen(true)}>{t('打开 FASTQ 云端工作区')}</button>}{allowCloud&&!assay&&cloudOpen&&<BioCloudWorkspace key={projectId} projectId={projectId} active={active&&navigation.view==='bio-datasets'&&(!sectioned||workspaceView==='import')} onSelectMatrix={selectCloudMatrix} registerLeaveGuard={registerLeaveGuard}/>}<fieldset className="bio-import-form" disabled={blocked}><legend>{t('从已保存原件发起导入')}</legend>{!assay&&<label>{t('导入核对流程')}<select value={importVersion} onChange={e=>setImportVersion(e.target.value as 'v1'|'v2'|'v3'|'v4')}><option value="v4">{t('单细胞 Gene Expression counts')}</option><option value="v1">{t('空间数据结构核对')}</option><option value="v3">{t('bulk / 蛋白 / 代谢 / 微生物组定量矩阵')}</option><option value="v2">{t('空间表达矩阵核对（MTX 或 H5）')}</option></select></label>}{singleCellWorkflow&&cellRepresentation==='mtx'&&<p className="single-cell-import-help">{t('MTX 导入只选计数矩阵、基因表和条码表。细胞分组 CSV 在发布矩阵后关联。')}</p>}{importVersion==='v4'&&<><p>{t('单细胞原始整数 counts；不需要或生成空间位置。多文库需要相同格式及相同基因集合，系统按基因 ID 对齐，保留原始 counts。')}</p><label>{t('单细胞矩阵格式')}<select value={cellRepresentation} onChange={e=>setCellRepresentation(e.target.value as typeof cellRepresentation)}><option value="mtx">MTX + features / barcodes</option><option value="10x_h5">10x H5</option><option value="h5ad">H5AD CSR / CSC counts</option></select></label>{cellRepresentation==='mtx'&&<label><input type="checkbox" checked={twoColumnRna} onChange={e=>setTwoColumnRna(e.target.checked)}/>{t('已核对：两列 features / genes 表属于 Gene Expression')}</label>}{cellRepresentation==='h5ad'&&<><label>{t('H5AD counts 数据层')}<input value={cellMatrix} onChange={e=>setCellMatrix(e.target.value)} placeholder="X / layers/counts / raw.X"/></label><label>{t('obs 索引列')}<input value={obsIndex} onChange={e=>setObsIndex(e.target.value)}/></label><label>{t('var 索引列')}<input value={varIndex} onChange={e=>setVarIndex(e.target.value)}/></label><label>{t('var 基因符号列（可空）')}<input value={symbolColumn} onChange={e=>setSymbolColumn(e.target.value)}/></label><p>{t('raw.X 使用 raw/var 独立基因轴；X 与 layers 使用 var。只接收有限非负整数值，不从标准化矩阵反推 counts。')}</p></>}</>}{importVersion==='v2'&&<><label>{t('分析矩阵表示')}<select value={representation} onChange={e=>setRepresentation(e.target.value as 'mtx'|'10x_h5')}><option value="mtx">MTX</option><option value="10x_h5">10x H5</option></select></label><label className="intake-check"><input type="checkbox" checked={compare} onChange={e=>setCompare(e.target.checked)}/>{t('实际比较另一矩阵表示')}</label><p>{t('MTX 与 H5 是同一样本的表示，比较不会增加样本或供体。')}</p></>}
 <label>{t('导入目标')}<select value={target?.id??''} onChange={e=>{const selected=datasets.find(d=>d.id===e.target.value)??null;setTarget(selected);if(selected)setName(selected.name)}}><option value="">{t('建立新数据集')}</option>{target&&!datasets.some(d=>d.id===target.id)&&<option value={target.id}>{target.name}</option>}{datasets.map(dataset=><option key={dataset.id} value={dataset.id}>{dataset.name}</option>)}</select></label>{sectioned&&pagination}<label>{t('数据集名称')}<input value={name} maxLength={200} onChange={e=>setName(e.target.value)}/></label>
 {importVersion==='v3'?<TabularImportFields bulkOnly={bulkWorkflow} guidedBulk={analystBulk} draft={tabularDraft} columns={columns} metadataColumns={metadataColumns} onChange={updateTabular} files={files}/>:<PagedList items={files.filter(file=>!singleCellWorkflow||!/^cell_mapping\.csv$/i.test(file.filename)||selected.includes(file.id))}>{page=>page.map(file=><label className="intake-check" key={file.id}><input type="checkbox" checked={selected.includes(file.id)} onChange={e=>selectFile(file.id,e.target.checked)}/> {file.filename}<select aria-label={t('生信文件用途 {name}',{name:file.filename})} value={roles[file.id]??'auto'} onChange={e=>setRoles({...roles,[file.id]:e.target.value})}>{[['auto','自动识别'],['matrix','原始矩阵'],['features','特征表'],['barcodes','条码表'],['positions','位置表'],['scalefactors','缩放参数'],['tissue_image','组织图像'],['alternate_matrix','H5 备选矩阵'],['geo_metadata','GEO 元数据']].filter(([key])=>!singleCellWorkflow||['auto','matrix','features','barcodes'].includes(key)).map(([key,label])=><option key={key} value={key}>{t(label)}</option>)}</select></label>)}</PagedList>}{valid&&loading&&<DelayedStatus>{t('正在读取导入材料……')}</DelayedStatus>}{materialsReady&&!files.length&&<p>{t(analysisOnly ? '客户资料中暂无可导入的组学数据。' : '请先在项目文件中上传生信原件。')}</p>}{importVersion==='v4'&&<SingleCellSampleFields rows={cellSamples} onChange={setCellSamples} files={files.filter(file=>selected.includes(file.id))}/>}</fieldset>
 {includesMappingFile&&<p role="alert">{t('请取消勾选 cell_mapping.csv。分组表在发布矩阵后关联。')}</p>}
 {bulkRequestTooLarge&&<p role="alert">{t('Bulk 导入设置超过 2 MiB，请缩短文本后重试。')}</p>}
 <div className={analystBulk?'bulk-import-actions':undefined}>
  {analystBulk&&!blocked&&tabularPreparation?.issue&&<p role="status">{t(tabularPreparation.issue.message,{field:t(tabularPreparation.issue.field??'')})}</p>}
  <BioWriteStatus writer={writer}/>
  <button type="button" className="button-primary" disabled={blocked||bulkRequestTooLarge||includesMappingFile||(importVersion==='v3'?!tabularBody:!selected.length||!name.trim()||(importVersion==='v4'&&sampleBody===null))} onClick={start}>{t(importVersion==='v3'?'开始定量矩阵核对':importVersion==='v2'?'开始实际矩阵核对':'开始结构导入')}</button>
 </div></div><div hidden={sectioned&&workspaceView!=='history'}><BioAnalysisRuns projectId={projectId} singleCellOnly={singleCellWorkflow} resultTab={resultTab} active={active&&navigation.view==='bio-datasets'&&(!sectioned||workspaceView==='history')} onNavigate={navigate}/></div></section>}</div>
}

export default function BioImports(props:Parameters<typeof BioImportsContent>[0]){
 return <BioImportsContent key={`${getApiUserId()}:${props.projectId}:${props.qualityMode??props.sectioned??false}:${!!props.navigation.bulkView}:${singleCellEntry(props.navigation)}`} {...props}/>
}
