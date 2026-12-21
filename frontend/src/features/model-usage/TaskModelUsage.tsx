import { useEffect, useRef, useState } from 'react'
import { onApiSessionChanged } from '../../shared/api/client'
import DelayedStatus from '../../shared/components/DelayedStatus'
import { safeError, useI18n } from '../../shared/i18n'
import { taskRequest, TaskRequestError } from '../tasks/taskApi'
import { useDocumentVisible } from '../tasks/useDocumentVisible'
import { formatMicroUsd, isTaskUsage, type TaskUsage } from './modelUsageTypes'
import { CallReconciliationDisplay, ReconciliationTotals } from './ReconciliationDisplay'
import { UsageViewTabs } from '../operations/UsageSummaryView'
import '../operations/usageViews.css'
import './modelUsage.css'

type Props = { taskId: string; active?: boolean; layered?: boolean; refreshKey?: number }
export default function TaskModelUsage(props: Props) {
  const [visited, setVisited] = useState(props.active !== false)
  if (props.active !== false && !visited) setVisited(true)
  return visited || props.active !== false ? <Usage key={props.taskId} {...props} /> : null
}
function Usage({ taskId, active = true, layered = false, refreshKey = 0 }: Props) {
  const { t, locale } = useI18n()
  const [view, setView] = useState('summary')
  const visible = useDocumentVisible()
  const [data, setData] = useState<TaskUsage | null>(null)
  const [page, setPage] = useState(1)
  const [attempt, setAttempt] = useState(0)
  const [loading, setLoading] = useState(active)
  const [error, setError] = useState('')
  const [sessionValid, setSessionValid] = useState(true)
  const request = useRef<AbortController | null>(null)
  useEffect(() => onApiSessionChanged(() => {
    request.current?.abort(); setSessionValid(false); setData(null); setError(''); setLoading(false)
  }), [])
  useEffect(() => {
    if (!active || !sessionValid || !visible) return
    const controller = new AbortController(); request.current = controller
    let mounted = true
    void taskRequest(`/api/v1/tasks/${encodeURIComponent(taskId)}/model-usage?page=${page}&page_size=10`, controller,
      (value): value is TaskUsage => isTaskUsage(value, page), '任务用量读取失败，请重试。')
      .then(value => {
        if (!mounted || controller.signal.aborted) return
        const last = Math.max(1, Math.ceil(value.total / 10))
        if (page > last) { setPage(last); return }
        setData(value); setError('')
      }).catch(cause => {
        if (!mounted) return
        if (cause instanceof TaskRequestError && [401, 403, 404].includes(cause.status)) setData(null)
        setError(safeError(cause, '任务用量读取失败，请重试。'))
      })
      .finally(() => { if (mounted) setLoading(false) })
    return () => { mounted = false; controller.abort() }
  }, [active, sessionValid, visible, taskId, page, attempt, refreshKey])
  return <section className="model-usage-panel task-model-usage" aria-label={t('本次任务用量')} hidden={!active} aria-busy={loading}>
    <div className="usage-heading"><div><h3>{t('本次任务用量')}</h3><p>{t('内部估算，不是供应商账单。')}</p></div>
      <button type="button" disabled={loading || !sessionValid} onClick={() => { setLoading(true); setError(''); setAttempt(value => value + 1) }}>{t('刷新任务用量')}</button></div>
    {loading && !data && <DelayedStatus>{t('正在读取模型用量……')}</DelayedStatus>}
    {error && <p role="alert" className="error-panel">{t(error)}</p>}
    {!sessionValid && <p role="alert">{t('会话已失效，请重新登录。')}</p>}
    {layered && <UsageViewTabs label="任务用量工作视图" items={[['summary','综合汇总'],['reconciliation','费用核对'],['calls','逐次调用']]} selected={view} onChange={setView}/>}
    {data && <>
      <p className="usage-scope-note">{t('用量记录包含已标注来源的离线模拟回执。')}</p>
      <dl className="usage-totals usage-layer" hidden={layered && view !== 'summary'}><div><dt>{t('任务内部估算')}</dt><dd>{formatMicroUsd(data.estimated_micro_usd)}</dd></div>
        <div><dt>{t('估算待完善调用')}</dt><dd>{data.pending_count}</dd></div></dl>
      <div className="usage-layer" hidden={layered && view !== 'reconciliation'}><ReconciliationTotals summary={data.reconciliation} /></div>
      <div className="usage-layer" hidden={layered && view !== 'calls'}>
      {data.total === 0 ? <p className="usage-empty">{t('此任务尚无模型调用记录。')}</p> : <>
        <div className="usage-table-scroll"><table><caption className="visually-hidden">{t('本次任务模型调用')}</caption>
          <thead><tr><th scope="col">{t('模型')}</th><th scope="col">{t('调用来源')}</th><th scope="col">{t('内部估算')}</th><th scope="col">{t('实际已核对部分')}</th><th scope="col">{t('记录时间')}</th></tr></thead>
          <tbody>{data.items.map(call => <tr key={call.id}><td>{call.model}</td>
            <td>{t(call.provider_provenance === 'synthetic_fixture' ? '离线模拟回执' : call.provider_provenance === 'openai_live' ? '真实供应商调用' : '历史记录：来源未标注')}</td>
            <td>{call.provider_provenance === 'synthetic_fixture' && <small>{t('演示用量')}</small>}
              {call.estimated_cost_micro_usd === null ? t('待核对') : <>{formatMicroUsd(call.estimated_cost_micro_usd)}
              {call.usage_status === 'pending' && <small className="usage-pending">{t('待核对')}</small>}</>}</td>
            <td>{call.provider_provenance === 'synthetic_fixture' ? <span>{t('本地账本演示，不代表实际付费。')}</span> : <>
              {call.provider_provenance === 'openai_live' && call.status !== 'released'
                && (!call.reconciliation || call.reconciliation.actual_micro_usd === null) && <span>{t('实际费用未知')}</span>}
              <CallReconciliationDisplay reconciliation={call.reconciliation} />
              {(call.status === 'submitting' || call.status === 'submission_unknown') && <small>{t('请核对已有调用的提交结果。')}</small>}
            </>}</td>
            <td><time dateTime={call.created_at}>{new Date(call.created_at).toLocaleString(locale)}</time></td></tr>)}</tbody></table></div>
        <nav className="usage-pagination" aria-label={t('任务用量分页')}>
          <span>{t('共 {total} 项 · 第 {page} / {pages} 页', { total: data.total, page: data.page, pages: Math.max(1, Math.ceil(data.total / 10)) })}</span>
          <button type="button" disabled={loading || data.page <= 1} onClick={() => { setLoading(true); setError(''); setPage(data.page - 1) }}>{t('上一页')}</button>
          <button type="button" disabled={loading || data.page >= Math.ceil(data.total / 10)} onClick={() => { setLoading(true); setError(''); setPage(data.page + 1) }}>{t('下一页')}</button>
        </nav></>}
      </div>
    </>}
  </section>
}
