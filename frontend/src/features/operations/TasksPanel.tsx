import AdminDateInput from './AdminDateInput'
import ActionToast from '../../shared/components/ActionToast'
import { useEffect, useId, useRef, useState, type FormEvent, type MouseEvent } from 'react'
import { apiError, safeError, useI18n } from '../../shared/i18n'
import type { RegisterLeaveGuard } from '../projects/useDraftLeaveGuard'
import type { TaskDetailView } from '../projects/reviewViews'
import TaskDetail from '../tasks/DeferredTaskDetail'
import { phaseNames, statusNames, taskNames } from '../tasks/taskTypes'
import { AdminSearchFields, MoreFiltersButton } from './AdminFilterControls'
import CopyReference from './CopyReference'
import { DateValue, Pagination, ReadState, Table } from './OperationsCommon'
import { timeFields, OperationsError, operationsRequest, queryUrl, useOperationsList, type Page, type SafeTask } from './operationsApi'
import './tasksPanel.css'

type Props = {
  active?: boolean
  registerLeaveGuard?: RegisterLeaveGuard
  userId: string
  onForbidden: () => void
  onProject?: () => void
  onLogs: (id: string, label: string) => void
}

type FilterProps = {
  filters: Record<string, string>
  apply: (filters: Record<string, string>) => void
  loading: boolean
  reload: () => void
}

function TaskFilters({ filters, apply, loading, reload }: FilterProps) {
  const { t } = useI18n()
  const moreId = useId()
  const [expanded, setExpanded] = useState(false)
  const [error, setError] = useState('')
  const dateCount = timeFields.filter(field => filters[field.key]).length

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const next: Record<string, string> = {}
    for (const name of ['status', 'task_type', 'user_id']) {
      const value = String(data.get(name) ?? '').trim()
      if (value) next[name] = value
    }
    for (const { key } of timeFields) {
      const date = String(data.get(key) ?? '')
      if (date) next[key] = new Date(date).toISOString()
    }
    if (next.from && next.to && next.from >= next.to) {
      setExpanded(true)
      setError('起始时间必须早于结束时间。')
      return
    }
    setError('')
    apply(next)
  }

  return <form className="admin-selects admin-task-filters" aria-label={t('筛选条件')} onSubmit={search}
    onReset={() => { setError(''); apply({}) }}>
    <div className="admin-account-toolbar">
      <div className="admin-filter-options">
        <label>{t('任务状态')}<select name="status">
          <option value="">{t('全部')}</option>
          {Object.entries(statusNames).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
        </select></label>
        <label>{t('任务类型')}<select name="task_type">
          <option value="">{t('全部')}</option>
          {Object.entries(taskNames).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
        </select></label>
        <MoreFiltersButton controls={moreId} expanded={expanded} count={dateCount} toggle={() => setExpanded(open => !open)} />
        {(expanded || Object.keys(filters).length > 0) && <button type="reset" className="button-quiet">{t('清除筛选')}</button>}
      </div>
      <AdminSearchFields name="user_id" label="用户标识" maxLength={128} loading={loading} reload={reload} />
    </div>
    <div className="admin-filter-options admin-advanced-filters" id={moreId} hidden={!expanded}>
      {timeFields.map(({ key, label, type }) => <label key={key}>{t(label)}<AdminDateInput name={key} type={type} /></label>)}
    </div>
    {error && <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}
  </form>
}

function TaskStatus({ status }: { status: string }) {
  const { t } = useI18n()
  if (!Object.hasOwn(statusNames, status)) return <span className="status-badge">{t('未知')}</span>
  return <span className={`status-badge task-status-${status}`}>{t(statusNames[status as keyof typeof statusNames])}</span>
}

const headers = ['任务类型', '用户', '任务状态', '建立时间', '本次执行耗时', '操作']

export default function TasksPanel({ userId, onForbidden, onProject, onLogs, active = true, registerLeaveGuard }: Props) {
  const { t } = useI18n()
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [page, setPage] = useState(1)
  const [detail, setDetail] = useState<SafeTask | null>(null)
  const [opening, setOpening] = useState('')
  const [error, setError] = useState('')
  const [workspace, setWorkspace] = useState(false)
  const [opened, setOpened] = useState<SafeTask[]>([])
  const request = useRef<AbortController | null>(null)
  const showList = !detail
  const read = useOperationsList<Page<SafeTask>>(queryUrl('/api/v1/admin/tasks', filters, page), onForbidden, active && showList)
  useEffect(() => () => { request.current?.abort() }, [])
  // Aborting the hidden detail GET also releases its local loading indicator.
  // eslint-disable-next-line react/set-state-in-effect
  useEffect(() => { if (!active) { request.current?.abort(); setOpening('') } }, [active])

  function reset() {
    request.current?.abort()
    setDetail(null)
    setWorkspace(false)
    setOpening('')
    setError('')
  }

  async function open(id: string) {
    reset()
    const controller = new AbortController()
    request.current = controller
    setOpening(id)
    try {
      const value = await operationsRequest<SafeTask>(`/api/v1/admin/tasks/${encodeURIComponent(id)}`, controller.signal)
      if (!controller.signal.aborted && value.id === id) setDetail(value)
    } catch (cause) {
      if (controller.signal.aborted) return
      if (cause instanceof OperationsError && cause.status === 403) onForbidden()
      else setError(safeError(cause, '运营信息读取失败，请重试。'))
    } finally {
      if (!controller.signal.aborted) setOpening('')
    }
  }

  const own = Boolean(onProject) && detail?.user_id === userId && detail.can_open_workspace === true
  // Leave downloads and modified clicks to the embedded workspace.
  function followProjectLink(event: MouseEvent<HTMLDivElement>) {
    if (!own || !detail || event.defaultPrevented || event.button !== 0 || event.ctrlKey
      || event.metaKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return
    const href = event.target.closest('a')?.getAttribute('href')
    if (href?.startsWith('#') && new URLSearchParams(href.slice(1)).get('project') === detail.project_id) onProject?.()
  }

  function taskName(type: string) {
    return Object.hasOwn(taskNames, type) ? taskNames[type as keyof typeof taskNames] : '其他任务'
  }
  function elapsed(ms: number | null) {
    return ms == null ? t('未知') : `${ms} ms`
  }

  return <section aria-label={t('系统任务')} className={showList ? 'admin-task-panel admin-account-panel' : 'admin-task-panel'}>
    <div className="admin-task-list" hidden={!showList}>
      <TaskFilters filters={filters} loading={read.loading}
        apply={value => { reset(); setFilters(value); setPage(1); read.reload() }}
        reload={() => { reset(); read.reload() }} />
      {error && <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}
      <Table headers={headers} refreshing={read.loading && !!read.data}>
        {read.data?.items.length ? read.data.items.map(item => <tr key={item.id}>
          <td><strong>{t(taskName(item.task_type))}</strong></td>
          <td><div className="admin-task-user">
            <span>{item.user_email}</span>
            <CopyReference label="用户标识" value={item.user_id} iconOnly />
          </div></td>
          <td className="admin-task-state">
            <TaskStatus status={item.status} />
            {item.error_code && <small>{t(apiError({ code: item.error_code }, '失败原因待核查'))}</small>}
          </td>
          <td><DateValue value={item.created_at} /></td>
          <td>{elapsed(item.elapsed_ms)}</td>
          <td><div className="admin-task-actions">
            <CopyReference label="任务标识" value={item.id} />
            <CopyReference label="项目标识" value={item.project_id} />
            <button className="button-accent" disabled={opening === item.id} aria-busy={opening === item.id} onClick={() => void open(item.id)}>{t('查看安全详情')}</button>
          </div></td>
        </tr>) : <tr><td colSpan={headers.length} className="admin-task-empty">
          <ReadState {...read} empty={read.data?.items.length === 0} />
        </td></tr>}
      </Table>
      <div className="admin-account-pager">
        {read.data && <Pagination page={read.data.page ?? page} total={read.data.total} disabled={read.loading} onChange={value => { reset(); setPage(value) }} />}
      </div>
    </div>
    {!showList && <button onClick={reset}>{t('返回任务列表')}</button>}
    {detail && <section hidden={workspace} className="admin-task-detail" aria-label={t('任务安全详情')}>
      <div className="admin-task-heading">
        <h3>{t(taskName(detail.task_type))}</h3>
        <TaskStatus status={detail.status} />
        <span>{detail.user_email}</span>
        <button className="button-accent" onClick={() => onLogs(detail.id, taskName(detail.task_type))}>{t('查看关联日志')}</button>
      </div>
      <dl className="operations-facts">
        <div><dt>{t('处理阶段')}</dt><dd>{Object.hasOwn(phaseNames, detail.phase)
          ? t(phaseNames[detail.phase as keyof typeof phaseNames]) : t('未知')}</dd></div>
        <div><dt>{t('当前尝试 / 尝试总数')}</dt><dd>{detail.current_attempt ?? t('未知')} / {detail.attempt_count}</dd></div>
        <div><dt>{t('允许操作')}</dt><dd>{own && detail.allowed_actions.length
          ? detail.allowed_actions.map(action => t(action === 'retry' ? '重试原任务' : action === 'resume' ? '继续原任务' : '查看')).join(' / ')
          : t('只读')}</dd></div>
        <div><dt>{t('本次执行开始')}</dt><dd><DateValue value={detail.started_at} /></dd></div>
        <div><dt>{t('本次执行结束')}</dt><dd><DateValue value={detail.finished_at} /></dd></div>
        <div><dt>{t('本次执行耗时')}</dt><dd>{elapsed(detail.elapsed_ms)}</dd></div>
        {detail.error_code && <div><dt>{t('失败原因')}</dt>
          <dd>{t(apiError({ code: detail.error_code }, '失败原因待核查'))}</dd></div>}
      </dl>
      <div className="admin-task-references">
        <CopyReference label="任务标识" value={detail.id} />
        <CopyReference label="项目标识" value={detail.project_id} />
        <CopyReference label="用户标识" value={detail.user_id} />
        {detail.request_id && <CopyReference label="请求标识" value={detail.request_id} />}
        <CopyReference label="诊断信息" value={JSON.stringify({
          task_id: detail.id, request_id: detail.request_id, task_type: detail.task_type, revision: detail.revision,
          phase: detail.phase, status: detail.status, error_code: detail.error_code,
        })} />
      </div>
      {own && <div className="admin-task-links">
        <button onClick={() => {
          setWorkspace(true)
          setOpened(values => values.some(item => item.id === detail.id) ? values : [...values, detail])
        }}>{t('打开本人的任务详情')}</button>
        <a onClick={onProject} href={`#project=${encodeURIComponent(detail.project_id)}&section=tasks&task=${encodeURIComponent(detail.id)}`}>{t('在项目中打开')}</a>
      </div>}
    </section>}
    {opened.map(item => <div key={item.id} hidden={!active || !workspace || detail?.id !== item.id} onClick={followProjectLink}>
      <button onClick={() => setWorkspace(false)}>{t('返回任务安全详情')}</button>
      <RetainedTask item={item} active={active && workspace && detail?.id === item.id} registerLeaveGuard={registerLeaveGuard} />
    </div>)}
  </section>
}

function RetainedTask({ item, active, registerLeaveGuard }: { item: SafeTask; active: boolean; registerLeaveGuard?: RegisterLeaveGuard }) {
  const [view, setView] = useState<TaskDetailView>('overview')
  return <TaskDetail projectId={item.project_id} taskId={item.id} active={active} view={view}
    onViewChange={setView} registerLeaveGuard={registerLeaveGuard} onChanged={() => {}} />
}
