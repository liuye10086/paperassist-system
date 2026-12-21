import { useEffect } from 'react'
import { useListResult } from '../../shared/hooks/useListResult'
import ProjectList, { type ProjectListQuery } from '../projects/ProjectList'
import { PROJECT_PAGE_SIZE, isProjectPage, type ProjectPage } from '../projects/projectTypes'
import { useResearchRead } from '../research-results/api'

export default function AssignedProjectList({ active, query, searchDraft, onQueryChange, onSearchDraftChange, onOpen }: {
  active: boolean
  query: ProjectListQuery
  searchDraft: string
  onQueryChange: (query: ProjectListQuery) => void
  onSearchDraftChange: (draft: string) => void
  onOpen: (id: string) => void
}) {
  const params = new URLSearchParams({ page: String(query.page), page_size: String(PROJECT_PAGE_SIZE) })
  if (query.q) params.set('q', query.q)
  if (query.type) params.set('type', query.type)
  const read = useResearchRead<ProjectPage>(`/api/v1/assigned-projects?${params}`, active)
  const current = isProjectPage(read.data, query.page) ? read.data : null
  const last = Math.max(1, Math.ceil((current?.total ?? 0) / PROJECT_PAGE_SIZE))
  const correcting = active && !!current && current.page > last
  useEffect(() => {
    if (correcting) onQueryChange({ ...query, page: last })
  }, [correcting, last, onQueryChange, query])
  const error = read.error || (read.data && !current ? '项目列表格式不正确。' : '')
  const page = useListResult({ data: correcting ? null : current, valid: read.valid, error }, true)
  if (!active && !page) return null
  return <ProjectList presentation="assigned" items={page?.items ?? []} total={page?.total ?? 0}
    query={{ ...query, page: page?.page ?? query.page }} searchDraft={searchDraft}
    loading={!page && !error} refreshing={!!page && (read.loading || !current || correcting)}
    error={error} onSearchDraftChange={onSearchDraftChange} onQueryChange={onQueryChange}
    onOpen={onOpen} onRetry={read.refresh} emptyMessage="目前没有分配给你的项目。"/>
}
