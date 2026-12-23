import AdminDateInput from '../operations/AdminDateInput'
import ActionToast from '../../shared/components/ActionToast'
import { useId, useState } from 'react'
import { useI18n } from '../../shared/i18n'
import CopyReference from '../operations/CopyReference'
import { useOperationsList, useOperationsRead, usd } from '../operations/operationsApi'
import { customerProjectTypeNames } from '../projects/projectTypes'
import { WorkspaceIcon } from '../projects/WorkspaceShell'
import { IntakeError } from '../research-intake/api'
import { adminBase, useBillingAction, useBillingSearch } from './api'
import { channelNames, grantName, modeNames, money, paymentName, paymentNames, productNames, verificationPending, type Page } from './contracts'
import { adminPath, minorUnits, type AdminOrder, type AdminProps, type Audit } from './adminContracts'
import { BillingPager, ReadResult } from './OrderDetails'
import { AdminSearchFields, MoreFiltersButton } from '../operations/AdminFilterControls'

const paymentFilters = {
  ...paymentNames, unpaid: '待付款、确认或查单', verified: '已到账或已核销', rejected: '未付款或核销未通过',
}
const actions = { verify: '核实到账', reject: '确认未付款并冻结项目', unmatched: '暂未匹配', query: '主动查单',
  retry: '补发缺失权益', reference: '补记交易号', restore: '纠正误判并恢复待核销' } as const
function isPlaceholder(order: AdminOrder) {
  return order.placeholder || order.environment === 'placeholder'
}
const placeholderActions: Record<string, string> = {
  verify: '核销占位订单', verified: '占位订单已核销', reference: '保存占位核销编号',
  declare: '客户确认占位订单', reject: '驳回占位订单', unmatched: '暂缓核销', created: '创建占位订单',
}
function actionName(action: keyof typeof actions, order: AdminOrder) {
  if (isPlaceholder(order) && Object.hasOwn(placeholderActions, action)) {
    return action === 'reject' && order.project_id ? '驳回占位订单并冻结项目' : placeholderActions[action]
  }
  if (action === 'reject' && !order.project_id) return '确认未付款'
  if (action === 'restore' && !order.granted_at) return '纠正误判并转人工核查'
  return actions[action]
}
const auditNames: Record<string, string> = {
  ...actions, reject: '确认未付款', restore: '纠正未付款判定',
  declare: '客户申报付款', created: '创建订单', cancel: '取消订单', verified: '已核实到账',
  granted: '发放额度', grant_failed: '开通失败', review: '转交人工核查', channel_error: '支付渠道异常',
  channel_cancelled: '渠道已取消支付', channel_expired: '渠道支付已过期', channel_failed: '渠道支付失败',
  channel_processing: '支付渠道已受理，等待到账',
  additional_receipt: '同一草稿另有一笔独立收款。已将该订单锁定的额度追加到原项目，原套餐不变。',
  adjust: '调整项目额度', freeze: '冻结项目', unfreeze: '解冻项目', exempt: '启用免付费', revoke: '取消免付费',
  settings: '保存收款设置', prices: '保存新版单价', reconcile: '核对费用',
}

const systemReasons: Record<string, string> = {
  payment_transaction_conflict: '同一渠道交易号关联了两笔订单，请勿重复付款。请先在支付平台核实交易归属，再对原订单主动查单。',
  payment_environment_mismatch: '支付环境不一致，请核对测试和正式收款配置。',
  payment_not_configured: '支付渠道尚未配置完整。',
  invalid_payment_link: '收款链接无效，请核对渠道配置。',
  invalid_payment_order: '支付订单信息无效，请核对原订单。',
  payment_order_mismatch: '渠道记录与原订单不符，请核对订单号、金额和币种。',
  payment_gateway_unavailable: '暂时无法连接支付渠道，请稍后查单。',
  payment_gateway_rejected: '支付渠道拒绝了请求，请在渠道后台核查。',
  invalid_payment_response: '无法确认支付渠道返回的结果，请核查原交易。',
  payment_merchant_mismatch: '收款商户与配置不符，请核查商户信息。',
  invalid_payment_signature: '支付渠道签名验证失败，请核查渠道配置。',
  payment_checkout_unavailable: '暂时无法获取收款链接或二维码，请稍后查单。',
  cancelled: '支付渠道已取消此次支付。',
  expired: '支付渠道的付款期限已过。',
  failed: '支付渠道报告此次支付失败。',
  draft_paid: '同一草稿已有付款，关闭其他未付订单。',
  draft_review: '同一草稿的另一笔付款待核查，已关闭此未付订单。',
  placeholder_closed: '占位收款已关闭，请重新选择支付方式。',
  billing_not_found: '找不到关联的订单、草稿或项目。',
  billing_order_conflict: '订单状态已变化，请刷新核对原订单。',
  billing_unavailable: '当前收款方式不可用，请检查渠道设置。',
  storage_unavailable: '暂时无法访问存储服务，请稍后重试。',
}
const systemActions = new Set(['channel_error', 'channel_failed', 'channel_cancelled', 'channel_expired', 'grant_failed', 'cancel'])
function transactionConflict(order: AdminOrder) {
  return order.mode === 'automatic' && order.payment_status === 'processing' && order.reason === 'payment_transaction_conflict'
}

function OrderReason({ value, system }: { value: string; system: boolean }) {
  const { t } = useI18n()
  // An operator's note may happen to match a system code. Never translate free text.
  return system && Object.hasOwn(systemReasons, value) ? t(systemReasons[value]) : value
}

export function AuditList({ items }: { items: Audit[] }) {
  const { t, locale } = useI18n()
  return <div className="admin-billing-audit">
    {!items.length && <p className="muted">{t('暂无操作记录。')}</p>}
    {items.map((item, index) => <div className="billing-row" key={index}>
      <time>{new Date(item.created_at).toLocaleString(locale)}</time>
      <strong>{item.placeholder && Object.hasOwn(placeholderActions, item.action) ? t(placeholderActions[item.action])
        : Object.hasOwn(auditNames, item.action) ? t(auditNames[item.action]) : t('其他操作')}</strong>
      <span>{t('操作者')} · {item.actor_email ?? t(item.actor_id ? '已删除账号' : '系统')}</span>
      {item.user_id && <span>{t('客户')} · {item.user_email ?? t('已删除账号')}</span>}
      {item.project_name && <span>{t('项目')} · {item.project_name}</span>}
      {item.order_id && <span>{t('关联订单')} · {item.order_id}</span>}
      {item.transaction_id && <span className="admin-audit-transaction" key={item.transaction_id}>
        <CopyReference label={item.placeholder ? '占位核销编号' : '渠道交易号'} value={item.transaction_id} />
        <code translate="no">{item.transaction_id}</code>
      </span>}
      {item.reason && <span><OrderReason value={item.reason} system={systemActions.has(item.action)} /></span>}
    </div>)}
  </div>
}

export function AccountAudit({ active, onForbidden, userId, projectId }: Pick<AdminProps, 'active' | 'onForbidden'> & {
  userId?: string; projectId?: string
}) {
  const { t } = useI18n()
  const [page, setPage] = useState(1)
  const read = useOperationsList<Page<Audit>>(adminPath('audit', { user_id: userId, project_id: projectId }, page),
    onForbidden, active, undefined, JSON.stringify([userId, projectId]))
  return <section aria-busy={read.loading}>
    <h3>{t('操作记录')}</h3>
    {read.data ? <>
      <AuditList items={read.data.items} />
      <BillingPager label="操作记录分页" data={read.data} loading={read.loading} change={setPage} />
    </> : <ReadResult error={read.error} retry={read.reload} />}
  </section>
}

function OrderFilters({ filters, apply, loading, reload }: {
  filters: Record<string, string>
  apply: (value: Record<string, string>) => void
  loading: boolean
  reload: () => void
}) {
  const { t } = useI18n()
  const moreId = useId()
  const [expanded, setExpanded] = useState(false)
  const extraCount = [filters.amount_minor, filters.start, filters.end].filter(Boolean).length
  const [error, setError] = useState('')
  return <form className="admin-selects" aria-label={t('筛选订单')}
    onReset={() => { setError(''); apply({}) }}
    onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      const amount = String(data.get('amount') || '').trim()
      const minor = minorUnits(amount, 2)
      if (amount && minor === null) { setExpanded(true); setError('请输入有效金额，最多保留两位小数。'); return }
      const next = Object.fromEntries(['q', 'start', 'end', 'payment_status', 'channel'].map(key => [key, String(data.get(key) ?? '').trim()]))
      if (next.start && next.end && next.end < next.start) { setExpanded(true); setError('结束日期不能早于起始日期。'); return }
      if (minor !== null) next.amount_minor = String(minor)
      setError('')
      apply(next)
    }}>
    <div className="admin-account-toolbar admin-billing-toolbar">
      <div className="admin-filter-options admin-order-filters">
        <label>{t('支付渠道')}<select name="channel"><option value="">{t('全部')}</option>
          {Object.entries(channelNames).map(([code, label]) => <option key={code} value={code}>{t(label)}</option>)}</select></label>
        <label>{t('收款状态')}<select name="payment_status"><option value="">{t('全部')}</option>
          {Object.entries(paymentFilters).map(([code, label]) => <option key={code} value={code}>{t(label)}</option>)}</select></label>
      </div>
      <div className="billing-row admin-order-filter-actions">
        <MoreFiltersButton expanded={expanded} controls={moreId} count={extraCount} toggle={() => setExpanded(open => !open)} />
        {(expanded || Object.values(filters).some(Boolean)) && <button type="reset" className="button-quiet">{t('清除筛选')}</button>}
      </div>
      <AdminSearchFields label="核对编号或用户" name="q" maxLength={150} placeholder="也可输入完整交易号"
        loading={loading} reload={reload} />
    </div>
    <div className="admin-filter-options admin-advanced-filters" hidden={!expanded} id={moreId}>
      <label>{t('金额')}<input inputMode="decimal" name="amount" /></label>
      <label>{t('起始日期（UTC）')}<AdminDateInput name="start" type="date" /></label>
      <label>{t('结束日期（UTC）')}<AdminDateInput name="end" type="date" /></label>
    </div>
    {error && <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}
  </form>
}

type OrderListProps = Pick<AdminProps, 'active' | 'onForbidden'> & (
  { readOnly: true; filters: { user_id: string } } | { readOnly?: false; filters?: never }
)

// Dismissing the notification must not unlock a stale receipt.
function RefreshError({ error, active }: { error: string; active: boolean }) {
  const { t } = useI18n()
  const [dismissed, setDismissed] = useState(false)
  return dismissed ? null : <ActionToast tone="error" active={active} onDismiss={() => setDismissed(true)}>{t(error)}</ActionToast>
}

export default function OrderList({ active, onForbidden, filters: fixedFilters, readOnly }: OrderListProps) {
  const { t, locale } = useI18n()
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState('')
  const [notice, setNotice] = useState<{ number: string; action: string } | null>(null)
  const read = useBillingSearch<AdminOrder>('orders', fixedFilters ?? filters, page, onForbidden, active)
  const locked = read.loading || !!read.error
  function apply(next: Record<string, string>) {
    setFilters(next)
    setPage(1)
    setSelected('')
    setNotice(null)
    read.reload()
  }
  return <div className="admin-order-list" data-read-only={readOnly || undefined}>
    {readOnly ? <div className="billing-row admin-billing-actions">
      <button type="button" disabled={read.loading} onClick={read.reload}>{t('刷新订单')}</button>
    </div> : <>
      <h2 className="visually-hidden">{t('订单与核销')}</h2>
      <OrderFilters filters={filters} apply={apply} loading={read.loading} reload={read.reload} />
    </>}
    {notice && <ActionToast onDismiss={() => setNotice(null)}>
      {t('订单 {number} 已更新，操作为“{action}”。', { number: notice.number, action: t(notice.action) })}
    </ActionToast>}
    {!read.data ? <ReadResult error={read.error} retry={read.reload} /> : <>
      {read.error && <RefreshError key={read.error} error={read.error} active={active} />}
      <div className="admin-billing-list" aria-busy={read.loading} inert={locked}>
        <div className="admin-order-summary admin-billing-columns" aria-hidden="true">
          <span>{t('订单信息')}</span><span>{t('项目与套餐')}</span><span>{t('金额与渠道')}</span><span>{t('收款与开通')}</span>
          {!readOnly && <span>{t('操作')}</span>}
        </div>
        {read.data.items.length === 0 && <p className="admin-billing-empty"><WorkspaceIcon name="receipt" />{t('没有匹配的订单。')}</p>}
        {read.data.items.map(order => <article className="admin-billing-item" key={order.id}>
          <header className="admin-order-summary">
            <div className="admin-order-identity"><strong translate="no">{order.number}</strong>
              <small>{order.archived ? t('已删除账号') : order.username ?? '—'}</small>
              <small>{new Date(order.created_at).toLocaleString(locale)}</small></div>
            <div className="admin-order-project"><strong>{order.project_name}</strong>
              <small>{t(customerProjectTypeNames[order.project_type])} · {t(productNames[order.product])}</small>
              {!order.project_id && !order.archived && <small>{t('待建项')}</small>}</div>
            <div><strong>{money(order.amount_minor, order.currency)} {order.currency}</strong>
              <small>{t(channelNames[order.channel])} · {t(modeNames[order.mode])}</small>
              <small className={isPlaceholder(order) ? 'billing-chip' : undefined}>{t(isPlaceholder(order)
                ? '占位订单' : order.environment === 'test' ? '测试订单' : '正式订单')}</small></div>
            <div><strong>{t(paymentName(order))}</strong>
              {order.archived ? <small className="billing-chip">{t('只读归档')}</small>
                : transactionConflict(order) && <small className="billing-warning">{t('交易号冲突，须人工核查')}</small>}
              <small>{t(grantName(order))}</small>
              {order.project_frozen && grantName(order) !== '已冻结' && <small className="billing-warning">{t('项目已冻结')}</small>}
              {order.transaction_id && <small>{order.transaction_id}</small>}</div>
            {!readOnly && <button type="button" className="button-accent" aria-expanded={!read.resetting && selected === order.id}
              aria-label={t(order.archived ? '查看归档订单 {number}' : '核对订单 {number}', { number: order.number })} onClick={() => {
                setSelected(selected === order.id ? '' : order.id)
                setNotice(null)
              }}>{t(selected === order.id ? '收起' : order.archived ? '查看归档' : '核对订单')}</button>}
          </header>
          {!read.resetting && selected === order.id && <CheckOrder order={order} active={active && !locked} onForbidden={onForbidden} reload={read.resetAndReload}
            saved={action => { setNotice({ number: order.number, action: actionName(action, order) }); read.resetAndReload() }} />}
        </article>)}
      </div>
      <BillingPager label="订单分页" data={read.data} loading={read.loading} change={value => { setSelected(''); setPage(value) }} />
    </>}
  </div>
}

type ReviewProps = Pick<AdminProps, 'onForbidden'> & {
  order: AdminOrder; saved: (action: keyof typeof actions) => void; reload: () => void
}

function CheckOrder({ active, ...props }: ReviewProps & Pick<AdminProps, 'active'>) {
  const { order, onForbidden } = props
  const { t, locale } = useI18n()
  const path = adminBase + '/orders/' + encodeURIComponent(order.id)
  const history = useOperationsRead<{ items: Audit[] }>(path + '/audit', onForbidden, active)
  return <div className="admin-billing-inset">
    {isPlaceholder(order) && <p className="billing-warning">{t('占位订单不收款，不计入收入。')}</p>}
    <dl className="operations-facts">
      <div><dt>{t('授予额度')}</dt><dd>{t(usd(order.grant_micro_usd))}</dd></div>
      <div><dt>{t('开通时间')}</dt><dd>{order.granted_at ? new Date(order.granted_at).toLocaleString(locale) : '—'}</dd></div>
      <div><dt>{t(isPlaceholder(order) ? '核销时间' : '核实时间')}</dt><dd>{order.verified_at ? new Date(order.verified_at).toLocaleString(locale) : '—'}</dd></div>
    </dl>
    {order.archived ? <p className="muted">{t('账号已删除，订单及操作记录仅供查阅。')}</p>
      : <ReviewActions {...props} active={active} path={path} />}
    <h4>{t('操作记录')}</h4>
    {history.data ? <AuditList items={history.data.items} /> : <ReadResult error={history.error} retry={history.reload} />}
  </div>
}

function ReviewActions({ order, path, onForbidden, saved, reload, active }: ReviewProps & { path: string; active: boolean }) {
  const { t } = useI18n()
  // A background read must never authorize edits that were typed against a different receipt.
  const [expected] = useState(() => ({
    expected_transaction_id: order.transaction_id ?? null,
    expected_payment_status: order.payment_status,
  }))
  const [conflict, setConflict] = useState(false)
  const [transaction, setTransaction] = useState(order.transaction_id ?? '')
  const [reason, setReason] = useState('')
  const { run, busy, error, setError } = useBillingAction(onForbidden)
  const manual = order.mode === 'manual'
  const placeholder = isPlaceholder(order)
  const stale = manual && (conflict || expected.expected_payment_status !== order.payment_status
    || expected.expected_transaction_id !== (order.transaction_id ?? null))
  const declared = ['pending', 'review'].includes(order.payment_status)
  const canVerify = declared || order.payment_status === 'rejected' || !placeholder && ['unpaid', 'cancelled'].includes(order.payment_status)
  const canRetry = ['pending', 'verified'].includes(order.payment_status) && ['failed', 'waiting'].includes(order.grant_status)
  function submit(action: keyof typeof actions) {
    if (!active || stale) return
    const checkReceipt = action !== 'retry' && action !== 'query'
    const attach = ['verify', 'reference'].includes(action)
    const body = { ...(checkReceipt && expected), ...(reason.trim() && { reason: reason.trim() }),
      ...(attach && { transaction_id: transaction.trim() }) }
    void run<AdminOrder>(path + '/' + action, body, value => {
      if (value.id !== order.id) throw new Error()
      saved(action)
    }, { onError: cause => {
      if (checkReceipt && cause instanceof IntakeError && cause.status === 409 && cause.code === 'billing_order_conflict') {
        setConflict(true)
      }
      if (placeholder && cause instanceof IntakeError) {
        if (cause.code === 'billing_transaction_claimed') setError('该占位核销编号已被使用，请更换编号。')
        if (cause.code === 'billing_restore_limit') setError('已有两笔待核销订单，请先核销一笔或直接核销此占位订单。')
        if (cause.code === 'billing_reference_required') setError('请填写占位核销编号。')
      }
    } })
  }
  function button(action: keyof typeof actions, disabled = false, style = '') {
    return <button type="button" className={style} disabled={!active || busy || stale || disabled} onClick={() => submit(action)}>{t(actionName(action, order))}</button>
  }
  return <>
    {order.reason && <p className="billing-warning"><OrderReason value={order.reason} system={!manual || order.grant_status === 'failed'} /></p>}
    {manual && placeholder && canVerify && <p className="muted">{t('核销时请填写唯一的占位核销编号。')}</p>}
    {manual && canVerify && <div className="admin-billing-form">
      <label>{t(placeholder ? '占位核销编号' : '渠道交易号')}<input value={transaction} autoComplete="off" disabled={busy} readOnly={stale}
        maxLength={128} onChange={event => setTransaction(event.target.value)} /></label>
      {(declared || order.payment_status === 'rejected') && <label>{t('操作原因')}<input value={reason} disabled={busy} readOnly={stale} maxLength={500} onChange={event => setReason(event.target.value)} /></label>}
    </div>}
    {manual && declared && !placeholder && <p className="muted">{t(order.project_id
      ? '请对照收款记录核实交易号、金额和币种。暂未匹配时保留待核销状态。确认未付款会冻结关联项目，请填写原因。'
      : '请核实交易号、金额和币种。此订单尚未开通项目。确认未付款时请填写原因，客户可从草稿继续。')}</p>}
    {order.payment_status === 'processing' && !transactionConflict(order) && <p className="muted">{t('支付渠道已受理，等待到账')}</p>}
    {verificationPending(order) && <p className="billing-warning">{t('暂时无法核实支付结果，请查询原订单。请勿重复付款。')}</p>}
    <div className="admin-payment-actions">
      {manual && canVerify && <>
        {button('verify', !transaction.trim(), 'button-primary')}
        {button('reference', !transaction.trim() || transaction.trim() === order.transaction_id)}
        {declared && button('unmatched')}
        {declared && button('reject', !reason.trim(), 'button-destructive')}
      </>}
      {manual && order.payment_status === 'rejected' && button('restore', !reason.trim(), 'button-primary')}
      {!manual && button('query')}
      {canRetry && button('retry')}
    </div>
    {stale ? <div className="error-panel billing-row" role="alert">
      <span>{t(placeholder ? '占位核销编号或状态已更新，请重新加载订单后再核对。' : '交易号或收款状态已更新，请重新加载订单后再核对。')}</span>
      <button type="button" disabled={busy} onClick={reload}>{t('重新加载订单')}</button>
    </div> : error && <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}
  </>
}
