import ActionToast from '../../shared/components/ActionToast'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import DetailDialog from '../../shared/components/DetailDialog'
import { useI18n } from '../../shared/i18n'
import { protocolLabel, quotaScopes } from '../../shared/i18n/protocolLabels'
import { AdminSearchFields } from './AdminFilterControls'
import CopyReference from './CopyReference'
import { DateValue, Pagination, ReadState, Table } from './OperationsCommon'
import { StorageSize, StorageStatus } from './StorageReports'
import type { StoragePolicy, StorageScope } from './storageTypes'

export type PolicyEvent = StorageScope & {
  id: string; actor_user_id: string | null; actor_email?: string | null
  reason: string; created_at: string; before_limit_bytes: number; after_limit_bytes: number
  before_mode: string; after_mode: string
}
const policyHeaders = ['范围', '配额上限', '配额模式', '更新时间', '操作']
const auditHeaders = ['时间', '范围', '变更前', '变更后', '变更理由', '操作']

function Scope({ item }: { item: StorageScope }) {
  const label = item.scope_type === 'user' ? '用户标识' : item.scope_type === 'project' ? '项目标识' : '安全标识'
  const project = item.scope_type === 'project'
  const title = project ? item.project_name : item.user_email
  return <span className="storage-scope">
    <span>
      {title || protocolLabel(quotaScopes, item.scope_type, '未知范围')}
      {project && item.user_email && <small>{item.user_email}</small>}
    </span>
    <CopyReference label={label} value={item.scope_id} iconOnly />
  </span>
}

function AuditRow({ item }: { item: PolicyEvent }) {
  const { t } = useI18n()
  return <tr>
    <td data-label={t('时间')}><DateValue value={item.created_at} /></td>
    <td data-label={t('范围')}><Scope item={item} /></td>
    <td data-label={t('变更前')}><StorageSize bytes={item.before_limit_bytes} /><small><StorageStatus value={item.before_mode} /></small></td>
    <td data-label={t('变更后')}><StorageSize bytes={item.after_limit_bytes} /><small><StorageStatus value={item.after_mode} /></small></td>
    <td data-label={t('变更理由')}><span className="operations-reason">{item.reason}</span></td>
    <td className="usage-action">
      <DetailDialog trigger={t('查看详情')} title={t('配额变更详情')} className="storage-audit-dialog">
        <dl>
          <div><dt>{t('时间')}</dt><dd><DateValue value={item.created_at} /></dd></div>
          <div><dt>{t('范围')}</dt><dd><Scope item={item} /></dd></div>
          {item.actor_email && <div><dt>{t('操作人')}</dt><dd>{item.actor_email}</dd></div>}
          <div><dt>{t('变更前')}</dt><dd>{t('{count} 字节', { count: item.before_limit_bytes })} <StorageStatus value={item.before_mode} /></dd></div>
          <div><dt>{t('变更后')}</dt><dd>{t('{count} 字节', { count: item.after_limit_bytes })} <StorageStatus value={item.after_mode} /></dd></div>
          <div><dt>{t('变更理由')}</dt><dd className="operations-reason">{item.reason}</dd></div>
        </dl>
        {item.actor_user_id && <CopyReference label="操作者账号标识" value={item.actor_user_id} />}
      </DetailDialog>
    </td>
  </tr>
}

type RecordsProps = {
  audit?: boolean
  items?: (PolicyEvent | StoragePolicy)[]
  loading: boolean
  error: string
  refresh: () => void
  pending: boolean
  edit?: (policy: StoragePolicy) => void
}

export function PolicyRecords({ audit = false, items, loading, error, refresh, pending, edit }: RecordsProps) {
  const { t } = useI18n()
  const [filters, setFilters] = useState({ scope: '', query: '' })
  const [page, setPage] = useState(1)
  const headers = audit ? auditHeaders : policyHeaders
  const rows = items?.filter(item =>
    (!filters.scope || filters.scope === item.scope_type) &&
    [item.scope_id, item.project_name, item.user_email].some(value => value?.toLowerCase().includes(filters.query))) ?? []
  const current = Math.max(1, Math.min(page, Math.ceil(rows.length / 10)))
  const start = (current - 1) * 10
  return <section className={audit ? 'storage-records storage-audit' : 'storage-records'} aria-label={t(audit ? '配额审计' : '配额政策')}>
    <form className="admin-account-toolbar admin-selects" aria-label={t('筛选条件')} onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      setFilters({ scope: String(data.get('scope')), query: String(data.get('query')).trim().toLowerCase() })
      setPage(1)
    }} onReset={() => { setFilters({ scope: '', query: '' }); setPage(1) }}>
      <div className="admin-filter-options">
        <label>{t('范围')}<select name="scope">
          <option value="">{t('全部')}</option>
          <option value="user">{t('用户')}</option>
          <option value="project">{t('项目')}</option>
        </select></label>
        {(filters.scope || filters.query) && <button type="reset" className="button-quiet">{t('清除筛选')}</button>}
        {audit && <small>{t('最近 100 条')}</small>}
      </div>
      <AdminSearchFields label="项目名称或邮箱" name="query" maxLength={254} loading={loading || pending} reload={refresh} />
    </form>
    <Table headers={headers}>
      {rows.length ? rows.slice(start, start + 10).map(item => 'reason' in item
        ? <AuditRow key={item.id} item={item} />
        : <tr key={item.scope_type + ':' + item.scope_id}>
          <td data-label={t('范围')}><Scope item={item} /></td>
          <td data-label={t('配额上限')}><StorageSize bytes={item.limit_bytes} /></td>
          <td data-label={t('配额模式')}><StorageStatus value={item.mode} /></td>
          <td data-label={t('更新时间')}><DateValue value={item.updated_at} /></td>
          <td className="usage-action"><button type="button" aria-haspopup="dialog" className="button-accent"
            disabled={!edit || pending} onClick={() => edit?.(item)}>{t('编辑配额')}</button></td>
        </tr>)
        : <tr><td className="usage-empty" colSpan={headers.length}>
          {audit && items?.length === 0 ? t('暂无配额变更记录。') : <ReadState loading={loading} data={items} error={error} empty={!!items} />}
        </td></tr>}
    </Table>
    {rows.length > 0 && <Pagination page={current} total={rows.length} onChange={setPage} />}
  </section>
}

export type QuotaDraft = { policy: StoragePolicy; limit: string; mode: string; reason: string }

type EditorProps = {
  draft: QuotaDraft
  update: (draft: QuotaDraft) => void
  current?: StoragePolicy
  pending: boolean
  uncertain: boolean
  canReconcile: boolean
  error: string
  onDismissError: () => void
  onReconcile: () => void
  onClose: () => void
  onSave: () => void
}

export function QuotaDialog({ draft, update, current, pending, uncertain, canReconcile, error, onDismissError, onReconcile, onClose, onSave }: EditorProps) {
  const { t } = useI18n()
  const title = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const node = dialog.current!
    if (node.showModal) node.showModal()
    else node.setAttribute('open', '')
    return () => node.close?.()
  }, [])
  return <dialog ref={dialog} className="detail-layer storage-quota-dialog admin-selects" aria-labelledby={title}
    onCancel={event => { event.preventDefault(); onClose() }}
    onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="detail-heading">
      <h2 id={title}>{t('编辑配额')}</h2>
      <button className="detail-close" type="button" aria-label={t('关闭详情')} onClick={onClose}>×</button>
    </div>
    <form className="detail-body" noValidate onSubmit={event => { event.preventDefault(); onSave() }}>
      <div className="storage-inline">
        <Scope item={current ?? draft.policy} />
        <StorageSize bytes={(current ?? draft.policy).limit_bytes} />
        {current?.updated_at && <span>{t('更新时间')} <DateValue value={current.updated_at} /></span>}
      </div>
      <fieldset disabled={pending || uncertain}>
        <label>{t('配额上限（字节）')}
          <input type="number" min="0" step="1" required value={draft.limit} onChange={e => update({ ...draft, limit: e.target.value })} />
        </label>
        <label>{t('配额模式')}
          <select value={draft.mode} onChange={e => update({ ...draft, mode: e.target.value })}>
            <option value="observe_only" title={t('仅观察，不强制拒绝')}>{t('仅观察')}</option>
            <option value="enforced">{t('强制配额')}</option>
          </select>
        </label>
        <label>{t('配额变更理由')}
          <textarea minLength={5} maxLength={500} required value={draft.reason} rows={3}
            onChange={e => update({ ...draft, reason: e.target.value })} />
        </label>
      </fieldset>
      <small>{t('80% 提醒；100% 在强制模式拒绝新增写入。降低配额不删除已有资料。')}</small>
      {error && (uncertain || !current ? <p role="alert" className="error-panel">{t(error)}</p>
        : <ActionToast tone="error" onDismiss={onDismissError}>{t(error)}</ActionToast>)}
      <div className="storage-inline">
        {uncertain && <button type="button" disabled={!canReconcile} onClick={onReconcile}>{t('已核对政策与审计，继续编辑')}</button>}
        <button type="submit" className="button-primary" disabled={pending || uncertain || !current}>{t('保存配额')}</button>
      </div>
    </form>
  </dialog>
}
