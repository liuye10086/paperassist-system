import AdminDateInput from './AdminDateInput'
import ActionToast from '../../shared/components/ActionToast'
import { useId, useState, type FormEvent } from 'react'
import { useI18n } from '../../shared/i18n'
import { AdminSearchFields, MoreFiltersButton } from './AdminFilterControls'
import { timeFields } from './operationsApi'

type Props = {
  audit: boolean
  linkedLabel: string
  filters: Record<string, string>
  apply: (next: Record<string, string>) => void
  loading: boolean
  reload: () => void
}

export default function LogFilters({ audit, linkedLabel, filters, apply, loading, reload }: Props) {
  const { t } = useI18n()
  const [draft, setDraft] = useState(filters)
  const [expanded, setExpanded] = useState(Boolean(filters.task_id))
  const [error, setError] = useState('')
  const moreId = useId()
  const searchKey = audit ? 'target_user_id' : 'request_id'
  const extraCount = ['task_id', 'user_id', 'from', 'to'].filter(key => filters[key]).length

  function update(key: string, value: string) {
    setDraft(current => ({ ...current, [key]: value }))
    setError('')
  }

  function field(key: string) {
    return {
      name: key, value: draft[key] ?? '',
      onChange: (event: React.ChangeEvent<HTMLInputElement>) => update(key, event.currentTarget.value),
    }
  }

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const next: Record<string, string> = {}
    for (const [key, raw] of Object.entries(draft)) {
      const value = raw.trim()
      if (value) next[key] = key === 'from' || key === 'to' ? new Date(value).toISOString() : value
    }
    if (linkedLabel) {
      const key = audit ? 'target_user_id' : 'task_id'
      next[key] = filters[key]
    }
    if (next.request_id && !/^[a-f0-9]{32}$/.test(next.request_id)) {
      setError('请输入 32 位小写十六进制请求标识。')
      return
    }
    if (next.from && next.to && next.from >= next.to) {
      setExpanded(true)
      setError('起始时间必须早于结束时间。')
      return
    }
    setError('')
    apply(next)
  }

  return <form className="log-filters" aria-label={t('筛选条件')} onSubmit={search}
    onReset={event => { event.preventDefault(); setDraft({}); setError(''); apply({}) }}>
    <div className="admin-account-toolbar">
      <div className="admin-filter-options">
        {audit
          ? <label>{t('操作者账号标识')}<input {...field('actor_user_id')} maxLength={128} /></label>
          : <label>{t('HTTP 状态')}<input {...field('status')} type="number" min={100} max={599} placeholder={t('全部')}
            onInvalid={event => { event.preventDefault(); setError('请输入 100 至 599 之间的 HTTP 状态码。') }} /></label>}
        <MoreFiltersButton expanded={expanded} controls={moreId} count={extraCount} toggle={() => setExpanded(open => !open)} />
        {(expanded || Object.keys(filters).length > 0 || error) && <button type="reset" className="button-quiet">{t('清除筛选')}</button>}
      </div>
      {audit && linkedLabel ? <div className="admin-account-filters admin-search-fields">
        <label>{t('目标账号')}<input type="search" readOnly value={linkedLabel} title={linkedLabel} /></label>
        <button type="submit">{t('搜索')}</button>
        <button type="button" disabled={loading} onClick={reload}>{t('刷新')}</button>
      </div> : <AdminSearchFields name={searchKey} label={audit ? '目标账号标识' : '请求标识'} maxLength={128}
        value={draft[searchKey] ?? ''} onChange={value => update(searchKey, value)} loading={loading} reload={reload} />}
    </div>
    <div className="admin-filter-options admin-advanced-filters" hidden={!expanded} id={moreId}>
      {!audit && <>
        {linkedLabel
          ? <label>{t('关联任务')}<input readOnly value={t(linkedLabel)} /></label>
          : <label>{t('任务标识')}<input {...field('task_id')} maxLength={128} /></label>}
        <label>{t('用户标识')}<input {...field('user_id')} maxLength={128} /></label>
      </>}
      {timeFields.map(({ key, type, label }) => <label key={key}>{t(label)}<AdminDateInput {...field(key)} type={type}
        onInvalid={event => { event.preventDefault(); setExpanded(true); setError('请填写完整的日期和时间。') }} /></label>)}
    </div>
    {error && <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}
  </form>
}
