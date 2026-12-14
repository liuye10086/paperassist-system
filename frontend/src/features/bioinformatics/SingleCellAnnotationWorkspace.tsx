import PagedList from '../../shared/components/PagedList'
import DetailDialog from '../../shared/components/DetailDialog'
import ModuleViews,{ModuleView} from '../../shared/components/ModuleViews'
import {useMemo,useState} from 'react'
import type {NativeDeliveryTarget} from '../analyst/NativeDeliveryArtifact'
import type {ReportLocation} from '../bio-reader-reports/navigation'
import type {BioReportContext} from '../bio-reader-reports/contracts'
import {ReportSelectionToggle} from '../bio-reader-reports/BioReaderReport'
import useResearchDraft from '../research-results/useResearchDraft'
import {useI18n} from '../../shared/i18n'
import type {AnalysisNavigation} from '../projects/analysisViews'
import type {RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import useDraftLeaveGuard from '../projects/useDraftLeaveGuard'
import {projectBase} from './api'
import BioAnnotationEditor,{type AnnotationDraft} from './BioAnnotationEditor'
import {SingleCellCandidateTask,SingleCellCandidateReview} from './SingleCellCandidates'
import {BioWriteStatus} from './BioSpatialShared'
import {sameRawBioSource,type BioAnnotation,type BioFigure,type BioProcessed,type BioRecipeParameters,type BioRun} from './spatialContracts'
import {useBioRead} from './spatialHooks'
import useBioWrite from './useBioWrite'
import ProcessedReaderReport from './ProcessedReaderReport'

const ids=(text:string)=>[...new Set(text.split(/[\s,，]+/).filter(Boolean))]
function subsetParameters(parent:BioRecipeParameters){
 const params:BioRecipeParameters&{min_gene_spots?:unknown}={...parent,cell_labels:[],doublet:{enabled:false,exclude_predicted:false,expected_rate:null},decontx:{enabled:false}}
 delete params.min_gene_spots
 return params
}
export default function SingleCellAnnotationWorkspace({projectId,result,onNavigate,registerLeaveGuard,allowNewAnalysis=true,deliveryTarget,active,location,restored}:{
 projectId:string;deliveryTarget?:NativeDeliveryTarget;result:BioProcessed;onNavigate:(n:AnalysisNavigation)=>void;
 registerLeaveGuard?:RegisterLeaveGuard;allowNewAnalysis?:boolean;active?:boolean;location?:ReportLocation;restored?:BioReportContext
}){
 const {t,locale}=useI18n(),base=projectBase(projectId)
 const read=useBioRead<{items:BioAnnotation[]}>(`${base}/bio-processed-datasets/${encodeURIComponent(result.id)}/annotations`)
 const [create,setCreate]=useState(false),[adopted,setAdopted]=useState<AnnotationDraft|null>(null)
 const restoredAnnotation=restored?.selection.kind==='processed'?restored.selection.annotation_version_id:null
 const [draftReport,setReport]=useResearchDraft(projectId,`bio-report-annotation:${result.id}:${restored?.id??''}`,()=>restoredAnnotation??'')
 const [editingReport,setEditingReport]=useState(false)
 const [panel,setPanel]=useState(restoredAnnotation?'report':'manual')
 if(active===false&&restoredAnnotation){
  if(editingReport)setEditingReport(false)
  if(panel!=='report')setPanel('report')
 }
 const report=restoredAnnotation&&!editingReport?restoredAnnotation:draftReport
 const matches=(item:BioAnnotation)=>item.processed_dataset_version_id===result.id&&sameRawBioSource(item.raw_source,result.source.raw_source)
 const all=read.value?.items.filter(matches)??[],items=all.filter(item=>item.origin!=='SingleR'),candidates=all.filter(item=>item.origin==='SingleR')
 const parent=((result.manifest.subset as {parent_processed_source?:unknown}|undefined)?.parent_processed_source??result.manifest.parent_processed_source) as {processed_dataset_version_id?:string}|undefined
 const label=(item:BioAnnotation&{created_at?:string})=>[item.name||t('人工细胞注释'),item.created_at&&new Date(item.created_at).toLocaleString(locale)].filter(Boolean).join(' · ')
 const currentAnnotation=items.some(item=>item.id===report)
 const historical=!!report&&report===restoredAnnotation&&!currentAnnotation
 const reviewCandidate=(candidate:BioAnnotation)=><SingleCellCandidateReview key={candidate.id} projectId={projectId} candidate={candidate} canAdopt={!create} onAdopt={draft=>{
  setAdopted(draft);setCreate(true);setPanel('manual')
 }}/>
 function openReport(id:string){
  setReport(id)
  setEditingReport(!!restored&&id!==restoredAnnotation)
  setPanel('report')
 }
 return <section>
  {read.error&&<p role="alert">{t(read.error)}</p>}
  {read.value?.items.some(item=>!matches(item))&&<p role="alert">{t('固定来源身份不匹配，请重新打开。')}</p>}
  {parent?.processed_dataset_version_id&&<button type="button" onClick={()=>onNavigate({view:'bio-result',fileId:'',processedId:parent.processed_dataset_version_id,tab:'spatial'})}>{t('返回上一级分析结果')}</button>}
  <ModuleViews lazy label={t('细胞注释与亚群')} value={panel} onChange={setPanel}>
   <ModuleView id="manual" title={t('人工注释')}>
    <section className="bio-result-block">
     <div className="bio-result-toolbar">
      <button type="button" className="button-primary" disabled={create} onClick={()=>{setAdopted(null);setCreate(true)}}>{t(create?'人工草稿已打开':'新建人工注释')}</button>
      <button type="button" onClick={read.reload}>{t('刷新人工注释')}</button>
     </div>
     {create&&<BioAnnotationEditor key={adopted?.labels[0]?.id??'new'} initialDraft={adopted??undefined} projectId={projectId} result={result} onNavigate={onNavigate} registerLeaveGuard={registerLeaveGuard}/>}
     {read.value&&!items.length&&!create&&<p className="bio-result-note">{t('尚无人工标签。可新建注释，或先核对 SingleR 候选再加入草稿。')}</p>}
     {items.length>0&&<PagedList items={items} pageSize={8} searchText={label}>{page=>
      <div className="bio-table-scroll"><table aria-label={t('当前人工注释')}>
       <thead><tr>{['注释名称','标签','操作'].map(name=><th key={name} scope="col">{t(name)}</th>)}</tr></thead>
       <tbody>{page.map(item=><tr key={item.id}>
        <th scope="row">{label(item)}</th>
        <td><DetailDialog title={label(item)} trigger={t('查看 {count} 个标签',{count:item.labels.length})}>
         <PagedList items={item.labels} searchText={entry=>entry.name}>{rows=><ul>{rows.map(entry=><li key={entry.id}>
          <strong>{entry.name}</strong> · {t(entry.status==='confirmed'?'研究者已确认':entry.status==='uncertain'?'不确定':entry.status==='unknown'?'未知':'候选')}
          {entry.cluster_ids.length>0&&<> · {t('聚类')} {entry.cluster_ids.length<=5?entry.cluster_ids.join(', '):<DetailDialog title={entry.name} trigger={t('查看 {count} 个聚类',{count:entry.cluster_ids.length})}>
           <PagedList items={entry.cluster_ids} searchText={String}>{clusters=><ul>{clusters.map(cluster=><li key={cluster}>{cluster}</li>)}</ul>}</PagedList>
          </DetailDialog>}</>}
          {entry.cell_ids?.length?<> · {t('指定细胞数')} {entry.cell_ids.length}</>:null}
         </li>)}</ul>}</PagedList>
        </DetailDialog></td>
        <td><div className="bio-result-toolbar">
         <button type="button" onClick={()=>onNavigate({view:'bio-annotation',fileId:'',annotationSetId:item.set_id,annotationVersionId:item.id})}>{t('编辑 {name}',{name:item.name||t('人工细胞注释')})}</button>
         <button type="button" onClick={()=>openReport(item.id)}>{t('用于报告与 UMAP')}</button>
        </div></td>
       </tr>)}</tbody>
      </table></div>
     }</PagedList>}
    </section>
   </ModuleView>
   <ModuleView id="candidate" title={t('SingleR 候选')}>
    <div className="intake-form">
     <SingleCellCandidateTask allowNewAnalysis={allowNewAnalysis} projectId={projectId} result={result} onPublished={read.reload}/>
     {candidates.length>0&&<ModuleViews lazy label={t('SingleR 候选结果')}>{candidates.map((candidate,index)=>
      <ModuleView key={candidate.id} id={candidate.id} title={candidates.length>1?t('第 {number} 组候选',{number:index+1})+' · '+label(candidate):label(candidate)}>
       {reviewCandidate(candidate)}
      </ModuleView>
     )}</ModuleViews>}
    </div>
   </ModuleView>
   <ModuleView id="report" title={t('带人工标签的报告')}>
    <div className="bio-result-block">
     {restored&&<ReportSelectionToggle editing={editingReport} onToggle={()=>setEditingReport(value=>!value)}/>}
     <div className="bio-result-toolbar">
      <label>{t('报告使用的人工标签')}<select value={report} disabled={!!restored&&!editingReport} onChange={e=>setReport(e.target.value)}>
       <option value="">{t('请选择当前人工注释')}</option>
       {historical&&<option value={report}>{t('报告保留的历史人工注释')}</option>}
       {items.map(item=><option key={item.id} value={item.id}>{label(item)}</option>)}
      </select></label>
      <AnnotationUmap allowNewAnalysis={allowNewAnalysis} projectId={projectId} result={result} annotationId={currentAnnotation?report:''} onNavigate={onNavigate} registerLeaveGuard={registerLeaveGuard}/>
     </div>
     {(currentAnnotation||historical)&&<ProcessedReaderReport {...{projectId,result,deliveryTarget,active,location}}
      annotationId={report} title="单细胞分析报告（含细胞注释）" fixedEditing={editingReport} restored={report===restoredAnnotation?restored:undefined}/>}
    </div>
   </ModuleView>
   <ModuleView id="subset" title={t('亚群重聚类')}>
    <SingleCellSubset allowNewAnalysis={allowNewAnalysis} projectId={projectId} result={result} onNavigate={onNavigate} registerLeaveGuard={registerLeaveGuard}/>
   </ModuleView>
  </ModuleViews>
 </section>
}

function AnnotationUmap({projectId,result,annotationId,onNavigate,registerLeaveGuard,allowNewAnalysis=true}:{projectId:string;result:BioProcessed;annotationId:string;onNavigate:(n:AnalysisNavigation)=>void;registerLeaveGuard?:RegisterLeaveGuard;allowNewAnalysis?:boolean}){
 const {t}=useI18n(),writer=useBioWrite<BioFigure>(projectId,'figure',v=>onNavigate({view:'bio-figure',fileId:'',figureId:v.id}),v=>onNavigate({view:'bio-figure',fileId:'',figureId:v.id}))
 useDraftLeaveGuard(registerLeaveGuard,false,writer.busy||writer.unknown)
 return <><button type="button" disabled={!allowNewAnalysis||!annotationId||writer.busy||writer.unknown||!writer.valid} onClick={()=>allowNewAnalysis&&void writer.submit(`${projectBase(projectId)}/bio-figures`,{processed_source:result.source,annotation_version_id:annotationId,expected_version:0,config:{kind:'annotation',panel:'default',color_by:'cluster',gene_ids:[],layer:'log1p',title:'',palette:'tab20',vmin:null,vmax:null,width:1800,height:1500,dpi:300,output_language:(result.manifest.params as BioRecipeParameters|undefined)?.output_language??'en'}})}>{t('按此标签绘制 UMAP')}</button><BioWriteStatus writer={writer}/></>
}

function SingleCellSubset({projectId,result,onNavigate,registerLeaveGuard,allowNewAnalysis=true}:{projectId:string;result:BioProcessed;onNavigate:(n:AnalysisNavigation)=>void;registerLeaveGuard?:RegisterLeaveGuard;allowNewAnalysis?:boolean}){
 const {t}=useI18n(),[mode,setMode]=useState<'cluster'|'cell'>('cluster'),[selection,setSelection]=useState({cluster:'',cell:''}),[customName,setName]=useState<string>(),[draft,setDraft]=useState<BioRecipeParameters|null>(null)
 const name=customName??t('单细胞亚群')
 const selected=useMemo(()=>ids(selection[mode]),[selection,mode])
 const inherited=result.manifest.params as BioRecipeParameters|undefined,params=draft??inherited
 const open=(id:string)=>onNavigate({view:'bio-analysis',fileId:'',runId:id})
 const writer=useBioWrite<BioRun>(projectId,'run',value=>open(value.id),value=>open(value.id))
 useDraftLeaveGuard(registerLeaveGuard,!!(selection.cluster||selection.cell||draft||customName!==undefined)&&!writer.completed,writer.busy||writer.unknown)
 const blocked=writer.busy||writer.unknown||!writer.valid
 const fields:[keyof BioRecipeParameters,string,number,number,number][]=[['hvg_count','高变基因数',3,10000,1],['pca_components','主成分数',2,100,1],['neighbors','近邻数',2,100,1],['resolution','Leiden 聚类分辨率',0.01,10,0.01],['seed','随机种子',0,2147483647,1]]
 return <section className="intake-form"><p>{t('沿用原分析的质控和保留基因。对所选细胞重新标准化、降维和聚类，保留原始条码。')}</p>
  <div className="bio-result-toolbar"><p>{t('选择来源')} · {t('细胞数')} {String(result.shape.retained_observations??(Array.isArray(result.shape.shape)?result.shape.shape[0]:undefined)??result.shape.observations??'—')}</p><button type="button" onClick={()=>onNavigate({view:'bio-result',fileId:'',processedId:result.id,tab:'clusters'})}>{t('查看原分析的聚类和细胞')}</button></div>
  {!params?<p role="alert">{t('原分析缺少参数，暂不能创建亚群。')}</p>:<form onSubmit={event=>{event.preventDefault();if(!allowNewAnalysis||blocked||!selected.length)return;void writer.submit(`${projectBase(projectId)}/bio-single-cell-subsets`,{name,parent_processed_source:result.source,cluster_ids:mode==='cluster'?selected:[],cell_ids:mode==='cell'?selected:[],params:subsetParameters(params)})}}>
   <fieldset disabled={blocked}><legend>{t('亚群选择与参数')}</legend><label>{t('亚群名称')}<input required value={name} maxLength={200} onChange={e=>setName(e.target.value)}/></label>
    <label>{t('选择方式')}<select value={mode} onChange={e=>setMode(e.target.value as 'cluster'|'cell')}><option value="cluster">{t('按聚类选择')}</option><option value="cell">{t('按细胞条码选择')}</option></select></label>
    <label>{t(mode==='cluster'?'原分析的聚类编号':'纳入亚群的细胞条码')}<textarea required rows={3} placeholder={t('用逗号、空格或换行分隔')} value={selection[mode]} onChange={e=>setSelection({...selection,[mode]:e.target.value})}/></label>
    <p>{t(mode==='cluster'?'已选择 {number} 个聚类':'已填写 {number} 个不同的细胞条码',{number:selected.length})}</p>
    <details><summary>{t('调整亚群分析参数')}</summary>
     <div className="intake-rows">{fields.map(([key,label,min,max,step])=><label key={key}>{t(label)}<input required type="number" min={min} max={max} step={step} value={String(params[key])} onChange={e=>setDraft({...params,[key]:Number(e.target.value)})}/></label>)}</div>
    </details>
   </fieldset><button type="submit" className="button-primary" disabled={blocked||!allowNewAnalysis||!selected.length}>{t('创建亚群并重新聚类')}</button>
  </form>}<BioWriteStatus writer={writer}/>
 </section>
}
