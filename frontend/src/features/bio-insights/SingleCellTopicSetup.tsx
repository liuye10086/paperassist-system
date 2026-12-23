import CellLabelDetails from './CellLabelDetails'
import PagedList from '../../shared/components/PagedList'
import {cellLabelChoices,sourceName} from './sourceNames'
import {RegulationTopN,SingleCellPlotSize} from './FigurePresentation'
import {useEffect,useRef,useState} from 'react'
import {safeError,useI18n} from '../../shared/i18n'
import {onApiSessionChanged} from '../../shared/api/client'
import {ConfigField,ConfigList,Field,Toggle,type ConfigProps} from './InsightShared'
import {readFixedObservationData} from './observations'
import {strings,text} from './state'


export default function SingleCellTopicSetup({projectId,config,onChange,sources}:ConfigProps&{projectId:string}){
 const {t}=useI18n()
 const p={config,onChange},method=text(config.method),[loaded,setLoaded]=useState<{signature:string;data:Awaited<ReturnType<typeof readFixedObservationData>>}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),request=useRef<AbortController|null>(null),valid=useRef(true)
 const chosen=sources.filter(s=>s.source_kind==='bio_observation_map_version'||s.source_kind==='bio_processed_dataset_version'&&s.source_id===config.processed_source_id||s.source_kind==='bio_annotation_version'&&s.source_id===config.annotation_source_id),signature=JSON.stringify([projectId,chosen]),data=loaded?.signature===signature?loaded.data:null,rows=data?.rows??[]
 const annotation=data?.annotationVersions.get(text(config.annotation_source_id))
 const labelNames=new Map(annotation?.labels.map(({id,name})=>[id,name]))
 useEffect(()=>{request.current?.abort();request.current=null;queueMicrotask(()=>setBusy(false));return()=>request.current?.abort()},[signature])
 useEffect(()=>onApiSessionChanged(()=>{valid.current=false;request.current?.abort();setLoaded(null);setBusy(false)}),[])
 async function load(){if(request.current||!valid.current)return;const controller=new AbortController();request.current=controller;setBusy(true);setError('');try{const data=await readFixedObservationData(projectId,chosen,controller.signal);if(!controller.signal.aborted&&valid.current)setLoaded({signature,data})}catch(e){if(!controller.signal.aborted)setError(safeError(e,'读取固定细胞信息失败。'))}finally{if(request.current===controller){request.current=null;setBusy(false)}}}
 function choices(key:string,field:string,label:string){const values=[...new Set(rows.filter(r=>r.retained!==false&&r[field]!=null&&(field!=='label_id'||r.annotation_status==='assigned')).map(r=>String(r[field])))].sort()
  const picked=strings(config[key]), checked=new Set(picked)
  const options=field==='label_id'?cellLabelChoices(values,labelNames,t):values.map(id=>({id,label:id,duplicate:false}))
  return <fieldset><legend>{t(label)}</legend>
  <CellLabelDetails labels={options} rows={rows}/>
  <PagedList items={options}>{page=>page.map(({id:v,label})=><Toggle key={v} label={label} value={checked.has(v)} onChange={yes=>onChange({...config,[key]:yes?[...picked,v]:picked.filter(x=>x!==v)})}/>)}</PagedList>{!values.length&&<p>{t('读取细胞信息后可选择。')}</p>}</fieldset>}
 const clusters=new Set(strings(config.cluster_ids))
 const conditions=new Set(strings(config.condition_values))
 const labels=new Set(strings(config.label_ids))
 const selected=rows.filter(r=>r.retained!==false
   &&(!clusters.size||clusters.has(String(r.cluster)))
   &&(!conditions.size||conditions.has(String(r.condition)))
   &&(!labels.size||r.annotation_status==='assigned'&&labels.has(String(r.label_id))))
 return <section><h3>{t('单细胞可选专题')}</h3><ConfigField {...p} name="method" label="专题方法" onChange={value=>{const next={...value};if(next.method!=='genie3')delete next.regulation_top_n;if(next.method!=='cellchat'){delete next.species_taxon_id;delete next.species_basis}onChange(next)}} options={{slingshot:'Slingshot 轨迹',genie3:'GENIE3 调控网络',cellchat:'CellChat 细胞通讯'}}/>
 <div className="insight-grid">{([['processed_source_id','bio_processed_dataset_version','固定单细胞处理版本'],['annotation_source_id','bio_annotation_version','标签来源（按标签选择时需要）']] as const).map(([key,kind,label])=><Field key={key} label={label} value={text(config[key])} onChange={v=>onChange({...config,[key]:v||null,label_ids:[],cluster_ids:[],condition_values:[]})}><option value="">{t('请选择')}</option>{sources.filter(s=>s.source_kind===kind).map((s,i)=><option key={s.source_id} value={s.source_id}>{sourceName(s,i,t)}</option>)}</Field>)}</div>
 <button type="button" onClick={()=>void load()} disabled={busy||!config.processed_source_id}>{t('读取细胞、聚类与供者')}</button>{busy&&<p role="status">{t('正在读取固定来源……')}</p>}{error&&<p role="alert">{t(error)}</p>}
 <p>{t('条件、聚类留空表示全部保留细胞。按标签选择仅包含已分配成员，并记录排除的未分配和不确定成员数量。技术文库不增加供者数。')}</p>
 {choices('condition_values','condition','条件（通讯比较依次选择分母、分子）')}{choices('cluster_ids','cluster','聚类范围')}{!!config.annotation_source_id&&choices('label_ids','label_id','标签范围（通讯至少两个）')}
 {rows.length>0&&<p>{t('当前选择 {cells} 个细胞 · 已知供者 {donors} 名',{cells:selected.length,donors:new Set(selected.map(r=>r.donor).filter(Boolean)).size})}</p>}
 {!!config.annotation_source_id&&<><ConfigField {...p} name="label_basis" label="标签依据" type="textarea"/><Toggle label="所选标签已获研究者确认" value={config.labels_confirmed===true} onChange={v=>onChange({...config,labels_confirmed:v})}/><p>{t('未确认时仍可作候选标签工程探索，结果会保留此限制。')}</p></>}
 {method==='slingshot'&&<><p>{t('相对拟时序取决于表示、聚类和根节点，不能解释为真实时间或因果。应优先用于有连续谱系依据的数据。')}</p><ConfigField {...p} name="representation" label="轨迹使用的表示" options={{pca:'PCA',pca_unadjusted:'技术协变量处理前 PCA',pca_harmony:'Harmony 表示（须已实际生成）'}}/><ConfigField {...p} name="n_components" label="使用维数上限" type="number" min={2} max={30}/><ConfigField {...p} name="root_cluster" label="根聚类 ID"/><ConfigField {...p} name="root_basis" label="根节点选择依据" type="textarea"/></>}
 {method==='genie3'&&<><p>{t('使用未整合 log1p 表达，最多 5000 个选定细胞、500 个基因和100个TF。填写当前处理结果保留特征的原始 ID，可从完整特征表获取。权重不是 P 值或因果。')}</p><ConfigList {...p} name="gene_ids" label="目标基因与 TF 的完整基因 ID 集合（每行一个）"/><ConfigList {...p} name="tf_ids" label="TF 基因 ID（必须包含在目标基因集合中）"/><ConfigField {...p} name="tf_basis" label="TF 清单来源与选择依据" type="textarea"/><ConfigField {...p} name="n_trees" label="每个目标基因的树数" type="number" min={10} max={500}/><ConfigField {...p} name="stability_seed" label="第二次稳定性计算种子" type="number" min={0} max={2147483646}/></>}
 {method==='cellchat'&&<><p className="warning-panel">{t('当前使用 3 条文献 LR 的人类演示集合（CC BY 4.0），不是官方 CellChatDB 或全库。MIF 受体保留 CD74/CD44 复合物；无表达或不可计算结果如实保留。')}</p><p>{t('从原 counts 生成未整合非负 log1p 表达，按供者×条件独立运行。细胞置换 P 不能替代供者层 P；条件比较使用独立供者网络分数。')}</p><ConfigField {...p} name="communication_mode" label="通讯统计范围" options={{per_donor:'各供者／样本网络描述',paired:'两个条件的供者配对比较',unpaired:'两个条件的独立供者比较'}}/><ConfigList {...p} name="lr_ids" label="交互 ID（留空使用全部3条）"/><p>DEMO_CCL19_CCR7 · DEMO_MIF_CD74_CD44 · DEMO_CXCL12_CXCR4</p><ConfigField {...p} name="n_boot" label="细胞置换次数" type="number" min={20} max={500}/><ConfigField {...p} name="min_cells" label="每单位每标签需超过的细胞数" type="number" min={2} max={1000}/>{strings(config.condition_values).length===2&&<p>{t('比较方向：{numerator} − {denominator}',{numerator:strings(config.condition_values)[1],denominator:strings(config.condition_values)[0]})}</p>}</>}
 {method==='cellchat'&&<><Field label="物种" value={config.species_taxon_id==null?'':String(config.species_taxon_id)} onChange={v=>onChange({...config,species_taxon_id:v?Number(v):null,species_basis:v?config.species_basis:''})}><option value="">{t('沿用输入中记录的物种')}</option><option value="9606">{t('人类（NCBI Taxonomy 9606）')}</option></Field>{config.species_taxon_id!=null&&<ConfigField {...p} name="species_basis" label="物种依据（补充物种时填写）" type="textarea"/>}<p>{t('输入未记录物种时，请按原始样本资料补充；已记录的物种不能被不同声明覆盖。')}</p></>}
 <SingleCellPlotSize {...p}/>{method==='genie3'&&<RegulationTopN {...p}/>}
 <ConfigField {...p} name="seed" label="随机种子" type="number" min={0} max={2147483646}/><ConfigField {...p} name="purpose" label="分析目的与适用边界" type="textarea"/>
 </section>
}
