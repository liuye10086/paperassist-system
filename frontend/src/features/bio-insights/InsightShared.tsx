import ActionToast from '../../shared/components/ActionToast'
import {sourceName} from './sourceNames'
import ReadableDetails from '../../shared/components/ReadableDetails'
import PagedList, {PageControls} from '../../shared/components/PagedList'
import type {ReactNode} from 'react'
import {apiError,useI18n} from '../../shared/i18n'
import {isTechnicalResultFile,resultFileName} from '../bioinformatics/bioPresentation'
import {displayRaw,text,number,strings,split,qOptions} from './state'
import type {Config,InsightKind,Member,Source,Task} from './contracts'
import ProjectDownloadLink from '../../shared/components/ProjectDownloadLink'
import ManuscriptImage from '../manuscripts/ManuscriptImage'
import {RESEARCH_REQUEST_TIMEOUT_MS} from '../../shared/api/requestTimeouts'
export type ConfigProps={config:Config;onChange:(c:Config)=>void;sources:Source[]}
export function Field({label,value,onChange,type='text',min,max,step,children}:{label:string;value:string|number;onChange:(v:string)=>void;type?:string;min?:number;max?:number;step?:number|'any';children?:ReactNode}){const{t}=useI18n();return <label>{t(label)}{children?<select value={value} onChange={e=>onChange(e.target.value)}>{children}</select>:type==='textarea'?<textarea rows={3} value={value} onChange={e=>onChange(e.target.value)}/>:<input type={type} value={value} min={min} max={max} step={step} onChange={e=>onChange(e.target.value)}/>}</label>}
export function Toggle({label,value,onChange}:{label:string;value:boolean;onChange:(v:boolean)=>void}){const{t}=useI18n();return <label className="insight-check"><input type="checkbox" checked={value} onChange={e=>onChange(e.target.checked)}/>{t(label)}</label>}
export function ConfigField({config,onChange,name,label,type,options,min,max,step}:{config:Config;onChange:(c:Config)=>void;name:string;label:string;type?:string;options?:Record<string,string>;min?:number;max?:number;step?:number}){const{t}=useI18n();return <Field label={label} value={type==='number'?number(config[name]):text(config[name])} type={type} min={min} max={max} step={step} onChange={v=>onChange({...config,[name]:type==='number'?Number(v):v})}>{options&&Object.entries(options).map(([key,label])=><option key={key} value={key}>{t(label)}</option>)}</Field>}
export function ConfigList({config,onChange,name,label}:{config:Config;onChange:(c:Config)=>void;name:string;label:string}){return <Field label={label} type="textarea" value={strings(config[name]).join('\n')} onChange={v=>onChange({...config,[name]:split(v)})}/>}
export function SourceChoice({config,onChange,sources,name,label,role,multiple=false}:{config:Config;onChange:(c:Config)=>void;sources:Source[];name:string;label:string;role:string;multiple?:boolean}){const{t}=useI18n(),items=sources.filter(s=>s.role===role),selected=multiple?strings(config[name]):[text(config[name])];return <fieldset><legend>{t(label)}</legend>{!items.length&&<p>{t('请先在固定来源中添加对应角色。')}</p>}{items.map((s,i)=><label className="insight-check" key={s.source_id}><input type={multiple?'checkbox':'radio'} name={label} checked={selected.includes(s.source_id)} onChange={e=>onChange({...config,[name]:multiple?(e.target.checked?[...selected,s.source_id]:selected.filter(id=>id!==s.source_id)):s.source_id})}/>{sourceName(s,i,t)}</label>)}</fieldset>}

export function QFields({config,onChange}:Pick<ConfigProps,'config'|'onChange'>){return <><ConfigField {...{config,onChange}} name="q_column" label="q 值口径" options={qOptions}/><ConfigField {...{config,onChange}} name="q_threshold" label="q 阈值" type="number" min={0} max={1} step={0.001}/><ConfigField {...{config,onChange}} name="minimum_absolute_effect" label="最小绝对效应" type="number" min={0} step={0.1}/></>}
type DetailProps={value:unknown;fieldLabels?:Record<string,string>}
export function DataDetails({title,...details}:DetailProps&{title:string}){const{t}=useI18n();return <section className="analysis-detail"><h3>{t(title)}</h3><DataValue {...details}/></section>}
export function DataValue(props:DetailProps):ReactNode{return <ReadableDetails {...props} readerView/>}
export function Paging(props:{page:number;total:number;size:number;onPage:(p:number)=>void;disabled?:boolean}){
 const {t}=useI18n()
 return <PageControls {...props} label={t('结果分页')}/>
}
export function ReadState({loading,error,refresh}:{loading:boolean;error:string;refresh:()=>void}){const{t}=useI18n();return <>{loading&&<p role="status">{t('正在核验固定来源，大文件可能需要数分钟。')}</p>}{error&&<p role="alert">{t(error)} <button type="button" disabled={loading} onClick={refresh}>{t('重新读取')}</button></p>}</>}
export function IntentProgress({cancel}:{cancel:()=>void}){
 const {t}=useI18n()
 return <p role="status">{t('正在核验固定来源，大文件可能需要数分钟。')} <button type="button" onClick={cancel}>{t('取消等待')}</button></p>
}
export function IntentState({operation,showProgress=true}:{showProgress?:boolean;operation:{busy:boolean;unknown:boolean;retryable:boolean;error:string;lookup:()=>Promise<void>;retry:()=>Promise<void>;cancel:()=>void}}){
 const {t}=useI18n()
 return <>
  {showProgress&&operation.busy&&<IntentProgress cancel={operation.cancel}/>}
  {operation.error&&(!operation.unknown ? <ActionToast tone="error">{t(operation.error)}</ActionToast> : <p role="alert">{t(operation.error)}</p>)}
  {operation.unknown&&<p>{t('请求状态需回查；不会自动重发或重新计算。')} <button type="button" disabled={operation.busy} onClick={()=>void operation.lookup()}>{t('查询原请求')}</button>{operation.retryable&&<button type="button" disabled={operation.busy} onClick={()=>void operation.retry()}>{t('显式重试原请求')}</button>}</p>}
 </>
}
const taskLabels:Record<string,string>={queued:'待执行',running:'运行中',succeeded:'已完成',failed:'执行失败',cancelled:'已取消',paused:'已暂停',waiting_confirmation:'待确认',waiting_input:'待补充资料'}
export function TaskStatus({projectId,task}:{projectId:string;task:Task}){
 const{t}=useI18n()
 const code=task.reason_code??task.error_code
 return <p role="status">{t('后台任务')} · {t(taskLabels[task.status]??'状态待核对')}
  {code&&' · '+t(apiError({code},'请查看任务详情。'))} · <a href={`#project=${projectId}&section=tasks&task=${task.id}`}>{t('查看任务进度与恢复')}</a></p>
}
export function Members({members,figureKind,publishedKind}:{projectId:string;members:Member[];figureKind?:string;publishedKind?:InsightKind}){
 const{t}=useI18n()
 const hasPdf=members.some(member=>member.format.toLowerCase()==='pdf')
 const files=members.filter(member=>{
  const format=member.format.toLowerCase()
  if(format==='json') return member.role===member.key &&
   ((publishedKind==='figure'&&member.key==='plot_data')||(publishedKind==='gsea_prerank'&&member.key==='gsea_curves'))
  return !isTechnicalResultFile(member.key,format)&&format!=='pdf'&&!(hasPdf&&format==='zip')
 })
 return <section><h3>{t('结果文件')}</h3><p>{t('下载包含完整结果；页面搜索、分页和 Top N 不改变文件或校正范围。')}</p><PagedList items={files} pageSize={12}>{page=><ul>{page.map(m=>{
  const name=resultFileName(m,t,figureKind)
  return <li key={m.id}><ProjectDownloadLink href={m.download_url} filename={name} timeoutMs={RESEARCH_REQUEST_TIMEOUT_MS}>{name}</ProjectDownloadLink>{m.format==='png'&&<ManuscriptImage url={m.download_url} title={name} timeoutMs={RESEARCH_REQUEST_TIMEOUT_MS}/>}</li>
 })}</ul>}</PagedList></section>
}

export function DesignUnits({value,cell=false,singleCondition=false}:{value:unknown;cell?:boolean;singleCondition?:boolean}) {
 const {t}=useI18n()
 const units=Array.isArray(value)?value as Record<string,unknown>[]:[]
 if(!units.length)return null
 const sample=units.some(row=>row.observation_level==='sample')
 const columns=singleCondition?[['denominator','条件'],
    ['n_denominator','实际供者 n'],
    ['spots_denominator','实际细胞 n']]
  :sample?[['contrast_id','比较 ID'],
    ['observation_level','观察单位'],
    ['n_numerator','分子组样本数'],
    ['n_denominator','分母组样本数'],
    ['biological_units_numerator','分子组生物学单位数'],
    ['biological_units_denominator','分母组生物学单位数'],
    ['group_sizes','各组有效样本'],
    ['complete_pairs','完整样本对'],
    ['design_rank','设计秩'],
    ['residual_degrees_freedom','残差自由度']]
  :[['contrast_id','比较 ID'],
    ['observation_level','观察单位'],
    ['n_numerator',cell?'分子组供者 n':'分子组重复数'],
    ['n_denominator',cell?'分母组供者 n':'分母组重复数'],
    ['spots_numerator',cell?'分子组细胞 n':'分子组 spot 数'],
    ['spots_denominator',cell?'分母组细胞 n':'分母组 spot 数'],
    ['complete_pairs','完整供体对'],
    ['design_rank','设计秩'],
    ['residual_degrees_freedom','残差自由度']]
 const levels:Record<string,string>={sample:'样本',cell:'细胞',donor:'供者',spot:'空间点位'}
 function cellText(key:string,value:unknown){
  if(key==='group_sizes'&&value&&typeof value==='object'&&!Array.isArray(value)){
   return Object.entries(value).map(([group,n])=>`${group} (${n})`).join(', ')
  }
  if(key==='observation_level'&&typeof value==='string'&&Object.hasOwn(levels,value))return t(levels[value])
  return displayRaw(value)
 }
 return <PagedList items={units}>{page=><div className="field-table-scroll">
  <table className="field-table" aria-label={t('实际统计单位与重复数')}>
   <thead><tr>{columns.map(([key,label])=><th key={key}>{t(label)}</th>)}</tr></thead>
   <tbody>{page.map((row,i)=><tr key={i}>{columns.map(([key])=><td key={key}>{cellText(key,row[key])}</td>)}</tr>)}</tbody>
  </table>
 </div>}</PagedList>
}
