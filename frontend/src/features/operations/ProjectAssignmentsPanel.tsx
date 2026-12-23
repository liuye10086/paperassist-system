import ActionToast from '../../shared/components/ActionToast'
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { safeError, useI18n } from '../../shared/i18n'
import useDraftLeaveGuard, { type RegisterLeaveGuard } from '../projects/useDraftLeaveGuard'
import type { Project } from '../projects/projectTypes'
import { analysisTypeChoices } from '../customer/customerRequirementChoices'
import { DateValue, Filters, Pagination, ReadState, Table } from './OperationsCommon'
import { OperationsError, operationsRequest, queryUrl, useOperationsList, useOperationsPage, type Account, type Page } from './operationsApi'

const assignmentsPath = '/api/v1/admin/project-assignments'
const headers = ['项目', '客户', '所需分析', '任务进度', '当前分析员', '操作']
// Interface design section five: each filter maps to repeated status parameters; "all" sends none.
const statusFilters = [
  { key: 'pending', label: '待分配', statuses: ['pending_assignment'] },
  { key: 'active', label: '处理中', statuses: ['assigned', 'analyzing', 'needs_materials', 'materials_submitted'] },
  { key: 'all', label: '全部', statuses: [] },
] as const
type StatusFilter = typeof statusFilters[number]['key']

type Assignment = {
  id: string
  name: string
  research_topic: string
  project_type: Project['project_type']
  customer_email: string
  analyst_id: string | null
  analyst_email: string | null
  revision: number
  submitted_version: number | null
  progress_status: string
  required_analyses?: string[]
}
type AssignmentChange = { mode: 'assign' | 'revoke'; project: Assignment }
type AssignmentTarget = AssignmentChange | { mode: 'history'; project: Assignment }
type AssignmentEvent = {
  id: string
  revision: number
  actor_email: string
  previous_analyst_email: string | null
  analyst_email: string | null
  reason: string
  created_at: string
}
type UpdatedPage = { source: Page<Assignment>; items: Assignment[] }
type Shared = { active: boolean; onForbidden: () => void }

function assignmentReason(previousAnalyst: string | null) {
  return previousAnalyst ? '权限管理更换分析员' : '权限管理分配分析员'
}

const progressNames: Record<string, string> = {
  draft: '待提交需求',
  pending_assignment: '待分配',
  assigned: '已分配',
  analyzing: '分析中',
  needs_materials: '待补资料',
  materials_submitted: '已补交，等待核对',
  delivered: '已交付',
}

// Same labels as the customer requirements page shows for each analysis type.
const analysisLabels = new Map(analysisTypeChoices.map(choice => [choice.id.slice('customer.type.'.length), choice.label]))

function useAnalysisNames() {
  const { t, locale } = useI18n()
  return (project: Assignment) => project.required_analyses?.length
    ? project.required_analyses.map(key => t(analysisLabels.get(key) ?? '未知')).join(locale === 'en' ? ', ' : '、')
    : '—'
}

const assignable = (project: Assignment) => project.project_type === 'research' && !project.analyst_id

export default function ProjectAssignmentsPanel({ active, onForbidden, registerLeaveGuard }: Shared & {
  registerLeaveGuard: RegisterLeaveGuard
}) {
  const { t } = useI18n()
  const analysisNames = useAnalysisNames()
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('pending')
  const [page, setPage] = useState(1)
  const [target, setTarget] = useState<AssignmentTarget | null>(null)
  const [updatedPage, setUpdatedPage] = useState<UpdatedPage | null>(null)
  const [receipt, setReceipt] = useState<Assignment | null>(null)
  const panel = useRef<HTMLElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const assignButtons = useRef(new Map<string, HTMLButtonElement>())
  const focusAfterRead = useRef<string | null>(null)
  const statusQuery = new URLSearchParams(statusFilters.find(item => item.key === statusFilter)!.statuses.map(status => ['status', status])).toString()
  const read = useOperationsPage<Page<Assignment>>(queryUrl(assignmentsPath, filters, page) + (statusQuery ? `&${statusQuery}` : ''), onForbidden, active, page, setPage)
  const updated = updatedPage?.source === read.data ? updatedPage : null
  const items = updated?.items ?? read.data?.items
  const pendingUpdate = statusFilter === 'pending' ? updated : null

  useLayoutEffect(() => {
    if (!read.data || focusAfterRead.current === null) return
    const next = assignButtons.current.get(focusAfterRead.current) ?? assignButtons.current.values().next().value ?? panel.current
    focusAfterRead.current = null
    next?.focus({ preventScroll: true })
  }, [read.data])

  function open(project: Assignment, mode: AssignmentTarget['mode'], button: HTMLButtonElement) {
    setReceipt(null)
    opener.current = button
    setTarget({ project, mode })
  }

  function chooseFilter(key: StatusFilter) {
    setReceipt(null)
    setStatusFilter(key)
    setPage(1)
  }

  function close(saved: Assignment | null) {
    const previous = target
    const button = opener.current
    setTarget(null)
    opener.current = null
    if (!saved) {
      button?.focus({ preventScroll: true })
      return
    }
    setReceipt(saved)
    if (previous?.mode === 'assign' && items && read.data && (!previous.project.analyst_id || statusFilter === 'pending')) {
      const source = read.data
      const index = items.findIndex(project => project.id === saved.id)
      const next = items.slice(index + 1).find(assignable) ?? items.slice(0, Math.max(index, 0)).find(assignable)
      if (statusFilter === 'pending' && source.total > source.page_size) {
        // Removing an item shifts every later offset. Refill this page before
        // offering Next, or return to the previous page when the last row left.
        const remaining = source.total - Number(saved.progress_status !== 'pending_assignment')
        const last = Math.max(1, Math.ceil(remaining / source.page_size))
        focusAfterRead.current = next?.id ?? ''
        if (page > last) setPage(last)
        else read.reload()
        return
      }
      const remaining = statusFilter === 'pending' && saved.progress_status !== 'pending_assignment'
        ? items.filter(project => project.id !== saved.id)
        : items.map(project => project.id === saved.id ? saved : project)
      setUpdatedPage({ source, items: remaining })
      const nextButton = (next && assignButtons.current.get(next.id)) ?? panel.current
      nextButton?.focus({ preventScroll: true })
      return
    }
    read.reload()
    panel.current?.focus({ preventScroll: true })
  }

  return <section aria-label={t('项目分配')} className="admin-account-panel project-assignments" ref={panel} tabIndex={-1}>
    <div className="admin-account-toolbar">
      <div className="admin-status-filters" role="group" aria-label={t('筛选项目')}>
        {statusFilters.map(item => <button key={item.key} type="button" aria-pressed={statusFilter === item.key}
          onClick={() => chooseFilter(item.key)}>{t(item.label)}</button>)}
      </div>
      <div className="admin-account-filters">
        <Filters fields={[{ key: 'q', label: '搜索项目或客户', maxLength: 254 }]} applyLabel="搜索"
          initial={filters} onApply={value => { setReceipt(null); setFilters(value); setPage(1) }} />
        <button type="button" onClick={() => { setReceipt(null); read.reload() }} disabled={read.loading}>{t('刷新')}</button>
      </div>
    </div>
    {receipt && <ActionToast active={active} onDismiss={() => setReceipt(null)}>
      {receipt.analyst_id ? t('已将「{project}」分配给 {analyst}。', {
        project: receipt.name, analyst: receipt.analyst_email ?? t('未知'),
      }) : t('授权已撤回。')}
    </ActionToast>}
    <Table headers={headers} refreshing={read.loading && !!read.data}>
      {items?.map(project => <tr key={project.id}>
        <td><strong>{project.name}</strong><small>{project.research_topic}</small></td>
        <td data-label={t(headers[1])}>{project.customer_email}</td>
        <td data-label={t(headers[2])}>{analysisNames(project)}</td>
        <td data-label={t(headers[3])}>{t(progressNames[project.progress_status] ?? '未知')}
          {project.submitted_version != null && <small>{t('需求版本 {version}', { version: project.submitted_version })}</small>}
        </td>
        <td data-label={t(headers[4])}>{project.analyst_email ?? t('未分配')}</td>
        <td><div className="assignment-actions">
          {project.project_type === 'research' && <button type="button" aria-haspopup="dialog"
            ref={element => {
              if (element && !project.analyst_id) assignButtons.current.set(project.id, element)
              else assignButtons.current.delete(project.id)
            }}
            onClick={event => open(project, 'assign', event.currentTarget)}>
            {t(project.analyst_id ? '更换分析员' : '分配分析员')}
          </button>}
          {project.analyst_id && <button type="button" className="assignment-revoke-button" aria-haspopup="dialog"
            onClick={event => open(project, 'revoke', event.currentTarget)}>
            {t('撤回授权')}
          </button>}
          {project.revision > 0 && <button type="button" className="assignment-history-button" aria-haspopup="dialog"
            onClick={event => open(project, 'history', event.currentTarget)}>
            {t('分配记录')}
          </button>}
        </div></td>
      </tr>)}
      {!items?.length && <tr><td colSpan={headers.length}>
        {pendingUpdate
          ? t(filters.q ? '符合搜索条件的待分配项目已处理完。' : '待分配项目已处理完。')
          : <ReadState {...read} empty={items?.length === 0} />}
      </td></tr>}
    </Table>
    <div className="admin-account-pager">
      {read.data && <Pagination page={read.data.page ?? page} disabled={read.loading} total={pendingUpdate?.items.length ?? read.data.total} size={read.data.page_size} onChange={setPage} />}
    </div>
    {target?.mode === 'history' && <AssignmentHistory project={target.project} active={active} onForbidden={onForbidden}
      onClose={() => close(null)} />}
    {target && target.mode !== 'history' && <AssignmentDialog {...target} active={active} onForbidden={onForbidden}
      registerLeaveGuard={registerLeaveGuard} onClose={close} />}
  </section>
}

function AssignmentHistory({ project, active, onForbidden, onClose }: Shared & { project: Assignment; onClose: () => void }) {
  const { t } = useI18n()
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const [page, setPage] = useState(1)
  const path = `${assignmentsPath}/${encodeURIComponent(project.id)}/events`
  const read = useOperationsList<Page<AssignmentEvent>>(queryUrl(path, {}, page), onForbidden, active, undefined, project.id)
  const headers = ['分配版本', '时间', '操作人', '原分析员', '分配后分析员', '变更理由']

  useLayoutEffect(() => {
    const element = dialog.current
    if (!active || !element) return
    element.showModal()
    return () => { if (element.open) element.close() }
  }, [active])

  function dismiss() {
    dialog.current?.close()
    onClose()
  }

  return <dialog ref={dialog} className="assignment-dialog assignment-history-dialog" aria-labelledby={`${id}-title`}
    aria-describedby={`${id}-project`} onCancel={event => { event.preventDefault(); dismiss() }}>
    <h2 id={`${id}-title`}>{t('分配记录')}</h2>
    <p id={`${id}-project`}><strong>{project.name}</strong> · {project.customer_email}</p>
    <Table headers={headers} refreshing={read.loading && !!read.data}>
      {read.data?.items.map(event => <tr key={event.id}>
        <td data-label={t(headers[0])}>{event.revision}</td>
        <td data-label={t(headers[1])}><DateValue value={event.created_at} /></td>
        <td data-label={t(headers[2])}>{event.actor_email}</td>
        <td data-label={t(headers[3])}>{event.previous_analyst_email ?? t('未分配')}</td>
        <td data-label={t(headers[4])}>{event.analyst_email ?? t('未分配')}</td>
        <td data-label={t(headers[5])}>{event.analyst_email && event.reason === assignmentReason(event.previous_analyst_email)
          ? t(event.reason) : event.reason}</td>
      </tr>)}
      {!read.data?.items.length && <tr><td colSpan={headers.length}>
        <ReadState {...read} empty={read.data?.items.length === 0} />
      </td></tr>}
    </Table>
    {read.data && (page > 1 || read.data.total > read.data.page_size) &&
      <div className="admin-account-pager">
        <Pagination page={read.data.page ?? page} total={read.data.total} disabled={read.loading} size={read.data.page_size} onChange={setPage} />
      </div>}
    <div className="assignment-dialog-actions">
      <button type="button" onClick={dismiss}>{t('关闭详情')}</button>
    </div>
  </dialog>
}

function AssignmentDialog({ project, mode, active, onForbidden, onClose, registerLeaveGuard }: Shared & AssignmentChange & {
  onClose: (saved: Assignment | null) => void
  registerLeaveGuard: RegisterLeaveGuard
}) {
  const { t } = useI18n()
  const analysisNames = useAnalysisNames()
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<Pick<Account, 'id' | 'email'> | null>(null)
  const [revokeReason, setRevokeReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  const assigning = mode === 'assign'
  const analystId = assigning ? selected?.id : null
  const title = assigning ? (project.analyst_id ? '更换分析员' : '分配分析员') : '撤回授权'
  const candidates = useOperationsList<Page<Account>>(queryUrl('/api/v1/admin/users', {}, page, {
    role: 'analyst', review_status: 'approved',
  }), onForbidden, active && assigning, undefined, project.id)
  const analysts = candidates.data?.items ?? []
  const selectable = (analyst: Account) => analyst.active && analyst.id !== project.analyst_id
  useEffect(() => () => request.current?.abort(), [])
  useLayoutEffect(() => {
    const element = dialog.current
    if (!active || !element) return
    element.showModal()
    return () => { if (element.open) element.close() }
  }, [active])
  useDraftLeaveGuard(registerLeaveGuard, !!(selected || revokeReason.trim()), busy)

  function dismiss(saved: Assignment | null) {
    dialog.current?.close()
    onClose(saved)
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (request.current || analystId === undefined || analystId === project.analyst_id) return
    const reason = assigning ? assignmentReason(project.analyst_id) : revokeReason.trim()
    if (!assigning) {
      const characters = Array.from(reason)
      if (characters.length < 5 || characters.length > 500 || characters.some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) {
        setError('请填写 5 至 500 字的撤回理由。')
        return
      }
    }
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError('')
    try {
      const result = await operationsRequest<Assignment>(`${assignmentsPath}/${encodeURIComponent(project.id)}`, controller.signal, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ analyst_id: analystId, expected_revision: project.revision, reason }),
      })
      if (controller.signal.aborted) return
      if (result.id !== project.id || result.analyst_id !== analystId || result.revision !== project.revision + 1) {
        throw new Error('项目分配结果待确认，请刷新列表核对。')
      }
      dismiss(result)
    } catch (cause) {
      if (controller.signal.aborted) return
      if (cause instanceof OperationsError && cause.status === 403) onForbidden()
      else setError(safeError(cause, '项目分配保存失败，请刷新后重试。'))
    } finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return <dialog ref={dialog} className="assignment-dialog" aria-labelledby={`${id}-title`} aria-describedby={`${id}-project`}
    aria-busy={busy} onCancel={event => { event.preventDefault(); if (!request.current) dismiss(null) }}>
    <h2 id={`${id}-title`}>{t(title)}</h2>
    <p id={`${id}-project`}><strong>{project.name}</strong> · {project.customer_email}</p>
    {project.analyst_email && <p>{t('当前分析员')} · {project.analyst_email}</p>}
    {assigning && <p className="muted">{t('所需分析：{names}', { names: analysisNames(project) })}</p>}
    {assigning && <>
      <fieldset className="assignment-candidates" disabled={busy || candidates.loading} aria-busy={candidates.loading}>
        <legend>{t('选择分析员')}</legend>
        <ReadState {...candidates} empty={candidates.data?.items.length === 0} />
        {analysts.map(analyst => <label key={analyst.id}>
          <input type="radio" name="assignment-analyst" checked={selected?.id === analyst.id}
            disabled={!selectable(analyst)} onChange={() => setSelected(analyst)} />
          {analyst.email}
          {!analyst.active && <span className="status-badge">{t('停用')}</span>}
        </label>)}
      </fieldset>
      {analysts.length > 0 && analysts.length === candidates.data?.total && !analysts.some(selectable) &&
        <p className="assignment-availability">{t(project.analyst_id
          ? '暂无其他可用分析员。可在账号管理中启用其他分析员。'
          : '在账号管理启用分析员后即可分配。')}</p>}
      {candidates.data && (page > 1 || candidates.data.total > candidates.data.page_size) &&
        <div className="admin-account-pager">
          <Pagination page={candidates.data.page ?? page} total={candidates.data.total} size={candidates.data.page_size} onChange={setPage} disabled={busy || candidates.loading} />
        </div>}
      {selected && !analysts.some(analyst => analyst.id === selected.id) && <p>{t('已选分析员')} · {selected.email}</p>}
    </>}
    {!assigning && <p>{t('撤回后，当前分析员将失去此项目的访问权限。')}</p>}
    <form onSubmit={event => void save(event)}>
      {!assigning && <label>{t('撤回理由')}<input required minLength={5} maxLength={500} disabled={busy} value={revokeReason}
        onChange={event => setRevokeReason(event.target.value)} /></label>}
      {error && <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}
      <div className="assignment-dialog-actions">
        <button type="button" disabled={busy} onClick={() => dismiss(null)}>{t('取消')}</button>
        <button type="submit" className={assigning ? 'button-primary' : 'button-destructive'} disabled={busy || analystId === undefined || analystId === project.analyst_id}>
          {t(busy ? '正在保存……' : assigning ? '确认分配' : '确认撤回')}
        </button>
      </div>
    </form>
  </dialog>
}
