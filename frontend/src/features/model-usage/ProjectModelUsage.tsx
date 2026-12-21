import { useEffect, useRef, useState } from 'react'
import { apiFetch, onApiSessionChanged } from '../../shared/api/client'
import DelayedStatus from '../../shared/components/DelayedStatus'
import { apiError, safeError, useI18n } from '../../shared/i18n'
import { formatMicroUsd, isProjectUsage, type ModelCall, type ProjectUsage } from './modelUsageTypes'
import { CallReconciliationDisplay, ReconciliationTotals } from './ReconciliationDisplay'
import { UsageViewTabs } from '../operations/UsageSummaryView'
import '../operations/usageViews.css'
import './modelUsage.css'

type Props = { projectId: string; active?: boolean; layered?: boolean }
const purposes: Record<ModelCall['task_type'], string> = {
  manuscript_writing: '完整稿件写作', literature_assistance: '文献模型建议',
  figure_workbench: '配置图表生成', figure_explanation: '图表六节解释',
  analysis_recommendation: '受限分析建议', boxplot: '图表生成', explanation: 'AI 分析解释',
  word_report: 'Word 报告导出', reader_report_narrative: '研究报告详细解读', school_rule_suggestion: '学校规范建议',
}
const states: Record<ModelCall['status'], string> = { reserved: '待提交', submitting: '提交待确认', submitted: '运行中',
  submission_unknown: '提交结果未知', completed: '已完成', failed: '失败', released: '已释放' }

export default function ProjectModelUsage(props: Props) {
  return <Usage key={props.projectId} {...props} />
}

function Usage({ projectId, active = true, layered = false }: Props) {
  const { t, locale } = useI18n()
  const [view, setView] = useState('summary')
  const [data, setData] = useState<ProjectUsage | null>(null)
  const [page, setPage] = useState(1)
  const [attempt, setAttempt] = useState(0)
  const [loading, setLoading] = useState(active)
  const [error, setError] = useState('')
  const [sessionChanged, setSessionChanged] = useState(false)
  const sessionValid = useRef(true)
  const request = useRef<AbortController | null>(null)

  useEffect(() => onApiSessionChanged(() => {
    sessionValid.current = false
    request.current?.abort()
    setSessionChanged(true); setData(null); setError(''); setLoading(false)
  }), [])

  useEffect(() => {
    if (!active || !sessionValid.current) return
    const controller = new AbortController()
    request.current = controller
    let current = true
    const valid = () => current && sessionValid.current && !controller.signal.aborted
    setLoading(true); setError('')
    const timeout = window.setTimeout(() => {
      if (!valid()) return
      controller.abort(); setData(null); setError('模型用量读取超时，请重试。'); setLoading(false)
    }, 15_000)
    async function load() {
      try {
        const params = new URLSearchParams({ page: String(page), page_size: '10' })
        const response = await apiFetch(`/api/v1/projects/${encodeURIComponent(projectId)}/model-usage?${params}`, { signal: controller.signal })
        const result: unknown = await response.json()
        if (!valid()) return
        if (!response.ok) throw new Error(apiError(result, '模型用量读取失败，请重试。'))
        if (!isProjectUsage(result, page)) throw new Error('模型用量读取失败，请重试。')
        const last = Math.max(1, Math.ceil(result.total / 10))
        if (page > last) { setPage(last); return }
        setData(result)
      } catch (cause) {
        if (valid()) { setData(null); setError(safeError(cause, '模型用量读取失败，请重试。')) }
      } finally {
        window.clearTimeout(timeout)
        if (valid()) setLoading(false)
      }
    }
    void load()
    return () => { current = false; controller.abort(); window.clearTimeout(timeout) }
  }, [active, projectId, page, attempt])

  function refresh(nextPage = page) {
    if (!active || !sessionValid.current) return
    request.current?.abort()
    setLoading(true); setError(''); setPage(nextPage); setAttempt(value => value + 1)
  }
  const pages = data ? Math.max(1, Math.ceil(data.total / 10)) : 1
  return <section hidden={!active} className="model-usage-panel" aria-label={t('模型调用与用量')} aria-busy={loading}>
    <div className="usage-heading"><div><h3>{t('模型调用与用量')}</h3><p>{t('累计用量 · USD')}</p></div>
      <button type="button" disabled={loading || sessionChanged} onClick={() => refresh()}>{t('刷新模型用量')}</button></div>
    <p className="usage-scope-note">{t('历史绘图和历史解释未计入统一账本；本面板统计新绘图和新解释等统一入口的调用。')}</p>
    {sessionChanged && <p role="alert" className="error-panel">{t('会话已失效，请重新登录。')}</p>}
    {loading && !data && <DelayedStatus>{t('正在读取模型用量……')}</DelayedStatus>}
    {error && <><p role="alert" className="error-panel">{t(error)}</p>
      <button type="button" onClick={() => refresh()}>{t('重试模型用量')}</button></>}
    {layered && <UsageViewTabs label="项目用量工作视图" items={[['summary','综合汇总'],['reconciliation','费用核对'],['calls','逐次调用']]} selected={view} onChange={setView}/>}
    {data && <>
      <p className="usage-scope-note">{t('用量记录包含已标注来源的离线模拟回执。')}</p>
      <dl className="usage-totals usage-layer" hidden={layered && view !== 'summary'}><div><dt>{t('项目内部估算')}</dt><dd>{formatMicroUsd(data.estimated_micro_usd)}</dd></div>
        <div><dt>{t('估算待完善调用')}</dt><dd>{data.pending_count}</dd></div></dl>
      <p className="usage-scope-note">{t('内部估算，不是供应商账单。')}</p>
      <div className="usage-layer" hidden={layered && view !== 'reconciliation'}><ReconciliationTotals summary={data.reconciliation} /></div>
      <div className="usage-layer" hidden={layered && view !== 'calls'}>
      {data.items.some(item => item.status === 'submitting' || item.status === 'submission_unknown')
        && <p className="usage-scope-note">{t('提交待确认或结果未知的调用需核对原始回执。')}</p>}
      <h4>{t('最近模型调用')}</h4>
      {data.total === 0 ? <p className="usage-empty">{t('尚无统一模型调用记录。')}</p> : <>
        <div className="usage-table-scroll"><table><caption className="visually-hidden">{t('最近模型调用')}</caption>
          <thead><tr><th scope="col">{t('用途')}</th><th scope="col">{t('模型')}</th><th scope="col">{t('调用来源')}</th><th scope="col">{t('已记录状态')}</th>
            <th scope="col">{t('内部估算')}</th><th scope="col">{t('实际已核对部分')}</th><th scope="col">{t('记录时间')}</th></tr></thead>
          <tbody>{data.items.map(item => <tr key={item.id}><td>{t(purposes[item.task_type])}</td><td>{item.model}</td>
            <td>{t(item.provider_provenance === 'synthetic_fixture' ? '离线模拟回执' : item.provider_provenance === 'openai_live' ? '真实供应商调用' : '历史记录：来源未标注')}</td>
            <td><span className="usage-call-status">{t(states[item.status])}</span></td>
            <td>{item.provider_provenance === 'synthetic_fixture' && <small>{t('演示用量')}</small>}
              {item.estimated_cost_micro_usd === null ? t('待核对') : <>{formatMicroUsd(item.estimated_cost_micro_usd)}
              {item.usage_status === 'pending' && <small className="usage-pending">{t('待核对')}</small>}</>}</td>
            <td>{item.provider_provenance === 'synthetic_fixture' ? <span>{t('本地账本演示，不代表实际付费。')}</span> : <>
              {item.provider_provenance === 'openai_live' && item.status !== 'released'
                && (!item.reconciliation || item.reconciliation.actual_micro_usd === null) && <span>{t('实际费用未知')}</span>}
              <CallReconciliationDisplay reconciliation={item.reconciliation} />
              {(item.status === 'submitting' || item.status === 'submission_unknown') && <small>{t('请核对已有调用的提交结果。')}</small>}
            </>}</td>
            <td><time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString(locale)}</time></td></tr>)}</tbody>
        </table></div>
        <nav className="usage-pagination" aria-label={t('模型调用分页')}><span>{t('共 {total} 项 · 第 {page} / {pages} 页', { total: data.total, page: data.page, pages })}</span>
          <button type="button" aria-label={t('模型调用上一页')} disabled={loading || page <= 1} onClick={() => refresh(page - 1)}>{t('上一页')}</button>
          <button type="button" aria-label={t('模型调用下一页')} disabled={loading || page >= pages} onClick={() => refresh(page + 1)}>{t('下一页')}</button></nav>
      </>}
      </div>
    </>}
  </section>
}
