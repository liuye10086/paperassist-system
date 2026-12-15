import CopyReference from './CopyReference'
import StoragePanel from './StoragePanel'
import { useState } from 'react'
import {SummaryView,ProvenanceView,UsageViewTabs} from './UsageSummaryView'
import RequestMetrics from './RequestMetrics'
import SavedUsageSummaries from './SavedUsageSummaries'
import type { RegisterLeaveGuard } from '../projects/useDraftLeaveGuard'
import './usageViews.css'
import { useI18n } from '../../shared/i18n'
import { DateValue, Filters, Pagination, ReadState, Table } from './OperationsCommon'
import { timeFields, provenanceNames, queryUrl, usd, useOperationsRead, type Usage } from './operationsApi'
// Public persisted call states; unfamiliar future values retain a conservative fallback.
const callStatusNames: Record<string, string> = {
 reserved: '已预留，尚未提交',
 submitting: '正在提交',
 submitted: '已提交，等待结果',
 submission_unknown: '提交结果未知',
 completed: '已完成',
 failed: '执行失败',
 released: '未提交已释放',
 pending: '待处理',
 running: '运行中',
}
export default function UsagePanel({admin,onForbidden,active=true,registerLeaveGuard}:{admin:boolean;onForbidden:()=>void;active?:boolean;registerLeaveGuard?:RegisterLeaveGuard}){
 const{t}=useI18n();const[filters,setFilters]=useState<Record<string,string>>({}),[page,setPage]=useState(1),[groupPage,setGroupPage]=useState(1)
 const[view,setView]=useState('summary'),[visited,setVisited]=useState<string[]>([])
 const current=(!admin&&(view==='saved'||view==='metrics')||admin&&view==='storage')?'summary':view
 const show=(key:string)=>(current===key)
 const select=(key:string)=>{setView(key);setVisited(values=>values.includes(key)?values:[...values,key])}
 const read=useOperationsRead<Usage>(queryUrl(admin?'/api/v1/admin/usage':'/api/v1/me/usage',filters,page,{group_by:filters.group_by??'model',group_page:String(groupPage),group_page_size:'50'}),onForbidden,active&&((!['saved','metrics','storage'].includes(current))))
 const data=read.data;const money=(value:number|null|undefined)=>t(usd(value));const scalar=(value:number|null)=>value==null?t('未知'):value
 const reconciliation:Record<string,string>={reconciled:'已核对',partial:'部分核对',pending:'待核对',not_applicable:'不适用'}
 const filterForm=<Filters fields={[...(admin?[{key:'user_id',label:'用户标识'}]:[]),{key:'project_id',label:'项目标识'},{key:'task_id',label:'任务标识'},{key:'model',label:'精确模型'},...timeFields,{key:'group_by',label:'聚合维度',options:[{value:'model',label:'模型'},{value:'user',label:'用户'},{value:'project',label:'项目'},{value:'task',label:'任务'},{value:'day',label:'日'},{value:'month',label:'月'}]}]} initial={{group_by:'model'}} onApply={value=>{setFilters(value);setPage(1);setGroupPage(1)}}/>
 return <section className="usage-layered-panel" hidden={!active} aria-label={t('用量统计')}><h2>{t('用量统计')}</h2><p>{t('综合汇总包含所有来源；真实供应商支出请单独查看已证实真实调用。')}</p>{(<UsageViewTabs label="用量工作视图" items={[['summary','综合汇总'],['provenance','来源口径'],['groups','聚合明细'],['calls','逐次调用'],...(admin?[['saved','已保存的用量汇总'],['metrics','运行指标']]:[['storage','本人存储']])]} selected={current} onChange={select}/>)}
<div className="usage-layer" hidden={(['saved','metrics','storage'].includes(current))}>{(<details className="usage-filter-details"><summary>{t('筛选条件')}</summary>{filterForm}</details>)}<button disabled={read.loading} onClick={read.reload}>{t('刷新')}</button><ReadState {...read}/></div>{data&&<><details className="operations-note usage-layer usage-scope-details" hidden={(['saved','metrics','storage'].includes(current))}><summary>{t('统计口径与范围')}</summary>{data.billing_scope==='project'&&<p>{t('项目收款与额度请在付费管理中查看。')}</p>}<p>{t(data.quota.configured?'容量配额已配置':'容量配额未配置')}</p><p>{t('统计范围：已持久化统一模型调用；历史缺失不按零。')}</p><p>{t('时间范围使用 UTC，起始包含、结束不包含。')} {data.period.from??t('不限起始')} — {data.period.to??t('不限结束')}</p></details><section className="usage-layer" hidden={!show('summary')} aria-label={t('综合汇总')}><h3>{t('综合汇总')}</h3><SummaryView summary={data.summary}/></section><div className="usage-layer" hidden={!show('provenance')}><ProvenanceView value={data.by_provenance}/></div><section className="usage-layer" hidden={!show('groups')} aria-label={t('聚合明细')}><h3>{t('聚合明细')} · {t({user:'用户',project:'项目',task:'任务',model:'模型',day:'日',month:'月'}[data.group_by]??'模型')}</h3>{data.groups.length===0&&<p>{t('没有符合筛选条件的记录。')}</p>}{data.groups.map(group=><details key={group.key}><summary>{group.key??t('未知')} · {t('调用次数')} {group.summary.call_count}</summary><SummaryView summary={group.summary}/><ProvenanceView value={group.by_provenance}/></details>)}<Pagination page={groupPage} total={data.group_total} size={50} kind="聚合" onChange={setGroupPage}/></section><section className="usage-layer" hidden={!show('calls')} aria-label={t('逐次调用')}><h3>{t('逐次调用')}</h3>{data.items.length===0&&<p>{t('没有符合筛选条件的记录。')}</p>}<Table headers={['调用标识 / 时间','用户 / 项目 / 任务','模型 / 来源','调用状态 / 核对状态','输入 / 输出 / 总 Token','估算费用','实际费用']}>{data.items.map(item=><tr key={item.id}><td><DateValue value={item.created_at}/><small><CopyReference label="调用记录" value={item.id}/></small></td><td>{item.user_email??<CopyReference label="用户标识" value={item.user_id}/>}<small><CopyReference label="项目标识" value={item.project_id}/><CopyReference label="任务标识" value={item.task_id}/></small></td><td>{item.model}<small>{t(provenanceNames[item.provider_provenance]??provenanceNames.unknown)}</small></td><td>{t(callStatusNames[item.status]??'未知')}<small>{t(reconciliation[item.reconciliation.status]??'未知')}</small>{item.status==='submission_unknown'&&<small className="warning-panel">{t('外部提交结果尚未确认，请先核对已有回执，不能据此重新发送请求。')}</small>}</td><td>{scalar(item.input_tokens)} / {scalar(item.output_tokens)} / {scalar(item.total_tokens)}</td><td>{money(item.estimated_cost_micro_usd)}</td><td>{money(item.reconciliation.actual_micro_usd)}</td></tr>)}</Table><Pagination page={page} total={data.total} kind="调用" onChange={setPage}/></section></>}{admin&&<>{((visited.includes('saved')))&&<div className="usage-layer" hidden={!show('saved')}><SavedUsageSummaries filters={filters} onForbidden={onForbidden} active={active&&show('saved')} registerLeaveGuard={registerLeaveGuard}/></div>}{((visited.includes('metrics')))&&<div className="usage-layer" hidden={!show('metrics')}><RequestMetrics onForbidden={onForbidden} active={active&&show('metrics')}/></div>}</>}{!admin&&((visited.includes('storage')))&&<div className="usage-layer" hidden={!show('storage')}><StoragePanel admin={false} onForbidden={onForbidden} active={active&&show('storage')} registerLeaveGuard={registerLeaveGuard}/></div>}</section>
}
