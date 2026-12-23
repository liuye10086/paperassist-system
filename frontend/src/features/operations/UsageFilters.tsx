import AdminDateInput from './AdminDateInput'
import ActionToast from '../../shared/components/ActionToast'
import { useId, useState, type FormEvent } from 'react'
import { useI18n } from '../../shared/i18n'
import { AdminSearchFields, MoreFiltersButton } from './AdminFilterControls'
import { timeFields } from './operationsApi'
import { groupNames } from './usageLabels'

const idFields = [['user_id', '用户标识'], ['project_id', '项目标识'], ['task_id', '任务标识']]

type Props = {
  metrics?: boolean
  filters: Record<string, string>
  apply: (filters: Record<string, string>) => void
  loading: boolean
  reload: () => void
}

export default function UsageFilters({ metrics = false, filters, apply, loading, reload }: Props) {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const [error, setError] = useState('')
  const moreId = useId()
  const extraCount = Object.keys(filters).filter(key => key !== 'model' && key !== 'group_by').length
  const filtered = Object.keys(filters).some(key => key !== 'group_by' || filters[key] !== 'model')

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const next: Record<string, string> = {}
    if (!metrics) {
      for (const key of ['group_by', 'model', ...idFields.map(([name]) => name)]) {
        const value = String(data.get(key) ?? '').trim()
        if (value) next[key] = value
      }
    }
    for (const { key } of timeFields) {
      const value = String(data.get(key) ?? '')
      if (value) next[key] = new Date(value).toISOString()
    }
    if (next.from && next.to && next.from >= next.to) {
      setExpanded(true)
      setError('起始时间必须早于结束时间。')
      return
    }
    setError('')
    apply(next)
  }

  const dates = timeFields.map(({ key, label, type }) => <label key={key}>
    {t(label)}<AdminDateInput type={type} name={key}
      onInvalid={event => { event.preventDefault(); setExpanded(true); setError('请填写完整的日期和时间。') }} />
  </label>)
  const clear = (filtered || expanded) && <button type="reset" className="button-quiet">{t('清除筛选')}</button>

  return <form className="admin-selects usage-filters" aria-label={t('筛选条件')}
    onSubmit={search} onReset={() => { setError(''); apply({}) }}>
    <div className="admin-account-toolbar">
      <div className="admin-filter-options">
        {metrics ? dates : <>
          <label>{t('聚合维度')}<select name="group_by">
            {Object.entries(groupNames).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
          </select></label>
          <MoreFiltersButton controls={moreId} expanded={expanded} count={extraCount} toggle={() => setExpanded(open => !open)} />
        </>}
        {clear}
      </div>
      {metrics ? <div className="admin-account-filters usage-metric-search">
        <button type="submit">{t('搜索')}</button>
        <button type="button" onClick={reload} disabled={loading}>{t('刷新')}</button>
      </div> : <AdminSearchFields label="精确模型" name="model" maxLength={200} loading={loading} reload={reload} />}
    </div>
    {!metrics && <div className="admin-filter-options admin-advanced-filters" id={moreId} hidden={!expanded}>
      {idFields.map(([key, label]) => <label key={key}>{t(label)}<input name={key} maxLength={128} /></label>)}
      {dates}
    </div>}
    {error && <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}
  </form>
}
