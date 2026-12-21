import { useI18n } from '../../shared/i18n'
import { useBillingRead } from './api'
import { productNames, type Balance } from './contracts'

export function BalanceLabel({ balance }: { balance: Balance }) {
  const { t } = useI18n()
  if (balance.kind !== 'paid') return <span className="billing-chip">{t('免付费')}</span>
  const percent = balance.remaining_percent
  if (percent === null || !Number.isFinite(percent)) return <span className="muted">{t('额度暂不可用')}</span>
  return <span className="billing-meter" data-empty={percent === 0}>
    <span>{t('剩余额度 {percent}%', { percent })}</span>
    <meter aria-label={t('剩余额度')} min={0} max={100} value={percent} />
  </span>
}

export default function ProjectBalance({ projectId, onTopup, onOrders, onExpand }: {
  projectId: string; onTopup: () => void; onOrders: () => void; onExpand?: () => void
}) {
  const { t } = useI18n()
  const { data, error, refresh } = useBillingRead<Balance>('/projects/' + encodeURIComponent(projectId), true,
    value => value.kind === 'paid' || value.frozen)
  if (onExpand && (error || data?.project_id === projectId)) {
    const percent = data?.remaining_percent
    const summary = error || !data ? '—' : data.frozen ? t('已冻结') : data.kind !== 'paid' ? t('免付费')
      : Number.isFinite(percent) ? `${percent}%` : '—'
    const label = `${t('项目额度')} · ${summary === '—' ? t('额度暂不可用') : summary} · ${t('展开侧边栏')}`
    return <button type="button" className="billing-balance-compact button-accent" title={label}
      aria-label={label} onClick={onExpand}>{summary}</button>
  }
  if (error) return <div className="billing-balance">
    <span className="muted">{t('额度暂不可用')}</span><button type="button" className="button-quiet" onClick={refresh}>{t('刷新额度')}</button>
  </div>
  if (!data || data.project_id !== projectId) return null
  const paid = data.kind === 'paid'
  return <section className="billing-balance" aria-label={t('项目额度')}>
    <div className="billing-balance-info">
      {data.plan && <strong translate="no">{productNames[data.plan]}</strong>}
      <BalanceLabel balance={data} />
    </div>
    {data.pending && !data.frozen && <span className="billing-row" role="status">{t('项目已可用，付款核对中')}
      <button type="button" className="button-quiet" onClick={onOrders}>{t('查看订单')}</button></span>}
    {data.frozen ? <p className="billing-warning">{t('项目已冻结，仅可查看和下载已有资料。请联系管理员核查。')}</p>
      : paid && <>
        {data.remaining_percent === 0 && <p className="billing-warning">{t('付费任务已暂停，仍可查看、编辑、引用和下载已有成果。追加额度后可继续生成。')}</p>}
        <button type="button" className="button-accent" onClick={onTopup}>{t('追加额度')}</button>
      </>}
  </section>
}
