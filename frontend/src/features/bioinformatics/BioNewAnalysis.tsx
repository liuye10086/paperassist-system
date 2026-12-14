import {useState} from 'react'
import {isTabularRaw,type TabularSetup} from './tabularContracts'
import TabularAnalysisSetup from './TabularAnalysisSetup'
import {useBioRead} from './spatialHooks'
import {useI18n} from '../../shared/i18n'
import type {AnalysisNavigation} from '../projects/analysisViews'
import useDraftLeaveGuard,{type RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import {projectBase} from './api'
import {isRawBioSource,sameRawBioSource,type BioCapabilities,type BioRecipe,type BioSetup,type RawBioSource} from './spatialContracts'
import useResearchDraft from '../research-results/useResearchDraft'
import {BioWriteStatus} from './BioSpatialShared'
import {bioConditionLabel} from './bioPresentation'
import useBioWrite from './useBioWrite'
import SingleCellDirectStart from './SingleCellDirectStart'
type Props={guided?:boolean;designVersionId?:string|null;observationMapVersionId?:string;allowNewAnalysis?:boolean;projectId:string;source:RawBioSource;onNavigate:(n:AnalysisNavigation)=>void;registerLeaveGuard?:RegisterLeaveGuard}
export default function BioNewAnalysis(props:Props){
 if(props.source.parser_version==='single_cell_import_v1')return <SingleCellDirectStart {...props}/>
 const key=JSON.stringify([props.projectId,props.source])
 return isTabularRaw(props.source)?<TabularEntry key={key} {...props}/>:<VisiumEntry key={key} {...props}/>
}
function useLastSetup(projectId:string,source:RawBioSource){
 const scope=['bio-setup',source.dataset_id,source.dataset_version_id,source.manifest_sha256].join(':')
 return useResearchDraft<string>(projectId,scope,()=>'')
}

function TabularEntry(props:Props){
 const {projectId,source}=props
 const [setupId,remember]=useLastSetup(projectId,source)
 const read=useBioRead<TabularSetup>(setupId?projectBase(projectId)+'/bio-analysis-setups/'+encodeURIComponent(setupId):'')
 return <TabularAnalysisSetup {...props} data={read.value} setupId={setupId} remember={remember}
  valid={read.valid} error={read.error} reload={read.reload}/>
}

function VisiumEntry({projectId,source,onNavigate,registerLeaveGuard,allowNewAnalysis=true}:Props){
 const {t}=useI18n(),base=projectBase(projectId),read=useBioRead<BioCapabilities>(`${base}/bio-analysis-capabilities?dataset_id=${encodeURIComponent(source.dataset_id)}&version_id=${encodeURIComponent(source.dataset_version_id)}`)
 const [lastSetup,remember]=useLastSetup(projectId,source)
 const previous=useBioRead<BioSetup>(lastSetup?base+'/bio-analysis-setups/'+encodeURIComponent(lastSetup):'')
 const matches=(raw:RawBioSource)=>isRawBioSource(raw,projectId)&&sameRawBioSource(raw,source)
 const saved=previous.value
 const reusable=!!saved&&saved.id===lastSetup&&matches(saved.raw_source)&&saved.current_recipe?.setup_id===lastSetup
  &&saved.current_recipe.id===saved.current_recipe_version_id&&matches(saved.current_recipe.raw_source)
 const open=(setupId:string)=>onNavigate({view:'bio-analysis-setup',fileId:'',setupId})
 const [rejected,setRejected]=useState(false)
 const writer=useBioWrite<BioRecipe>(projectId,'recipe',value=>{
  if(!value.setup_id||!matches(value.raw_source)||value.recipe_code!=='visium_explore_v1'){
   setRejected(true)
   return
  }
  remember(value.setup_id);open(value.setup_id)
 },value=>open(value.root_id!))
 useDraftLeaveGuard(registerLeaveGuard,false,writer.busy||writer.unknown)
 const locked=rejected||writer.busy||writer.unknown||!writer.valid||!read.valid||writer.completed
 const info=read.value
 const canCreate=allowNewAnalysis&&info?.available&&matches(info.raw_source)&&!read.error&&!locked
 return <section className="bio-workspace">
  <h3>{t('空间转录组分析')}</h3>
  <p>{t('使用此数据集配置分析。先保存设置，再核对质控并开始计算。')}</p>
  {read.error&&<p role="alert">{t(read.error)} <button type="button" onClick={read.reload}>{t('重试')}</button></p>}
  {(rejected||info&&!matches(info.raw_source)||saved&&!reusable)&&<p role="alert">{t('固定来源身份不匹配，请重新打开。')}</p>}
  {previous.error&&<p role="alert">{t(previous.error)} <button type="button" onClick={previous.reload}>{t('重试')}</button></p>}
  {reusable&&<button type="button" className="button-primary" disabled={locked||!previous.valid||!!previous.error}
    onClick={()=>open(saved.id)}>{t('继续上次配置')}</button>}
  {info&&<>
   <ul>{info.blockers.map(v=><li key={v}>{t(bioConditionLabel(v))}</li>)}</ul>
   <button type="button" disabled={!canCreate} onClick={()=>{if(canCreate)void writer.submit(base+'/bio-analysis-setups',{
    name:'Visium exploratory analysis',
    raw_source:source,expected_revision:0,observation_map_version_id:null,design_version_id:null,params:info.default_params
   })}}>{t('新建空间分析配置')}</button>
  </>}
  <BioWriteStatus writer={writer}/>
 </section>
}
