import ActionToast from '../../shared/components/ActionToast'
import { useEffect } from 'react'
import { useI18n } from '../../shared/i18n'
import { IntakeError, projectBase } from '../research-intake/api'
import { useResearchRead } from '../research-results/api'
import useResearchDraft from '../research-results/useResearchDraft'
import type { Project } from '../projects/projectTypes'
import { validCustomerRouteId } from '../customer/customerReviewNavigation'
import { billingBase, useBillingAction, useBillingRead } from './api'
import { channelNames, modeNames, money, productNames, type Balance, type BillingDraft, type Catalog, type Channel,
  type ChannelCode, type Order, type ProductCode, type ProjectType } from './contracts'
import { OrderSummary, ReadResult } from './OrderDetails'

type Choice = { product?: ProductCode; channel?: ChannelCode; submission?: { key: string } }
type Props = {
  id: string
  topup: boolean
  onEdit: (draft: BillingDraft) => void
  onOrder: (id: string) => void
  onProject: (id: string) => void
}

export default function Checkout({ id, topup, onEdit, onOrder, onProject }: Props) {
  const { t } = useI18n()
  const catalog = useBillingRead<Catalog>('/catalog')
  const saved = useBillingRead<BillingDraft>('/drafts/' + encodeURIComponent(id), !topup)
  const project = useResearchRead<Project>(projectBase(id), topup)
  const balance = useBillingRead<Balance>('/projects/' + encodeURIComponent(id), topup)
  const target = topup ? project.data : saved.data?.project
  const order = saved.data?.order_id
  useEffect(() => {
    if (order && validCustomerRouteId(order)) onOrder(order)
  }, [order, onOrder])

  if (order) return validCustomerRouteId(order) ? <p role="status">{t('正在打开原订单……')}</p>
    : <ReadResult error="订单读取失败，请重新查单。" retry={saved.refresh} />
  if (catalog.error || !catalog.data) return <ReadResult error={catalog.error} retry={catalog.refresh} />
  if (!target || saved.error || project.error) return <ReadResult error={saved.error || project.error}
    retry={topup ? project.refresh : saved.refresh} />
  if (topup) {
    if (balance.error || !balance.data || balance.data.project_id !== id) {
      return <ReadResult error={balance.error} retry={balance.refresh} />
    }
    if (balance.data.frozen || balance.data.kind !== 'paid') return <section className="billing-card billing-stack">
      <h1>{target.name}</h1>
      <p className="billing-warning">{t(balance.data.frozen ? '项目已冻结，仅可查看和下载已有资料。请联系管理员核查。' : '免付费项目无需追加额度。')}</p>
      <button type="button" onClick={() => onProject(id)}>{t('返回项目')}</button>
    </section>
  } else if (catalog.data.exempt && saved.data) {
    return <section className="billing-card billing-stack">
      <h1>{target.name}</h1>
      <p>{t('此账号已获免付费资格。请核对已保存的资料，再直接创建项目。')}</p>
      <button type="button" className="button-primary" onClick={() => onEdit(saved.data!)}>{t('核对项目资料')}</button>
    </section>
  }

  return <CheckoutForm id={id} catalog={catalog.data} name={target.name} type={target.project_type} topup={topup}
    refresh={catalog.refresh} onOrder={onOrder} recheck={() => topup ? balance.refresh('invalidate') : saved.refresh('invalidate')}
    back={() => topup ? onProject(id) : onEdit(saved.data!)} />
}

function CheckoutForm({ id, catalog, name, type, topup, onOrder, back, refresh, recheck }: {
  id: string; catalog: Catalog; name: string; type: ProjectType; topup: boolean
  onOrder: (id: string) => void; back: () => void; refresh: () => void; recheck: () => void
}) {
  const { t } = useI18n()
  const [choice, setChoice] = useResearchDraft<Choice>(id, topup ? 'topup' : 'plan', () => ({}))
  const { busy, error, run } = useBillingAction()
  const recommended = type === 'research' ? 'pro' : 'basic'
  const product: ProductCode = topup ? 'topup' : choice.product === 'basic' || choice.product === 'pro' ? choice.product : recommended
  const plan = catalog.products.find(p => p.code === product)
  const full = catalog.pending_count >= catalog.limit
  const canUse = (item: Channel) => item.enabled && item.available.includes(product) && !(full && item.mode === 'manual')
  const methods = (['alipay', 'stripe'] as const).flatMap(code => catalog.channels.filter(item => item.code === code))
  const preferred = methods.find(item => item.code === choice.channel)
  const channel = preferred && (choice.submission || canUse(preferred)) ? preferred : methods.find(canUse) ?? preferred ?? methods[0]
  const locked = busy || !!choice.submission
  if (!plan || !channel) return <ReadResult error="当前商品暂无可用的支付方式。" retry={refresh} />
  const cny = channel.code === 'alipay'
  const placeholder = channel.placeholder_products?.includes(product)
  const summary = { project_name: name, project_type: type, product, channel: channel.code, mode: channel.mode,
    currency: cny ? 'CNY' as const : 'USD' as const, amount_minor: cny ? plan.cny_fen : plan.usd_cents, placeholder }

  function submit() {
    if (!canUse(channel) && !choice.submission) return
    const key = choice.submission?.key ?? crypto.randomUUID()
    const body = { ...(topup ? { project_id: id } : { draft_id: id }), product, channel: channel.code }
    setChoice({ product, channel: channel.code, submission: { key } })
    void run<Order>(billingBase + '/orders', body, value => {
      if (!validCustomerRouteId(value?.id)) throw new Error()
      setChoice({})
      onOrder(value.id)
    }, { key, onError: cause => {
      if (cause instanceof IntakeError && cause.status < 500 && cause.status !== 408) {
        setChoice({ product, channel: channel.code })
        // Another tab can finish checkout first. Discard the stale form until the owner-scoped
        // draft read resolves its active order. A failed lookup retries the read, never the POST.
        if (cause.status === 409 && ['billing_order_conflict', 'billing_frozen'].includes(cause.code)) recheck()
        refresh()
      }
    } })
  }

  return <>
    <div className="billing-heading">
      <div><h1>{t(topup ? '追加额度' : '选择项目套餐')}</h1>
        <p className="muted">{t(topup ? '追加额度永久有效，原有余额和套餐保持不变。' : '两个套餐支持相同功能，仅项目额度不同。额度永久有效，可随时追加。')}</p></div>
      <button type="button" onClick={back} disabled={locked}>{t(topup ? '返回项目' : '返回修改')}</button>
    </div>
    <div className="billing-layout">
      <div className="billing-stack">
        {topup ? <div className="billing-card billing-target"><h2>{t('追加到项目')}</h2>
          <strong>{name}</strong><p className="muted">{t('只增加此项目的可用额度，不能转给其他项目。')}</p></div>
          : <fieldset className="billing-options" disabled={locked}>
            <legend className="visually-hidden">{t('项目套餐')}</legend>
            <div className="billing-plans">{(['basic', 'pro'] as const).map(code => {
              const entry = catalog.products.find(item => item.code === code)
              if (!entry) return null
              return <label key={code} className={`billing-plan billing-plan-${code}`}>
                <span className="billing-row"><strong translate="no">{productNames[code]}</strong>
                  {code === recommended && <span className="billing-chip">{t('推荐')}</span>}</span>
                <span className="billing-plan-price" translate="no">{money(cny ? entry.cny_fen : entry.usd_cents, summary.currency)}</span>
                <span className="muted">{t(code === 'basic' ? '适合 SCI 论文和毕业论文' : '适合数据分析和生物信息学分析')}</span>
                <span className="billing-choice"><input type="radio" name="plan" aria-label={productNames[code]}
                  checked={product === code} onChange={() => setChoice({ product: code, channel: channel.code })} />
                  {t(product === code ? '已选择' : '选择套餐')}</span>
              </label>
            })}</div>
          </fieldset>}
        <fieldset className="billing-options" disabled={locked}>
          <legend>{t('支付方式')}</legend>
          <div className="billing-methods">{methods.map(item => {
            const blocked = item.mode === 'manual' && full
            return <label key={item.code} className="billing-method">
              <input type="radio" name="channel" checked={item.code === channel.code} disabled={!canUse(item)}
                aria-label={t(channelNames[item.code])} onChange={() => setChoice({ product, channel: item.code })} />
              <span><strong>{t(channelNames[item.code])} · {item.code === 'alipay' ? 'CNY' : 'USD'}</strong>
                <small>{t(!item.enabled ? '已停用' : blocked ? '暂不可用' : !canUse(item) ? '暂未配置'
                  : item.placeholder_products?.includes(product) ? '占位 · 不扣款' : modeNames[item.mode])}</small>
              </span></label>
          })}</div>
        </fieldset>
        {full && methods.some(item => item.enabled && item.mode === 'manual' && item.available.includes(product)) &&
          <p className="billing-warning">{t('有订单正在核对，人工支付暂不可用。请稍后再试，或选择其他可用的支付方式。')}</p>}
        {!full && channel.mode === 'manual' && !placeholder && canUse(channel) &&
          <p className="muted">{t('付款后，请在订单详情点击“我已付款”。')}</p>}
        {!topup && <p className="muted">{t('每个项目独立购买。引用本人的已有分析成果免费，新任务使用目标项目的额度。')}</p>}
      </div>
      <OrderSummary selection={summary}>
        {channel.test && <p className="billing-warning">{t('测试环境，请勿真实付款。')}</p>}
        {!canUse(channel) && !choice.submission && <p className="billing-warning">{t('当前商品暂无可用的支付方式。')}</p>}
        {error && <ActionToast tone="error">{t(error)}</ActionToast>}
        <button type="button" className="button-primary" disabled={busy || !canUse(channel) && !choice.submission}
          onClick={submit}>{t(busy ? '正在创建订单……' : choice.submission ? '重试原订单' : '继续支付')}<span aria-hidden="true">→</span></button>
        {!busy && (error || !canUse(channel)) && <button type="button" onClick={refresh}>{t('刷新支付方式')}</button>}
      </OrderSummary>
    </div>
  </>
}
