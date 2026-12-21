import DelayedStatus from '../../shared/components/DelayedStatus'
import type { TaskDetailView } from '../projects/reviewViews'
import type {AnalysisNavigation} from '../projects/analysisViews'
import type { RegisterLeaveGuard } from '../projects/useDraftLeaveGuard'
import SourceSummary from '../analysis/SourceSummary'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { onApiSessionChanged } from '../../shared/api/client'
import { useListResult } from '../../shared/hooks/useListResult'
import { safeError, useI18n } from '../../shared/i18n'
import { pollTaskRead, reconnectMessage, taskRequest } from './taskApi'
import { isLiveTask, isTaskPage, statusNames, taskDisplayName, taskPhaseName, taskNames, type TaskPage, type TaskType } from './taskTypes'
import TaskDetail from './DeferredTaskDetail'
import { useDocumentVisible } from './useDocumentVisible'
import './task.css'

const resultKinds: TaskType[] = ['statistics_compute', 'boxplot', 'figure_workbench', 'figure_explanation', 'explanation', 'word_report', 'collection_word_report']
// Analysts work on analysis projects only: writing, review, journal, school and literature tasks are not theirs to filter.
const nonAnalysisKind = /^(manuscript_|journal_|school_|literature_|review_(revision|document_export|round_plan)$)/
const analystKinds = (Object.keys(taskNames) as TaskType[]).filter(kind => !nonAnalysisKind.test(kind))
type Props = { assigned?: boolean; resultsOnly?: boolean; detailView?: TaskDetailView; taskReportReturn?:AnalysisNavigation; onDetailViewChange?: (view: TaskDetailView) => void; registerLeaveGuard?: RegisterLeaveGuard; projectId: string; active: boolean; selectedTaskId: string; onSelectTask: (id: string) => void; onBackToResults?: () => void; onOpenFiles?: () => void; onOpenManuscripts?:()=>void; onOpenJournals?:()=>void; onOpenLiterature?: (searchId:string)=>void }
export default function ProjectTasks(props: Props) {
  const [visited, setVisited] = useState(props.active)
  if (props.active && !visited) setVisited(true)
  return visited || props.active ? <Tasks key={props.projectId} {...props} /> : null
}
function Tasks({ projectId, active, selectedTaskId, onSelectTask, onBackToResults, onOpenFiles, onOpenLiterature, onOpenManuscripts, onOpenJournals, detailView, taskReportReturn, onDetailViewChange, registerLeaveGuard, resultsOnly = false, assigned = false }: Props) {
  const { t, locale } = useI18n()
  const visible = useDocumentVisible()
  const layered = detailView !== undefined && onDetailViewChange !== undefined
  const listActive = active && (!layered || !selectedTaskId)
  const [visitedTasks, setVisitedTasks] = useState<string[]>([])
  if (selectedTaskId && !visitedTasks.includes(selectedTaskId)) setVisitedTasks([...visitedTasks, selectedTaskId])
  const detailIds = selectedTaskId && !visitedTasks.includes(selectedTaskId) ? [...visitedTasks, selectedTaskId] : visitedTasks
  const [current, setData] = useState<TaskPage | null>(null)
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState(resultsOnly ? 'succeeded' : '')
  const [kind, setKind] = useState(resultsOnly ? resultKinds[0] : '')
  const [attempt, setAttempt] = useState(0)
  const [loading, setLoading] = useState(active)
  const [error, setError] = useState('')
  const [sessionValid, setSessionValid] = useState(true)
  const data = useListResult({ data: current, valid: sessionValid, error: current ? '' : error }, listActive, projectId)
  const busy = loading || (!!data && !current)
  const table = useRef<HTMLDivElement>(null)
  const ready = !!current
  // Polls update an existing page without moving the reader's position.
  useLayoutEffect(() => {
    if (ready && table.current) table.current.scrollTop = 0
  }, [ready])
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => onApiSessionChanged(() => {
    stop.current?.(); setSessionValid(false); setData(null); setError(''); setLoading(false)
  }), [])
  useEffect(() => {
    if (!listActive || !sessionValid || !visible) return
    const params = new URLSearchParams({ page: String(page), page_size: '10' })
    if (status) params.set('status', status)
    if (kind) params.set('task_type', kind)
    stop.current = pollTaskRead(
      controller => taskRequest(`/api/v1/projects/${encodeURIComponent(projectId)}/tasks?${params}`, controller,
        (value): value is TaskPage => isTaskPage(value, projectId, page), '项目任务读取失败，请重试。'),
      result => {
        const last = Math.max(1, Math.ceil(result.total / 10))
        if (page > last) { setPage(last); return false }
        setData(result); setError('')
        // Keep discovering tasks started by collaborators even after this page is complete.
        return result.items.some(({ task }) => isLiveTask(task)) ? true : 'idle'
      },
      (cause, reconnecting, unavailable) => {
        if (unavailable) setData(null)
        setError(reconnecting ? reconnectMessage : safeError(cause, '项目任务读取失败，请重试。'))
      },
      () => setLoading(false),
    )
    return stop.current
  }, [projectId, listActive, sessionValid, visible, page, status, kind, attempt])
  function filters(next: string, type: 'status' | 'kind') {
    stop.current?.(); setData(null); setPage(1); setLoading(true); setError('')
    if (type === 'status') setStatus(next); else setKind(next)
  }
  const title = t(resultsOnly ? '表格分析结果' : '项目任务')
  const kinds = resultsOnly ? resultKinds : assigned ? analystKinds : Object.keys(taskNames) as TaskType[]
  const compactResults = assigned && resultsOnly
  const kindFilter = <label>{t(resultsOnly ? '成果类型' : '任务类型')}
    <select name="task_type" value={kind} onChange={event => filters(event.target.value, 'kind')}>
      {!resultsOnly && <option value="">{t('全部类型')}</option>}
      {kinds.map(value => <option key={value} value={value}>{t(taskNames[value])}</option>)}
    </select>
  </label>
  const statusFilter = !resultsOnly && <label>{t('任务状态')}
    <select name="status" value={status} onChange={event => filters(event.target.value, 'status')}>
      <option value="">{t('全部状态')}</option>
      {Object.entries(statusNames).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
    </select>
  </label>
  const refreshLabel = t(resultsOnly ? '刷新成果' : '刷新任务列表')
  return <section className="project-tasks" hidden={!active} aria-label={title}>
    <div hidden={layered && !!selectedTaskId} aria-busy={busy} className={assigned ? 'task-list-view analyst-task-list admin-selects' : 'task-list-view'}>
    <div className="task-page-heading">{assigned && !resultsOnly ? null : <h2>{title}</h2>}
      <div className={assigned ? 'task-list-actions admin-filter-options' : 'task-list-actions'}>
        {(resultsOnly || assigned) && kindFilter}
        {assigned && statusFilter}
        <button type="button" aria-label={refreshLabel} disabled={busy || !sessionValid}
          onClick={() => { setLoading(true); setError(''); setAttempt(value => value + 1) }}>{assigned ? t('刷新') : refreshLabel}</button>
      </div>
    </div>
    {!resultsOnly && !assigned && <>
      <p className="task-scope-note">{t('这里展示统一任务及历史绘图、解释任务。')}</p>
      <div className="task-filters">{kindFilter}{statusFilter}</div>
    </>}
    {!sessionValid && <p role="alert">{t('会话已失效，请重新登录。')}</p>}
    {listActive && loading && !data && <DelayedStatus>{t('正在读取项目任务……')}</DelayedStatus>}
    {error === reconnectMessage && <p role="status" className="task-scope-note">{t(error)} {data && t('当前显示上次读取的任务状态。')}</p>}
    {error && error !== reconnectMessage && <p role="alert" className="error-panel">{t(error)}</p>}
    {data && <div className="task-list-panel">
      {!data.total ? <p className="task-empty">{t(resultsOnly ? '此类型暂无已完成的分析成果。' : '此筛选下没有任务。')}</p> : <>
        <div ref={table} className="task-table-scroll workspace-table-scroll" tabIndex={0} role="region" aria-label={resultsOnly ? title : t('项目任务列表')}>
          <table><caption className="visually-hidden">{resultsOnly ? title : t('项目任务列表')}</caption>
          <thead><tr>
            <th scope="col">{t(compactResults ? '成果' : '任务')}</th>
            {!compactResults && <th scope="col">{t('状态与阶段')}</th>}
            <th scope="col">{t('输入来源')}</th><th scope="col">{t('更新时间')}</th>
            {assigned && <th scope="col">{t('操作')}</th>}
          </tr></thead>
          <tbody>{data.items.map(({ task, source }) => {
            const name = t(taskNames[task.task_type])
            const state = t(taskDisplayName(task))
            const phase = t(taskPhaseName(task))
            const open = <button type="button" className={assigned ? 'task-view' : 'task-open button-quiet'}
              aria-label={t(resultsOnly ? '查看{type}成果' : '查看{type}任务', { type: name })}
              disabled={!ready} onClick={() => onSelectTask(task.id)}>{assigned ? t('查看') : name}</button>
            return <tr key={task.id} aria-selected={selectedTaskId === task.id}>
              <td>{assigned ? name : open}{task.origin === 'legacy' && <small>{t('历史任务')}</small>}</td>
              {!compactResults && <td>
                <span className={`status-badge task-status task-status-${task.status}`}>{state}</span>
                {(!assigned || phase !== name && phase !== state) && <small>{phase}</small>}
              </td>}
              <td>
                <strong>{source.filename || t('研究材料')}</strong>
                {source.dataset_source && <SourceSummary source={source.dataset_source} filename={assigned ? undefined : source.filename} />}
                {assigned ? task.input_version.setup_revision != null && <small>{t(source.is_current ? '当前分析配置' : '历史分析配置')}</small> : <>
                  <small>{task.task_type.startsWith('bio_')?t(task.task_type==='bio_figure'?'固定处理结果与绘图参数':'固定生信来源与任务参数'):task.input_version.kind==='review_revision'?t('固定的意见计划、父稿与具体修改'):task.input_version.kind==='review_document_export'?t('固定独立成果版本与 DOCX 来源'):task.input_version.kind==='review_round_plan'?t('冻结的意见来源与固定稿件版本'):task.input_version.kind==='journal_adaptation'?t('冻结的期刊适配输入、所选动作与父稿'):task.input_version.kind==='journal_format_check'?t('冻结的目标、指南要求与稿件版本'):task.input_version.kind==='journal_recommendation'?t('冻结的期刊建议输入与来源'):task.input_version.kind==='pdf_export'?t('已冻结的 DOCX 来源'):task.input_version.kind==='manuscript'?t('已冻结的稿件资料'):task.task_type==='literature_assistance'?t('冻结的文献建议输入'):task.task_type==='literature_search'?t('已冻结的文献检索条件'):['parse_file', 'extract_dataset', 'review_ocr'].includes(task.task_type) ? t(task.task_type === 'review_ocr' ? '原图转录核对' : task.task_type === 'extract_dataset' ? '本地 Excel 结构提取' : '本地文件解析') : task.task_type === 'prepare_dataset' ? t('本地数据整理') : task.task_type === 'analysis_plan' ? t('整理数据分析计划') : t('分析配置 v{revision}', { revision: task.input_version.setup_revision ?? 0 })}</small>
                  {task.task_type==='literature_assistance'&&<small>{t(source.is_current?'绑定提交时的输入版本':'绑定历史论述版本')}</small>}
                  {!task.task_type.startsWith('bio_')&&!['review_revision','review_document_export','review_round_plan','journal_adaptation','journal_format_check','journal_recommendation','pdf_export','manuscript_draft','manuscript_docx','literature_assistance','literature_search','parse_file', 'extract_dataset', 'prepare_dataset', 'analysis_plan', 'review_ocr'].includes(task.task_type) && <small>{t(source.is_current ? '当前分析配置' : '历史分析配置')}</small>}
                </>}
              </td>
              <td>{task.updated_at === null ? t('未记录') : <time dateTime={task.updated_at}>{new Date(task.updated_at).toLocaleString(locale)}</time>}</td>
              {assigned && <td>{open}</td>}
            </tr>
          })}</tbody></table></div>
        {assigned && data.total <= 10
          ? <p className="task-pagination">{t('共 {total} 项', { total: data.total })}</p>
          : <nav className="task-pagination" aria-label={t('项目任务分页')}>
          {!resultsOnly && <span>{t('共 {total} 项 · 第 {page} / {pages} 页', { total: data.total, page: data.page, pages: Math.max(1, Math.ceil(data.total / 10)) })}</span>}
          <button type="button" disabled={busy || page <= 1} onClick={() => { setLoading(true); setError(''); setData(null); setPage(value => value - 1) }}>{t('上一页')}</button>
          {resultsOnly && <span>{t('第 {page} / {pages} 页', { page: data.page, pages: Math.max(1, Math.ceil(data.total / 10)) })}</span>}
          <button type="button" disabled={busy || page >= Math.ceil(data.total / 10)} onClick={() => { setLoading(true); setError(''); setData(null); setPage(value => value + 1) }}>{t('下一页')}</button>
        </nav>}</>}
    </div>}
    </div>
    {layered && selectedTaskId && <div className="task-detail-back"><button type="button" className="button-quiet"
      onClick={onBackToResults ?? (() => onSelectTask(''))}>{t(onBackToResults ? '返回成果列表' : '返回任务列表')}</button></div>}
    {sessionValid && detailIds.map(id => <div key={id} hidden={!active || id !== selectedTaskId}>
      <TaskDetail assigned={assigned} allowUsage={!assigned} onOpenJournals={onOpenJournals} onOpenManuscripts={onOpenManuscripts} projectId={projectId} taskId={id}
        active={active && id === selectedTaskId} view={layered ? detailView : undefined} taskReportReturn={id===selectedTaskId?taskReportReturn:undefined}
        onViewChange={onDetailViewChange} registerLeaveGuard={registerLeaveGuard}
        onChanged={() => setAttempt(value => value + 1)} onOpenFiles={onOpenFiles} onOpenLiterature={onOpenLiterature} />
    </div>)}
    {!resultsOnly && !layered && sessionValid && !selectedTaskId && <p className="task-empty">{t('选择任务，查看详细记录。')}</p>}
  </section>
}
