import {useEffect,useRef,useState} from 'react'
import {safeError,useI18n} from '../../shared/i18n'
import {Field,SourceChoice,type ConfigProps} from './InsightShared'
import {insightRequest,projectBase} from './api'
import type {Group,Observation,ObservationKey,Result,TablePage} from './contracts'
import {readFixedObservations} from './observations'
import {selectObservations,text} from './state'

type UnitCounts={contrast_id:string;numerator:string;denominator:string;spots_numerator:number;spots_denominator:number}

// Use the cells that actually went into the model, after exclusions. A condition
// name alone also matches cells outside the selected annotation.
async function fittedGroups(projectId:string,result:Result,contrast:string,pid:string,signal:AbortSignal){
 const counts=(result.methods.actual_units as UnitCounts[]|undefined)?.find(row=>row.contrast_id===contrast)
 const member=result.members.find(m=>m.key==='aggregation_units')
 if(!counts||!member||counts.numerator===counts.denominator)return null
 const groups:Group[]=[counts.numerator,counts.denominator].map(label=>({label,observation_keys:[]}))
 const seen=new Set<string>()
 const base=projectBase(projectId)+'/bio-insight-results/'+encodeURIComponent(result.id)+'/tables/aggregation_units'
 for(let page=1,total=1;(page-1)*100<total;page++){
  const data=await insightRequest<TablePage>(base+'?page='+page+'&page_size=100',{signal},true)
  if(data.sha256!==member.sha256||data.page!==page)return null
  total=data.total
  for(const row of data.items){
   if(row.contrast_id!==contrast)continue
   const group=groups.find(g=>g.label===row.condition)
   const keys:ObservationKey[]=JSON.parse(text(row.observation_keys))
   if(!group||!Array.isArray(keys)||!keys.length||keys.length!==Number(row.spot_count))return null
   for(const key of keys){
    if(key.processed_version_id!==pid||!text(key.barcode)||seen.has(key.barcode))return null
    seen.add(key.barcode)
    group.observation_keys.push(key)
   }
  }
 }
 if(groups[0].observation_keys.length!==counts.spots_numerator||groups[1].observation_keys.length!==counts.spots_denominator)return null
 return groups
}

type Props=ConfigProps&{projectId:string;result:Result|null}
export default function HeatmapGroups({projectId,config,onChange,sources,result}:Props){
 const {t}=useI18n()
 const [rows,setRows]=useState<Observation[]>([]),[field,setField]=useState('cluster'),[value,setValue]=useState(''),[label,setLabel]=useState('')
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),controller=useRef<AbortController|null>(null)
 const [manual,setManual]=useState(false),[fixed,setFixed]=useState<Group[]|null|undefined>()
 const pid=text(config.processed_source_id),contrast=text(config.contrast_id),groups=(config.expression_groups??[]) as Group[]
 const selection=result?.methods?.single_cell_selection as {processed_source_id:string}|undefined
 const reference=result?.kind==='comparison'&&result.id===config.result_source_id&&selection&&
  sources.some(s=>s.role==='result'&&s.source_kind==='bio_insight_result_version'&&s.source_id===result.id&&s.sha256===result.manifest_sha256)
  ?selection.processed_source_id:''
 const processed=sources.filter(s=>s.role==='processed'&&s.source_kind==='bio_processed_dataset_version')
 const match=!!reference&&(!pid||pid===reference)&&processed.some(s=>s.source_id===reference)
 const singleCell=!!reference&&pid===reference||processed.some(s=>s.source_id===pid&&s.assay==='single_cell')||rows[0]?.observation_level==='cell'
 const usingFixed=match&&fixed&&groups.length===fixed.length&&groups.every((g,i)=>g.label===fixed[i].label&&
  g.observation_keys.length===fixed[i].observation_keys.length&&g.observation_keys.every((key,j)=>key.processed_version_id===pid&&key.barcode===fixed[i].observation_keys[j].barcode))
 useEffect(()=>{
  if(!result||!match)return
  const request=new AbortController()
  void fittedGroups(projectId,result,contrast,reference,request.signal).then(
   data=>{if(!request.signal.aborted)setFixed(data)},
   ()=>{if(!request.signal.aborted)setFixed(null)},
  )
  return ()=>request.abort()
 },[projectId,result,contrast,reference,match])
 useEffect(()=>{
  if(match&&fixed&&!manual&&!groups.length)onChange({...config,processed_source_id:reference,expression_groups:fixed})
 },[match,fixed,manual,groups.length,config,onChange,reference])
 useEffect(()=>()=>controller.current?.abort(),[])
 async function load(){
  const source=processed.find(s=>s.source_id===pid)
  if(!source||controller.current)return
  const c=new AbortController()
  controller.current=c;setBusy(true);setError('')
  try{
   const data=await readFixedObservations(projectId,[source],c.signal)
   if(!c.signal.aborted)setRows(data.filter(r=>r.retained!==false))
  }catch(e){if(!c.signal.aborted)setError(safeError(e,'热图观测读取失败。'))}
  finally{if(controller.current===c){controller.current=null;setBusy(false)}}
 }
 function edit(next:Group[]){
  setManual(true)
  onChange({...config,expression_groups:next})
 }
 return <fieldset>
  <legend>{t('热图真实表达与固定样本组')}</legend>
  <SourceChoice {...{config,sources}} name="processed_source_id" label="真实表达处理版本" role="processed" onChange={next=>{
   controller.current?.abort();controller.current=null
   setBusy(false);setRows([]);setValue('');setLabel('');setError('');setManual(false)
   if(next.processed_source_id!==reference)setFixed(undefined)
   onChange({...next,expression_groups:[]})
  }}/>
  {reference&&!match&&<p>{t('如需沿用差异比较的细胞，请添加并选择该比较使用的固定处理数据。')}</p>}
  {match&&fixed===undefined&&<p role="status">{t('正在核对差异比较的细胞…')}</p>}
  {match&&fixed===null&&<p role="alert">{t('无法核对差异比较的细胞，请检查比较 ID 和处理版本，或手动分组。')}</p>}
  {usingFixed?<><p>{t('已沿用差异比较的细胞，按条件展示平均 log1p 表达。')}</p>
   <button type="button" onClick={()=>{edit([]);void load()}}>{t('改为手动分组')}</button></>:<>
   {match&&fixed&&<button type="button" onClick={()=>{setManual(false);onChange({...config,processed_source_id:reference,expression_groups:fixed})}}>{t('使用差异比较的细胞')}</button>}
   {singleCell&&<p>{t('手动分组使用处理版本的全部保留细胞，不限于差异比较选定的细胞类型。')}</p>}
   <button type="button" disabled={!pid||busy} onClick={()=>void load()}>{t('读取热图完整观测')}</button>
   {busy&&<p role="status">{t('正在核验固定来源，大文件可能需要数分钟。')}</p>}
   {error&&<p role="alert">{t(error)}</p>}
   <Field label="热图分组字段" value={field} onChange={v=>{setField(v);setValue('')}}>{['cluster','condition','donor','section'].map(k=><option key={k}>{k}</option>)}</Field>
   <Field label="热图固定分组" value={value} onChange={setValue}><option value="">{t('请选择')}</option>{[...new Set(rows.map(r=>String(r[field]??'')))].filter(Boolean).map(v=><option key={v}>{v}</option>)}</Field>
   <Field label="热图组显示名" value={label} onChange={setLabel}/>
   <button type="button" disabled={!value||groups.length>=30} onClick={()=>edit([...groups,{label:label||value,observation_keys:selectObservations(rows,field,value)}])}>{t('加入热图样本组')}</button>
  </>}
  {groups.map((g,i)=><p key={i}>{g.label} · {g.observation_keys.length} {singleCell?t('个细胞'):'spot'} {!usingFixed&&<button type="button" onClick={()=>edit(groups.filter((_,j)=>j!==i))}>{t('移除')}</button>}</p>)}
 </fieldset>
}
