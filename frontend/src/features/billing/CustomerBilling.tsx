import { useLayoutEffect, useRef, useState } from 'react'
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
    {route.kind === 'orders' ? <OrderHistory navigate={navigate} onHome={onHome} />
      : route.kind === 'order' ? <Payment id={route.id} followGrant={route.followGrant} onGranted={onGranted} navigate={navigate} />
        : <Checkout id={route.id} topup={route.kind === 'topup'} onEdit={onEdit} onProject={onProject}
          onOrder={id => navigate({ kind: 'order', id, followGrant: true }, true)} />}
  </div>
}

function OrderHistory({ navigate, onHome }: { navigate: Navigate; onHome: () => void }) {
  const { t, locale } = useI18n()
  const [draftPage, setDraftPage] = useState(1)
  const [orderPage, setOrderPage] = useState(1)
  const drafts = useBillingRead<Page<DraftSummary>>('/drafts?page=' + draftPage + '&page_size=10')
  const orders = useBillingRead<Page<Order>>('/orders?page=' + orderPage + '&page_size=10')
  const catalog = useBillingRead<{ pending_count: number; limit: number }>('/catalog')
  function refresh() { drafts.refresh(); orders.refresh(); catalog.refresh() }
  return <>
    <header className="billing-heading">
      <div><h1>{t('我的订单')}</h1>
        {catalog.data && <p className="muted">{t('待核销名额已使用 {count}/{limit}。', {
          count: catalog.data.pending_count, limit: catalog.data.limit,
        })}</p>}</div>
      <div className="billing-row">
        <button type="button" onClick={refresh} disabled={orders.loading || drafts.loading}>{t('刷新')}</button>
        <button type="button" className="button-accent" onClick={onHome}>{t('返回我的项目')}</button>
      </div>
    </header>
    <div className="billing-stack">
      {!drafts.data || drafts.error ? <ReadResult error={drafts.error} retry={drafts.refresh} />
        : drafts.data.total > 0 && <section className="billing-card">
          <h2>{t('待购买的草稿')}</h2>
          {drafts.data.items.map(draft => <article key={draft.id} className="billing-record">
            <div><h3>{draft.project_name}</h3>
              <p className="muted">{t(customerProjectTypeNames[draft.project_type])} · {new Date(draft.created_at).toLocaleString(locale)}</p></div>
            <button type="button" className="button-accent" onClick={() => navigate({ kind: 'draft', id: draft.id })}>{t('继续购买')}</button>
          </article>)}
          <BillingPager label="草稿分页" data={drafts.data} change={setDraftPage} />
        </section>}
      <section className="billing-card">
        <h2>{t('订单与付款记录')}</h2>
        {!orders.data || orders.error ? <ReadResult error={orders.error} retry={orders.refresh} />
          : <>
            {!orders.data.total && <p className="muted billing-empty">{t('还没有订单。')}</p>}
            {orders.data.items.map(order => <article className="billing-record" key={order.id}>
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
            <BillingPager label="订单分页" data={orders.data} change={setOrderPage} />
          </>}
      </section>
    </div>
  </>
}
