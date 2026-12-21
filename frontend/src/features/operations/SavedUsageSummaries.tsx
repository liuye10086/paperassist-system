import ActionToast from '../../shared/components/ActionToast'
import {useCallback,useEffect,useRef,useState} from 'react'
import {onApiSessionChanged} from '../../shared/api/client'
import {safeError,useI18n} from '../../shared/i18n'
import {DateValue,Pagination,ReadState,Table} from './OperationsCommon'
import {OperationsError,operationsRequest,provenanceNames,usd,useOperationsList,type Call,type Page,type Provenance,type Summary} from './operationsApi'
import useDraftLeaveGuard, { type RegisterLeaveGuard } from '../projects/useDraftLeaveGuard'
import CopyReference from './CopyReference'
import { groupNames, callStatusNames, reconciliationNames, usageGroupName, type GroupLabels } from './usageLabels'
import './usageViews.css'
import './savedUsage.css'
import {ProvenanceView,SummaryView,UsageViewTabs} from './UsageSummaryView'
type SavedSummary={id:string;group_labels?:GroupLabels;created_at?:string;asof:string;filters:Record<string,string|null>;source_revision:string;sha256:string;result:{summary:Summary;by_provenance?:Provenance;groups?:{key:string;summary:Summary;by_provenance:Provenance}[];coverage?:{captured_mutable:string[]}};items?:Call[];total?:number;page?:number;page_size?:number;group_total?:number;group_page?:number;group_page_size?:number}
type Verification={verified:boolean;errors:string[];asof:string;source_revision:string;captured_mutable_fields:string[]}
const headers = ['建立时间','统计截止','调用次数','操作']
const base='/api/v1/admin/usage/summaries'
const parameterLabels: Record<string, string> = {
  user_id: '用户标识', project_id: '项目标识', task_id: '任务标识', model: '精确模型',
  from: '起始时间', to: '结束时间', group_by: '聚合维度',
}

function FilterValues({values}: {values: SavedSummary['filters']}) {
  const {t} = useI18n()
  return <dl className="saved-usage-fields">
    {Object.entries(values).map(([key, value]) => {
      const field = key === 'start' ? 'from' : key === 'end' ? 'to' : key
      return <div key={key}>
        <dt>{t(parameterLabels[field] ?? '未知')}</dt>
        <dd>{!value ? t('不限')
          : field.endsWith('_id') ? <CopyReference label={parameterLabels[field]} value={value} iconOnly />
          : field === 'group_by' ? t(groupNames[value] ?? '未知')
          : field === 'from' || field === 'to' ? <DateValue value={value} />
          : value}</dd>
      </div>
    })}
  </dl>
}

function SavedCalls({items}: {items: Call[]}) {
  const {t} = useI18n()
  const headers = ['模型 / 来源','调用状态 / 核对状态','输入 / 输出 / 总 Token','估算费用','实际费用']
  return <Table headers={headers}>
    {!items.length && <tr><td className="usage-empty" colSpan={5}>{t('没有符合筛选条件的记录。')}</td></tr>}
    {items.map(call => <tr key={call.id}>
      <td data-label={t(headers[0])}>{call.model}<small>{t(provenanceNames[call.provider_provenance] ?? '来源未知')}</small></td>
      <td data-label={t(headers[1])}><span className="status-badge usage-call-status" data-state={call.status}>{t(callStatusNames[call.status] ?? '未知')}</span><small>{t(reconciliationNames[call.reconciliation.status] ?? '未知')}</small></td>
      <td data-label={t(headers[2])}>{call.input_tokens ?? t('未知')} / {call.output_tokens ?? t('未知')} / {call.total_tokens ?? t('未知')}</td>
      <td data-label={t(headers[3])}>{t(usd(call.estimated_cost_micro_usd))}</td>
      <td data-label={t(headers[4])}>{t(usd(call.reconciliation.actual_micro_usd))}</td>
    </tr>)}
  </Table>
}

export default function SavedUsageSummaries({filters,onForbidden,active=true,registerLeaveGuard}:{filters:Record<string,string>;onForbidden:()=>void;active?:boolean;registerLeaveGuard?:RegisterLeaveGuard}){
 const{t,locale}=useI18n(),[page,setPage]=useState(1),[selected,setSelected]=useState<SavedSummary|null>(null),[callPage,setCallPage]=useState(1),[groupPage,setGroupPage]=useState(1),[verification,setVerification]=useState<Verification|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[available,setAvailable]=useState(true),request=useRef<AbortController|null>(null)
 const[view,setView]=useState('list'),[mutationPending,setMutationPending]=useState(false),requestKind=useRef<'read'|'mutation'>('read'),requestView=useRef(view)
 useDraftLeaveGuard(registerLeaveGuard,false,mutationPending)
 useEffect(()=>{if((!active||(view!==requestView.current))&&requestKind.current==='read'){request.current?.abort();request.current=null;setBusy(false)}},[active,view])
 const denied=useCallback(()=>{request.current?.abort();setBusy(false);setMutationPending(false);setAvailable(false);setSelected(null);setVerification(null);onForbidden()},[onForbidden])
 const list=useOperationsList<Page<SavedSummary>>(base+'?'+new URLSearchParams({page:String(page),page_size:'10'}),denied,active&&available&&((view==='list')))
 useEffect(()=>{const unsubscribe=onApiSessionChanged(()=>{request.current?.abort();setBusy(false);setMutationPending(false);setAvailable(false);setSelected(null);setVerification(null)});return()=>{unsubscribe();request.current?.abort()}},[])
 async function run(action:(signal:AbortSignal)=>Promise<void>,mutation=false){if(request.current||!available)return;const controller=new AbortController();request.current=controller;requestKind.current=mutation?'mutation':'read';requestView.current=view;setMutationPending(mutation);setBusy(true);setError('');setNotice('');try{await action(controller.signal)}catch(cause){if(!controller.signal.aborted){if(cause instanceof OperationsError&&cause.status===403)denied();else setError(safeError(cause,'运营信息读取失败，请重试。'))}}finally{if(request.current===controller)request.current=null;if(!controller.signal.aborted){setBusy(false);setMutationPending(false)}}}
 const parameters = Object.fromEntries(Object.entries(filters).filter(([key]) => Object.hasOwn(parameterLabels, key)))
 function save(){void run(async signal=>{try{await operationsRequest<SavedSummary>(base,signal,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(parameters)})}catch(cause){if(!(cause instanceof OperationsError)&&!signal.aborted){setError('保存结果尚未确认，请刷新已保存汇总后核对，避免重复保存。');return}throw cause}if(!signal.aborted){setNotice('用量汇总已保存。');list.reload()}},true)}
 function open(id:string,nextPage=1,nextGroup=1){void run(async signal=>{const value=await operationsRequest<SavedSummary>(base+'/'+encodeURIComponent(id)+'?'+new URLSearchParams({page:String(nextPage),page_size:'10',group_page:String(nextGroup),group_page_size:'10'}),signal);if(!signal.aborted){setSelected(value);setView('detail');setCallPage(nextPage);setGroupPage(nextGroup);setVerification(null)}})}
 function verify(){if(!selected)return;void run(async signal=>{const value=await operationsRequest<Verification>(base+'/'+encodeURIComponent(selected.id)+'/verify',signal,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});if(typeof value.verified!=='boolean'||!Array.isArray(value.errors))throw new Error('配置响应无效，请重新读取。');if(!signal.aborted){setVerification(value.verified?null:value);if(value.verified)setNotice('保存汇总核对一致。')}},true)}
 if(!available)return null
 const tabs = [['list', '汇总列表'], ['generate', '生成参数']]
 if (selected) tabs.push(['detail', '保存汇总详情'])
 return <section className="saved-usage" hidden={!active} aria-label={t('已保存的用量汇总')}>
   <div className="admin-account-toolbar">
     <UsageViewTabs label="保存汇总工作视图" items={tabs} selected={view} onChange={setView}/>
     {view === 'list' && <button type="button" disabled={busy || list.loading} onClick={list.reload}>{t('刷新')}</button>}
     {view === 'generate' && <button type="button" className="button-primary" disabled={busy || list.loading} onClick={save}>{t('保存用量汇总')}</button>}
     {view === 'detail' && selected && <button type="button" className="button-primary" disabled={busy} onClick={verify}>{t('核对保存汇总')}</button>}
   </div>
   {error && <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}
   {notice && <ActionToast onDismiss={() => setNotice('')}>{t(notice)}</ActionToast>}
   <div className="usage-layer" hidden={view !== 'list'}>
     <ReadState {...list}/>
     {list.data && <>
       <Table headers={headers}>
         {!list.data.items.length && <tr><td className="usage-empty" colSpan={4}>{t('没有符合筛选条件的记录。')}</td></tr>}
         {list.data.items.map(item => <tr key={item.id}>
           <td data-label={t(headers[0])}><DateValue value={item.created_at}/></td>
           <td data-label={t(headers[1])}><DateValue value={item.asof}/></td>
           <td data-label={t(headers[2])}>{item.result.summary.call_count}</td>
           <td className="usage-action"><button type="button" disabled={busy || list.loading} onClick={() => open(item.id)}>{t('查看保存汇总')}</button></td>
         </tr>)}
       </Table>
       {list.data.total > 0 && <Pagination page={list.data.page ?? page} total={list.data.total} kind="汇总" onChange={setPage} disabled={busy || list.loading}/>}
     </>}
   </div>
   {view === 'generate' && <section aria-label={t('生成参数')}>
     <FilterValues values={{group_by: 'model', ...parameters}}/>
     <p className="saved-usage-note">{t('筛选时间按调用建立时间，统计截止由服务器保存时确定。')}</p>
   </section>}
   {selected && <article className="usage-layer" hidden={view !== 'detail'} aria-label={t('保存汇总详情')}>
     {verification && <div role="alert" className="error-panel">
       <span>{t('保存汇总核对发现不一致。')}</span> <span>{t('原来源或保存内容不一致，请保留记录供核对。')}</span>
     </div>}
     <dl className="saved-usage-meta">
       <div><dt>{t('统计截止')}</dt><dd><DateValue value={selected.asof}/></dd></div>
     </dl>
     <p className="saved-usage-note">
       {t('汇总与原来源核对不代表费用已结算。')}
     </p>
     <details className="saved-usage-filters">
       <summary>{t('保存筛选')}</summary>
       <FilterValues values={selected.filters}/>
     </details>
     <SummaryView admin summary={selected.result.summary}/>
     {selected.result.by_provenance && <ProvenanceView admin value={selected.result.by_provenance}/>}
     {selected.result.groups?.map(group => <details className="saved-usage-group" key={group.key}>
       <summary>{usageGroupName(selected.filters.group_by ?? 'model', group.key, selected.group_labels, t, locale)} · {t('调用次数')} {group.summary.call_count}</summary>
       <SummaryView admin summary={group.summary}/>
     </details>)}
     {!!selected.group_total && <Pagination page={groupPage} total={selected.group_total} kind="保存聚合" size={10}
       disabled={busy} onChange={n => open(selected.id, callPage, n)}/>}
     <SavedCalls items={selected.items ?? []}/>
     {!!selected.total && <Pagination page={callPage} total={selected.total} kind="保存调用"
       disabled={busy} onChange={n => open(selected.id, n, groupPage)}/>}
   </article>}
 </section>
}
