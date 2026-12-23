import {researchNotice} from './researchDisplay'
import ActionToast from '../../shared/components/ActionToast'
import ReportDeliveryLink from '../analyst/ReportDeliveryLink'
import ReadableDetails from '../../shared/components/ReadableDetails'
import PagedList, {PageControls} from '../../shared/components/PagedList'
import {RESEARCH_LOADING_MESSAGE,RESEARCH_TIMEOUT_MS} from './api'
import {apiError,useI18n} from '../../shared/i18n'
import ProjectDownloadLink from '../../shared/components/ProjectDownloadLink'
import {visibleMembers} from './visibleMembers'
import type {Member,ResearchTask} from './contracts'
export function OperationStatus({operation}:{operation:{busy:boolean;unknown:boolean;retryable:boolean;error:string;lookup:()=>Promise<void>;retry:()=>Promise<void>}}){const{t}=useI18n();return <>{operation.busy&&<p role="status">{t('正在处理研究成果……')} {t(RESEARCH_LOADING_MESSAGE)}</p>}{operation.error&&(!operation.unknown ? <ActionToast tone="error">{t(operation.error)}</ActionToast> : <p className="error-panel" role="alert">{t(operation.error)}</p>)}{operation.unknown&&<div className="warning-panel"><p>{t('提交结果待核对。固定输入和原请求身份已保留。')}</p><button type="button" disabled={operation.busy} onClick={()=>void operation.lookup()}>{t('查询原请求结果')}</button>{operation.retryable&&<button type="button" disabled={operation.busy} onClick={()=>void operation.retry()}>{t('用原键重试固定请求')}</button>}</div>}</>}
export function Paging(props:{page:number;total:number;size:number;onPage:(p:number)=>void}){
 const {t}=useI18n()
 return <PageControls {...props} label={t('研究成果分页')}/>
}
export function Notices({items,title}:{items?:unknown[];title:string}){
 const{t}=useI18n()
 return items?.length?<section><h4>{t(title)}</h4>
  <PagedList items={items} pageSize={6}>{(rows,start)=><ul>{rows.map((v,i)=><li key={start+i}><ReadableDetails value={typeof v==='string'?researchNotice(v,t):v} readerView/></li>)}</ul>}</PagedList>
 </section>:null
}
export function TaskStatus({projectId,task,href}:{projectId:string;task:ResearchTask;href?:string}){
 const{t}=useI18n()
 const status = ({queued:'待执行',running:'运行中',succeeded:'已完成',failed:'执行失败',waiting_confirmation:'待用户确认',cancelled:'已取消'} as Record<string,string>)[task.status] ?? task.status
 const fallback = '请查看任务详情处理。'
 const message = task.error_code === 'research_figure_renderer_retired' ? apiError({code:task.error_code}, fallback) : fallback
 return <p role="status">{t(status)} {task.error_code&&<span>{t(message)}</span>} · <a href={href??`#project=${encodeURIComponent(projectId)}&section=tasks&task=${encodeURIComponent(task.id)}`}>{t('查看任务')}</a></p>
}
export function Members({items,report,containsPdf=false,showDetails=true,title,zipLabel='复现资料'}:{items:Member[];report?:{project:string;id:string};containsPdf?:boolean;showDetails?:boolean;title?:string;zipLabel?:string}){
 const{t}=useI18n()
 return <><PagedList items={visibleMembers(items,containsPdf).filter(m=>!title||!['json','py'].includes(m.format))} pageSize={12}>{rows=><ul className="research-member-list">{rows.map(m=>{
  let label=m.format==='zip'?t(zipLabel):m.format==='xlsx'?t('分析结果表'):m.format==='json'?t('结果记录'):''
  if (m.role==='figure' && m.key==='figure_'+m.format) label=t('研究成图')
  const panel=m.role==='original_panel' && /^original_(\d+)$/.exec(m.key)
  if (panel) label=t('原始面板 {number}',{number:panel[1]})
  const name=title?[title,label].filter(Boolean).join(' - ').replace(/[\\/]/g,'-')+'.'+m.format:m.key+'.'+m.format
  return <li key={m.id}><ProjectDownloadLink href={m.download_url} timeoutMs={RESEARCH_TIMEOUT_MS} filename={name}>{t('下载')} {name}</ProjectDownloadLink> · {m.size_bytes} bytes{showDetails&&(m.properties||m.properties_json)&&<ReadableDetails value={m.properties??m.properties_json} readerView={!!title}/>}</li>
 })}</ul>}</PagedList>
 {report && <ReportDeliveryLink project={report.project} report={report.id} items={items}/>}</>
}
