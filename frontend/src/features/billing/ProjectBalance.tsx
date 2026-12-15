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

export default function ProjectBalance({ projectId, onTopup, onOrders }: {
  projectId: string; onTopup: () => void; onOrders: () => void
}) {
  const { t } = useI18n()
  const { data, error, refresh } = useBillingRead<Balance>('/projects/' + encodeURIComponent(projectId), true,
    value => value.kind === 'paid' || value.frozen)
  if (error) return <div className="billing-balance">
    <span className="muted">{t('额度暂不可用')}</span><button type="button" className="button-quiet" onClick={refresh}>{t('刷新额度')}</button>
  </div>
  if (!data || data.project_id !== projectId) return null
  const paid = data.kind === 'paid'
  return <section className="billing-balance" aria-label={t('项目额度')}>
    {data.plan && <strong translate="no">{productNames[data.plan]}</strong>}
    <BalanceLabel balance={data} />
    {data.pending && !data.frozen && <span className="billing-row" role="status">{t('已开通，待核销')}
      <button type="button" className="button-quiet" onClick={onOrders}>{t('查看订单')}</button></span>}
    {data.frozen ? <p className="billing-warning">{t('项目已冻结，仅可查看和下载已有资料。请联系管理员核查。')}</p>
      : paid && <>
        {data.remaining_percent === 0 && <p className="billing-warning">{t('付费任务已暂停，仍可查看、编辑、引用和下载已有成果。追加额度后可继续生成。')}</p>}
        <button type="button" className="button-accent" onClick={onTopup}>{t('追加额度')}</button>
      </>}
  </section>
}
