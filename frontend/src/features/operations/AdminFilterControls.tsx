import { useI18n } from '../../shared/i18n'

type Props = {
  label: string
  name: string
  maxLength: number
  placeholder?: string
  value?: string
  onChange?: (value: string) => void
  loading: boolean
  reload: () => void
}

export function AdminSearchFields({ label, name, maxLength, placeholder, value, onChange, loading, reload }: Props) {
  const { t } = useI18n()
  return <div className="admin-account-filters admin-search-fields">
    <label>{t(label)}<input type="search" name={name} maxLength={maxLength} value={value}
      onChange={onChange && (event => onChange(event.currentTarget.value))}
      placeholder={placeholder && t(placeholder)} /></label>
    <button type="submit">{t('搜索')}</button>
    <button type="button" disabled={loading} onClick={reload}>{t('刷新')}</button>
  </div>
}

type MoreProps = {
  expanded: boolean
  controls: string
  count: number
  toggle: () => void
}

export function MoreFiltersButton({ expanded, controls, count, toggle }: MoreProps) {
  const { t } = useI18n()
  return <button type="button" className="admin-more-filters" aria-expanded={expanded} aria-controls={controls} onClick={toggle}>
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d="M2 6h4m4 0h8M2 14h8m4 0h4" /><circle cx="8" cy="6" r="2" /><circle cx="12" cy="14" r="2" />
    </svg>
    {t('更多筛选')}{count > 0 && <span className="admin-filter-count">{count}</span>}
  </button>
}
