import PagedList from '../../shared/components/PagedList'
import DetailDialog from '../../shared/components/DetailDialog'
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {apiError,useI18n} from '../../shared/i18n'
import {statusNames,type TaskView} from '../tasks/taskTypes'
import {projectBase} from './api'
import type {AnnotationDraft} from './BioAnnotationEditor'
import {BioJson,BioSpatialMembers,BioWriteStatus} from './BioSpatialShared'
import {sameProcessedBioSource,type BioAnnotation,type BioProcessed,type ProcessedBioSource} from './spatialContracts'
import {useBioRead} from './spatialHooks'
import useBioWrite from './useBioWrite'

type Reference={reference_id:string;species:string;gene_id_type:string;label_level?:string;label_levels?:string[];license?:string;available:boolean;reason?:string|null;source?:unknown;version?:string}
type SpeciesDeclaration={species_taxon_id:9606;basis:string}
type AnnotationRun={id:string;name:string;parent_processed_source:ProcessedBioSource;reference_id:string;species_declaration?:SpeciesDeclaration|null;task:TaskView;result:{set_id:string;version_id:string}|null}
type AnnotationRuns={items:AnnotationRun[];species_status:'human'|'undeclared'|'incompatible'}
type CandidateProps={projectId:string;result:BioProcessed;onPublished:()=>void;allowNewAnalysis?:boolean}
const pending=(run:AnnotationRun)=>['queued','running'].includes(run.task.status)
export function SingleCellCandidateTask(props:CandidateProps){
 return <CandidateTask key={props.projectId+':'+props.result.id} {...props}/>
}
function CandidateTask({projectId,result,onPublished,allowNewAnalysis=true}:CandidateProps){
 const {t}=useI18n(),base=projectBase(projectId),[reference,setReference]=useState(''),[newRun,setNewRun]=useState<AnnotationRun|null>(null)
 const [species,setSpecies]=useState(''),[basis,setBasis]=useState('')
 const refs=useBioRead<{items:Reference[]}>(`${base}/bio-single-cell-references`)
 const runs=useBioRead<AnnotationRuns>(`${base}/bio-processed-datasets/${encodeURIComponent(result.id)}/annotation-runs`,v=>v.items.some(pending))
 const [recoveredId,setRecoveredId]=useState('')
 const writer=useBioWrite<AnnotationRun>(projectId,'annotation_run',v=>{setNewRun(v);runs.reload()},v=>setRecoveredId(v.id))
 const selected=refs.value?.items.find(v=>v.reference_id===reference)
 const listed=[...(runs.value?.items??[]),...(newRun&&!runs.value?.items.some(v=>v.id===newRun.id)?[newRun]:[])]
 const blocked=writer.busy||writer.unknown||!writer.valid||!refs.valid||!runs.valid
 const status=runs.value?.species_status
 const evidence=basis.trim()
 const declaration:SpeciesDeclaration|undefined=status==='undeclared'&&species==='9606'&&evidence.length>0&&evidence.length<=500
  ?{species_taxon_id:9606,basis:evidence}:undefined
 const running=listed.some(run=>run.reference_id===reference&&pending(run))
 const canStart=allowNewAnalysis&&!running&&!blocked&&selected?.available&&(status==='human'||!!declaration)
 function start(){
  if(!canStart)return
  void writer.submit(`${base}/bio-single-cell-annotation-runs`,{
   name:'SingleR candidate annotation',parent_processed_source:result.source,reference_id:reference,seed:0,
   species_declaration:declaration,
  })
 }
 return <section><h4>{t('SingleR 参考候选注释')}</h4><p>{t('使用本地参考生成候选标签，需人工核对后采纳。')}</p>
  {refs.error&&<p role="alert">{t(refs.error)}</p>}{runs.error&&<p role="alert">{t(runs.error)}</p>}
  <fieldset disabled={blocked}><legend>{t('选择参考')}</legend><label>{t('本地参考')}<select value={reference} onChange={e=>setReference(e.target.value)}><option value="">{t('请选择可用参考')}</option>{refs.value?.items.map(v=><option key={v.reference_id} value={v.reference_id} disabled={!v.available}>{v.reference_id} · {v.species} · {v.available?t('可用'):t('不可用')}</option>)}</select></label>
   {selected&&<>
    <p>{[selected.species,selected.gene_id_type==='ensembl_gene_id'?'Ensembl':selected.gene_id_type==='symbol'?t('基因符号'):null,selected.version].filter(Boolean).join(' · ')}</p>
    {selected.license&&<p>{selected.license}</p>}
    {selected.reason&&<p>{t(apiError({code:selected.reason},'请核对参考安装与物种信息。'))}</p>}
    {selected.source!=null&&<DetailDialog title={t('参考来源')} trigger={t('参考来源')}><BioJson value={selected.source}/></DetailDialog>}
   </>}
   {refs.value&&!refs.value.items.some(v=>v.available)&&<p>{t('暂无可用本地参考，请核对参考安装与物种/基因标识；不会联网获取或自动替代。')}</p>}
   {!runs.value&&!runs.error&&<p role="status">{t('正在核对样本物种……')}</p>}
   {runs.value&&!status&&<p role="alert">{t('未取得样本物种状态，请刷新参考与候选任务。')}</p>}
   {status==='incompatible'&&<p role="alert">{t('已登记的样本物种与参考不匹配。当前 SingleR 仅支持人类样本，请核对原始样本资料。')}</p>}
   {status==='undeclared'&&<>
    <p>{t('当前结果未登记物种。请根据原始样本资料选择物种并注明来源，仅用于本次候选注释。')}</p>
    <label>{t('样本物种')}<select required value={species} onChange={e=>setSpecies(e.target.value)}>
     <option value="">{t('请选择物种')}</option><option value="9606">{t('人类')} (Homo sapiens, NCBI 9606)</option>
    </select></label>
    <label>{t('物种依据')}<textarea required maxLength={500} value={basis} onChange={e=>setBasis(e.target.value)}
     placeholder={t('请注明样本表中的物种记录或公开数据集编号及对应说明，最多 500 字。')}/></label>
   </>}
   <button type="button" disabled={!canStart} onClick={start}>{t('运行 SingleR 候选注释')}</button>
  </fieldset><BioWriteStatus writer={writer}/>
  <button type="button" onClick={()=>{refs.reload();runs.reload()}}>{t('刷新参考与候选任务')}</button>
  <PagedList items={listed} pageSize={5}>{page=>page.map(run=><CandidateRun key={run.id} projectId={projectId} result={result} runId={run.id} initial={run} onPublished={onPublished}/>)}</PagedList>
  {recoveredId&&!listed.some(v=>v.id===recoveredId)&&<CandidateRun key={recoveredId} projectId={projectId} result={result} runId={recoveredId} onPublished={onPublished}/>}
 </section>
}
function CandidateRun({projectId,result,runId,initial,onPublished}:{projectId:string;result:BioProcessed;runId:string;initial?:AnnotationRun;onPublished:()=>void}){
 const {t,locale}=useI18n(),read=useBioRead<AnnotationRun>(`${projectBase(projectId)}/bio-single-cell-annotation-runs/${encodeURIComponent(runId)}`,pending),run=read.value??initial
 const published=useRef(''),callback=useRef(onPublished)
 useLayoutEffect(()=>{callback.current=onPublished},[onPublished])
 const matches=!!run&&run.id===runId&&sameProcessedBioSource(run.parent_processed_source,result.source)&&run.task.project_id===projectId
 useEffect(()=>{if(matches&&run?.result?.version_id&&published.current!==run.result.version_id){published.current=run.result.version_id;callback.current()}},[matches,run?.result?.version_id])
 if(run&&!matches)return <p role="alert">{t('固定来源身份不匹配，请重新打开。')}</p>
 return <section>{read.error&&<p role="alert">{t(read.error)}</p>}{run&&<><p>{run.name||'SingleR'} · {t(statusNames[run.task.status])}{run.task.created_at&&' · '+new Date(run.task.created_at).toLocaleString(locale)}</p>{run.task.error_code&&<p role="alert">{t(apiError({code:run.task.error_code},'任务暂未完成，请查看处理说明。'))}</p>}
  {run.species_declaration&&<p>{t('本次声明物种')} · {t('人类')} (NCBI {run.species_declaration.species_taxon_id}) · {t('物种依据')} · {run.species_declaration.basis}</p>}
  <a href={`#project=${encodeURIComponent(projectId)}&section=tasks&task=${encodeURIComponent(run.task.id)}`}>{t('查看候选任务进度与操作')}</a>
  {run.result&&<p>{t('候选已保存，请在下方核对并选择采纳。')}</p>}</>}
  <button type="button" onClick={read.reload}>{t('刷新候选任务')}</button>
 </section>
}
export function SingleCellCandidateReview({projectId,candidate,onAdopt,canAdopt=true}:{projectId:string;candidate:BioAnnotation;onAdopt:(draft:AnnotationDraft)=>void;canAdopt?:boolean}){
 const {t}=useI18n(),[selected,setSelected]=useState<string[]>([])
 const {assignments}=candidate
 const labels=useMemo(()=>{
  const assigned=new Set(assignments.map(a=>a.label_id))
  return candidate.labels.filter(label=>assigned.has(label.id))
 },[candidate.labels,assignments])
 function adopt(){
  const labels:AnnotationDraft['labels']=[],evidence:AnnotationDraft['evidence']=[]
  const source=`SingleR candidate version ${candidate.id}; ${JSON.stringify(candidate.algorithm??{})}`
  const chosen=new Set(selected)
  const groups=new Map<string,Map<string,string[]>>()
  for(const row of assignments){
   if(!row.label_id||!chosen.has(row.label_id))continue
   const status=row.status==='unknown'?'unknown':row.status==='uncertain'||!row.pruned_label?'uncertain':'proposed'
   const byStatus=groups.get(row.label_id)??new Map<string,string[]>()
   if(!byStatus.has(status))byStatus.set(status,[])
   byStatus.get(status)!.push(row.barcode)
   groups.set(row.label_id,byStatus)
  }
  for(const label of candidate.labels){
   const byStatus=groups.get(label.id)
   if(!byStatus)continue
   for(const status of ['proposed','uncertain','unknown'] as const){
    const cells=byStatus.get(status)
    if(!cells)continue
    const id=crypto.randomUUID()
    labels.push({id,name:label.name,status,note:t('SingleR 候选，待人工核对'),cluster_ids:[],cell_ids:cells})
    evidence.push({label_id:id,kind:'reference',analysis_artifact_id:null,file_id:null,note:source})
   }
  }
  if(labels.length)onAdopt({name:`${candidate.name||'SingleR'} · ${t('人工核对')}`,labels,evidence,regions:[],overlap_policy:'ambiguity'})
 }
 return <section className="bio-result-block">
  <div className="bio-result-toolbar">
   <DetailDialog title={t('逐细胞候选与评分')} trigger={t('核对 {count} 个细胞',{count:assignments.length})}>
    <PagedList items={assignments} searchText={a=>[a.barcode,a.candidate_label,a.pruned_label].join(' ')}>{page=>
     <div className="field-table-scroll"><table className="field-table">
      <thead><tr>{['细胞条码','候选标签','筛选后标签','与次高分之差','与中位数之差','状态'].map(v=><th key={v} scope="col">{t(v)}</th>)}</tr></thead>
      <tbody>{page.map(a=><tr key={a.barcode}>
       <th scope="row">{a.barcode}</th><td>{a.candidate_label??'—'}</td><td>{a.pruned_label??t('未保留')}</td>
       <td>{a.delta_next??'—'}</td><td>{a.delta_median??'—'}</td>
       <td>{t(a.status==='unknown'?'未知':a.status==='uncertain'||!a.pruned_label?'不确定':'候选')}</td>
      </tr>)}</tbody>
     </table></div>
    }</PagedList>
   </DetailDialog>
   <DetailDialog title={t('参考来源与文件')} trigger={t('参考来源与文件')}>
    <BioJson value={candidate.algorithm?.reference}/>
    <BioSpatialMembers projectId={projectId} members={candidate.members??[]} jsonMemberKey="annotation_reference"/>
   </DetailDialog>
  </div>
  <fieldset><legend>{t('选择要加入人工草稿的候选')}</legend>
   <PagedList items={labels} searchText={entry=>entry.name}>{page=>page.map(label=><label className="intake-check" key={label.id}>
    <input type="checkbox" checked={selected.includes(label.id)} onChange={e=>setSelected(v=>e.target.checked?[...v,label.id]:v.filter(id=>id!==label.id))}/>
    {t('采纳候选 {name}',{name:label.name})}
   </label>)}</PagedList>
  </fieldset>
  <div className="bio-result-toolbar">
   <button type="button" disabled={!selected.length||!canAdopt} onClick={adopt}>{t('将所选候选加入人工草稿')}</button>
   <span>{t('已选 {count} 项',{count:selected.length})}</span>
  </div>
  <p>{t(canAdopt?'草稿保留候选、不确定和未知状态，需人工核对后保存。':'请先保存当前人工草稿后再采纳其他候选。')}</p>
 </section>
}
