import { useState } from 'react'
import DetailDialog from '../../shared/components/DetailDialog'
import { useI18n } from '../../shared/i18n'
import LogFilters from './LogFilters'
import { AuditRows, RequestRows } from './LogRows'
import { CoverageNote, Pagination, ReadState, Table } from './OperationsCommon'
import { queryUrl, useOperationsList, type Audit, type Coverage, type Log, type Page } from './operationsApi'
import RequestMetrics from './RequestMetrics'
import { UsageViewTabs } from './UsageSummaryView'
import './usageViews.css'
import './logsPanel.css'

type Props = {
  onForbidden: () => void
  auditTarget: string
  taskId: string
  active?: boolean
  linkIntent?: number
  linkLabel?: string
}

const tabs = [['logs', '请求日志'], ['audit', '操作审计'], ['metrics', '请求指标']]
const icons = { logs: 'file', audit: 'receipt', metrics: 'chart' } as const
const requestHeaders = ['时间', '业务操作', '请求类型', '请求结果', '耗时', '操作']
const auditHeaders = ['生效时间', '来源 / 操作人', '目标账号', '变更前', '变更后', '变更理由', '操作']

export default function LogsPanel({ onForbidden, auditTarget, taskId, active = true, linkIntent = 0, linkLabel = '' }: Props) {
  const { t } = useI18n()
  const initialTab = auditTarget ? 'audit' : 'logs'
  const [tab, setTab] = useState<string>(initialTab)
  const [visited, setVisited] = useState<string[]>([initialTab])
  const [target, setTarget] = useState({ auditTarget, taskId, linkIntent })

  function choose(next: string) {
    setTab(next)
    setVisited(values => values.includes(next) ? values : [...values, next])
  }

  // Repeated links select the correct tab while keeping drafts for the same target.
  if (target.auditTarget !== auditTarget || target.taskId !== taskId || target.linkIntent !== linkIntent) {
    setTarget({ auditTarget, taskId, linkIntent })
    if (auditTarget || taskId) choose(initialTab)
  }

  return <section className="admin-report-panel admin-logs-panel" aria-label={t('运行日志')}>
    <div className="usage-navigation">
      <UsageViewTabs label="日志视图" items={tabs} icons={icons} selected={tab} onChange={choose} />
    </div>
    {(['logs', 'audit'] as const).map(name => visited.includes(name) && <div key={name} className="log-page" hidden={tab !== name}>
      <LogRecords tab={name} active={active && tab === name} onForbidden={onForbidden}
        targetId={name === 'audit' ? auditTarget : taskId} linkIntent={linkIntent} linkLabel={linkLabel} />
    </div>)}
    {visited.includes('metrics') && <RequestMetrics onForbidden={onForbidden} active={active && tab === 'metrics'} />}
  </section>
}

type RecordProps = {
  tab: 'logs' | 'audit'
  onForbidden: () => void
  active: boolean
  targetId: string
  linkIntent: number
  linkLabel: string
}

function LogRecords({ tab, onForbidden, active, targetId, linkIntent, linkLabel }: RecordProps) {
  const { t } = useI18n()
  const targetKey = tab === 'audit' ? 'target_user_id' : 'task_id'
  const [link, setLink] = useState({ id: targetId, label: linkLabel, intent: linkIntent, reset: 0 })
  const [filters, setFilters] = useState<Record<string, string>>(() => targetId ? { [targetKey]: targetId } : {})
  const [page, setPage] = useState(1)
  // Only a new link should restore the target. Clearing filters on this tab is still allowed.
  if (targetId && (link.intent !== linkIntent || link.id !== targetId)) {
    const changed = filters[targetKey] !== targetId
    setLink({ id: targetId, label: linkLabel, intent: linkIntent, reset: changed ? link.reset + 1 : link.reset })
    if (changed) {
      setFilters({ [targetKey]: targetId })
      setPage(1)
    }
  }
  const read = useOperationsList<Page<Log | Audit> & { coverage: Coverage }>(
    queryUrl(`/api/v1/admin/${tab}`, filters, page), onForbidden, active, undefined, filters[targetKey] || '',
  )
  const audit = tab === 'audit'
  const headers = audit ? auditHeaders : requestHeaders
  const data = active ? read.data : null
  return <>
    {data && <div className="log-coverage">
      <DetailDialog title={t('采集说明')} trigger={t('采集说明')} className="log-coverage-dialog">
        <CoverageNote coverage={data.coverage} />
      </DetailDialog>
    </div>}
    <section key={link.reset} className={audit ? 'log-records audit-records' : 'log-records request-records'}
      aria-label={t(audit ? '操作审计' : '请求日志')}>
      <LogFilters audit={audit} filters={filters} loading={read.loading} reload={read.reload}
        linkedLabel={link.id && filters[targetKey] === link.id ? link.label : ''}
        apply={next => { setFilters(next); setPage(1); read.reload() }} />
      <Table headers={headers} refreshing={read.loading && !!read.data}>
        {data?.items.length
          ? audit
            ? <AuditRows items={data.items as Audit[]} headers={headers} />
            : <RequestRows items={data.items as Log[]} headers={headers} />
          : <tr><td className="usage-empty" colSpan={headers.length}>
            <ReadState {...read} empty={data?.items.length === 0} />
          </td></tr>}
      </Table>
      {data && (data.total > 0 || (data.page ?? page) > 1) && <Pagination disabled={read.loading} page={data.page ?? page} total={data.total} onChange={setPage} />}
    </section>
  </>
}
