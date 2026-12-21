import { type ReactNode } from 'react'
import DelayedStatus from '../../shared/components/DelayedStatus'
import { useI18n } from '../../shared/i18n'
import { customerProjectTypeNames } from '../projects/projectTypes'
import { channelNames, modeNames, money, productNames, type Order, type Page } from './contracts'

type Selection = Pick<Order, 'project_name' | 'project_type' | 'product' | 'channel' | 'mode' | 'currency' | 'amount_minor' | 'placeholder'>

export function OrderSummary({ selection, children, existing = false }: { selection: Selection; children?: ReactNode; existing?: boolean }) {
  const { t } = useI18n()
  const topup = selection.product === 'topup'
  return <aside className="billing-card billing-summary" aria-labelledby="billing-summary-heading">
    <h2 id="billing-summary-heading">{t('订单摘要')}</h2>
    <dl className="billing-facts">
      <div><dt>{t(topup ? '追加到项目' : '项目名称')}</dt><dd>{selection.project_name}</dd></div>
      <div><dt>{t('项目类型')}</dt><dd>{t(customerProjectTypeNames[selection.project_type])}</dd></div>
      <div><dt>{t('商品')}</dt><dd>{t(productNames[selection.product])}</dd></div>
      <div><dt>{t('支付方式')}</dt><dd>{t(channelNames[selection.channel])} · {selection.currency}</dd></div>
      <div><dt>{t(selection.placeholder ? '核销方式' : '到账核对')}</dt><dd>{t(modeNames[selection.mode])}</dd></div>
    </dl>
    <div className="billing-total">
      <span>{t(selection.placeholder ? '参考金额' : existing ? '订单金额' : '应付金额')}</span>
      <strong data-testid="billing-total" translate="no">{money(selection.amount_minor, selection.currency)}</strong>
    </div>
    {selection.placeholder
      ? <p className="billing-warning">{t('占位订单，无需转账，操作不会扣款。')}</p>
      : <p className="muted">{t('按项目一次性收费，不会自动续费。')}</p>}
    {children}
  </aside>
}

export function ReadResult({ error, retry }: { error: string; retry: () => void }) {
  const { t } = useI18n()
  return error ? <div className="billing-row" role="alert"><span>{t(error)}</span>
    <button type="button" onClick={retry}>{t('重试')}</button></div> : <DelayedStatus>{t('正在读取……')}</DelayedStatus>
}

export function BillingPager({ label, data, change, loading }: {
  label: string; data: Page<unknown>; change: (value: number) => void; loading: boolean
}) {
  const { t } = useI18n()
  const pages = Math.max(1, Math.ceil(data.total / data.page_size))
  if (pages === 1 && data.page === 1) return null
  return <nav className="billing-pager" aria-label={t(label)} aria-busy={loading}>
    <button type="button" onClick={() => change(data.page - 1)} disabled={loading || data.page <= 1}>{t('上一页')}</button>
    <span>{data.page} / {pages}</span>
    <button type="button" onClick={() => change(data.page + 1)} disabled={loading || data.page >= pages}>{t('下一页')}</button>
  </nav>
}
