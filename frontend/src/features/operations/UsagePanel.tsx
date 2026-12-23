import { useState } from 'react'
import { useI18n } from '../../shared/i18n'
import DetailDialog from '../../shared/components/DetailDialog'
import type { RegisterLeaveGuard } from '../projects/useDraftLeaveGuard'
import StoragePanel from './StoragePanel'
import SavedUsageSummaries from './SavedUsageSummaries'
import { Filters, Pagination, ReadState } from './OperationsCommon'
import { timeFields, queryUrl, useOperationsList, type Usage } from './operationsApi'
import UsageFilters from './UsageFilters'
import { groupNames } from './usageLabels'
import { SummaryView, ProvenanceView, UsageViewTabs } from './UsageSummaryView'
import { UsageCalls, UsageGroups } from './UsageTables'
import './usageViews.css'

type Props = {
  admin: boolean
  active?: boolean
  onForbidden: () => void
  registerLeaveGuard?: RegisterLeaveGuard
}

const icons = { summary: 'home', provenance: 'folder', groups: 'files', calls: 'file', saved: 'receipt' } as const

function UsageScope({ data }: { data: Usage }) {
  const { t } = useI18n()
  return <>
    {data.billing_scope === 'project' && <p>{t('项目收款与额度请在付费管理中查看。')}</p>}
    <p>{t(data.quota.configured ? '容量配额已配置' : '容量配额未配置')}</p>
    <p>{t('统计范围：已持久化统一模型调用；历史缺失不按零。')}</p>
    <p>{t('时间范围使用 UTC，起始包含、结束不包含。')} {data.period.from ?? t('不限起始')} — {data.period.to ?? t('不限结束')}</p>
  </>
}

export default function UsagePanel({ admin, onForbidden, active = true, registerLeaveGuard }: Props) {
  const { t } = useI18n()
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [page, setPage] = useState(1)
  const [groupPage, setGroupPage] = useState(1)
  const [view, setView] = useState('summary')
  const [openedExtra, setOpenedExtra] = useState(false)
  const current = (!admin && view === 'saved' || admin && view === 'storage') ? 'summary' : view
  const show = (key: string) => current === key
  const showUsage = !['saved', 'storage'].includes(current)
  const select = (key: string) => {
    setView(key)
    if (key === 'storage' || key === 'saved') setOpenedExtra(true)
  }
  const read = useOperationsList<Usage>(queryUrl(admin ? '/api/v1/admin/usage' : '/api/v1/me/usage', filters, page, {
    group_by: filters.group_by ?? 'model', group_page: String(groupPage), group_page_size: '50',
  }), onForbidden, active && showUsage, undefined, admin ? 'admin' : 'me')
  const data = active && showUsage ? read.data : null

  function apply(value: Record<string, string>) {
    setFilters(value)
    setPage(1)
    setGroupPage(1)
    if (admin) read.reload()
  }

  const tabs = <UsageViewTabs label="用量工作视图" items={[
    ['summary', '综合汇总'], ['provenance', '来源口径'], ['groups', '聚合明细'], ['calls', '逐次调用'],
    ...(admin ? [['saved', '已保存的用量汇总']] : [['storage', '本人存储']]),
  ]} selected={current} onChange={select} icons={admin ? icons : undefined} />
  const scope = t('统计口径与范围')
  const combined = t('综合汇总包含所有来源；真实供应商支出请单独查看已证实真实调用。')

  return <section className={admin ? 'admin-report-panel admin-usage-panel' : 'usage-layered-panel'} hidden={!active} aria-label={t('用量统计')}>
    {admin ? <div className="admin-account-toolbar usage-navigation">
      {tabs}
      {data && <DetailDialog title={scope} trigger={scope} disabled={read.loading} className="usage-scope-dialog">
        <p>{combined}</p><UsageScope data={data} />
      </DetailDialog>}
    </div> : <><h2>{t('用量统计')}</h2><p>{combined}</p>{tabs}</>}
    <div className="usage-layer" hidden={!showUsage}>
      {admin ? <UsageFilters filters={filters} apply={apply} loading={read.loading} reload={read.reload} /> : <>
        <details className="usage-filter-details"><summary>{t('筛选条件')}</summary>
          <Filters fields={[
            { key: 'project_id', label: '项目标识' }, { key: 'task_id', label: '任务标识' },
            { key: 'model', label: '精确模型' }, ...timeFields,
            { key: 'group_by', label: '聚合维度', options: Object.entries(groupNames).map(([value, label]) => ({ value, label })) },
          ]} initial={{ group_by: 'model' }} onApply={apply} />
        </details>
        <button disabled={read.loading} onClick={read.reload}>{t('刷新')}</button>
      </>}
      <ReadState {...read} />
    </div>
    {data && <>
      {!admin && <details className="operations-note usage-layer usage-scope-details" hidden={!showUsage}>
        <summary>{scope}</summary><UsageScope data={data} />
      </details>}
      <section className="usage-layer" hidden={!show('summary')} aria-label={t('综合汇总')}>
        {!admin && <h3>{t('综合汇总')}</h3>}
        <SummaryView admin={admin} summary={data.summary} />
      </section>
      <div className="usage-layer" hidden={!show('provenance')}>
        <ProvenanceView admin={admin} value={data.by_provenance} />
      </div>
      <section className="usage-layer usage-groups" hidden={!show('groups')} aria-label={t('聚合明细')}>
        <UsageGroups data={data} admin={admin} refreshing={read.loading} />
        {(!admin || data.group_total > 0 || (data.group_page ?? groupPage) > 1) && <Pagination disabled={read.loading} page={data.group_page ?? groupPage} total={data.group_total}
          size={50} kind="聚合" onChange={setGroupPage} />}
      </section>
      <section className="usage-layer usage-calls" hidden={!show('calls')} aria-label={t('逐次调用')}>
        <UsageCalls data={data} admin={admin} refreshing={read.loading} />
        {(!admin || data.total > 0 || (data.page ?? page) > 1) && <Pagination disabled={read.loading} page={data.page ?? page} total={data.total} kind="调用" onChange={setPage} />}
      </section>
    </>}
    {admin && openedExtra && <div className="usage-layer" hidden={!show('saved')}>
      <SavedUsageSummaries filters={filters} onForbidden={onForbidden} active={active && show('saved')} registerLeaveGuard={registerLeaveGuard} />
    </div>}
    {!admin && openedExtra && <div className="usage-layer" hidden={!show('storage')}>
      <StoragePanel admin={false} onForbidden={onForbidden} active={active && show('storage')} registerLeaveGuard={registerLeaveGuard} />
    </div>}
  </section>
}
