import DelayedStatus from '../../shared/components/DelayedStatus'
import type {ReactNode} from 'react'
import {useI18n} from '../../shared/i18n'
import {statisticsHistoryLabel,type useStatisticsHistory} from './confirmedStatisticsHistory'
import type {Result} from './StatisticsResults'

export default function StatisticsHistoryPanel({state,disabled,latest,renderResult}:{state:ReturnType<typeof useStatisticsHistory>;disabled:boolean;latest?:Result|null;renderResult?:(item:Result)=>ReactNode}){
 const {t,locale}=useI18n()
 const {history,selected,selectedId,select,loading,read,error}=state
 return <section className="statistics-results" aria-label={t('历史统计结果')}>
  {latest&&!selected&&renderResult&&<details><summary>{t('以下为历史结果。设置已变更，请重新分析。')}</summary>{renderResult(latest)}</details>}
  <div className="analysis-actions"><button type="button" disabled={disabled||loading} onClick={()=>void read()}>{t(history?'重新读取历史统计结果':'查看历史统计结果')}</button></div>
  {loading&&<DelayedStatus>{t('正在读取历史已确认结果……')}</DelayedStatus>}
  {error&&<p className="error-panel" role="alert">{t(error)}</p>}
  {history&&history.length>0&&<label>{t('选择历史统计结果')}<select disabled={disabled||loading} value={selected?.id??''} onChange={e=>select(e.target.value)}>
   <option value="">{t('请选择已确认结果')}</option>
   {history.map(item=><option key={item.id} value={item.id}>{statisticsHistoryLabel(item,locale,t)}</option>)}
  </select></label>}
  {history?.length===0&&<p>{t('尚无来源完整的历史已确认结果。')}</p>}
  {selectedId&&!selected&&<p role="alert">{t('所选历史结果当前不可用，请重新读取；不会自动替换为最新结果。')}</p>}
  {selected&&renderResult?.(selected)}
 </section>
}
