import DelayedStatus from '../../shared/components/DelayedStatus'
import { useEffect, useRef, useState } from 'react'
import { apiError, useI18n } from '../../shared/i18n'
import { pollTaskRead, reconnectMessage, taskErrorMessage, taskRequest } from './taskApi'
import { eventNames, isEventPage, phaseNames, type ErrorCategory, type EventPage, type TaskEvent, type TaskType } from './taskTypes'
import { useDocumentVisible } from './useDocumentVisible'

export default function TaskEvents({ taskId, taskType, live, refreshKey, active = true, customerView = false }: { active?: boolean; customerView?: boolean; taskId: string; taskType: TaskType; live: boolean; refreshKey: number }) {
  const { t } = useI18n()
  const visible = useDocumentVisible()
  const [events, setEvents] = useState<TaskEvent[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [hasMore, setHasMore] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const cursor = useRef(0)
  useEffect(() => {
    if (!active || !visible) return
    return pollTaskRead(
      controller => {
        const after = cursor.current
        return taskRequest(`/api/v1/tasks/${encodeURIComponent(taskId)}/events?after=${after}&limit=50`, controller,
          (value): value is EventPage => isEventPage(value, taskId, after), '任务记录读取失败，请重试。')
      },
      result => {
        cursor.current = result.next_cursor
        setEvents(previous => [...new Map([...previous, ...result.items].map(event => [event.seq, event])).values()].sort((a, b) => a.seq - b.seq))
        setError(''); setHasMore(result.has_more)
        // Drain only one bounded page each cycle; the cursor never skips an unread page.
        return live || result.has_more
      },
      (cause, reconnecting, unavailable) => {
        if (unavailable) { cursor.current = 0; setEvents([]); setHasMore(false) }
        setError(reconnecting ? reconnectMessage : taskErrorMessage(cause, '任务记录读取失败，请重试。', customerView))
      },
      () => setLoading(false),
    )
  }, [taskId, live, refreshKey, visible, active, attempt, customerView])
  return <section className="task-events" hidden={!active} aria-label={t('执行记录')} aria-busy={loading}>
    <div className="task-section-heading"><h3>{t('执行记录')}</h3><button type="button" disabled={loading} onClick={() => { setLoading(true); setError(''); setAttempt(value => value + 1) }}>{t('刷新执行记录')}</button></div>
    {error === reconnectMessage && <p role="status" className="task-scope-note">{t(error)}</p>}
    {error && error !== reconnectMessage && <p role="alert" className="error-panel">{t(error)}</p>}
    {active && loading && !events.length && <DelayedStatus>{t('正在读取执行记录……')}</DelayedStatus>}
    {!loading && !events.length && !error && <p>{t('尚无已保存的执行记录。')}</p>}
    <ol className="task-event-list">{events.map(event => <EventRecord key={event.seq} event={event} taskType={taskType} customerView={customerView} />)}</ol>
    {hasMore && <button type="button" disabled={loading} onClick={() => { setLoading(true); setError(''); setAttempt(value => value + 1) }}>{t('继续加载执行记录')}</button>}
  </section>
}

const categoryCodes: Record<Exclude<ErrorCategory, 'interrupted'>, string> = {
  temporary: 'model_provider_unavailable', authentication: 'model_authentication_failed', permission: 'model_permission_denied',
  configuration: 'model_request_rejected', source: 'task_source_conflict', output: 'model_response_invalid',
  submission_unknown: 'task_uncertain', budget: 'model_budget_missing', internal: 'internal_error',
}
function EventRecord({ event, taskType, customerView }: { event: TaskEvent; taskType: TaskType; customerView: boolean }) {
  const { t, locale } = useI18n()
  const fallback = apiError({ code: 'internal_error' }, '本次执行遇到问题，请查看处理说明。')
  const summary = event.error_code != null ? taskErrorMessage(event.error_code, fallback, customerView)
    : event.error_category === 'interrupted' ? '任务执行中断，已保存的记录和成果会保留。'
      : event.error_category ? taskErrorMessage(categoryCodes[event.error_category], fallback, customerView) : null
  const temporaryFailure = event.error_category === 'temporary' || event.retry_reason === 'temporary_provider_error'
  const scheduled = event.event_type === 'deferred' && temporaryFailure && event.retry_count != null
    && event.retry_count > 0 && event.retry_delay_seconds != null
  const exhausted = event.event_type === 'failed' && temporaryFailure && event.retry_count === 3
  return <li><span className="task-event-dot" aria-hidden="true" /><div><strong>{t(eventNames[event.event_type])}</strong>
    <p>{t(taskType === 'delivery_package' ? '整理固定交付包' : taskType === 'journal_adaptation' ? '期刊指南适配' : taskType === 'journal_format_check' ? '期刊格式检查' : taskType === 'journal_recommendation' && event.phase === 'plan' ? '期刊建议' : taskType === 'review_ocr' && event.phase === 'plan' ? '文字核对'
      : taskType === 'review_ocr' && event.phase === 'verify' ? '生成核对版本' : phaseNames[event.phase])}</p>
    {summary && <p className="task-event-error">{t(summary)}</p>}
    {scheduled && <p className="task-event-retry">{t('自动重试第 {count}/3 次，等待 {seconds} 秒后继续。',
      { count: event.retry_count!, seconds: event.retry_delay_seconds! })}</p>}
    {exhausted && <p className="task-event-retry">{t(taskType==='layout_docx'?'自动恢复已用尽，请在排版与公式中查看末端导出的重试权限。':'自动重试已用尽（3/3 次）。请核对问题后，通过任务处理手动继续原任务。')}</p>}
    {event.retry_reason === 'worker_interrupted' && <p className="task-event-retry">{t('执行中断后已重新排队。')}</p>}
    {event.retry_reason === 'manual_retry' && <p className="task-event-retry">{t('已手动继续原任务。')}</p>}
    <time dateTime={event.created_at}>{new Date(event.created_at).toLocaleString(locale)}</time></div></li>
}
