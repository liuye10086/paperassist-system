import DelayedStatus from '../../shared/components/DelayedStatus'
import {useRef,useState} from 'react'
import {useStartPermission,useRecipeHead} from './useRecipeHead'
import {tabularLabel} from './tabularLabels'
import {useI18n} from '../../shared/i18n'
import {savedContent} from '../../shared/savedContent'
import {bioConditionLabel} from './bioPresentation'
import type {AnalysisNavigation} from '../projects/analysisViews'
import useDraftLeaveGuard,{type RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import {projectBase} from './api'
import {useBioList,useBioRead} from './spatialHooks'
import {isRawBioSource,sameRawBioSource,type RawBioSource,type BioRun,type BioSetup} from './spatialContracts'
import type {TabularCapabilities,TabularParams,TabularRecipe,TabularSetup,TabularSetupRequest} from './tabularContracts'
import {assayLabels} from './tabularContracts'
import {BioJson,BioSource,BioWriteStatus} from './BioSpatialShared'
import useBioWrite from './useBioWrite'
import ModuleViews,{ModuleView} from '../../shared/components/ModuleViews'
import type {Version} from '../research-intake/contracts'
import BioDesignLinks from './BioDesignLinks'
import './bioLayout.css'

type SetupProps={
 projectId:string
 setupId:string
 source:RawBioSource
 data:TabularSetup|null
 remember?:(setupId:string)=>void
 valid:boolean
 error:string
 reload:()=>Promise<TabularSetup|BioSetup|null>
 onNavigate:(n:AnalysisNavigation)=>void
 registerLeaveGuard?:RegisterLeaveGuard
 allowNewAnalysis?:boolean
}

export default function TabularAnalysisSetup({
 projectId,setupId,source,data,remember,valid,error,reload,onNavigate,registerLeaveGuard,allowNewAnalysis=true,
}:SetupProps) {
 const {t}=useI18n(),base=projectBase(projectId)
 const starting=useRef(false),allowed=useStartPermission(allowNewAnalysis)
 const [preparing,setPreparing]=useState(false)
 const [rejected,setRejected]=useState(false)
 const {awaiting,advanced,reconcile,adopt}=useRecipeHead(data,reload,onNavigate)
 const capability=useBioRead<TabularCapabilities>(`${base}/bio-analysis-capabilities?dataset_id=${encodeURIComponent(source.dataset_id)}&version_id=${encodeURIComponent(source.dataset_version_id)}`)
 const info=capability.value
 const [draft,setDraft]=useState<TabularParams|null>(null),[design,setDesign]=useState<string|null>(null)
 const original=data?.current_recipe?.params??info?.default_params
 const params=draft??original
 const originalDesign=data?.current_recipe?.design_version_id??''
 const designVersion=design??originalDesign
 const matches=(raw:RawBioSource)=>isRawBioSource(raw,projectId)&&sameRawBioSource(raw,source)
 function validRecipe(recipe:TabularRecipe){
  return recipe.recipe_code==='tabular_quantitative_v1'&&!!recipe.setup_id&&matches(recipe.raw_source)
   &&(!setupId||recipe.setup_id===setupId)
 }
 function acceptSaved(id:string){
  setDraft(null)
  setDesign(null)
  if(!setupId)remember?.(id)
 }
 function saved(recipeId:string,id:string){
  acceptSaved(id)
  return reconcile(recipeId,id)
 }
 const writer=useBioWrite<TabularRecipe>(projectId,'recipe',value=>{
  if(validRecipe(value))void saved(value.id,value.setup_id)
  else setRejected(true)
 },value=>saved(value.id,value.root_id!))
 const openRun=(id:string)=>onNavigate({view:'bio-analysis',fileId:'',runId:id})
 const run=useBioWrite<BioRun>(projectId,'run',value=>openRun(value.id),value=>openRun(value.id))
 const dirty=designVersion!==originalDesign||!!draft&&!!original&&savedContent(draft)!==savedContent(original)
 useDraftLeaveGuard(registerLeaveGuard,dirty&&!writer.completed,preparing||writer.busy||writer.unknown||run.busy||run.unknown)
 const mismatch=!isRawBioSource(source,projectId)||info&&!matches(info.raw_source)
  ||data&&(data.id!==setupId||!matches(data.raw_source)||!data.current_recipe||!validRecipe(data.current_recipe)
   ||data.current_recipe_version_id!==data.current_recipe.id)
 if(mismatch||rejected)return <p role="alert">{t('固定来源身份不匹配，请重新打开。')}</p>
 if(!params||setupId&&!data){
  const problem=error||capability.error
  if(!problem)return <DelayedStatus>{t('正在读取固定版本……')}</DelayedStatus>
  return <p role="alert">{t(problem)} <button type="button" onClick={error?reload:capability.reload}>{t('重试')}</button></p>
 }
 const blocked=preparing||!valid||!writer.valid||!run.valid||writer.busy||writer.unknown||run.busy||run.unknown
 const current=!awaiting&&!advanced
 const logged=!!info&&['log2','ln','log10'].includes(info.scale?.kind??'')
 const update=<K extends keyof TabularParams>(key:K,value:TabularParams[K])=>setDraft({...params,[key]:value})
 const lines=(value:string)=>value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
 const save=(notifySaved=true)=>writer.submit(base+'/bio-analysis-setups'+(data?'/'+encodeURIComponent(data.id)+'/recipes':''),{
  recipe_code:'tabular_quantitative_v1',name:data?.name??'Quantitative sample analysis',raw_source:source,
  expected_revision:data?.revision??0,observation_map_version_id:null,design_version_id:designVersion||null,params,
 } satisfies TabularSetupRequest,{notifySaved})
 const ready=allowNewAnalysis&&info?.available&&!capability.error&&!error
 async function start(){
  if(starting.current||blocked||!current||!ready||!allowed.current)return
  starting.current=true
  setPreparing(true)
  try{
   let recipe=data?.current_recipe
   if(!recipe||dirty){
    const value=await save(false)
    if(!value)return
    if(!validRecipe(value)||!data&&value.revision!==1){
     setRejected(true)
     return
    }
    recipe=value
    if(data){
     // Do not start a different window's newer recipe.
     const latest=await saved(value.id,value.setup_id)
     if(!latest||latest.id!==data.id||latest.current_recipe.id!==value.id||latest.revision!==value.revision)return
    }else{
     // The run endpoint checks expected_setup_revision in the same transaction that queues the task.
     acceptSaved(value.setup_id)
    }
   }
   if(!allowed.current)return
   await run.submit(`${base}/bio-analysis-runs`,{raw_source:source,recipe_version_id:recipe.id,expected_setup_revision:recipe.revision})
  }finally{starting.current=false;setPreparing(false)}
 }
 return <section className="bio-workspace intake-form bio-module-workspace">
  <header className="bio-workspace-header"><h2>{t('定量分析配置')}</h2>{data&&<span>{data.name}</span>}</header>
  {error&&<p role="alert">{t(error)}</p>}
  <ModuleViews label={t('分析配置模块')} lazy>
  <ModuleView id="parameters" title={t('分析参数')}>
  <fieldset disabled={blocked||!current}><legend>{t('不可变分析配方')}</legend>
   <label>{t('标准化处理')}<select value={params.normalization} onChange={e=>{const normalization=e.target.value as TabularParams['normalization'];setDraft({...params,normalization,transform:normalization==='vst'?'none':params.transform})}}><option value="none">{t('保持输入尺度，不归一化')}</option><option value="already_normalized">{t('上游已归一化（见尺度记录）')}</option>{!logged&&info?.assay!=='bulk_rna_counts'&&<option value="median">{t('正值矩阵中位数校正')}</option>}{info?.assay==='bulk_rna_counts'&&<><option value="display_library_size">{t('按文库大小归一化显示层')}</option><option value="vst">{t('VST 变换（独立展示层）')}</option></>}</select></label>
   <label>{t('数值变换')}<select value={params.transform} disabled={logged} onChange={e=>update('transform',e.target.value as TabularParams['transform'])}>{['none','log2','ln','log10',...(info?.assay==='bulk_rna_counts'?['log1p']:[])].map(v=><option value={v} key={v}>{tabularLabel(v,t)}</option>)}</select></label>
   {params.transform==='log1p'&&<p>{t('显式 counts 展示变换 ln(1+x)，固定偏移 1；原始 counts 和差异模型输入不变。')}</p>}{params.normalization==='vst'&&<p>{t('VST 只生成独立展示层；原始 counts、过滤后 counts 和差异模型输入保持可追溯。')}</p>}{logged&&<p>{t('输入已为对数尺度，保持原尺度，不再次取对数。')}</p>}
   <label>{t('缩放处理')}<select value={params.scaling} onChange={e=>update('scaling',e.target.value as TabularParams['scaling'])}><option value="none">{t('不缩放')}</option><option value="unit_variance">{t('按特征单位方差缩放')}</option></select></label>
   <label>{t('排除样本 ID（每行一个）')}<textarea value={params.exclude_samples.join('\n')} onChange={e=>update('exclude_samples',lines(e.target.value))}/></label>
   <label>{t('排除特征 ID（每行一个）')}<textarea value={params.exclude_features.join('\n')} onChange={e=>update('exclude_features',lines(e.target.value))}/></label>
   <label>{t('PCA 成分数')}<input type="number" min={2} max={100} value={params.pca_components} onChange={e=>update('pca_components',Number(e.target.value))}/></label>
   <label>{t('随机 seed')}<input type="number" min={0} step={1} value={params.seed} onChange={e=>update('seed',Number(e.target.value))}/></label>
   <label>{t('输出语言')}<select value={params.output_language} onChange={e=>update('output_language',e.target.value as 'en'|'zh-CN')}><option value="zh-CN">{t('简体中文')}</option><option value="en">English</option></select></label>
  </fieldset>
  </ModuleView>
  <ModuleView id="design" title={t('实验设计')}><DesignVersionPicker key={projectId} projectId={projectId} value={designVersion} sampleIds={info?.sample_ids??[]} onChange={setDesign} disabled={blocked||!current}/><BioDesignLinks projectId={projectId}/></ModuleView>
  <ModuleView id="capability" title={t('能力与来源')}>
   <BioSource source={source}/>
   {capability.error&&<p role="alert">{t(capability.error)}</p>}
   {info&&<><p>{info.assay?t(assayLabels[info.assay]):''} · {info.scale?.unit}</p>{info.scale?.upstream_method&&<p>{info.scale.upstream_method}</p>}<ul>{[...info.blockers,...info.design_gaps].map(item=><li key={item}>{t(bioConditionLabel(item))}</li>)}</ul><h3>{t('资源上限')}</h3><BioJson value={info.limits}/></>}
   <p>{t('缺失值保留；每特征比较使用实际有效样本。PCA 仅使用完整特征，不自动插补；不足时记录不可计算原因。')}</p>
  </ModuleView>
  </ModuleViews>
  {dirty&&<p className="warning-panel">{t('开始分析时会先保存必要的映射和参数修改。')}</p>}{awaiting&&!error&&<DelayedStatus>{t('正在读取已保存的配方版本……')}</DelayedStatus>}
  {advanced&&<div className="warning-panel"><p>{t('当前配方已前进到其他版本。请核对上方参数，再采用当前版本。')}</p><button type="button" disabled={blocked} onClick={()=>{adopt();setDraft(null);setDesign(null)}}>{t('核对并采用当前配方版本')}</button></div>}
  {!allowNewAnalysis&&<p role="status">{t('新分析条件尚未就绪；已有结果仍可查看下载，请先核对材料并保存需求。')}</p>}<BioWriteStatus writer={writer}/><BioWriteStatus writer={run}/>
  {!data&&info?.blockers.map(code=><p role="alert" key={code}>{t(bioConditionLabel(code))}</p>)}
  <div className="intake-actions">
   <button type="button" className="button-primary" disabled={blocked||!current||!ready} onClick={()=>void start()}>{t('开始分析')}</button>
   <button type="button" disabled={blocked||!current||(data?!dirty:!ready)} onClick={()=>void save()}>{t(data?'保存新配方版本':'新建定量分析配置')}</button>
   {data&&<button type="button" disabled={blocked} onClick={reload}>{t('重新读取最新版本（保留草稿）')}</button>}
   {data&&remember&&allowNewAnalysis&&<button type="button" disabled={blocked||dirty||!current} onClick={()=>{setDraft(null);setDesign(null);remember('')}}>{t('另建定量分析配置')}</button>}
  </div>
 </section>
}

type DesignVersion=Pick<Version,'id'|'operation'|'created_at'>
export function DesignVersionPicker({projectId,value,sampleIds,onChange,disabled}:{projectId:string;value:string;sampleIds?:string[];onChange:(id:string)=>void;disabled:boolean}){
 const {t,locale}=useI18n(),[page,setPage]=useState(1)
 const read=useBioList<{items:DesignVersion[];total:number;page:number}>(`${projectBase(projectId)}/research-designs?page=${page}&page_size=5`,projectId)
 const detail=useBioRead<{content?:{samples?:{id:string}[]}}>(value&&sampleIds?`${projectBase(projectId)}/research-designs/${encodeURIComponent(value)}`:'')
 const options=read.displayed?.items??[],displayedPage=read.displayed?.page??page
 const blocked=disabled||!read.valid||read.refreshing
 const designIds=(detail.value?.content?.samples??[]).map(item=>item.id).filter(Boolean),missing=designIds.filter(id=>!sampleIds?.includes(id)),extra=sampleIds?.filter(id=>!designIds.includes(id))??[]
 return <><label>{t('关联实验设计')}<select value={value} disabled={blocked} onChange={e=>onChange(e.target.value)}>
  <option value="">{t('未关联实验设计')}</option>
  {value&&!options.some(option=>option.id===value)&&<option value={value}>{t('当前关联设计')}</option>}
  {options.map(option=><option key={option.id} value={option.id}>{t(option.operation==='confirm'?'已确认':'已保存')} · {new Date(option.created_at).toLocaleString(locale)}</option>)}
 </select></label>{read.error&&<p role="alert">{t('实验设计读取失败，请重试。')}</p>}
 {read.error&&<button type="button" disabled={!read.valid} onClick={read.reload}>{t('重新读取')}</button>}
 {value&&sampleIds&&detail.value?.content?.samples&&<p role="status">{t('设计样本 {designCount} 个；输入样本 {inputCount} 个。',{designCount:designIds.length,inputCount:sampleIds.length})}{missing.length||extra.length?` · ${t('缺失')} ${missing.join(',')||t('无')} · ${t('多出')} ${extra.join(',')||t('无')}`:` · ${t('样本集合一致')}`}</p>}
 <div className="intake-actions">{displayedPage>1&&<button type="button" disabled={blocked} onClick={()=>setPage(current=>current-1)}>{t('上一页')}</button>}{!!read.displayed&&displayedPage*5<read.displayed.total&&<button type="button" disabled={blocked} onClick={()=>setPage(current=>current+1)}>{t('下一页')}</button>}</div>
 <p>{t('未关联实验设计时，供体及独立重复保持未知。')}</p></>
}
