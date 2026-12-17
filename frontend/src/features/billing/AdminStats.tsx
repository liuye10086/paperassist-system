import { useState } from 'react'
import { useI18n } from '../../shared/i18n'
import { useOperationsRead, usd } from '../operations/operationsApi'
import { adminPath, type AdminProps, type Stats, type Totals } from './adminContracts'
import { channelNames, money } from './contracts'
import { ReadResult } from './OrderDetails'

export function UsageSummary({ totals }: { totals: Totals }) {
  const { t } = useI18n()
  return <dl className="operations-facts admin-billing-metrics">
    <div><dt>{t('模型成本')}</dt><dd>{t(usd(totals.cost_micro_usd))}</dd></div>
    <div><dt>{t('项目实际扣减')}</dt><dd>{t(usd(totals.charged_micro_usd))}</dd></div>
    <div><dt>{t('平台承担费用')}</dt><dd>{t(usd(totals.platform_micro_usd))}</dd></div>
    <div><dt>{t('调用次数')}</dt><dd>{totals.call_count}</dd></div>
    <div><dt>{t('实际 / 估算 / 待核实')}</dt><dd>{totals.actual_count} / {totals.estimated_count} / {totals.pending_count}</dd></div>
  </dl>
}

export default function AdminStats({ active, onForbidden }: AdminProps) {
  const { t } = useI18n()
  const [period, setPeriod] = useState('all')
  const [day, setDay] = useState(() => new Date().toISOString().slice(0, 10))
  const [project, setProject] = useState('')
  const path = adminPath('stats', { period, date: period === 'all' ? undefined : day, project_id: project })
  const { data, error, reload } = useOperationsRead<Stats>(path, onForbidden, active)
  return <>
    <h2>{t('经营统计')}</h2>
    <form className="admin-billing-form" onSubmit={event => {
      event.preventDefault()
      setProject(String(new FormData(event.currentTarget).get('project') ?? '').trim())
      reload()
    }}>
      <label>{t('统计周期')}<select value={period} onChange={event => setPeriod(event.target.value)}>
        <option value="day">{t('按日')}</option><option value="month">{t('按月')}</option><option value="all">{t('累计')}</option>
      </select></label>
      {period !== 'all' && <label>{t('统计日期（UTC）')}<input type="date" required value={day} onChange={event => setDay(event.target.value)} /></label>}
      <label>{t('项目标识')}<input name="project" type="search" maxLength={64} /></label>
      <button type="submit" className="button-primary">{t('查询统计')}</button>
    </form>
    {!data ? <ReadResult error={error} retry={reload} /> : <>
      <p className="operations-note">{t('收入只统计已核实的正式收款，未扣除线下退款。占位订单、测试订单、赠送、额度调整、待核销和待人工核查款项均不计入收入。')}</p>
      <p className="muted">{t('统计时间均为 UTC。收款按核实时间，待核销和待人工核查按申报时间。')}</p>
      <div className="admin-billing-channels">
        {!data.sales.length && <p className="muted">{t('所选范围暂无收款。')}</p>}
        {data.sales.map(row => <section key={row.channel + row.currency} className="admin-billing-item">
          <h3>{t(channelNames[row.channel])} · {row.currency}</h3>
          <dl className="billing-facts">
            <div><dt>{t('已确认收款')}</dt><dd>{money(row.verified_minor, row.currency)}</dd></div>
            <div><dt>{t('待核销金额')}</dt><dd>{money(row.pending_minor, row.currency)}</dd></div>
            <div><dt>{t('待人工核查金额')}</dt><dd>{money(row.review_minor, row.currency)}</dd></div>
            <div><dt>{t('Basic 销量')}</dt><dd>{row.basic_count}</dd></div>
            <div><dt>{t('Pro 销量')}</dt><dd>{row.pro_count}</dd></div>
            <div><dt>{t('追加次数')}</dt><dd>{row.topup_count}</dd></div>
            <div><dt>{t('追加金额')}</dt><dd>{money(row.topup_minor, row.currency)}</dd></div>
          </dl>
        </section>)}
      </div>
      <h3>{t('成本与毛利估算')}</h3>
      <p className="muted">{t('成本按原调用时间统计，后续对账会更新历史估算。待核实费用的已知分项已计入，未知部分未计入。')}</p>
      <UsageSummary totals={data.usage} />
      <p className="operations-note">{t('毛利估算')} · {data.gross_micro_usd == null
        ? t('不跨币种合计。人民币和美元分别列示，未设定折算依据。') : usd(data.gross_micro_usd)}</p>
      <p className="muted">{t('毛利估算为已确认收款减去已知模型成本，含平台承担部分。支付手续费、税费、线下退款及其他运营费用未计入，结果不能作为净利润。')}</p>
    </>}
  </>
}
