import {useEffect,useRef,useState,type ReactNode} from 'react'
import {onApiSessionChanged} from '../../shared/api/client'
import {safeError,useI18n} from '../../shared/i18n'
import {readConfirmedStatisticsHistory,statisticsHistoryLabel} from './confirmedStatisticsHistory'
import type {Result} from './StatisticsResults'

export default function StatisticsHistoryPanel({base,currentId,disabled,latest,renderResult}:{base:string;currentId?:string;disabled:boolean;latest?:Result|null;renderResult:(item:Result)=>ReactNode}){
 const {t,locale}=useI18n()
 const [items,setItems]=useState<Result[]|null>(null),[selectedId,setSelectedId]=useState(''),[loading,setLoading]=useState(false),[error,setError]=useState('')
 const active=useRef<AbortController|null>(null)
 useEffect(()=>{
  const stop=onApiSessionChanged(()=>{active.current?.abort();active.current=null;setItems(null);setSelectedId('');setLoading(false)})
  return()=>{active.current?.abort();stop()}
 },[])
 const history=items?.filter(item=>item.id!==currentId)
 const selected=history?.find(item=>item.id===selectedId)
 async function read(){
  if(active.current)return
  const controller=new AbortController();active.current=controller;setLoading(true);setError('')
  try{const rows=await readConfirmedStatisticsHistory(base,controller.signal);if(!controller.signal.aborted)setItems(rows)}
  catch(cause){if(!controller.signal.aborted)setError(safeError(cause,'统计请求失败，请重新读取结果后重试。'))}
  finally{if(active.current===controller){active.current=null;setLoading(false)}}
 }
 return <section className="statistics-results" aria-label={t('历史统计结果')}>
  {latest&&!selected&&<details><summary>{t('以下为历史结果。设置已变更，请重新分析。')}</summary>{renderResult(latest)}</details>}
  <div className="analysis-actions"><button type="button" disabled={disabled||loading} onClick={()=>void read()}>{t(items?'重新读取历史统计结果':'查看历史统计结果')}</button></div>
  {loading&&<p role="status">{t('正在读取历史已确认结果……')}</p>}
  {error&&<p className="error-panel" role="alert">{t(error)}</p>}
  {history&&history.length>0&&<label>{t('选择历史统计结果')}<select disabled={disabled||loading} value={selected?.id??''} onChange={e=>setSelectedId(e.target.value)}>
   <option value="">{t('请选择已确认结果')}</option>
   {history.map(item=><option key={item.id} value={item.id}>{statisticsHistoryLabel(item,locale,t)}</option>)}
  </select></label>}
  {history?.length===0&&<p>{t('尚无来源完整的历史已确认结果。')}</p>}
  {selectedId&&!selected&&<p role="alert">{t('所选历史结果当前不可用，请重新读取；不会自动替换为最新结果。')}</p>}
  {selected&&renderResult(selected)}
 </section>
}
