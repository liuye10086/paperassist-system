import { useState } from 'react'
import { useI18n } from '../../shared/i18n'
import { AdminSearchFields } from './AdminFilterControls'
import { DateValue, Pagination, Table } from './OperationsCommon'
import type { ConfigurationEvent, VersionSummary } from './configurationTypes'

type Props = {
  view: 'versions' | 'events'
  versions: VersionSummary[]
  events: ConfigurationEvent[]
  currentId?: string
  disabled: boolean
  loading: boolean
  choose: (id: string) => void
  refresh: () => void
}

export default function ConfigurationHistory({ view, versions, events, currentId, disabled, loading, choose, refresh }: Props) {
  const { t, locale } = useI18n()
  const [filter, setFilter] = useState('全部')
  const [input, setInput] = useState('')
  // A submitted date keeps the format the administrator searched for when the UI switches language.
  const [query, setQuery] = useState({ text: '', locale })
  const [page, setPage] = useState(1)
  const isEvent = view === 'events'
  const filters = isEvent ? ['全部', '启用', '回退'] : ['全部', '当前有效', '其他版本']
  const headers = isEvent ? ['操作时间', '变更类型', '配置变更理由', '操作'] : ['创建时间', '版本状态', '操作']
  const activated = new Set(events.map(event => event.after_version_id))
  const rows = isEvent ? events.map(event => ({
    id: event.id, target: event.after_version_id, date: event.created_at,
    label: event.operation === 'rollback' ? '回退' : '启用', reason: event.reason,
  })) : versions.map(version => ({
    id: version.id, target: version.id, date: version.created_at,
    label: version.id === currentId ? '当前有效' : activated.has(version.id) ? '曾经生效' : '已保存修订', reason: '',
  }))
  const matches = rows.filter(row => {
    if (filter === '其他版本' ? row.target === currentId : filter !== '全部' && filter !== row.label) return false
    if (!query.text) return true
    const content = isEvent ? row.reason : new Date(row.date).toLocaleString(query.locale)
    return content.toLocaleLowerCase(query.locale).includes(query.text)
  })
  const visiblePage = Math.min(page, Math.max(1, Math.ceil(matches.length / 10)))
  const start = (visiblePage - 1) * 10
  return <section className="configuration-list" aria-label={t(isEvent ? '配置操作事件' : '历史版本')}>
    <form className="admin-account-toolbar" onSubmit={event => {
      event.preventDefault()
      setQuery({ text: input.trim().toLocaleLowerCase(locale), locale })
      setPage(1)
    }}>
      <div className="usage-view-tabs">
        {filters.map(label => <button type="button" key={label} aria-pressed={label === filter}
          onClick={() => { setFilter(label); setPage(1) }}>{t(label)}</button>)}
      </div>
      <small>{t('最近 100 条')}</small>
      <AdminSearchFields label={isEvent ? '变更理由' : '创建时间'} name={view} maxLength={isEvent ? 500 : 40}
        value={input} onChange={setInput} loading={loading} reload={refresh} />
    </form>
    <Table headers={headers}>
      {matches.slice(start, start + 10).map((row, index) => <tr key={row.id}>
        <td data-label={t(headers[0])}><DateValue value={row.date} /></td>
        <td data-label={t(headers[1])}><span className="configuration-status" data-current={row.label === '当前有效' || row.label === '启用'}>{t(row.label)}</span></td>
        {isEvent && <td data-label={t(headers[2])}>{row.reason}</td>}
        <td className="usage-action" data-label={t('操作')}>
          <button type="button" disabled={disabled} aria-label={t('选择配置版本 {number}', { number: start + index + 1 })}
            onClick={() => choose(row.target)}>{t('选择版本')}</button>
        </td>
      </tr>)}
      {!matches.length && !loading && <tr><td colSpan={headers.length} className="usage-empty">{t('没有符合筛选条件的记录。')}</td></tr>}
    </Table>
    {matches.length > 0 && <Pagination page={visiblePage} total={matches.length} onChange={setPage} />}
  </section>
}
