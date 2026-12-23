import AdminDateInput from '../operations/AdminDateInput'
import { useState } from 'react'
import { useI18n } from '../../shared/i18n'
import { useOperationsList, usd } from '../operations/operationsApi'
import { useBillingSearch } from './api'
import { adminPath, type AdminProject, type AdminProps, type Stats, type Totals } from './adminContracts'
import { channelNames, money } from './contracts'
import { BillingPager, ReadResult } from './OrderDetails'
import { AdminSearchFields } from '../operations/AdminFilterControls'

const periods = { all: '累计', month: '按月', day: '按日' }

export function UsageSummary({ totals }: { totals?: Totals }) {
  const { t } = useI18n()
  return <dl className="operations-facts admin-billing-metrics">
    <div><dt>{t('模型成本')}</dt><dd>{totals ? t(usd(totals.cost_micro_usd)) : '—'}</dd></div>
    <div><dt>{t('项目实际扣减')}</dt><dd>{totals ? t(usd(totals.charged_micro_usd)) : '—'}</dd></div>
    <div><dt>{t('平台承担费用')}</dt><dd>{totals ? t(usd(totals.platform_micro_usd)) : '—'}</dd></div>
    <div><dt>{t('调用次数')}</dt><dd>{totals?.call_count ?? '—'}</dd></div>
    <div><dt>{t('实际 / 估算 / 待核实')}</dt><dd>{totals ? [totals.actual_count, totals.estimated_count, totals.pending_count].join(' / ') : '—'}</dd></div>
  </dl>
}

export default function AdminStats({ active, onForbidden }: AdminProps) {
  const { t } = useI18n()
  const [period, setPeriod] = useState('all')
  const [day, setDay] = useState(() => new Date().toISOString().slice(0, 10))
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState('')
  const projects = useBillingSearch<AdminProject>('projects', { q: search }, page, onForbidden, active && !!search)
  const results = search ? projects.data : null
  const match = results?.total === 1 ? results.items[0] : results?.items.find(item => item.project_id === selected)
  const picking = !!search && !match && (!!results || !projects.loading)
  const path = adminPath('stats', { period, date: period === 'all' ? undefined : day, project_id: match?.project_id })
  const { data, error, reload, loading } = useOperationsList<Stats>(path, onForbidden, active && !picking && !projects.loading,
    undefined, match?.project_id)
  const updating = loading || projects.loading
  return <>
    <h2 className="visually-hidden">{t('经营统计')}</h2>
    <form className="admin-account-toolbar admin-billing-toolbar" aria-label={t('查询统计')} onSubmit={event => {
      event.preventDefault()
      const term = String(new FormData(event.currentTarget).get('project') ?? '').trim()
      setSearch(term)
      setSelected('')
      setPage(1)
      if (term) projects.reload()
      else reload()
    }}>
      <div className="admin-filter-options">
        <div className="admin-status-filters" role="group" aria-label={t('统计周期')}>
          {Object.entries(periods).map(([value, label]) => <button key={value} type="button"
            aria-pressed={period === value} onClick={() => setPeriod(value)}>{t(label)}</button>)}
        </div>
        {period !== 'all' && <label>{t('统计日期（UTC）')}<AdminDateInput type="date" required value={day} onChange={event => setDay(event.target.value)} /></label>}
      </div>
      <AdminSearchFields label="项目名称或邮箱" name="project" maxLength={150} loading={projects.loading || loading}
        reload={picking ? projects.reload : reload} />
    </form>
    {match && <p className="billing-row"><strong>{match.project_name}</strong><span>{match.username}</span></p>}
    {picking ? !results ? <ReadResult error={projects.error} retry={projects.reload} /> : <>
      {!results.total && <p className="muted">{t('没有匹配的项目。')}</p>}
      <div className="admin-billing-users" aria-busy={projects.loading} inert={projects.loading}>{results.items.map(item =>
        <button key={item.project_id} type="button" onClick={() => setSelected(item.project_id)}>
          {item.project_name} · {item.username}
        </button>)}</div>
      <BillingPager label="项目分页" data={results} loading={projects.loading} change={setPage} />
    </> : !data ? <ReadResult error={error} retry={reload} /> : <>
      <p className="operations-note">{t('收入只统计已核实的正式收款，未扣除线下退款。占位订单、测试订单、赠送、额度调整、待核销和待人工核查款项均不计入收入。')}</p>
      <p className="muted">{t('统计时间均为 UTC。收款按核实时间，待核销和待人工核查按申报时间。')}</p>
      <div className="admin-billing-channels" aria-busy={updating}>
        {!updating && !data.sales.length && <p className="muted">{t('所选范围暂无收款。')}</p>}
        {data.sales.map(row => <section key={row.channel + row.currency} className="admin-billing-item">
          <h3>{t(channelNames[row.channel])} · {row.currency}</h3>
          <dl className="billing-facts">
            <div><dt>{t('已确认收款')}</dt><dd>{updating ? '—' : money(row.verified_minor, row.currency)}</dd></div>
            <div><dt>{t('待核销金额')}</dt><dd>{updating ? '—' : money(row.pending_minor, row.currency)}</dd></div>
            <div><dt>{t('待人工核查金额')}</dt><dd>{updating ? '—' : money(row.review_minor, row.currency)}</dd></div>
            <div><dt>{t('Basic 销量')}</dt><dd>{updating ? '—' : row.basic_count}</dd></div>
            <div><dt>{t('Pro 销量')}</dt><dd>{updating ? '—' : row.pro_count}</dd></div>
            <div><dt>{t('追加次数')}</dt><dd>{updating ? '—' : row.topup_count}</dd></div>
            <div><dt>{t('追加金额')}</dt><dd>{updating ? '—' : money(row.topup_minor, row.currency)}</dd></div>
          </dl>
        </section>)}
      </div>
      <h3>{t('成本与毛利估算')}</h3>
      <p className="muted">{t('成本按原调用时间统计，后续对账会更新历史估算。待核实费用的已知分项已计入，未知部分未计入。')}</p>
      <UsageSummary totals={updating ? undefined : data.usage} />
      <p className="operations-note">{t('毛利估算')} · {updating ? '—' : data.gross_micro_usd == null
        ? t('不跨币种合计。人民币和美元分别列示，未设定折算依据。') : usd(data.gross_micro_usd)}</p>
      <p className="muted">{t('毛利估算为已确认收款减去已知模型成本，含平台承担部分。支付手续费、税费、线下退款及其他运营费用未计入，结果不能作为净利润。')}</p>
    </>}
  </>
}
