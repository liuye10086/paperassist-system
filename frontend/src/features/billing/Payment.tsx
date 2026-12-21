import ActionToast from '../../shared/components/ActionToast'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { safeError, useI18n } from '../../shared/i18n'
import { intakeRequest, jsonRequest } from '../research-intake/api'
import useResearchDraft from '../research-results/useResearchDraft'
import CopyReference from '../operations/CopyReference'
import { billingBase, useBillingAction } from './api'
import { customerPaymentName, grantName, orderFrozen, orderStatus, verificationPending, type Order } from './contracts'
import { OrderSummary, ReadResult } from './OrderDetails'
import type { BillingRoute } from './route'

type Action = 'declare' | 'query' | 'retry' | 'cancel' | 'reference'
type Props = { id: string; followGrant?: boolean; navigate: (route: BillingRoute, replace?: boolean) => void; onGranted: (value: Order) => void; onProject: (id: string) => void }

function canEnter(order: Order) {
  return !orderFrozen(order) && order.grant_status === 'granted' && !!order.project_id && ['verified', 'pending'].includes(order.payment_status)
}

function awaitingProvider(order: Order) {
  return order.mode === 'automatic' && ['unpaid', 'processing'].includes(order.payment_status)
}

function shouldPoll(order: Order) {
  return order.payment_status === 'unpaid' || order.payment_status === 'processing'
    || order.grant_status === 'waiting' && ['verified', 'pending'].includes(order.payment_status)
}

function payable(order: Order) {
  return order.payment_status === 'unpaid' && order.can_pay && !verificationPending(order) && !orderFrozen(order)
}

function sameCheckout(before: Order, now: Order) {
  return payable(before) && before.id === now.id && before.number === now.number
    && !!before.placeholder === !!now.placeholder
    && before.product === now.product && before.mode === now.mode && before.channel === now.channel
    && before.amount_minor === now.amount_minor && before.currency === now.currency && before.test === now.test
    && before.draft_id === now.draft_id && before.project_id === now.project_id
}

function paymentLink(order: Order) {
  if (!order.payment_url) return
  try {
    const url = new URL(order.payment_url)
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return
    if (order.channel === 'stripe' ? ['buy.stripe.com', 'checkout.stripe.com', 'pay.stripe.com'].includes(url.hostname)
      : /(^|\.)alipay(dev)?\.com$/.test(url.hostname)) return url.href
  } catch { /* Invalid provider links never become actionable. */ }
}

function PaymentMethod({ order }: { order: Order }) {
  const { t } = useI18n()
  if (order.placeholder) {
    const alipay = order.channel === 'alipay'
    return <div className="billing-preview" data-channel={order.channel}>
      <svg viewBox="0 0 72 72" width="72" height="72" aria-hidden="true" fill="none"
        stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        {alipay ? <>
          <path d="M10 24v-9a5 5 0 0 1 5-5h9m24 0h9a5 5 0 0 1 5 5v9m0 24v9a5 5 0 0 1-5 5h-9m-24 0h-9a5 5 0 0 1-5-5v-9" />
          <path d="M10 36h17m18 0h17M19 19l34 34" />
        </> : <>
          <path d="M58 29v-9a5 5 0 0 0-5-5H13a5 5 0 0 0-5 5v29a5 5 0 0 0 5 5h21M8 26h50M17 43h11" />
          <rect x="42" y="43" width="22" height="17" rx="4" />
          <path d="M47 43v-4a6 6 0 0 1 12 0v4" />
        </>}
      </svg>
      <strong>{t(alipay ? '支付宝占位图，不可扫码' : 'Stripe 占位入口，不会跳转')}</strong>
      <span>{t(order.product === 'topup' ? '点击“我已付款”即可追加额度。' : '点击“我已付款”即可开通项目。')}</span>
    </div>
  }
  const url = paymentLink(order)
  const qr = order.qr_image && /^data:image\/(png|jpeg);base64,/.test(order.qr_image) ? order.qr_image : null
  const manual = order.mode === 'manual'
  return <>
    {qr && <img className="billing-qr" src={qr} alt={t('支付宝付款二维码')} />}
    {url && <a className="billing-pay-link" href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
      {t(order.channel === 'stripe' ? '前往 Stripe 支付' : '前往支付宝支付')}<span aria-hidden="true">↗</span>
    </a>}
    {!qr && !url && (order.test && manual && order.channel === 'alipay'
      ? <div className="billing-placeholder"><span>{t('测试占位图，不可扫码')}</span></div>
      : <p className="billing-warning">{t(manual && order.channel === 'stripe' ? 'Stripe 收款链接尚未配置。' : '暂时无法获取支付信息，请稍后查单。')}</p>)}
    {manual && order.channel === 'alipay' && <p className="muted">{t('若支付宝支持备注，请仅填写核对编号。若遗漏，可在付款后补充交易号。')}</p>}
    <p className="muted">{t(manual
      ? '支付完成后请返回本页，点击“我已付款”。'
      : '支付平台确认到账后自动开通，可以关闭本页，稍后在“我的订单”查看。')}</p>
    <p className="muted">{t('请勿在付款备注中填写项目名称、研究内容或个人资料。')}</p>
  </>
}

export default function Payment({ id, followGrant, navigate, onGranted, onProject }: Props) {
  const { t, locale } = useI18n()
  const [order, setOrder] = useState<Order | null>(null)
  const [failure, setFailure] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [reference, setReference] = useState('')
  const [updated, setUpdated] = useState(false)
  const [checking, setChecking] = useState(false)
  // Retain only the attempted action, never a payment link, QR image or transaction ID.
  const [interrupted, setInterrupted] = useResearchDraft<'declare' | 'cancel' | null>(id, 'payment-check', () => null)
  const { run, error, busy, setError } = useBillingAction()
  const activeRead = useRef<AbortController | null>(null)
  const awaitingGrant = useRef(!!followGrant)
  const afterAction = useRef<'read' | 'poll' | 'done'>('read')
  const url = billingBase + '/orders/' + encodeURIComponent(id)
  const currentOrder = useEffectEvent(() => order)

  const receive = useEffectEvent((value: Order) => {
    if (value.id !== id) throw new Error()
    setOrder(value)
    setFailure('')
    if (interrupted) {
      // An unpaid record after a lost manual declaration says nothing about funds already sent.
      if (interrupted !== 'declare' || value.placeholder || value.mode !== 'manual' || !['unpaid', 'cancelled'].includes(value.payment_status)) {
        setInterrupted(null)
      }
      setError('')
    }
    // Keep a previously granted receipt open when selected from the order history.
    if (orderFrozen(value)) awaitingGrant.current = false
    else if (!canEnter(value)) awaitingGrant.current = true
    else if (awaitingGrant.current) {
      awaitingGrant.current = false
      onGranted(value)
    }
  })

  useEffect(() => {
    if (busy) return
    let timer = 0
    let foregroundRead = false
    let backfillAfter = 0
    async function read(foreground: boolean, fullRead = false) {
      if (document.visibilityState === 'hidden' || foregroundRead) return
      window.clearTimeout(timer)
      activeRead.current?.abort()
      const controller = new AbortController()
      activeRead.current = controller
      const signal = controller.signal
      const previous = fullRead ? null : currentOrder()
      if (foreground) {
        foregroundRead = true
        setChecking(true)
      }
      async function get(summary: boolean) {
        const value = await intakeRequest<Order>(url + (summary ? '?summary=true' : ''), { signal, cache: 'no-store' })
        if (value?.id !== id) throw new Error()
        return value
      }
      try {
        let value = await get(!!previous)
        if (signal.aborted) return
        if (foreground && awaitingProvider(value)) {
          // A provider return can arrive before the webhook. Hide unpaid controls until
          // the provider confirms whether payment is still possible.
          awaitingGrant.current = true
          setOrder(value.payment_status === 'processing' || verificationPending(value) ? value : null)
          setFailure('')
          value = await intakeRequest<Order>(url + '/query', { ...jsonRequest({}), signal })
          if (signal.aborted) return
        } else if (previous && payable(value) && !value.placeholder) {
          // Only the same continuously payable order may keep its original checkout.
          // A pause invalidates it even when the order number has not changed.
          const same = sameCheckout(previous, value)
          if (same && (previous.payment_url || previous.qr_image)) {
            value = { ...value, payment_url: previous.payment_url, qr_image: previous.qr_image }
          } else if (!same || foreground || Date.now() >= backfillAfter) {
            if (!same) setChecking(true)
            value = await get(false)
            if (signal.aborted) return
            // Test-mode placeholders and incomplete checkouts need no full read on every tick.
            backfillAfter = Date.now() + 60_000
          }
        }
        receive(value)
        if (shouldPoll(value)) {
          timer = window.setTimeout(() => void read(false), 6000)
        }
      } catch (cause) {
        if (signal.aborted) return
        setFailure(safeError(cause, '订单读取失败，请重新查单。'))
        if (previous?.mode === 'manual' && shouldPoll(previous)) {
          timer = window.setTimeout(() => void read(false), 12_000)
        }
      } finally {
        if (!signal.aborted) { foregroundRead = false; setChecking(false) }
      }
    }
    function stop() {
      window.clearTimeout(timer)
      activeRead.current?.abort()
      foregroundRead = false
    }
    function pause() { stop(); setChecking(true) }
    function resume() { void read(true) }
    function visibilityChanged() {
      if (document.visibilityState === 'hidden') pause()
      else resume()
    }
    function restored(event: PageTransitionEvent) { if (event.persisted) resume() }
    document.addEventListener('visibilitychange', visibilityChanged)
    window.addEventListener('focus', resume)
    window.addEventListener('pagehide', pause)
    window.addEventListener('pageshow', restored)
    const next = afterAction.current
    afterAction.current = 'read'
    if (document.visibilityState === 'hidden') pause()
    else if (next === 'poll') timer = window.setTimeout(() => void read(false), 6000)
    else if (next === 'read') void read(true, true)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', visibilityChanged)
      window.removeEventListener('focus', resume)
      window.removeEventListener('pagehide', pause)
      window.removeEventListener('pageshow', restored)
    }
  }, [id, url, refresh, busy])

  const retry = () => setRefresh(value => value + 1)
  if (!order) return <>
    {interrupted && <p className="billing-warning" role="status">{t('操作结果待确认，请重查原订单。请勿重复付款。')}</p>}
    <ReadResult error={failure} retry={retry} />
  </>
  const manual = order.mode === 'manual'
  const placeholder = order.placeholder
  const unpaid = order.payment_status === 'unpaid'
  const usable = canEnter(order)
  const frozen = orderFrozen(order)
  const processing = order.payment_status === 'processing'
  const rejectedDraft = manual && order.payment_status === 'rejected' && !order.project_id && !!order.draft_id
  const pendingCheck = verificationPending(order)
  const uncertain = !!interrupted || unpaid && (!!failure || checking)
  const reDeclare = manual && interrupted === 'declare' && !busy && !checking && !failure
  const canChange = unpaid && !busy && !uncertain && !pendingCheck && !frozen
  const allowed = canChange && payable(order)
  const recovery = ['verified', 'pending'].includes(order.payment_status) && ['waiting', 'failed'].includes(order.grant_status)
  const cancelled = ['expired', 'cancelled'].includes(order.payment_status)
  const reviewed = order.payment_status === 'review' || manual && unpaid && !payable(order) && !uncertain
  const checkingLabel = placeholder ? '正在核对订单' : '支付结果待查'
  const showDeclaration = manual && !checking && !failure && (placeholder ? allowed : unpaid || order.payment_status === 'cancelled')
  function action(name: Action) {
    activeRead.current?.abort()
    setChecking(false)
    setUpdated(false)
    setFailure('')
    if (name === 'declare' || name === 'cancel') setInterrupted(name)
    void run<Order>(url + '/' + name, name === 'reference' ? { transaction_id: reference.trim() } : {}, value => {
      if (value.id !== id) throw new Error()
      if (name === 'declare' || name === 'cancel') setInterrupted(null)
      setOrder(value)
      afterAction.current = shouldPoll(value) ? 'poll' : 'done'
      if (name === 'reference') { setUpdated(true); setReference(''); return }
      if (canEnter(value)) { onGranted(value); return }
      if (name === 'query' && value.payment_status === 'unpaid' && !verificationPending(value)) setUpdated(true)
    }, { onError: () => {
      if (name === 'declare' || name === 'cancel' || name === 'query' && !pendingCheck && !processing) setOrder(null)
      retry()
    } })
  }

  return <>
    <div className="billing-heading"><h1>{t('订单详情')}</h1>
      <span className="billing-chip">{t(uncertain ? checkingLabel : orderStatus(order))}</span></div>
    <div className="billing-layout">
      <div className="billing-card billing-stack" aria-busy={busy || checking}>
        <div className="billing-row billing-reference">
          <span>{t('核对编号')}</span><strong translate="no">{order.number}</strong>
          <CopyReference label="核对编号" value={order.number} />
        </div>
        {order.test && <p className="billing-warning">{t('测试环境，请勿真实付款。')}</p>}
        {allowed && <PaymentMethod order={order} />}
        {unpaid && failure && !pendingCheck && !placeholder && <p className="billing-warning">{t('操作结果待确认，请重查原订单。请勿重复付款。')}</p>}
        {pendingCheck && <p role="status" className="billing-warning">{t('暂时无法核实支付结果，请查询原订单。请勿重复付款。')}</p>}
        {reDeclare && <p role="status" className="billing-warning">{t('未查到付款申报。若已付款，请重新申报。请勿重复付款。')}</p>}
        {processing && <p role="status" className="billing-warning">{t('付款已提交，正在等待支付平台确认。请勿重复付款。')}</p>}
        {rejectedDraft && <p className="billing-warning">{t(placeholder ? '项目尚未开通，可返回原草稿。'
          : '项目尚未开通。若已付款，请先补充交易号并联系管理员核查。确认未付款后可返回原草稿。')}</p>}
        {reviewed && <p className="billing-warning">{t(placeholder ? '此占位订单暂时无法开通，请联系管理员核查。' : order.payment_status === 'review'
          ? '已提交人工核查，请勿重复付款。可补充交易号帮助核查。'
          : '暂时不能继续付款。若已经付款，请提交核查，请勿重复付款。')}</p>}
        {recovery && <p>{t('原订单已保留，请继续开通，无需重新支付。')}</p>}
        {cancelled && <p>{t(placeholder ? '此占位订单已结束。' : '此订单已结束。如果已经支付，请先查单或联系管理员，不要重复付款。')}</p>}
        {frozen && <p className="billing-warning">{t('项目已冻结，仅可查看和下载已有资料。请联系管理员核查。')}</p>}
        <dl className="billing-facts">
          <div><dt>{t(placeholder ? '核销状态' : '收款状态')}</dt><dd>{t(uncertain ? checkingLabel : customerPaymentName(order))}</dd></div>
          <div><dt>{t('开通状态')}</dt><dd>{t(grantName(order))}</dd></div>
          <div><dt>{t('下单时间')}</dt><dd>{new Date(order.created_at).toLocaleString(locale)}</dd></div>
          {order.verified_at && <div><dt>{t(placeholder ? '核销时间' : '核实时间')}</dt><dd>{new Date(order.verified_at).toLocaleString(locale)}</dd></div>}
          {!placeholder && order.transaction_id && <div><dt>{t('渠道交易号')}</dt><dd>{order.transaction_id}</dd></div>}
        </dl>
        {manual && !placeholder && ['pending', 'review', 'rejected'].includes(order.payment_status) && <form className="billing-reference-form"
          onSubmit={event => { event.preventDefault(); if (reference.trim()) action('reference') }}>
          <label>{t('渠道交易号')}<input value={reference} onChange={event => setReference(event.target.value)}
            disabled={busy} maxLength={128} autoComplete="off" /></label>
          <button type="submit" disabled={busy || !reference.trim()}>{t('补充交易号')}</button>
        </form>}
        {updated && (manual || unpaid && !pendingCheck) && <ActionToast tone={manual ? 'success' : 'info'} onDismiss={() => setUpdated(false)}>{t(manual ? '交易号已保存。' : '暂未确认到账，请稍后查单。')}</ActionToast>}
      </div>
      <OrderSummary selection={order} existing>
        {failure && <div role="alert">{t(failure)} <button type="button" onClick={retry}>{t('重试')}</button></div>}
        {error && <ActionToast tone="error">{t(error)}</ActionToast>}
        {showDeclaration && <button type="button" className="button-primary" disabled={busy} onClick={() => action('declare')}>
          {t(reDeclare ? '重新申报已付款' : allowed ? '我已付款' : '已经付款，提交核查')}</button>}
        {reDeclare && <button type="button" onClick={() => {
          setOrder(null)
          setInterrupted(null)
          retry()
        }}>{t('确认未付款，恢复订单选项')}</button>}
        {!manual && (unpaid || processing || cancelled) && <button type="button" className="button-primary" onClick={() => action('query')}
          disabled={busy || checking}>{t('查询支付结果')}</button>}
        {recovery && <button type="button" className="button-primary" disabled={busy} onClick={() => action('retry')}>{t('继续开通')}</button>}
        {usable && <button type="button" className="button-primary" disabled={busy} onClick={() => onProject(order.project_id!)}>{t('进入项目')}</button>}
        {order.project_frozen && order.project_id && <button type="button" disabled={busy} onClick={() => onProject(order.project_id!)}>{t('只读查看项目')}</button>}
        {canChange && <button type="button" disabled={busy} onClick={() => action('cancel')}>{t(placeholder ? '取消订单' : '尚未付款，取消订单')}</button>}
        {!interrupted && (cancelled || rejectedDraft) && order.draft_id && <button type="button" disabled={busy}
          onClick={() => navigate({ kind: 'draft', id: order.draft_id! }, true)}>{t('返回原草稿')}</button>}
        {!interrupted && !frozen && cancelled && order.product === 'topup' && order.project_id && <button type="button" disabled={busy}
          onClick={() => navigate({ kind: 'topup', id: order.project_id! }, true)}>{t('重新选择支付方式')}</button>}
      </OrderSummary>
    </div>
  </>
}
