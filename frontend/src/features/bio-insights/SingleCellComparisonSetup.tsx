import CellLabelDetails from './CellLabelDetails'
import PagedList from '../../shared/components/PagedList'
import {cellLabelChoices,sourceName} from './sourceNames'
import {SingleCellPlotSize} from './FigurePresentation'
import {useEffect,useEffectEvent,useRef,useState} from 'react'
import {safeError,useI18n} from '../../shared/i18n'
import {onApiSessionChanged} from '../../shared/api/client'
import {ConfigField,Field,Toggle,type ConfigProps} from './InsightShared'
import {readFixedObservationData} from './observations'
import {compositionOverview,updateCellSelection,selectedSingleCellRows,type SingleCellSelection} from './singleCellComparison'
import {strings,text} from './state'
import type {Contrast,Observation,Source} from './contracts'

type Props=ConfigProps&{projectId:string;active?:boolean}

export default function SingleCellComparisonSetup(props:Props){
 const {projectId,config,sources}=props
 const {t}=useI18n()
 const [expired,setExpired]=useState(false)
 useEffect(()=>onApiSessionChanged(()=>setExpired(true)),[])
 if(expired)return <p role="alert">{t('登录状态已变更，请重新打开项目。')}</p>
 const composition=config.schema_version===5
 const selection=(composition?config:config.single_cell_selection) as SingleCellSelection
 const processed=sources.find(s=>s.source_kind==='bio_processed_dataset_version'&&s.source_id===selection.processed_source_id)
 const annotation=sources.find(s=>s.source_kind==='bio_annotation_version'&&s.source_id===selection.annotation_source_id)
 const chosen=processed&&annotation?[processed,annotation,...sources.filter(s=>s.source_kind==='bio_observation_map_version')]:[]
 const signature=JSON.stringify([projectId,chosen.map(s=>[s.source_kind,s.source_id,s.sha256])])
 return <FixedCellComparison key={signature} {...props} {...{chosen,composition,selection}}/>
}

function FixedCellComparison({projectId,config,onChange,sources,active=true,chosen,composition,selection}:
 Props&{chosen:Source[];composition:boolean;selection:SingleCellSelection}){
 const {t,locale}=useI18n()
 const ready=chosen.length>0
 const [data,setData]=useState<Awaited<ReturnType<typeof readFixedObservationData>>|null>(null)
 const [busy,setBusy]=useState(active&&ready),[error,setError]=useState('')
 const request=useRef<AbortController|null>(null)
 async function load(){
  if(request.current||!active||!ready)return
  const c=new AbortController()
  request.current=c
  setBusy(true);setError('')
  try{
   const result=await readFixedObservationData(projectId,chosen,c.signal)
   if(!c.signal.aborted)setData(result)
  }catch(cause){
   if(!c.signal.aborted)setError(safeError(cause,'读取单细胞固定来源失败。'))
  }finally{
   if(request.current===c){request.current=null;setBusy(false)}
  }
 }
 function cancel(){
  request.current?.abort()
  request.current=null
  setBusy(false)
 }
 const loadIfNeeded=useEffectEvent(()=>{
  if(!data&&!error)void load()
  else setBusy(false)
 })
 useEffect(()=>{
  if(!active||!ready)return
  let live=true
  // Defer the first read so a discarded mount never starts a second request.
  queueMicrotask(()=>{if(live)loadIfNeeded()})
  return ()=>{live=false;request.current?.abort();request.current=null}
 },[active,ready])
 const rows=data?.rows??[]
 const annotation=data?.annotationVersions.get(text(selection.annotation_source_id)),labelNames=new Map(annotation?.labels.map(({id,name})=>[id,name]))
 const contrasts=(config.contrasts??[]) as Contrast[],current=contrasts[0]
 const num=composition?text(config.numerator):current?.numerator.label??''
 const den=composition?text(config.denominator):current?.denominator.label??''
 function updateSelection(next:SingleCellSelection){onChange(updateCellSelection(config,next))}
 const ids=[...new Set(rows.filter(r=>r.retained!==false&&r.annotation_status==='assigned'&&typeof r.label_id==='string').map(r=>String(r.label_id)))].sort()
 const labels=cellLabelChoices(ids,labelNames,t).sort((a,b)=>a.label.localeCompare(b.label,locale,{numeric:true}))
 const labelIds=strings(selection.label_ids),conditions=[...new Set(rows.filter(r=>r.retained!==false&&r.condition).map(r=>String(r.condition)))].sort(),overview=compositionOverview(rows,selection.processed_source_id,[num,den],labelIds)
 const selectedNum=selectedSingleCellRows(rows,selection,num),selectedDen=selectedSingleCellRows(rows,selection,den)
 function conditionCounts(condition:string,selected:Observation[]){
  return t('{condition} · 细胞 n = {cells} · 已知供者 n = {donors}',{
   condition,cells:selected.length,donors:new Set(selected.map(row=>row.donor).filter(Boolean)).size,
  })
 }
 function condition(side:'numerator'|'denominator',value:string){
  const updated={...config,mapping_confirmed:false,independence_confirmed:false}
  onChange(composition?{...updated,[side]:value}:{...updated,contrasts:contrasts.map(c=>({...c,[side]:{label:value,observation_keys:[]}}))})
 }
 function freeze(){if(!current||!num||!den||num===den)return;const keys=(group:Observation[])=>group.map(r=>({processed_version_id:r.processed_version_id,barcode:r.barcode}));onChange({...config,contrasts:[{...current,name:`${num} / ${den}`,numerator:{label:num,observation_keys:keys(selectedNum)},denominator:{label:den,observation_keys:keys(selectedDen)}}]})}
 return <section><h3>{t(composition?'供者细胞组成':'同细胞类型供者差异表达')}</h3><p className="warning-panel">{t('细胞 n 不等于独立供者 n；技术文库按 donor × condition 合并。非配对每组至少 3 名供者、配对至少 3 个完整供者对仅为工程下限，不保证统计功效。')}</p>
 <div className="insight-grid">{([['processed_source_id','bio_processed_dataset_version','固定单细胞处理版本'],['annotation_source_id','bio_annotation_version','固定人工注释版本']] as const).map(([key,kind,label])=><Field key={key} label={label} value={text(selection[key])} onChange={v=>updateSelection({...selection,[key]:v,label_ids:[],labels_confirmed:false})}><option value="">{t('请选择')}</option>{sources.filter(s=>s.source_kind===kind).map((s,i)=><option key={s.source_id} value={s.source_id}>{sourceName(s,i,t)}</option>)}</Field>)}</div>
 <p>{t('先在固定来源添加处理数据和匹配的人工注释；可选观测对应表覆盖已知 condition、donor 和 batch。')}</p>
 <button type="button" disabled={!active||busy||!ready} onClick={()=>void load()}>
  {t(error?'重试读取细胞、标签与供者':data?'刷新细胞、标签与供者':'读取细胞、标签与供者')}
 </button>
 {busy&&<p role="status">{t('正在读取固定来源……')} <button type="button" onClick={cancel}>{t('取消等待')}</button></p>}
 {error&&<p role="alert">{t(error)}</p>}
 <fieldset><legend>{t('选择人工标签')}</legend>
 {annotation&&<p title={annotation.id}>{t('固定人工注释版本')} · {annotation.name} · {t('第 {number} 版',{number:annotation.version})}</p>}
 <CellLabelDetails labels={labels} rows={rows}/>
 <PagedList items={labels}>{page=>page.map(({id,label})=>
  <label className="insight-check" key={id}><input type="checkbox" checked={labelIds.includes(id)} onChange={e=>updateSelection({...selection,label_ids:e.target.checked?[...labelIds,id]:labelIds.filter(labelId=>labelId!==id),labels_confirmed:false})}/>{label}</label>
 )}</PagedList>
 {data&&!labels.length&&<p>{t('未找到与当前处理版本匹配的已分配标签，未知和不确定标签不会纳入比较。')}</p>}</fieldset>
 <Toggle label="研究者已确认所选标签身份" value={selection.labels_confirmed===true} onChange={v=>updateSelection({...selection,labels_confirmed:v})}/><Field label="人工标签依据" type="textarea" value={text(selection.label_basis)} onChange={v=>updateSelection({...selection,label_basis:v})}/>
 {composition&&config.mode==='descriptive'&&conditions.length===1&&<p>{t('当前仅有一个条件；将分子条件与分母条件选择为同一条件即可描述其组成。')}</p>}
 <div className="insight-grid">{([['numerator','分子条件',num],['denominator','分母条件',den]] as const).map(([side,label,value])=><Field key={side} label={label} value={value} onChange={v=>condition(side,v)}><option value="">{t('请选择')}</option>{[...new Set([...conditions,...(value?[value]:[])])].map(c=><option key={c} value={c}>{c}</option>)}</Field>)}</div>
 {composition?<>{config.mode==='descriptive'&&num&&num===den&&<p className="warning-panel">{t('单条件组成描述；相同条件只计数一次，不计算组间差值、比值或 P 值。')}</p>}<p>{t('分母为所选条件内全部保留细胞，每个细胞计入一次；其他已分配标签、unknown、uncertain、conflict 和 unlabeled 均保留。')}</p>{data&&num&&den&&<><p>{t('分母细胞 n = {cells} · 已知供者 n = {donors} · 供者未知细胞 n = {unknown}',{cells:overview.totalCells,donors:overview.donors,unknown:overview.unknownDonorCells})}</p><p>{Object.entries(overview.categories).map(([key,n])=>`${key}: ${n}`).join(' · ')}</p></>}<ConfigField {...{config,onChange}} name="mode" label="统计路径" options={{descriptive:'仅描述供者组成',donor_unpaired:'独立供者非配对 propeller',donor_paired:'供者配对 propeller'}}/>{config.mode==='descriptive'&&<p className="warning-panel">{t('供者组成仅描述；不生成 P 值，不将候选标签解释为已确认细胞身份。')}</p>}</>:<><ConfigField {...{config,onChange}} name="mode" label="统计路径" options={{donor_unpaired:'独立供者非配对 pseudobulk / PyDESeq2',donor_paired:'供者配对 pseudobulk / PyDESeq2'}}/><p>{t('以原整数 counts 按供者聚合；固定条件与已分配标签的交集，服务端重新核验。')}</p>
 {data&&labelIds.length>0&&conditions.includes(num)&&conditions.includes(den)&&<p>{conditionCounts(num,selectedNum)} / {conditionCounts(den,selectedDen)}</p>}
 <button type="button" disabled={busy||num===den||!selectedNum.length||!selectedDen.length} onClick={freeze}>{t('固定同类型条件交集')}</button>
 {current&&(current.numerator.observation_keys.length>0||current.denominator.observation_keys.length>0)&&<p>{t('已固定细胞')} · {current.numerator.label}: {current.numerator.observation_keys.length} / {current.denominator.label}: {current.denominator.observation_keys.length}</p>}<div className="insight-grid"><ConfigField {...{config,onChange}} name="species_taxon_id" label="物种 taxonomy ID" type="number" min={1}/><ConfigField {...{config,onChange}} name="namespace" label="特征 ID 命名空间"/><ConfigField {...{config,onChange}} name="reference_version" label="参考／基因 ID 版本"/><ConfigField {...{config,onChange}} name="minimum_total_counts" label="聚合总 counts 预过滤门槛" type="number" min={1}/></div><Toggle label="本次标签基于同一表达数据（探索性限制）" value={config.data_driven_grouping===true} onChange={v=>onChange({...config,data_driven_grouping:v})}/></>}
 {composition&&<SingleCellPlotSize {...{config,onChange}} composition/>}
 <Toggle label="供者与条件映射已人工核对" value={config.mapping_confirmed===true} onChange={v=>onChange({...config,mapping_confirmed:v})}/><Toggle label="独立供者及配对依据已确认" value={config.independence_confirmed===true} onChange={v=>onChange({...config,independence_confirmed:v})}/><ConfigField {...{config,onChange}} name="independence_basis" label="独立性或配对依据" type="textarea"/><Toggle label="加入 batch 调整（仅非配对模型）" value={config.batch_adjustment===true} onChange={v=>onChange({...config,batch_adjustment:v})}/><ConfigField {...{config,onChange}} name="purpose" label="分析目的" type="textarea"/>
 </section>
}
