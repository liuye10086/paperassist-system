import DelayedStatus from '../../shared/components/DelayedStatus'
import {useMemo,useState} from 'react'
import PagedList from '../../shared/components/PagedList'
import {useI18n} from '../../shared/i18n'
import type {ProjectFile} from '../files/fileLibraryApi'
import {projectBase} from './api'
import {useBioRead} from './spatialHooks'

export type CellLabel={cluster:string;label:string;marker_ids:string[];evidence_file_ids:string[];basis:string;decided_by:string}
export type CellEvidence={cell_labels:CellLabel[];donor_design_confirmed:boolean;independence_basis:string}
const empty:CellLabel={cluster:'',label:'unknown',marker_ids:[],evidence_file_ids:[],basis:'',decided_by:''}
const maxFiles=10
type EvidenceFile=Pick<ProjectFile,'id'|'filename'|'uploaded_at'|'size_bytes'>&{project_id:string}

function projectFileNames(files:EvidenceFile[],projectId:string,locale:string,t:ReturnType<typeof useI18n>['t']) {
 const byName=new Map<string,EvidenceFile[]>()
 for(const file of files){
  if(file.project_id!==projectId)continue
  const matches=byName.get(file.filename)
  if(matches)matches.push(file)
  else byName.set(file.filename,[file])
 }
 const names=new Map<string,string>()
 for(const [filename,matches] of byName)matches.forEach((file,index)=>{
  const label=matches.length===1?filename:[filename,t('第 {number} 次上传',{number:matches.length-index}),
   new Date(file.uploaded_at).toLocaleString(locale),file.size_bytes+' B'].join(' · ')
  names.set(file.id,label)
 })
 return names
}

export default function SingleCellSetup({projectId,value,onChange}:{projectId:string;value:CellEvidence;onChange:(v:CellEvidence)=>void}){
 const {t,locale}=useI18n()
 const [open,setOpen]=useState(false),[query,setQuery]=useState('')
 const [draft,setDraft]=useState(empty)
 const selected=draft.evidence_file_ids
 const hasSavedFiles=value.cell_labels.some(label=>label.evidence_file_ids.length>0)
 const files=useBioRead<EvidenceFile[]>(open||selected.length||hasSavedFiles?`${projectBase(projectId)}/files`:'')
 const names=useMemo(()=>projectFileNames(files.value??[],projectId,locale,t),[files.value,projectId,locale,t])
 const search=query.trim().toLowerCase()
 const visible=open?[...names].filter(([,name])=>name.toLowerCase().includes(search)):[]
 const displayName=(id:string)=>names.get(id)??t(!files.value&&!files.error?'正在读取文件列表……':'暂不可用')
 const valid=!!draft.cluster.trim()&&!!draft.label.trim()&&(draft.label==='unknown'||!!draft.basis.trim()&&!!draft.decided_by.trim()&&!!(draft.marker_ids.length||selected.length))
 function selectFile(id:string,checked:boolean){
  setDraft({...draft,evidence_file_ids:checked?[...selected,id]:selected.filter(current=>current!==id)})
 }
 return <fieldset><legend>{t('单细胞标签与供体设计')}</legend>
  <p>{t('cell 仅用于探索；独立 n 按 donor 计数，技术样本不会增加 n。缺少供体时仍可进行 QC、降维、聚类与 marker 探索。')}</p>
  <p>{t('条码身份限定于固定数据集和 sample；不生成空间位置，不使用 in_tissue。')}</p>
  <label>{t('已确认独立供体设计')}<input type="checkbox" checked={value.donor_design_confirmed} onChange={e=>onChange({...value,donor_design_confirmed:e.target.checked})}/></label>
  <label>{t('供体独立性依据')}<textarea value={value.independence_basis} onChange={e=>onChange({...value,independence_basis:e.target.value})}/></label>
  <p>{t('关联固定实验设计并确认独立性后可导出按 cell 群聚合的 donor counts；推断仍通过供体比较流程核对。')}</p>
  <label>{t('cluster 编号')}<input value={draft.cluster} onChange={e=>setDraft({...draft,cluster:e.target.value})}/></label>
  <label>{t('细胞标签')}<input value={draft.label} onChange={e=>setDraft({...draft,label:e.target.value})}/></label>
  <label>{t('marker 基因 ID（每行一个）')}<textarea value={draft.marker_ids.join('\n')} onChange={e=>setDraft({...draft,marker_ids:e.target.value.split(/\s+/).filter(Boolean)})}/></label>
  <fieldset>
   <legend>{t('依据材料')} · {t('已选 {count} 个文件',{count:selected.length})} / {maxFiles}</legend>
   {selected.length>0&&<ul>{selected.map(id=><li key={id}>
    {displayName(id)} <button type="button" aria-label={t('移除')+' '+displayName(id)} onClick={()=>selectFile(id,false)}>{t('移除')}</button>
   </li>)}</ul>}
   <button type="button" aria-expanded={open} onClick={()=>{setOpen(!open);setQuery('')}}>{t('选择文件（可多选）')}</button>
   {open&&<>
    <button type="button" onClick={files.reload}>{t('刷新文件列表')}</button>
    {files.error?<p role="alert">{t('文件列表读取失败。')}</p>:!files.value?<DelayedStatus>{t('正在读取文件列表……')}</DelayedStatus>:!names.size?<p>{t('此项目还没有文件。')}</p>:<>
     {(names.size>10||query)&&<label>{t('搜索')} · {t('文件名')}<input type="search" value={query} onChange={e=>setQuery(e.target.value)}/></label>}
     {!visible.length&&<p>{t('没有匹配的记录')}</p>}
     <PagedList key={query} items={visible} pageSize={10}>{rows=>rows.map(([id,name])=>
      <label className="intake-check" key={id}>
       <input type="checkbox" checked={selected.includes(id)} disabled={selected.length>=maxFiles&&!selected.includes(id)}
        onChange={e=>selectFile(id,e.target.checked)}/>{name}
      </label>)}</PagedList>
    </>}
   </>}
  </fieldset>
  <label>{t('判定依据')}<textarea value={draft.basis} onChange={e=>setDraft({...draft,basis:e.target.value})}/></label>
  <label>{t('决定人')}<input value={draft.decided_by} onChange={e=>setDraft({...draft,decided_by:e.target.value})}/></label>
  <button type="button" disabled={!valid} onClick={()=>{onChange({...value,cell_labels:[...value.cell_labels.filter(v=>v.cluster!==draft.cluster),draft]});setDraft(empty);setOpen(false);setQuery('')}}>{t('保存此 cluster 标签证据')}</button>
  <ul>{value.cell_labels.map(v=><li key={v.cluster}>{v.cluster}: {v.label} · {v.decided_by||'unknown'} · {v.basis||'unknown'}
   {v.evidence_file_ids.length>0&&<p>{t('依据材料')} · {v.evidence_file_ids.map(displayName).join(locale==='en'?', ':'、')}</p>}
  <button type="button" onClick={()=>{setDraft(v);setQuery('')}}>{t('编辑标签')}</button></li>)}</ul>
  <p>{t('未核对的 cluster 保持 unknown；有标签不等于生物学验证。')}</p>
 </fieldset>
}
