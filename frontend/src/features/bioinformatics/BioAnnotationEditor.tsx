import {isProcessedBioSource,sameRawBioSource,type BioAnnotationRequest} from './spatialContracts'
import {useBioRead} from './spatialHooks'
import DetailDialog from '../../shared/components/DetailDialog'
import PagedList from '../../shared/components/PagedList'
import {useState} from 'react'
import {useI18n} from '../../shared/i18n'
import type {AnalysisNavigation} from '../projects/analysisViews'
import useDraftLeaveGuard,{type RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import {projectBase} from './api'
import {BioChecks} from './BioDetails'
import {BioJson,BioSource,BioWriteStatus} from './BioSpatialShared'
import type {AnnotationEvidence,AnnotationLabel,AnnotationRegion,BioAnnotation,BioProcessed} from './spatialContracts'
import useBioWrite from './useBioWrite'
import {BioSpatialCanvas,type SpatialCoordinates} from './BioSpatialResult'
import SingleCellLabelImport from './SingleCellLabelImport'
export type AnnotationDraft={name:string;labels:AnnotationLabel[];regions:AnnotationRegion[];evidence:AnnotationEvidence[];overlap_policy:'ambiguity'|'priority'}
export default function BioAnnotationEditor({projectId,result,coordinates,onNavigate,registerLeaveGuard,previous,initialDraft}:{projectId:string;result:BioProcessed;coordinates?:SpatialCoordinates;onNavigate:(n:AnalysisNavigation)=>void;registerLeaveGuard?:RegisterLeaveGuard;previous?:BioAnnotation&{name?:string};initialDraft?:AnnotationDraft}){
 const {t}=useI18n(),[draft,setDraft]=useState<AnnotationDraft>(previous?{name:previous.name??'Annotation',labels:previous.labels,regions:previous.regions,evidence:previous.evidence,overlap_policy:previous.overlap_policy}:initialDraft??{name:'Annotation',labels:[],regions:[],evidence:[],overlap_policy:'ambiguity'}),[history,setHistory]=useState<AnnotationDraft[]>([]),[dirty,setDirty]=useState(!!initialDraft),[regionId,setRegionId]=useState(''),[filesOpen,setFilesOpen]=useState(false)
 const files=useBioRead<{id:string;filename:string}[]>(filesOpen?`${projectBase(projectId)}/files`:'')
 const writer=useBioWrite<BioAnnotation>(projectId,'annotation',v=>{setDirty(false);onNavigate({view:'bio-annotation',fileId:'',annotationSetId:v.set_id,annotationVersionId:v.id})},v=>{setDirty(false);onNavigate({view:'bio-annotation',fileId:'',annotationSetId:v.root_id!,annotationVersionId:v.id})})
 useDraftLeaveGuard(registerLeaveGuard,dirty&&!writer.completed,writer.busy||writer.unknown)
 function change(next:AnnotationDraft){setHistory(h=>[...h.slice(-49),draft]);setDraft(next);setDirty(true)}
 const singleCell=result.manifest.assay==='single_cell'
 const blocked=writer.busy||writer.unknown||!writer.valid,region=draft.regions.find(r=>r.id===regionId),markerArtifacts=result.members.filter(a=>a.role==='marker_table'&&!!a.analysis_artifact_id)
 return <section className="bio-workspace intake-form"><h3>{t(singleCell?'人工细胞标签':'人工区域与 cluster 标签')}</h3><p className="warning-panel">{t('人工注释仅表达研究者决定和依据；不自动确认细胞身份、供体或独立重复。')}</p><fieldset disabled={blocked}><legend>{t('人工注释草稿')}</legend><label>{t('注释名称')}<input value={draft.name} onChange={e=>change({...draft,name:e.target.value})}/></label><button type="button" disabled={!history.length} onClick={()=>{setDraft(history.at(-1)!);setHistory(history.slice(0,-1));setDirty(true)}}>{t('撤销本地操作')}</button>
 {singleCell&&<SingleCellLabelImport key={result.id} observations={result.members.find(member=>member.key==='observations')?.download_url??''}
  onAdd={(name,cell_ids,note)=>{
   const id=crypto.randomUUID()
   change({...draft,labels:[...draft.labels,{id,name,status:'proposed',cluster_ids:[],cell_ids,note:''}],
    evidence:[...draft.evidence,{label_id:id,kind:'reference',file_id:null,analysis_artifact_id:null,note}]})
  }}/>}
 <PagedList key={'labels-'+draft.labels.length} items={draft.labels} pageSize={6} initialPage={history.length?Math.max(1,Math.ceil(draft.labels.length/6)):1}>{(entries,start)=>entries.map((label,offset)=>{
  const number=start+offset+1
  const edit=(patch:Partial<AnnotationLabel>)=>change({...draft,labels:draft.labels.map(item=>item.id===label.id?{...item,...patch}:item)})
  return <div className="bio-label-row" key={label.id}>
   <label>{t('标签名称 {number}',{number})}<input value={label.name} onChange={e=>edit({name:e.target.value})}/></label>
   <label>{t('标签状态')}<select value={label.status} onChange={e=>edit({status:e.target.value as AnnotationLabel['status']})}>
    <option value="proposed">{t('候选')}</option><option value="confirmed">{t('研究者已确认')}</option>
    <option value="unknown">{t('未知')}</option>{singleCell&&<option value="uncertain">{t('不确定')}</option>}
   </select></label>
   <AnnotationSelection title={t('聚类编号 {number}',{number})} values={label.cluster_ids} onChange={cluster_ids=>edit({cluster_ids})}/>
   {singleCell&&<AnnotationSelection cells title={t('细胞条码 {number}',{number})} values={label.cell_ids??[]} onChange={cell_ids=>edit({cell_ids})}/>}
   <label>{t('人工决定说明')}<textarea value={label.note} onChange={e=>edit({note:e.target.value})}/></label>
  </div>
 })}</PagedList>
 <button type="button" onClick={()=>change({...draft,labels:[...draft.labels,{id:crypto.randomUUID(),name:'',status:'proposed',note:'',cluster_ids:[]}]})}>{t('添加人工标签')}</button>
 {!singleCell&&<><label>{t('区域重叠规则')}<select value={draft.overlap_policy} onChange={e=>change({...draft,overlap_policy:e.target.value as AnnotationDraft['overlap_policy']})}><option value="ambiguity">{t('标记歧义，不强行分配')}</option><option value="priority">{t('按显式优先级分配')}</option></select></label><label>{t('当前绘制区域')}<select value={regionId} onChange={e=>setRegionId(e.target.value)}><option value="">{t('选择区域后可在原图点击顶点')}</option>{draft.regions.map((r,i)=><option key={r.id} value={r.id}>{t('区域 {number}',{number:i+1})}</option>)}</select></label><button type="button" disabled={!draft.labels.length} onClick={()=>{const id=crypto.randomUUID();change({...draft,regions:[...draft.regions,{id,label_id:draft.labels[0].id,section:null,points:[],priority:null}]});setRegionId(id)}}>{t('添加多边形区域')}</button>{region&&<><label>{t('区域标签')}<select value={region.label_id} onChange={e=>change({...draft,regions:draft.regions.map(r=>r.id===region.id?{...r,label_id:e.target.value}:r)})}>{draft.labels.map((l,i)=><option key={l.id} value={l.id}>{l.name||t('细胞标签')+' '+(i+1)}</option>)}</select></label><label>{t('切片标识（未知可留空）')}<input value={region.section??''} onChange={e=>change({...draft,regions:draft.regions.map(r=>r.id===region.id?{...r,section:e.target.value||null}:r)})}/></label><label>{t('区域优先级')}<input type="number" step="1" value={region.priority??''} onChange={e=>change({...draft,regions:draft.regions.map(r=>r.id===region.id?{...r,priority:e.target.value===''?null:Number(e.target.value)}:r)})}/></label><ol>{region.points.map((p,i)=><li key={i}>{(['x','y'] as const).map((axis,j)=><label key={axis}>{t('顶点 {number} {axis}',{number:i+1,axis})}<input type="number" step="any" value={p[j]} onChange={e=>change({...draft,regions:draft.regions.map(r=>r.id===region.id?{...r,points:r.points.map((point,n)=>n===i?[j===0?Number(e.target.value):point[0],j===1?Number(e.target.value):point[1]]:point)}:r)})}/></label>)}</li>)}</ol><button type="button" onClick={()=>change({...draft,regions:draft.regions.map(r=>r.id===region.id?{...r,points:[...r.points,[0,0]]}:r)})}>{t('添加可键盘编辑的顶点')}</button><button type="button" onClick={()=>{change({...draft,regions:draft.regions.filter(r=>r.id!==region.id)});setRegionId('')}}>{t('移除当前区域')}</button></>}
 </>}<h4>{t('标签依据')}</h4>
 <PagedList key={'evidence-'+draft.evidence.length} items={draft.evidence} pageSize={6} initialPage={history.length?Math.max(1,Math.ceil(draft.evidence.length/6)):1}>{(entries,start)=>entries.map((ev,offset)=>{
  const i=start+offset
  const edit=(patch:Partial<AnnotationEvidence>)=>change({...draft,evidence:draft.evidence.map((item,n)=>n===i?{...item,...patch}:item)})
  // SingleR prepends a one-line source record. Preserve it verbatim when editing the researcher's explanation.
  const source=ev.note.match(/^SingleR candidate version [^;\n]+; \{[^\n]*\}(?=\n|$)/)?.[0]
  const note=source?ev.note.slice(source.length+1):ev.note
  return <div key={i}>
   <label>{t('依据对应标签')}<select value={ev.label_id} onChange={e=>edit({label_id:e.target.value})}>{draft.labels.map(l=><option key={l.id} value={l.id}>{l.name||t('未命名标签')}</option>)}</select></label>
   <label>{t('依据类型')}<select value={ev.kind} onChange={e=>{setFilesOpen(true);edit({kind:e.target.value as AnnotationEvidence['kind'],analysis_artifact_id:null,file_id:null})}}>
    <option value="marker">{t('标记基因')}</option><option value="file">{t('项目文件')}</option>
    {singleCell&&<><option value="manual">{t('人工判断')}</option><option value="reference">{t('参考来源')}</option></>}
   </select></label>
   {(ev.kind==='marker'||ev.kind==='file')&&<label>{t('选择真实依据')}<select value={ev.kind==='marker'?ev.analysis_artifact_id??'':ev.file_id??''} onChange={e=>edit(ev.kind==='marker'?{analysis_artifact_id:e.target.value||null}:{file_id:e.target.value||null})}>
    <option value="">{t('请选择')}</option>
    {ev.kind==='marker'?markerArtifacts.map((a,index)=><option key={a.id} value={a.analysis_artifact_id}>{t('marker 结果 {number}',{number:index+1})} · {t('已发布结果')}</option>):files.value?.map(f=><option key={f.id} value={f.id}>{f.filename}</option>)}
   </select></label>}
   {source&&<p>{t('已保留 SingleR 候选的来源和参考信息，可补充人工判断依据。')}</p>}
   <label>{t('依据与解释范围')}<textarea value={note} maxLength={source?Math.max(0,4000-source.length-1):4000} onChange={e=>edit({note:source?source+(e.target.value?'\n'+e.target.value:''):e.target.value})}/></label>
   <button type="button" onClick={()=>change({...draft,evidence:draft.evidence.filter((_,n)=>n!==i)})}>{t('移除依据')}</button>
  </div>
 })}</PagedList>
 <button type="button" disabled={!draft.labels.length} onClick={()=>{setFilesOpen(true);change({...draft,evidence:[...draft.evidence,{label_id:draft.labels[0].id,kind:'marker',analysis_artifact_id:null,file_id:null,note:''}]})}}>{t(singleCell?'添加标签依据':'添加 marker 或材料依据')}</button></fieldset>
 {!singleCell&&coordinates&&<BioSpatialCanvas projectId={projectId} coordinates={coordinates} onDraw={region&&!blocked?point=>change({...draft,regions:draft.regions.map(r=>r.id===region.id?{...r,points:[...r.points,point]}:r)}):undefined}>{draft.regions.map(r=><polygon key={r.id} points={r.points.map(p=>p.join(',')).join(' ')} fill="#f87a2533" stroke="#f87a25" strokeWidth="2" pointerEvents="none"/>)}</BioSpatialCanvas>}
 {dirty&&<p className="warning-panel">{t(singleCell?'人工标签有未保存变更；保存仅更新注释，不重新计算基础结果。':'人工注释有未保存变更；点归属与重叠以保存后服务端结果为准。')}</p>}<BioWriteStatus writer={writer}/><button type="button" disabled={blocked||!dirty||!draft.labels.length} onClick={()=>void writer.submit(previous?`${projectBase(projectId)}/bio-annotation-sets/${encodeURIComponent(previous.set_id)}/versions`:`${projectBase(projectId)}/bio-annotation-sets`,{...draft,raw_source:result.source.raw_source,processed_dataset_version_id:result.id,expected_revision:previous?.revision??0} satisfies BioAnnotationRequest)}>{t('保存人工注释新版本')}</button>{previous&&<><h4>{t(singleCell?'服务端细胞归属核对':'服务端点归属与重叠核对')}</h4>{Array.isArray(previous.checks)?<BioChecks checks={previous.checks}/>:<DetailDialog title={t('查看完整核对记录')} trigger={t('查看完整核对记录')}>
  <BioJson value={previous.checks}/>
  <PagedList items={previous.assignments} searchText={row=>row.barcode}>{rows=><ul>{rows.map(row=><li key={row.barcode}>
   {row.barcode} · {previous.labels.find(label=>label.id===row.label_id)?.name||t('未知')} · {t(row.status==='assigned'?'已分配':row.status==='ambiguous'?'存在歧义':row.status==='uncertain'?'不确定':row.status==='proposed'?'候选':'未知')}
  </li>)}</ul>}</PagedList>
 </DetailDialog>}</>}</section>
}
function AnnotationSelection({title,cells=false,values,onChange}:{title:string;cells?:boolean;values:string[];onChange:(ids:string[])=>void}){
 const {t}=useI18n()
 const [typed,setTyped]=useState<{text:string;ids:string[]}|null>(null)
 const [editing,setEditing]=useState(false)
 if(values.length>20&&!editing)return <div>
  <DetailDialog title={title} trigger={t('{title} · 共 {count} 项',{title,count:values.length})}>
   <PagedList items={values} searchText={String}>{rows=><ul>{rows.map((value,i)=><li key={i}>{value}</li>)}</ul>}</PagedList>
  </DetailDialog>
  <button type="button" onClick={()=>setEditing(true)}>{t('批量修改')}</button>
 </div>
 const value=typed?.ids===values?typed.text:values.join(cells?'\n':', ')
 function update(text:string){
  const ids=text.split(/[\s,，]+/).filter(Boolean)
  setEditing(true);setTyped({text,ids});onChange(ids)
 }
 return <div><label>{title}{cells?<textarea rows={3} value={value} onChange={e=>update(e.target.value)}/>:<input value={value} onChange={e=>update(e.target.value)}/>}</label>
  {values.length>20&&<button type="button" onClick={()=>setEditing(false)}>{t('收起列表')}</button>}
 </div>
}
export function BioAnnotationDetail({projectId,setId,versionId,onNavigate,registerLeaveGuard}:{projectId:string;setId:string;versionId:string;onNavigate:(n:AnalysisNavigation)=>void;registerLeaveGuard?:RegisterLeaveGuard}){
 const {t}=useI18n(),base=projectBase(projectId),read=useBioRead<BioAnnotation&{name?:string}>(`${base}/bio-annotation-sets/${encodeURIComponent(setId)}/versions/${encodeURIComponent(versionId)}`),data=read.value
 const result=useBioRead<BioProcessed>(data?.processed_dataset_version_id?`${base}/bio-processed-datasets/${encodeURIComponent(data.processed_dataset_version_id)}`:''),coords=useBioRead<SpatialCoordinates>(result.value&&data&&result.value.manifest.assay!=='single_cell'&&result.value.id===data.processed_dataset_version_id?`${base}/bio-processed-datasets/${encodeURIComponent(result.value.id)}/coordinates`:'')
 const matches=!!data&&!!result.value&&data.id===versionId&&data.set_id===setId&&data.raw_source.project_id===projectId&&result.value.id===data.processed_dataset_version_id&&isProcessedBioSource(result.value.source,projectId)&&result.value.source.processed_dataset_version_id===result.value.id&&sameRawBioSource(data.raw_source,result.value.source.raw_source)
 if(matches&&data?.origin==='SingleR')return <section className="bio-workspace"><h2>{t('SingleR 固定候选版本')}</h2><p>{t('这是 SingleR 机器候选，请返回工作区选择采纳并保存独立人工标签。')}</p><button type="button" onClick={()=>onNavigate({view:'bio-result',fileId:'',processedId:data.processed_dataset_version_id!,tab:'spatial'})}>{t('返回细胞注释与亚群')}</button></section>
 if(data&&result.value&&!matches)return <p role="alert">{t('固定来源身份不匹配，请重新打开。')}</p>
 return <section className="bio-workspace"><h2>{t('固定人工注释版本')}</h2>{read.error&&<p role="alert">{t(read.error)}</p>}{data&&data.id===versionId&&data.set_id===setId&&data.raw_source.project_id===projectId&&<><BioSource source={data.raw_source}/><p>{t('人工注释已保存')} · {data.name||t('未命名注释')}</p>{matches&&result.value?.manifest.assay==='single_cell'&&<button type="button" onClick={()=>onNavigate({view:'bio-result',fileId:'',processedId:result.value!.id,tab:'spatial'})}>{t('返回细胞注释与亚群')}</button>}{matches&&result.value?<BioAnnotationEditor key={data.id} projectId={projectId} result={result.value} previous={data} coordinates={coords.value??undefined} onNavigate={onNavigate} registerLeaveGuard={registerLeaveGuard}/>:<p>{t(data.processed_dataset_version_id&&!result.value&&!result.error?'正在读取注释的处理来源……':'注释的处理来源不可用，请核对固定来源。')}</p>}</>}<button type="button" onClick={read.reload}>{t('重新读取')}</button></section>
}
