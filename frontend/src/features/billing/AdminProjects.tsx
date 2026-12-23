import ActionToast from '../../shared/components/ActionToast'
import { useState } from 'react'
import { apiError, useI18n } from '../../shared/i18n'
import { useOperationsList, usd } from '../operations/operationsApi'
import { IntakeError } from '../research-intake/api'
import useResearchDraft from '../research-results/useResearchDraft'
import { adminBase, useBillingAction, useBillingSearch } from './api'
import { minorUnits, type AdminProject, type AdminProps, type Buyer, type LedgerEntry } from './adminContracts'
import { productNames, type Page } from './contracts'
import { BillingPager, ReadResult } from './OrderDetails'
import OrderList, { AccountAudit } from './AdminOrders'
import { AdminSearchFields } from '../operations/AdminFilterControls'
import { WorkspaceIcon } from '../projects/WorkspaceShell'
import AdminUsage from './AdminUsage'

const kinds = { legacy: '历史免付费项目', exempt: '免付费账号项目', paid: '已购项目' }

export default function AdminProjects({ active, onForbidden }: AdminProps) {
  const { t } = useI18n()
  const [userSearch, setUserSearch] = useState('')
  const [projectSearch, setProjectSearch] = useState('')
  const [user, setUser] = useState('')
  const [project, setProject] = useState('')
  const [userPage, setUserPage] = useState(1)
  const [projectPage, setProjectPage] = useState(1)
  const [message, setMessage] = useState('')
  const users = useBillingSearch<Buyer>('users', { q: userSearch }, userPage, onForbidden, active)
  const projects = useBillingSearch<AdminProject>('projects', { q: projectSearch, user_id: user }, projectPage, onForbidden, active)
  const selectedBuyer = !users.resetting && users.data?.items.find(item => item.user_id === user)
  const selectedProject = !projects.resetting && projects.data?.items.find(item => item.project_id === project)
  const shared = { active, onForbidden }
  function chooseBuyer(id: string) {
    setProject('')
    setProjectPage(1)
    setUser(id)
    setMessage('')
  }
  return <>
    <h2 className="visually-hidden">{t('用户与项目')}</h2>
    <form className="admin-account-toolbar admin-billing-toolbar" aria-label={t('查询用户')} onSubmit={event => {
      event.preventDefault()
      setUserSearch(String(new FormData(event.currentTarget).get('user')).trim())
      setUserPage(1)
      chooseBuyer('')
      users.reload()
    }}>
      <h3>{t('用户')}{users.data?.total != null && <span className="admin-filter-count">{users.data.total}</span>}</h3>
      <AdminSearchFields label="用户账号" name="user" maxLength={150} loading={users.loading} reload={users.reload} />
    </form>
    {!users.data ? <ReadResult error={users.error} retry={users.reload} /> : <>
      {!users.data.items.length && <p className="muted">{t('未找到用户。')}</p>}
      <div className="admin-billing-users" aria-busy={users.loading} inert={users.loading}>{users.data.items.map(item => <button key={item.user_id} type="button"
        aria-label={t('管理用户 {name}', { name: item.username })} aria-pressed={item.user_id === user} onClick={() => chooseBuyer(item.user_id)}>
        <span>{item.username}</span>{item.exempt && <span className="billing-chip">{t('免付费')}</span>}
      </button>)}</div>
      <BillingPager label="用户分页" data={users.data} loading={users.loading} change={page => { chooseBuyer(''); setUserPage(page) }} />
    </>}
    {selectedBuyer && <BuyerSettings {...shared} key={user} buyer={selectedBuyer} refreshing={users.loading} reload={users.resetAndReload} saved={() => {
      setMessage('免付费资格已更新。')
      users.resetAndReload()
    }} />}
    {message && <ActionToast onDismiss={() => setMessage('')}>{t(message)}</ActionToast>}
    <form className="admin-account-toolbar admin-billing-toolbar admin-project-toolbar" aria-label={t('查询项目')} onSubmit={event => {
      event.preventDefault()
      setProjectSearch(String(new FormData(event.currentTarget).get('project')).trim())
      setProjectPage(1)
      setProject('')
      projects.reload()
    }}>
      <div className="admin-filter-options">
        <h3>{t('项目')}{projects.data?.total != null && <span className="admin-filter-count">{projects.data.total}</span>}</h3>
        {selectedBuyer && <span>{t('当前用户')} · {selectedBuyer.username}</span>}
        {user && <button type="button" className="button-quiet" onClick={() => chooseBuyer('')}>{t('查看全部用户的项目')}</button>}
      </div>
      <AdminSearchFields label="项目名称或邮箱" name="project" maxLength={150} loading={projects.loading} reload={projects.reload} />
    </form>
    {!projects.data ? <ReadResult error={projects.error} retry={projects.reload} /> : <>
      <div className="admin-billing-list" aria-busy={projects.loading} inert={projects.loading}>
        <div className="admin-project-overview admin-billing-columns" aria-hidden="true">
          <span>{t('项目与用户')}</span><span>{t('计费方式')}</span><span>{t('项目额度')}</span><span>{t('操作')}</span>
        </div>
        {!projects.data.items.length && <p className="admin-billing-empty"><WorkspaceIcon name="folder" />{t('没有匹配的项目。')}</p>}
        {projects.data.items.map(item => <article className="admin-billing-item" key={item.project_id}>
          <header className="admin-project-overview">
            <div><strong>{item.project_name}</strong><small>{item.username ?? t('已删除账号')}</small></div>
            <div>{t(kinds[item.kind])}{item.plan && ' · ' + t(productNames[item.plan])}
              {item.frozen && <small>{t('已冻结')}</small>}</div>
            {item.kind === 'paid' ? <div>
              <small>{t('授予额度')} · {t(usd(item.granted_micro_usd))}</small>
              <strong>{t('可用额度')} · {t(usd(item.balance_micro_usd))}</strong>
            </div> : <span className="billing-chip">{t('免付费')}</span>}
            <button type="button" className="button-accent" aria-expanded={selectedProject === item}
              aria-label={t('管理项目 {name}', { name: item.project_name })}
              onClick={() => { setProject(project === item.project_id ? '' : item.project_id); setMessage('') }}>
              {t(project === item.project_id ? '收起' : '管理项目')}
            </button>
          </header>
          {selectedProject === item && <ProjectAccount project={item} onForbidden={onForbidden} active={active && !projects.loading} reload={projects.resetAndReload} saved={notice => {
            setMessage(notice)
            projects.resetAndReload()
          }} />}
        </article>)}
      </div>
      <BillingPager label="项目分页" data={projects.data} loading={projects.loading} change={page => { setProject(''); setProjectPage(page) }} />
    </>}
    {user && !project && <div key={'history-' + user}>
      <h3>{t('用户付款记录')}</h3>
      <OrderList {...shared} filters={{ user_id: user }} readOnly />
      <AdminUsage {...shared} userId={user} onChange={projects.reload} />
      <AccountAudit {...shared} userId={user} />
    </div>}
  </>
}

function useStatusChange(current: boolean, onForbidden: () => void) {
  const [expected] = useState(current)
  const [stale, setStale] = useState(false)
  const [reason, setReason] = useState('')
  const action = useBillingAction(onForbidden)
  // Once a different state has been observed, require an explicit reload even if it changes back.
  if (!stale && (typeof current !== 'boolean' || current !== expected)) setStale(true)
  function onError(cause: unknown) {
    if (cause instanceof IntakeError && cause.status === 409 && cause.code === 'billing_state_changed') setStale(true)
  }
  return { ...action, expected, stale, reason, setReason, onError }
}

function StatusChanged({ reload, busy }: { reload: () => void; busy: boolean }) {
  const { t } = useI18n()
  return <div className="error-panel billing-row" role="alert">
    <span>{t(apiError({ code: 'billing_state_changed' }, '操作结果待确认，请刷新核对后再试。'))}</span>
    <button type="button" disabled={busy} onClick={reload}>{t('放弃修改并重新加载')}</button>
  </div>
}

function BuyerSettings({ onForbidden, buyer, refreshing, saved, reload }: Pick<AdminProps, 'onForbidden'> & {
  buyer: Buyer; refreshing: boolean; saved: () => void; reload: () => void
}) {
  const { t } = useI18n()
  const { expected, reason, setReason, stale, run, busy, error, setError, onError } = useStatusChange(buyer.exempt, onForbidden)
  return <form className="admin-billing-form" inert={refreshing} onSubmit={event => {
    event.preventDefault()
    if (!refreshing && !stale && reason.trim()) void run(adminBase + '/users/' + encodeURIComponent(buyer.user_id),
      { exempt: !expected, expected_exempt: expected, reason: reason.trim() }, saved, { method: 'PUT', onError })
  }}>
    <strong>{buyer.username}</strong>
    <label>{t('免付费变更原因')}<input disabled={busy} readOnly={stale} required value={reason} maxLength={500} onChange={event => setReason(event.target.value)} /></label>
    <button type="submit" disabled={busy || stale || !reason.trim()}>{t(expected ? '取消免付费' : '启用免付费')}</button>
    <p className="muted admin-exemption-note">{t('资格变更仅影响之后新建的项目，既有项目和订单保持原状。')}</p>
    {stale ? <StatusChanged reload={reload} busy={busy} /> : error && <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}
  </form>
}

function ProjectAccount({ active, onForbidden, project, saved, reload }: Pick<AdminProps, 'active' | 'onForbidden'> & {
  project: AdminProject; saved: (notice: string) => void; reload: () => void
}) {
  const { t, locale } = useI18n()
  const path = adminBase + '/projects/' + encodeURIComponent(project.project_id)
  const [page, setPage] = useState(1)
  const ledger = useOperationsList<Page<LedgerEntry>>(path + '/ledger?page=' + page + '&page_size=10', onForbidden, active, undefined, path)
  const [pending, setPending] = useResearchDraft<{ key: string; digest: string } | null>(
    project.project_id, 'billing-adjustment', () => null)
  const [amount, setAmount] = useState('')
  const { expected, reason, setReason, stale, run, busy, error, setError, onError } = useStatusChange(project.frozen, onForbidden)
  const delta = minorUnits(amount, 6, true)
  const adjustAllowed = !!delta && delta >= -project.balance_micro_usd
  // An interrupted adjustment may already have committed. Keep only a digest and its request key on reload.
  async function adjustmentKey(signal: AbortSignal) {
    const bytes = new TextEncoder().encode(JSON.stringify([project.project_id, delta, reason.trim()]))
    const fingerprint = await crypto.subtle.digest('SHA-256', bytes)
    const digest = Array.from(new Uint8Array(fingerprint), byte => byte.toString(16).padStart(2, '0')).join('')
    const key = pending?.digest === digest ? pending.key : crypto.randomUUID()
    if (!signal.aborted) setPending({ key, digest })
    return key
  }
  function act(action: 'adjust' | 'freeze' | 'unfreeze') {
    if (stale || !reason.trim() || action === 'adjust' && !adjustAllowed) return
    const change = action === 'adjust' ? { delta_micro_usd: delta } : { expected_frozen: expected }
    void run(path + '/' + action, { reason: reason.trim(), ...change }, () => {
      if (action === 'adjust') { setPending(null); setAmount(''); ledger.reload() }
      setReason('')
      saved('项目操作已保存。')
    }, action === 'adjust' ? { key: adjustmentKey } : { onError })
  }
  return <div className="admin-billing-inset">
    <div className="admin-billing-form">
      <label>{t('项目操作原因')}<input value={reason} disabled={busy} readOnly={stale} maxLength={500} onChange={event => setReason(event.target.value)} /></label>
      {project.kind === 'paid' && <>
        <label>{t('调整额度（美元）')}<input value={amount} disabled={busy} readOnly={stale} inputMode="decimal" onChange={event => setAmount(event.target.value)} /></label>
        <button type="button" disabled={busy || stale || !reason.trim() || !adjustAllowed} onClick={() => act('adjust')}>{t('调整项目额度')}</button>
      </>}
      <button type="button" disabled={busy || stale || !reason.trim()} className={expected ? 'button-accent' : 'button-destructive'}
        onClick={() => act(expected ? 'unfreeze' : 'freeze')}>{t(expected ? '解冻项目' : '冻结项目')}</button>
      {project.kind === 'paid' && <p className="muted">{t('正数增加额度，负数减少额度，最多六位小数。调减不能超过当前余额。')}</p>}
      {stale ? <StatusChanged reload={reload} busy={busy} /> : error && <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}
    </div>
    <h3>{t('开通、追加与调整记录')}</h3>
    {!ledger.data ? <ReadResult error={ledger.error} retry={ledger.reload} /> : <div className="admin-billing-audit">
      {!ledger.data.items.length && <p className="muted">{t('暂无操作记录。')}</p>}
      {ledger.data.items.map((item, index) => <div key={index} className="billing-row">
        <time>{new Date(item.created_at).toLocaleString(locale)}</time>
        <strong>{t(usd(item.delta_micro_usd))}</strong>
        <span>{item.reason}</span>
        {item.order_id && <span>{t('关联订单')} · {item.order_id}</span>}
        <span>{item.actor_email ?? t(item.actor_id ? '已删除账号' : '系统')}</span>
      </div>)}
      <BillingPager label="项目额度记录分页" data={ledger.data} loading={ledger.loading} change={setPage} />
    </div>}
    <AdminUsage active={active} onForbidden={onForbidden} projectId={project.project_id} onChange={() => saved('已保存费用核对记录。')} />
    <AccountAudit active={active} onForbidden={onForbidden} projectId={project.project_id} />
  </div>
}
