import {researchNotice} from './researchDisplay'
import {useI18n} from '../../shared/i18n'
import ReadableDetails from '../../shared/components/ReadableDetails'
import PagedList from '../../shared/components/PagedList'
import type {Fact, ReportDisclosureFact, ReportDisclosureMaterial} from './contracts'
import {factLocationLabel,metrics} from './factLabels'
import type {StatisticsView} from './statisticsHandoff'

const levels:Record<string,string>={sample:'样本层级',cell:'细胞层级',spot:'空间点层级',donor:'供体层级'}

const statisticsMetrics:Record<string,string>={...metrics,n:'记录数',count:'记录数',variance:'方差',
 lower_whisker:'下须端',upper_whisker:'上须端',missing_count:'缺失计数',auc:'曲线下面积（AUC）',
 positive_count:'阳性记录数',negative_count:'阴性记录数',sensitivity:'灵敏度',specificity:'特异度'}

type Selection={ids:string[];toggle:(id:string,checked:boolean)=>void}
type FactTable={facts:Fact[];statistics?:StatisticsView;selection?:Selection;showLocations?:boolean;sourceLimitations?:string[]}

export default function ReportFacts({facts,statistics,selection,showLocations,sourceLimitations=[]}:FactTable){
 const{t}=useI18n()
 const showChecks=!!statistics||!!selection||!!showLocations
 const common=statistics?facts[0]?.limitations?.filter(text=>facts.every(f=>f.limitations?.includes(text)))??[]:[]
 return <>
  {[...new Set([...sourceLimitations,...common])].map(text=><p key={text}>{researchNotice(text,t)}</p>)}
  <PagedList items={facts} pageSize={20}>{(rows,start)=><table className="report-fact-table"><thead><tr>
   {selection&&<th>{t('选择')}</th>}<th>{t('项目')}</th><th>{t('结果')}</th><th>{t('单位')}</th>
   {showChecks&&<th>{t('核对状态与来源')}</th>}{showLocations&&<th>{t('来源与精确位置')}</th>}
  </tr></thead><tbody>{rows.map((f,i)=>{
   const label=factLocationLabel(f.locator,start+i,t,statistics?statisticsMetrics:metrics,statistics)
   const context=[levels[f.observation_level]?t(levels[f.observation_level]):'',f.source_kind!=='analysis_run'?f.comparison:''].filter(Boolean).join(' · ')
   const value=typeof f.raw_value==='boolean'?t(f.raw_value?'是':'否'):f.display_value
   return <tr key={f.id}>
    {selection&&<td><input type="checkbox" aria-label={t('选择事实')+' '+f.display_value} aria-description={label}
     checked={selection.ids.includes(f.id)} onChange={event=>selection.toggle(f.id,event.target.checked)}/></td>}
    <th scope="row">{label}{context&&<small>{context}</small>}</th><td>{value}</td><td>{f.unit||'—'}</td>
    {showChecks&&<td>{[checks[f.verification_status],origins[f.origin]].filter(Boolean).map(text=>t(text)).join(' · ')||'—'}
     {f.limitations?.filter(text=>!common.includes(text)).map((text,index)=><small key={index}>{researchNotice(text,t)}</small>)}</td>}
    {showLocations&&<td>{f.locator?.field_path||<ReadableDetails value={f.locator} readerView/>}<small><ReadableDetails value={f.raw_value} readerView/></small></td>}
   </tr>
  })}</tbody></table>}</PagedList>
 </>
}

const disclosureMetrics={...metrics,raw_features:'原始特征数',retained_features:'保留特征数',excluded_features:'排除特征数',
 raw_observations:'原始观测数',retained_observations:'保留观测数',excluded_observations:'排除观测数',
 n_features:'特征数',n_spots:'空间点数',clusters:'聚类数',hvg:'高变基因数',pca_components:'主成分数',nnz:'非零表达值数',
 target_sum:'标准化目标计数',seed:'随机种子',resolution:'聚类分辨率',neighbors:'近邻数',min_counts:'最低计数',
 min_genes:'最少检测基因数',min_gene_spots:'最少表达空间点数'}
const spatialMetrics={...disclosureMetrics,raw_observations:'原始空间点数',retained_observations:'保留空间点数',excluded_observations:'排除空间点数'}
const otherLevels:Record<string,string>={region:'区域层级',dataset:'数据集层级',unknown:'观察层级未明确'}
const checks:Record<string,string>={verified:'已核对',unverified:'未核对',conflict:'有冲突',missing:'缺失',transcribed:'已转录'}
const origins:Record<string,string>={system_computed:'系统计算',public_reanalysis:'公开数据再分析',external_result:'外部结果',manual_transcription:'人工转录',image_observation:'图像观察'}

function isMeasurement(item:ReportDisclosureFact | ReportDisclosureMaterial):item is ReportDisclosureFact{
 return 'raw_value' in item || 'value' in item
}

// Keep adjacent measurements in one table without changing caption order.
export function ReportCaptionFacts({facts}:{facts:(ReportDisclosureFact | ReportDisclosureMaterial)[]}){
 return <PagedList items={facts} pageSize={20}>{(items,start)=><CaptionRows items={items} start={start}/>}</PagedList>
}

function CaptionRows({items,start}:{items:(ReportDisclosureFact | ReportDisclosureMaterial)[];start:number}){
 const groups:(ReportDisclosureFact[] | ReportDisclosureMaterial)[]=[]
 for(const item of items){
  if(isMeasurement(item)){
   const last=groups.at(-1)
   if(Array.isArray(last))last.push(item)
   else groups.push([item])
  }else groups.push(item)
 }
 let offset=start
 return groups.map(group=>{
  const index=offset
  offset+=Array.isArray(group)?group.length:1
  return Array.isArray(group)
   ? <ReportDisclosureFacts key={index} facts={group} start={index}/>
   : <ReadableDetails key={index} value={group} readerView/>
 })
}

function ReportDisclosureFacts({facts,start}:{facts:ReportDisclosureFact[];start:number}){
 const{t}=useI18n()
 return <table className="report-fact-table"><thead><tr>{['项目','事实原值','单位','观察层级','核对状态与来源'].map(text=><th key={text}>{t(text)}</th>)}</tr></thead><tbody>{facts.map((fact,index)=>{
  const measure=fact.locator??fact.measure
  const location=typeof measure==='object'&&measure?{...measure,field_path:measure.field_path?.replace(/^(summary|params)\./,'')}:undefined
  const label=typeof measure==='string'&&measure?measure:fact.label||factLocationLabel(location,start+index,t,fact.observation_level==='spot'?spatialMetrics:disclosureMetrics)
  const level=levels[fact.observation_level??'']??otherLevels[fact.observation_level??'']
  const check=checks[fact.verification_status??fact.verification??'']
  const origin=origins[fact.origin??'']
  const context=[check,origin].filter(Boolean).map(value=>t(value)).join(' · ')
  const value='raw_value' in fact?fact.raw_value:fact.value
  return <tr key={index}>
   <th scope="row"><ReadableDetails value={label} readerView/></th>
   <td>{value==null?t('未提供'):typeof value==='boolean'?t(value?'是':'否'):<ReadableDetails value={value} readerView/>}</td>
   <td>{fact.unit==='spots'?t('空间点'):fact.unit?<ReadableDetails value={fact.unit} readerView/>:'—'}</td>
   <td>{level?t(level):'—'}</td>
   <td>{context||'—'}
    {fact.source&&<small><ReadableDetails value={fact.source} readerView/></small>}
    {fact.comparison&&<small>{t('比较')} · <ReadableDetails value={fact.comparison} readerView/></small>}
    {fact.feature_names&&<ReadableDetails value={fact.feature_names} readerView/>}
    {!!fact.limitations?.length&&<ReadableDetails value={fact.limitations.map(text=>researchNotice(text,t))} readerView/>}
   </td>
  </tr>
 })}</tbody></table>
}

export function ReportDisclosureSummary({material}:{material:ReportDisclosureMaterial}){
 const{t}=useI18n()
 const{facts,inherited_findings,...other}=material
 return <>
  {!!facts?.length&&<PagedList items={facts} pageSize={20}>{(rows,start)=><ReportDisclosureFacts facts={rows} start={start}/>}</PagedList>}
  {!!Object.keys(other).length&&<ReadableDetails value={other} readerView/>}
  {!!inherited_findings?.length&&<PagedList items={inherited_findings} pageSize={3}>{(rows,start)=>rows.map((finding,index)=><section key={start+index}>
   <h5>{t('继承的研究发现 {number}',{number:start+index+1})}</h5><ReportDisclosureSummary material={finding}/>
  </section>)}</PagedList>}
 </>
}
