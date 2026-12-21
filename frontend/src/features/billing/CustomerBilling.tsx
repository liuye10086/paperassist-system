import { useLayoutEffect, useRef, useState } from 'react'
import DelayedStatus from '../../shared/components/DelayedStatus'
import { useListResult } from '../../shared/hooks/useListResult'
import { useI18n } from '../../shared/i18n'
import { customerProjectTypeNames } from '../projects/projectTypes'
import { useBillingRead } from './api'
import Checkout from './Checkout'
import Payment from './Payment'
import { BillingPager, ReadResult } from './OrderDetails'
import { channelNames, money, orderStatus, productNames, type BillingDraft, type DraftSummary, type Order, type Page } from './contracts'
import type { BillingRoute } from './route'
import './billing.css'

type Navigate = (route: BillingRoute, replace?: boolean) => void

export default function CustomerBilling({ route, navigate, onEdit, onHome, onGranted, onProject }: {
  route: BillingRoute
  navigate: Navigate
  onEdit: (draft: BillingDraft) => void
  onHome: () => void
  onGranted: (order: Order) => void
  onProject: (id: string) => void
}) {
  const { t } = useI18n()
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    panel.current?.focus({ preventScroll: true })
    if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: 'instant' })
  }, [route])
  return <div className="billing-page" tabIndex={-1} ref={panel}>
    {route.kind !== 'orders' && <button type="button" className="button-quiet billing-back"
      onClick={() => navigate({ kind: 'orders' })}><span aria-hidden="true">←</span>{t('返回我的订单')}</button>}
    <OrderHistory active={route.kind === 'orders'} navigate={navigate} onHome={onHome} />
    {route.kind === 'order' && <Payment key={route.id} id={route.id} followGrant={route.followGrant} onGranted={onGranted} onProject={onProject} navigate={navigate} />}
    {(route.kind === 'draft' || route.kind === 'topup') &&
      <Checkout key={route.kind + route.id} id={route.id} topup={route.kind === 'topup'} onEdit={onEdit} onProject={onProject}
        onOrder={id => navigate({ kind: 'order', id, followGrant: true }, true)} />}
  </div>
}

function useHistoryPage<T>(path: string, active: boolean) {
  const [page, setPage] = useState(1)
  const read = useBillingRead<Page<T>>(path + '?page=' + page + '&page_size=10', active)
  const last = read.data && Math.max(1, Math.ceil(read.data.total / read.data.page_size))
  const correcting = active && last !== null && page > last
  if (correcting) setPage(last)
  const data = useListResult({ ...read, data: correcting ? null : read.data }, active, path)
  return { ...read, data, setPage, loading: correcting || read.loading || (!read.data && !read.error) }
}

function OrderHistory({ active, navigate, onHome }: { active: boolean; navigate: Navigate; onHome: () => void }) {
  const { t, locale } = useI18n()
  const drafts = useHistoryPage<DraftSummary>('/drafts', active)
  const orders = useHistoryPage<Order>('/orders', active)
  if (!active) return null
  function refresh() { drafts.refresh(); orders.refresh() }
  return <>
    <header className="billing-heading">
      <h1>{t('我的订单')}</h1>
      <div className="billing-row">
        <button type="button" className="button-accent" onClick={onHome}>{t('返回我的项目')}</button>
        <button type="button" onClick={refresh} disabled={orders.loading || drafts.loading}>{t('刷新')}</button>
      </div>
    </header>
    <div className="billing-stack">
      {!drafts.data ? drafts.error && <ReadResult error={drafts.error} retry={drafts.refresh} />
        : drafts.data.total > 0 && <section className="billing-card" aria-busy={drafts.loading}>
          <h2>{t('待购买的草稿')}</h2>
          {drafts.data.items.map(draft => <article key={draft.id} className="billing-record" inert={drafts.loading}>
            <div><h3>{draft.project_name}</h3>
              <p className="muted">{t(customerProjectTypeNames[draft.project_type])} · {new Date(draft.created_at).toLocaleString(locale)}</p></div>
            <button type="button" className="button-accent" onClick={() => navigate({ kind: 'draft', id: draft.id })}>{t('继续购买')}</button>
          </article>)}
          <BillingPager label="草稿分页" data={drafts.data} loading={drafts.loading} change={drafts.setPage} />
        </section>}
      <section className="billing-card" aria-busy={orders.loading}>
        <h2>{t('订单与付款记录')}</h2>
        {((!drafts.data && drafts.loading) || (!orders.data && orders.loading)) && <DelayedStatus>{t('正在读取……')}</DelayedStatus>}
        {!orders.data ? orders.error && <ReadResult error={orders.error} retry={orders.refresh} />
          : <>
            {!orders.data.total && <p className="muted billing-empty">{t('还没有订单。')}</p>}
            {orders.data.items.map(order => <article className="billing-record" key={order.id} inert={orders.loading}>
              <div className="billing-record-info">
                <h3>{order.project_name}</h3>
                <p>{t(productNames[order.product])} · {t(channelNames[order.channel])} · {order.number}</p>
                <p className="muted">{new Date(order.created_at).toLocaleString(locale)}
                  {order.placeholder ? ' · ' + t('占位订单') : order.test && ' · ' + t('测试订单')}</p>
              </div>
              <div className="billing-record-price">
                <strong translate="no">{money(order.amount_minor, order.currency)}</strong>
                <span className="billing-chip">{t(orderStatus(order))}</span>
                {order.project_frozen && <span className="billing-warning">{t('项目已冻结')}</span>}
              </div>
              <button type="button" aria-label={t('查看订单 {number}', { number: order.number })}
                onClick={() => navigate({ kind: 'order', id: order.id })}>{t('查看订单')}</button>
            </article>)}
            <BillingPager label="订单分页" data={orders.data} loading={orders.loading} change={orders.setPage} />
          </>}
      </section>
    </div>
  </>
}
