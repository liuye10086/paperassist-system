import { useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import DelayedStatus from '../../shared/components/DelayedStatus'
import { PROJECT_PAGE_SIZE, typeNames, type Project } from './projectTypes'
import { fileCountLabel, useI18n } from '../../shared/i18n'
import { AdminSearchFields } from '../operations/AdminFilterControls'
import './projectList.css'

export type ProjectListQuery = {
  page: number
  q: string
  type: '' | Project['project_type']
}

type ProjectListProps = {
  ref?: Ref<HTMLElement>
  items: Project[]
  total: number
  query: ProjectListQuery
  searchDraft: string
  loading: boolean
  refreshing?: boolean
  inert?: boolean
  error: string
  onSearchDraftChange: (value: string) => void
  onQueryChange: (query: ProjectListQuery) => void
  onOpen: (projectId: string) => void
  onRetry: () => void
  presentation?: 'cards' | 'table' | 'assigned' | 'customer'
  cardStatus?: (item: Project) => ReactNode
  emptyMessage?: string
  typeLabels?: Record<Project['project_type'], string>
  /** Projects per page as requested by the host; analysts keep the shared default. */
  pageSize?: number
  /** Shows “新建项目” in the empty state (wireframe 19). */
  onCreate?: () => void
}

export default function ProjectList({ ref, items, total, query, searchDraft, loading, refreshing = false, inert, error,
  onSearchDraftChange, onQueryChange, onOpen, onRetry, presentation = 'table', cardStatus,
  emptyMessage = '还没有项目，请先创建一个项目。', typeLabels = typeNames, pageSize = PROJECT_PAGE_SIZE, onCreate }: ProjectListProps) {
  const { t, locale } = useI18n()
  const busy = loading || refreshing
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const filtered = Boolean(query.q || query.type)
  const customer = presentation === 'customer'
  const cards = customer || presentation === 'cards'
  const assigned = presentation === 'assigned'
  const showToolbar = assigned || customer
  const pageSummary = <span>{t('共 {total} 个项目 · 第 {page} / {pages} 页', { total, page: query.page, pages })}</span>

  const content = useRef<HTMLDivElement>(null)
  const displayed = useRef(query)
  const [emptyFiltered, setEmptyFiltered] = useState(filtered)
  if (!refreshing && emptyFiltered !== filtered) setEmptyFiltered(filtered)
  useLayoutEffect(() => {
    if (!showToolbar || busy) return
    const previous = displayed.current
    if (content.current && (previous.type !== query.type || previous.q !== query.q || previous.page !== query.page)) {
      const scrollArea = assigned ? content.current.querySelector('.project-table-scroll') : content.current
      if (scrollArea) scrollArea.scrollTop = 0
    }
    displayed.current = query
  }, [showToolbar, assigned, busy, query])

  function clearFilters() {
    onSearchDraftChange('')
    onQueryChange({ ...query, page: 1, q: '', type: '' })
  }

  return <section ref={ref} inert={inert} tabIndex={ref ? -1 : undefined} className={assigned ? 'project-list assigned-project-list' : customer ? 'project-list customer-project-list' : 'project-list'} aria-label={t("项目列表区域")} aria-busy={busy}>
    <form className={showToolbar ? 'admin-account-toolbar' : 'project-list-filters'} onSubmit={event => {
      event.preventDefault()
      onQueryChange({ ...query, page: 1, q: searchDraft.trim() })
    }}>
      {showToolbar ? <>
        <div className="admin-filter-options">
          <div className="admin-status-filters" role="group" aria-label={t('筛选项目类型')}>
            {Object.entries({ '': '全部', ...typeLabels }).map(([type, label]) =>
              <button key={type} type="button" aria-pressed={query.type === type}
                onClick={() => onQueryChange({ ...query, type: type as ProjectListQuery['type'], page: 1 })}>{t(label)}</button>)}
          </div>
          {filtered && <button type="button" className="button-quiet" onClick={clearFilters}>{t('清除筛选')}</button>}
        </div>
        <AdminSearchFields label="项目名称" name="q" maxLength={120} value={searchDraft}
          onChange={onSearchDraftChange} loading={busy} reload={onRetry} />
      </> : <>
        <label className="project-search-field">{t("搜索项目名称")}<input value={searchDraft} onChange={event => onSearchDraftChange(event.target.value)} maxLength={120} /></label>
        <button type="submit" className="button-primary">{t("搜索项目")}</button>
        <label>{t("筛选项目类型")}<select value={query.type} onChange={event => onQueryChange({
          ...query, page: 1, type: event.target.value as ProjectListQuery['type'],
        })}>
          <option value="">{t("全部类型")}</option>
          {Object.entries(typeLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
        </select></label>
        <button type="button" className="button-quiet" onClick={clearFilters}>{t("清除筛选")}</button>
      </>}
    </form>
    <div ref={content} className="project-list-content" tabIndex={cards ? 0 : undefined} role={cards ? 'region' : undefined}
      aria-label={cards ? t('项目列表') : undefined}>
      {loading && !items.length && <DelayedStatus>{t("正在读取项目列表……")}</DelayedStatus>}
      {error && <div className="error-panel" role="alert">{t(error)}{' '}
        <button type="button" onClick={onRetry} disabled={loading}>{t("重试项目列表")}</button>
      </div>}
      {cards ? <div className="project-card-list" inert={refreshing}>
        {items.map(project => <article key={project.id} className="research-project-card">
          <div className="project-card-labels">
            <span className="project-type-badge">{t(typeLabels[project.project_type])}</span>
            {cardStatus?.(project)}
          </div>
          <h3>{customer
            ? <span className="project-name" title={project.name}>{project.name}</span>
            : <button type="button" className="project-name" onClick={() => onOpen(project.id)}>{project.name}</button>}</h3>
          <p>{project.research_topic}</p>
          <div className="research-project-meta"><span>{fileCountLabel(project.file_count)}</span>
            <time dateTime={project.updated_at}>{t('最近更新 {date}', { date: new Date(project.updated_at).toLocaleDateString(locale) })}</time></div>
          <button type="button" className={customer ? 'project-card-open button-accent' : 'project-row-open button-quiet'}
            aria-label={t('打开项目 {name}', { name: project.name })} onClick={() => onOpen(project.id)}>
            {t('打开项目')}{!customer && <span aria-hidden="true">→</span>}
          </button>
        </article>)}
      </div> : <div className="project-table-scroll workspace-table-scroll" tabIndex={0} role="region" aria-label={t('项目列表')}>
        <table className="project-table" aria-label={t('项目列表')}>
          <thead><tr><th scope="col">{t("项目名称")}</th><th scope="col">{t("项目类型")}</th><th scope="col">{t("创建时间")}</th>
            <th scope="col">{t("最近更新时间")}</th><th scope="col" className="table-number">{t("文件数")}</th><th scope="col">{t("操作")}</th></tr></thead>
          <tbody inert={refreshing}>{items.map(project => <tr key={project.id}>
            <td>{assigned ? <strong>{project.name}</strong> :
              <button type="button" className="project-name" onClick={() => onOpen(project.id)}>{project.name}</button>}</td>
            <td><span className="project-type-badge">{t(typeLabels[project.project_type])}</span></td>
            <td data-label={assigned ? t('创建时间') : undefined}><time dateTime={project.created_at}>{new Date(project.created_at).toLocaleString(locale)}</time></td>
            <td data-label={assigned ? t('最近更新时间') : undefined}><time dateTime={project.updated_at}>{new Date(project.updated_at).toLocaleString(locale)}</time></td>
            <td data-label={assigned ? t('文件数') : undefined} className="table-number">{project.file_count}</td>
            <td><button type="button" className={assigned ? 'assigned-open' : 'project-row-open button-quiet'}
              aria-label={t('打开项目 {name}', { name: project.name })} onClick={() => onOpen(project.id)}>
              {assigned ? t('打开') : <span aria-hidden="true">→</span>}
            </button></td>
          </tr>)}</tbody>
        </table>
      </div>}
      {!loading && !error && total === 0 && <div className="empty-preview">
        <p>{t(emptyFiltered ? '没有匹配的项目。' : emptyMessage)}</p>
        {!emptyFiltered && onCreate && <button type="button" className="button-primary" disabled={refreshing} onClick={onCreate}>{t('新建项目')}</button>}
      </div>}
    </div>
    {showToolbar && pages === 1
      ? !error && !loading && <p className="project-pagination">{t('共 {total} 个项目', { total })}</p>
      : <nav className="project-pagination" aria-label={t('项目分页')}>
        <button type="button" onClick={() => onQueryChange({ ...query, page: query.page - 1 })} disabled={busy || query.page <= 1}>{t("上一页")}</button>
        {pageSummary}
        <button type="button" onClick={() => onQueryChange({ ...query, page: query.page + 1 })} disabled={busy || query.page >= pages}>{t("下一页")}</button>
      </nav>}
  </section>
}
