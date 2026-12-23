import ActionToast from '../../shared/components/ActionToast'
import { useCallback, useEffect, useRef, useState } from 'react'
import { onApiSessionChanged } from '../../shared/api/client'
import { message, safeError, useI18n } from '../../shared/i18n'
import useDraftLeaveGuard, { type RegisterLeaveGuard } from '../projects/useDraftLeaveGuard'
import { OperationsError, operationsRequest, useOperationsList, useOperationsRead } from './operationsApi'
import { DateValue, ReadState } from './OperationsCommon'
import StorageDeletion from './StorageDeletion'
import { PolicyRecords, QuotaDialog, type PolicyEvent, type QuotaDraft } from './StoragePolicies'
import { InventoryReport, RecoveryReport, StorageOverview, StorageSize, StorageStatus } from './StorageReports'
import { storageNames, type StoragePolicy, type StorageUsage, type RecoveryReceipt, type StorageInventory } from './storageTypes'
import { UsageViewTabs } from './UsageSummaryView'
import './usageViews.css'
import './storage.css'

type Props = { onForbidden: () => void; active?: boolean; registerLeaveGuard?: RegisterLeaveGuard }
const base = '/api/v1/admin/storage'
const tabs = [['overview', '存储概览'], ['quota', '配额政策'], ['inventory', '资产盘点'], ['audit', '配额审计'], ['recovery', '恢复回执']]
const icons = { overview: 'chart', quota: 'file', inventory: 'files', audit: 'receipt', recovery: 'folder' } as const

export default function StoragePanel({ admin, ...props }: Props & { admin: boolean }) {
  return admin ? <StorageGovernance {...props} /> : <PersonalStorage {...props} />
}

function StorageGovernance({ onForbidden, active = true, registerLeaveGuard }: Props) {
  const { t } = useI18n()
  const [valid, setValid] = useState(true)
  const [view, setView] = useState('overview')
  const [draft, setDraft] = useState<QuotaDraft | null>(null)
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [scanReceipt, setScanReceipt] = useState<StorageInventory | null>(null)
  const mutation = useRef<AbortController | null>(null)
  const dirty = !!draft && (draft.limit !== String(draft.policy.limit_bytes) || draft.mode !== draft.policy.mode || !!draft.reason)
  useDraftLeaveGuard(registerLeaveGuard, valid && dirty, valid && pending)

  const clear = useCallback(() => {
    mutation.current?.abort()
    setValid(false)
    setPending(false)
    setDraft(null)
    setScanReceipt(null)
    setError('')
    setUncertain(false)
  }, [])
  const forbidden = useCallback(() => { clear(); onForbidden() }, [clear, onForbidden])
  useEffect(() => {
    const stop = onApiSessionChanged(clear)
    return () => { stop(); mutation.current?.abort() }
  }, [clear])

  const visible = valid && active
  const storage = useOperationsList<StorageUsage>(base, forbidden, visible && (view === 'overview' || view === 'inventory'))
  const quota = useOperationsList<StorageUsage>(base + '?include_labels=true', forbidden, visible && view === 'quota')
  const events = useOperationsList<{ items: PolicyEvent[] }>(base + '/policy-events?include_labels=true', forbidden,
    visible && (view === 'audit' || (view === 'quota' && uncertain)))
  const recovery = useOperationsList<RecoveryReceipt>(base + '/recovery', forbidden, visible && view === 'recovery')
  const policy = draft && !quota.loading ? quota.data?.policies?.find(item =>
    item.scope_type === draft.policy.scope_type && item.scope_id === draft.policy.scope_id) : undefined
  const inventory = storage.loading && scanReceipt ? scanReceipt : storage.data?.inventory ?? scanReceipt
  const modal = visible && view === 'quota' && editing && draft

  function refresh() {
    storage.reload()
    quota.reload()
    events.reload()
    recovery.reload()
  }

  function edit(item: StoragePolicy) {
    if (!draft || draft.policy.scope_type !== item.scope_type || draft.policy.scope_id !== item.scope_id) {
      setDraft({ policy: item, limit: String(item.limit_bytes), mode: item.mode, reason: '' })
      setError('')
    }
    setEditing(true)
  }

  async function mutate(scan: boolean) {
    if (mutation.current || !valid) return
    const controller = new AbortController()
    if (!scan) {
      if (!policy || !draft || uncertain) return
      if (!draft.limit.trim() || !Number.isSafeInteger(Number(draft.limit)) || Number(draft.limit) < 0) {
        return setError(message('配额上限须为 0 至 {max} 之间的整数字节数。', { max: Number.MAX_SAFE_INTEGER }))
      }
      if (draft.reason.trim().length < 5 || draft.reason.length > 500) {
        return setError('请填写 5 至 500 字的配额变更理由。')
      }
    }
    mutation.current = controller
    setPending(true)
    setError('')
    setNotice('')
    const headers = { 'Content-Type': 'application/json' }
    try {
      if (scan) {
        const result = await operationsRequest<{inventory?: StorageInventory | null}>(base + '/scan',
          controller.signal, { method: 'POST', headers })
        if (controller.signal.aborted) return
        setScanReceipt(result.inventory ?? null)
        if (result.inventory?.status === 'complete') setNotice('资产盘点已完成。')
        else if (result.inventory?.coverage !== 'not_started') setError('盘点未完成，请核对盘点结果。')
      } else if (policy && draft) {
        const url = base + '/policies/' + policy.scope_type + '/' + encodeURIComponent(policy.scope_id)
        await operationsRequest(url, controller.signal, { method: 'PUT', headers, body: JSON.stringify({
          limit_bytes: Number(draft.limit), mode: draft.mode, expected_revision: policy.revision, reason: draft.reason.trim(),
        }) })
        if (controller.signal.aborted) return
        setDraft(null)
        setEditing(false)
        setUncertain(false)
        setNotice('配额已保存。')
      }
      refresh()
    } catch (cause) {
      if (controller.signal.aborted) return
      if (cause instanceof OperationsError && cause.status === 403) return forbidden()
      if (cause instanceof OperationsError && cause.status === 409) {
        setError('配额版本已变化；草稿保留，请核对最新版本后重新提交。')
        refresh()
      } else if (!(cause instanceof OperationsError) || cause.status >= 500 || cause.status === 408) {
        if (!scan) setUncertain(true)
        refresh()
        setError(scan ? '盘点结果未知，请刷新核对。' : '配额提交结果未知；请先刷新政策和审计核对，不自动重发。')
      } else setError(safeError(cause, '存储操作失败，输入已保留。'))
    } finally {
      if (mutation.current === controller) {
        mutation.current = null
        setPending(false)
      }
    }
  }

  if (!valid) return null
  return <section className="admin-report-panel storage-governance" hidden={!active} aria-label={t('存储治理')}>
    <div className="usage-navigation admin-account-toolbar">
      <UsageViewTabs label="存储工作视图" items={tabs} icons={icons} selected={view} onChange={setView} />
      {view !== 'quota' && view !== 'audit' && <div className="storage-inline">
        {view === 'inventory' && <button type="button" className="button-accent" disabled={pending}
          onClick={() => void mutate(true)}>{t('盘点资产（不删除）')}</button>}
        <button type="button" disabled={storage.loading || recovery.loading || pending} onClick={refresh}>{t('刷新')}</button>
      </div>}
    </div>
    {notice && <ActionToast active={visible} onDismiss={() => setNotice('')}>{t(notice)}</ActionToast>}
    {error && !modal && (uncertain ? <p role="alert" className="error-panel">{t(error)}</p>
      : <ActionToast tone="error" active={visible} onDismiss={() => setError('')}>{t(error)}</ActionToast>)}
    {view === 'overview' && <><ReadState {...storage} />
      {active && storage.data && <StorageOverview data={storage.data} />}</>}
    <div hidden={view !== 'quota'}>
      {draft && !editing && <div className="storage-inline storage-resume">
        <button type="button" onClick={() => setEditing(true)}>{t('继续编辑')}</button>
        {!pending && !uncertain && <button type="button" onClick={() => { setDraft(null); setError('') }}>{t('放弃修改')}</button>}
      </div>}
      <PolicyRecords items={visible && view === 'quota' ? quota.data?.policies : undefined} loading={quota.loading} error={quota.error}
        pending={pending || quota.loading} refresh={refresh} edit={uncertain ? undefined : edit} />
      {modal && <QuotaDialog draft={modal} update={setDraft} current={policy} pending={pending} uncertain={uncertain}
        canReconcile={!!quota.data && !!events.data && !quota.loading && !events.loading}
        error={error || quota.error || (uncertain ? events.error : '')}
        onDismissError={() => setError('')}
        onReconcile={() => { setUncertain(false); setError('') }}
        onClose={() => {
          setEditing(false)
          if (!dirty && !uncertain && !pending) setDraft(null)
        }} onSave={() => void mutate(false)} />}
    </div>
    {view === 'inventory' && <section className="storage-inventory" aria-label={t('资产盘点')}>
      <ReadState {...storage} />
      {(inventory || storage.data) && <InventoryReport inventory={inventory} />}
    </section>}
    <div hidden={view !== 'audit'}>
      <PolicyRecords audit items={visible && view === 'audit' ? events.data?.items : undefined}
        loading={events.loading} error={events.error} pending={pending} refresh={refresh} />
    </div>
    {view === 'recovery' && <><ReadState {...recovery} />
      {recovery.data && <RecoveryReport receipt={recovery.data} />}</>}
  </section>
}

export function AnalystStorage({ onForbidden, active }: Props) {
  const { t } = useI18n()
  const read = useOperationsList<StorageUsage>('/api/v1/me/storage', onForbidden, active)
  const { data } = read
  return <section className="usage-dashboard analyst-storage">
    <header>
      <h1>{t('我的存储')}</h1>
      <button type="button" onClick={read.reload} disabled={read.loading}>{t('刷新')}</button>
    </header>
    <ReadState {...read} />
    {data && <dl className="usage-highlights">
      <div><dt>{t('已用空间')}</dt><dd><StorageSize bytes={data.usage_bytes} /></dd></div>
      <div><dt>{t('配额')}</dt><dd>{data.quota ? <StorageSize bytes={data.quota.limit_bytes} /> : t('未设置')}</dd></div>
      <div><dt>{t('状态')}</dt><dd><StorageStatus value={data.status} /></dd></div>
    </dl>}
  </section>
}

function PersonalStorage({ onForbidden, active = true, registerLeaveGuard }: Props) {
  const { t, locale } = useI18n()
  const separator = locale === 'en' ? ': ' : '：'
  const [valid, setValid] = useState(true)
  const [projectDraft, setProjectDraft] = useState('')
  const [project, setProject] = useState('')
  const [view, setView] = useState('overview')
  const [visited, setVisited] = useState(false)
  const forbidden = useCallback(() => { setValid(false); onForbidden() }, [onForbidden])
  const read = useOperationsRead<StorageUsage>('/api/v1/me/storage' + (project ? '?project_id=' + encodeURIComponent(project) : ''),
    forbidden, active && valid && view === 'overview')
  useEffect(() => onApiSessionChanged(() => { setValid(false); setProject(''); setProjectDraft('') }), [])
  const { data } = read
  const name = (s?: string) => t(storageNames[s ?? 'unknown'] ?? '未知')
  const bytes = (n?: number | null) => n == null ? t('未知') : n + ' bytes'
  if (!valid) return null
  return <section className="storage-panel" hidden={!active} aria-label={t('本人存储')}>
    <h2>{t('本人存储')}</h2>
    <p>{t('统计范围为应用资产文件；数据库正文不计入资产配额。')}</p>
    <p>{t('资产、备份和历史记录默认持续保留，不自动删除。')}</p>
    <UsageViewTabs label="存储工作视图" items={[['overview','存储概览'],['deletion','受控处置']]} selected={view}
      onChange={next => { setView(next); if (next === 'deletion') setVisited(true) }} />
    <div className="usage-layer" hidden={view !== 'overview'}>
      <form onSubmit={e => { e.preventDefault(); setProject(projectDraft.trim()) }}>
        <label>{t('本人项目标识（可选）')}<input value={projectDraft} onChange={e => setProjectDraft(e.target.value)} /></label>
        <button>{t('读取本人存储')}</button>
      </form>
      <button disabled={read.loading} onClick={read.reload}>{t('刷新存储状态')}</button>
      <ReadState {...read} />
      {data && <>
        <dl className="storage-summary">
          <dt>{t('已用资产')}</dt><dd>{bytes(data.usage_bytes)}</dd>
          <dt>{t('预留资产')}</dt><dd>{bytes(data.reserved_bytes)}</dd>
          <dt>{t('配额状态')}</dt><dd>{name(data.status)}</dd>
        </dl>
        <p>{t('未知预留：{reservations}；未知对象：{objects}', {
          reservations: data.unknown_reservation_count, objects: data.unknown_object_count,
        })}</p>
        {data.quota && <>
          <p>{bytes(data.usage_bytes + data.reserved_bytes)} / {bytes(data.quota.limit_bytes)}</p>
          <p>{name(data.quota.mode)}</p>
          <p>{t('配额修订：{revision}', { revision: data.quota.revision })}</p>
        </>}
        <p>{t('80% 提醒；100% 在强制模式拒绝新增写入。降低配额不删除已有资料。')}</p>
        <p>{t('账本核对时间')}{separator}<DateValue value={data.reconciled_at} /> · {name(data.reconciliation_status)}</p>
        <h3>{t('资产根所在磁盘')}</h3>
        <p>{t('磁盘可用 / 总量 / 保护阈值')}{separator}{bytes(data.disk.free_bytes)} / {bytes(data.disk.total_bytes)} / {bytes(data.disk.threshold_bytes)}</p>
        <p>{name(data.disk.status)} · <DateValue value={data.disk.measured_at} /></p>
        <p>{t('磁盘不足或无法测量时拒绝新增写入；现有读取继续遵循原权限。')}</p>
        <p>{t('保留策略')}{separator}{name(data.retention_policy)} · {name(data.cleanup_status)}</p>
      </>}
    </div>
    {visited && <div className="usage-layer" hidden={view !== 'deletion'}>
      <StorageDeletion onForbidden={onForbidden} active={active && view === 'deletion'} registerLeaveGuard={registerLeaveGuard} />
    </div>}
  </section>
}
