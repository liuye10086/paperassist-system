import {type ReactNode, useMemo, useState} from 'react'
import {useI18n} from '../i18n'
import './detailLayers.css'

type Props<T> = {
  items: readonly T[]
  pageSize?: number
  initialPage?: number
  searchText?: (item:T) => string
  children: (pageItems: T[], start: number) => ReactNode
}

export default function PagedList<T>({items, pageSize = 20, initialPage = 1, searchText, children}: Props<T>) {
  const {t} = useI18n()
  const [page, setPage] = useState(initialPage)
  const [query, setQuery] = useState('')
  const canSearch = !!searchText && items.length > pageSize
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase()
    return canSearch && term ? items.filter(item=>searchText(item).toLowerCase().includes(term)) : items
  }, [items, query, canSearch, searchText])
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const current = Math.min(page, pages)
  const start = (current - 1) * pageSize
  const rows = filtered.slice(start, start + pageSize)
  return <>
    <PageControls total={filtered.length} size={pageSize} page={current} onPage={setPage}>
      {canSearch && <input type="search" value={query} aria-label={t('在全部记录中查找')} placeholder={t('在全部记录中查找')}
        onKeyDown={e=>{if(e.key==='Enter')e.preventDefault()}}
        onChange={e=>{setQuery(e.target.value);setPage(1)}}/>}
    </PageControls>
    {children(rows, start)}
  </>
}

type PageProps = {
  page: number
  total: number
  size: number
  disabled?: boolean
  onPage: (page:number) => void
  label?: string
  children?: ReactNode
}

export function PageControls({page:current, total, size, onPage, label, children, disabled = false}:PageProps) {
  const {t} = useI18n()
  const pages = Math.ceil(total / size)
  if (pages <= 1 && !children) return null
  const start = (current - 1) * size
  return <nav className="record-pages" aria-label={label ?? t('记录分页')}>
      {children}
      <span aria-live="polite">{total
        ? t('{start}–{end}，共 {count} 条', {start: start + 1, end: Math.min(total, start + size), count: total})
        : t('没有匹配的记录')}</span>
      {pages>1 && <div>
        <button type="button" aria-label={t('第一页')} disabled={disabled || current === 1} onClick={() => onPage(1)}>«</button>
        <button type="button" aria-label={t('上一页')} disabled={disabled || current === 1} onClick={() => onPage(current - 1)}>‹</button>
        <input key={current} type="number" aria-label={t('跳转到页码')} disabled={disabled} min="1" max={pages} defaultValue={current}
          onKeyDown={e => {if (e.key === 'Enter') {e.preventDefault(); e.currentTarget.blur()}}}
          onBlur={e => {
            if (!disabled && e.currentTarget.value && e.currentTarget.validity.valid && e.currentTarget.valueAsNumber !== current) onPage(e.currentTarget.valueAsNumber)
            else e.currentTarget.value = String(current)
          }}/>
        <small>/ {pages}</small>
        <button type="button" aria-label={t('下一页')} disabled={disabled || current === pages} onClick={() => onPage(current + 1)}>›</button>
        <button type="button" aria-label={t('最后一页')} disabled={disabled || current === pages} onClick={() => onPage(pages)}>»</button>
      </div>}
    </nav>
}
