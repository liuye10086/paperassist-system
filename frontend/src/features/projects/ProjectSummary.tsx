import DelayedStatus from '../../shared/components/DelayedStatus'
import {STANDARD_REQUEST_TIMEOUT_MS} from '../../shared/api/requestTimeouts'
import ArtifactLibrary from './ArtifactLibrary'
import BioAnalysisRuns from '../bioinformatics/BioAnalysisRuns'
import type { AnalysisNavigation, ArtifactNavigation } from './analysisViews'
import ReviewResultsSummary from '../reviews/ReviewResultsSummary'
import {reviewHash,reviewItemLabel} from '../reviews/reviewTypes'
import {submissionStatuses} from '../journals/adaptationContracts'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { apiFetch, onApiSessionChanged } from '../../shared/api/client'
import { artifactFilename } from '../../shared/components/artifactFilename'
import ProjectDownloadLink from '../../shared/components/ProjectDownloadLink'
import { isProjectSummary, type ProjectSummaryData, type SummarySource, type SummaryTask, type SummaryArtifact } from './projectSummaryTypes'
import { useI18n } from '../../shared/i18n'
import './projectSummary.css'

type Props = { showArtifactNavigation?:boolean; artifactNavigation?:ArtifactNavigation; onArtifactNavigate?:(next:ArtifactNavigation)=>void; onAnalysisNavigate?:(next:AnalysisNavigation)=>void; projectId: string; projectType: 'sci' | 'thesis' | 'research'; view?: 'overview' | 'artifacts' | 'all'; active?: boolean; onOpenManuscripts?:()=>void; onOpenJournals?:()=>void }
const taskNames = { statistics: '描述统计', boxplot: '箱线图生成', explanation: 'AI 分析解释', report: 'Word 报告导出' }
const statuses: Record<SummaryTask['status'], string> = {
  queued: '待执行',
  waiting_input: '等待资料', waiting_confirmation: '等待确认',
  submitting: '提交中', running: '运行中', completed: '已完成', failed: '失败', uncertain: '结果不确定', unknown: '状态未知',
}

function Source({ item }: { item: SummarySource|SummaryArtifact }) {
  const { t } = useI18n()
  const context = 'collection_id' in item&&item.collection_id?'同源多结果集合':item.current_revision === null ? '当前设置未记录'
    : item.setup_revision === item.current_revision ? '当前结果' : '历史结果'
  return <div className="summary-readable-source"><strong>{item.filename}</strong>
    <span>{t(context)}</span></div>
}

function SummaryIcon({ kind }: { kind: 'task' | 'figure' | 'report' }) {
  return <svg className="summary-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {kind === 'report' ? <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Zm0 0v6h6M8 13h8m-8 4h5" />
      : <path d="M4 3v17h17M9 15V9m5 6V5m5 10v-4" />}
  </svg>
}

function Pagination({ label, page, total, onChange }: { label: string; page: number; total: number; onChange: (page: number) => void }) {
  const { t } = useI18n()
  const pages = Math.max(1, Math.ceil(total / 10))
  return <nav className="summary-pagination" aria-label={t('{label}分页', { label })}>
    <span>{t('共 {total} 项 · 第 {page} / {pages} 页', { total, page, pages })}</span>
    <button type="button" aria-label={t('{label}上一页', { label })} disabled={page <= 1} onClick={() => onChange(page - 1)}>{t("上一页")}</button>
    <button type="button" aria-label={t('{label}下一页', { label })} disabled={page >= pages} onClick={() => onChange(page + 1)}>{t("下一页")}</button>
  </nav>
}

export default function ProjectSummary(props: Props) {
  return <Summary key={`${props.projectId}:${props.projectType}`} {...props} />
}

function Summary({ projectId, projectType, view = 'all', active = true, onOpenManuscripts, onOpenJournals, artifactNavigation, onArtifactNavigate, onAnalysisNavigate, showArtifactNavigation = true }: Props) {
  const { t, locale } = useI18n()
  const viewRef=useRef(view)
  useLayoutEffect(()=>{viewRef.current=view},[view])
  const [data, setData] = useState<ProjectSummaryData | null>(null)
  const [localNavigation,setLocalNavigation]=useState<ArtifactNavigation>({view:'list',artifactId:'',kind:'',page:1})
  const navigation=artifactNavigation??localNavigation
  const navigate=onArtifactNavigate??setLocalNavigation
  const [pages, setPages] = useState({ tasks: 1, artifacts: navigation.page })
  const [attempt, setAttempt] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [sessionChanged, setSessionChanged] = useState(false)
  const validSession = useRef(true)
  const request = useRef<AbortController | null>(null)
  const artifactsActive = active && view === 'artifacts'
  const previouslyArtifactsActive = useRef(artifactsActive)
  const previouslyActive = useRef(active)

  useEffect(() => onApiSessionChanged(() => {
    validSession.current = false
    setSessionChanged(true)
    request.current?.abort()
    setData(null); setError(''); setLoading(false)
  }), [])

  useEffect(() => {
    if (!validSession.current || !active) {
      setLoading(false)
      return
    }
    if (!previouslyActive.current) {
      setData(null)
      setError('')
      setLoading(true)
    }
    const controller = new AbortController()
    request.current = controller
    let live = true
    const valid = () => live && validSession.current && !controller.signal.aborted
    const timeout = window.setTimeout(() => {
      if (!valid()) return
      controller.abort(); setData(null); setError('项目摘要读取超时，请重试。'); setLoading(false)
    }, STANDARD_REQUEST_TIMEOUT_MS)
    async function load() {
      try {
        const params = new URLSearchParams({ task_page: String(pages.tasks), artifact_page: String(pages.artifacts), page_size: '10' })
        const response = await apiFetch(`/api/v1/projects/${encodeURIComponent(projectId)}/summary?${params}`, { signal: controller.signal })
        if (!response.ok) throw new Error('summary_failed')
        const result: unknown = await response.json()
        if (!valid()) return
        if (!isProjectSummary(result, projectId, projectType, pages.tasks, pages.artifacts)) throw new Error('summary_invalid')
        const next = { tasks: Math.min(pages.tasks, Math.max(1, Math.ceil(result.tasks.total / 10))),
          artifacts: viewRef.current === 'artifacts' ? pages.artifacts : Math.min(pages.artifacts, Math.max(1, Math.ceil(result.artifacts.total / 10))) }
        if (next.tasks !== pages.tasks || next.artifacts !== pages.artifacts) {
          setPages(next)
          return
        }
        setData(result); setLoading(false)
      } catch {
        if (valid()) { setData(null); setError('项目摘要读取失败，请重试。'); setLoading(false) }
      } finally {
        window.clearTimeout(timeout)
      }
    }
    void load()
    return () => { live = false; controller.abort(); window.clearTimeout(timeout) }
  }, [active, projectId, projectType, pages, attempt])

  const refresh = useCallback((next = pages) => {
    if (!validSession.current) return
    request.current?.abort()
    setData(null); setError(''); setLoading(true); setPages(next); setAttempt(value => value + 1)
  }, [pages])

  useEffect(() => {
    const enteringArtifacts = artifactsActive && !previouslyArtifactsActive.current
    const leavingArtifacts = previouslyArtifactsActive.current && !artifactsActive
    const becameVisible = active && !previouslyActive.current
    previouslyArtifactsActive.current = artifactsActive
    previouslyActive.current = active
    if (enteringArtifacts && !becameVisible) refresh()
    if (leavingArtifacts) request.current?.abort()
  }, [active, artifactsActive, refresh])

  useEffect(()=>{ if(view==='artifacts' && pages.artifacts!==navigation.page) refresh({...pages,artifacts:navigation.page}) },[view,navigation.page,pages,refresh])

  const title = view === 'overview' ? '项目任务概览' : view === 'artifacts' ? navigation.view === 'layout' ? '排版导出记录' : navigation.view === 'detail' ? '成果详情' : '成果列表' : '项目任务与成果'

  return <section className="project-summary project-summary-panel" aria-label={t(title)} aria-busy={loading}>
    <div className="summary-panel-heading"><h3>{t(title)}</h3>
      <button type="button" disabled={loading || sessionChanged} onClick={() => refresh()}>{t(view === 'artifacts' ? '刷新成果' : '刷新项目摘要')}</button></div>
    {active && loading && <DelayedStatus>{t("正在读取项目摘要……")}</DelayedStatus>}
    {error && <><p role="alert" className="error-panel">{t(error)}</p><button type="button" onClick={() => refresh()}>{t("重试项目摘要")}</button></>}
    {active && !sessionChanged && view==='artifacts' && navigation.view==='list' && onAnalysisNavigate && <BioAnalysisRuns projectId={projectId} active resultsOnly title="生信分析结果与 Word" onNavigate={onAnalysisNavigate}/>}
    {data && <>
      <div className="summary-task-section" hidden={view === 'artifacts'}>
      {projectType==='thesis'&&data.thesis_profile&&<section aria-label={t('学校与模板摘要')}><h4>{t('学校与模板摘要')}</h4><dl><dt>{t('学校')}</dt><dd>{data.thesis_profile.school||t('未填写')}</dd><dt>{t('院系 / 专业')}</dt><dd>{[data.thesis_profile.department,data.thesis_profile.major].filter(Boolean).join(' / ')||t('未填写')}</dd><dt>{t('学位 / 层次')}</dt><dd>{[data.thesis_profile.degree_type,data.thesis_profile.education_level].filter(Boolean).join(' / ')||t('未填写')}</dd><dt>{t('已绑定学校模板')}</dt><dd>{data.thesis_profile.bound_confirmation_id?[data.thesis_profile.template_name,data.thesis_profile.template_version_label].filter(Boolean).join(' · '):t('尚未绑定确认版本')}</dd></dl></section>}
      {projectType==='sci'&&data.journal&&<section aria-label={t('目标期刊与实际进展')}><h4>{t('目标期刊与实际进展')}</h4><p>{data.journal.profile_name} · <time dateTime={data.journal.confirmed_at}>{new Date(data.journal.confirmed_at).toLocaleString(locale)}</time></p><p>{t('实际进展')}：{data.journal.progress?<>{t(submissionStatuses[data.journal.progress.status])} · {data.journal.progress.event_date} · {data.journal.progress.note}</>:t('未记录')}</p><p>{t('用户本人记录；任务完成不改变投稿进度。')}</p></section>}
      <h4 className="summary-section-heading">{t("分析任务记录")}<span>{data.tasks.total}</span></h4>
      {data.tasks.total === 0 ? <p className="summary-empty">{t("还没有已保存的分析任务记录。")}</p> : <>
        <div className="summary-table-scroll"><table className="summary-task-table"><caption className="visually-hidden">{t("分析任务记录")}</caption>
          <thead><tr><th scope="col">{t("任务")}</th><th scope="col">{t("已记录状态")}</th><th scope="col">{t("来源")}</th><th scope="col">{t("记录时间")}</th></tr></thead>
          <tbody>{data.tasks.items.map(item => <tr key={`${item.kind}:${item.id}`}>
            <td><span className="summary-task-name"><SummaryIcon kind={item.kind === 'report' ? 'report' : 'task'} />{t(taskNames[item.kind])}</span></td><td><span className={`summary-status summary-status-${item.status}`}>{t(statuses[item.status])}</span></td>
            <td><Source item={item} /></td><td><time dateTime={item.recorded_at}>{new Date(item.recorded_at).toLocaleString(locale)}</time></td>
          </tr>)}</tbody></table></div>
        <Pagination label={t("任务")} page={data.tasks.page} total={data.tasks.total} onChange={tasks => refresh({ ...pages, tasks })} />
      </>}
      {projectType==='thesis'&&onOpenManuscripts&&<section className="summary-upcoming" aria-label={t('毕业论文稿件与版本')}><strong>{t('毕业论文稿件与版本')}</strong>{data.future.writing.state==='available'&&<><p>{data.future.writing.current_manuscript?.title??t('尚无事实稿。')}</p><p>{t('已保存版本 {number}',{number:data.future.writing.versions.length})}</p></>}<button type="button" onClick={onOpenManuscripts}>{t('打开毕业论文写作')}</button></section>}
      {projectType==='sci'&&onOpenManuscripts&&<div className="summary-upcoming"><strong>{t('SCI 事实稿与版本')}</strong><p>{t('查看稿件资料、版本和 DOCX 导出。')}</p><button type="button" onClick={onOpenManuscripts}>{t('打开 SCI 写作')}</button></div>}
      {projectType==='sci'&&onOpenJournals&&<div className="summary-upcoming"><strong>{t('期刊建议')}</strong><p>{t('依据研究信息与本地来源创建独立建议批次，保留历史。')}</p><button type="button" onClick={onOpenJournals}>{t('打开期刊建议')}</button></div>}
      {data.future.revision.state==='available'&&<section className="summary-upcoming" aria-label={t('意见轮次与待补材料')}><h4>{t('意见轮次与待补材料')}</h4>{data.future.revision.current_round?<><p>{t('第 {number} 轮',{number:data.future.revision.current_round.round_number})} · {data.future.revision.current_round.title} · {t('固定版本 {number}',{number:data.future.revision.current_round.manuscript.revision})}</p><a href={reviewHash(projectId,data.future.revision.current_round.id)}>{t('查看本轮意见')}</a><p>{t('计划保存不代表意见处理完成或投稿进展。')}</p><ReviewResultsSummary projectId={projectId} summary={data.future.revision}/>{data.future.revision.opinions.map(i=><p key={i.id}>{reviewItemLabel(i.number,i.source_label,t)} · {t({pending:'待处理',waiting_confirmation:'待确认',waiting_material:'待补材料',not_adopted:'已记录不采纳',executing:'执行中',completed:'有实际修改'}[i.status])}</p>)}{data.future.revision.pending_materials.flatMap(m=>m.needs.map((n,i)=><p key={m.item_id+':'+i}>{n.description}</p>))}</>:<><p>{t('尚无意见轮次。')}</p><a href={`#project=${encodeURIComponent(projectId)}&section=reviews`}>{t('新建意见轮次')}</a></>}</section>}
      <aside className="summary-upcoming" aria-label={t('后续研究工作')}><span>{t(data.future.revision.state==='available'?'后续改稿与回复':data.future.writing.state==='available'?'修改与后续研究':'写作与修改')}</span><span aria-hidden="true">·</span>
        {data.future.sci && <span>{t('期刊目标适配与投稿进展')}</span>}{data.future.thesis && <span>{t('学校与毕业论文评审')}</span>}
        <span className="summary-unavailable">{t('功能未开放')}</span></aside>
      </div>
      {view === 'artifacts' && data.artifacts.page===navigation.page && <ArtifactLibrary showNavigation={showArtifactNavigation} projectId={projectId} data={data} navigation={navigation} onNavigate={navigate}/>}
      {view !== 'artifacts' && <div className="summary-artifact-section" hidden={view === 'overview'}>
      {!!data.layout_exports?.length&&<section aria-label={t('近期排版导出')}><h4>{t('近期排版导出')}</h4><p className="muted">{t('仅显示最近 20 条排版记录；完整历史请打开原稿的排版与公式。')}</p><ul className="summary-artifact-list">{data.layout_exports.map(item=><li key={item.id}><div className="summary-artifact-content"><strong>{item.filename??t('排版 DOCX 导出')}</strong><p>{t({queued:'待执行',running:'运行中',succeeded:'已完成',failed:'执行失败'}[item.status])} · <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString(locale)}</time></p><a href={`#project=${encodeURIComponent(projectId)}&section=tasks&task=${encodeURIComponent(item.task_id)}`}>{t('查看排版任务')}</a></div>{item.status==='succeeded'&&item.download_url&&<ProjectDownloadLink href={item.download_url} filename={item.filename??'layout.docx'}>{t('下载排版 DOCX')}</ProjectDownloadLink>}</li>)}</ul></section>}
      <h4 className="summary-section-heading">{t("已生成文件")}<span>{data.artifacts.total}</span></h4>
      {data.artifacts.total === 0 ? <p className="summary-empty">{t("还没有已生成的 PNG 或 Word 文件。")}</p> : <>
        <ul className="summary-artifact-list">{data.artifacts.items.map(item => {
        const filename = item.collection_id?t('集合报告-v{version}-导出{export}.docx',{version:item.collection_revision!,export:item.export_revision!}):artifactFilename(item.download_filename, item.kind, item.id, item.setup_revision, locale)
          return <li key={`${item.kind}:${item.id}`}>
          <span className={`summary-artifact-symbol summary-artifact-${item.kind}`}><SummaryIcon kind={item.kind} /></span>
          <div className="summary-artifact-content"><strong className="summary-artifact-title">{filename}</strong><p className="summary-artifact-meta">{t('{type} · {bytes} 字节 · {date}', { type: t(item.kind === 'figure' ? 'PNG 图表' : 'Word 分析报告'), bytes: item.size_bytes.toLocaleString(locale), date: new Date(item.recorded_at).toLocaleString(locale) })}</p>
            {item.collection_id&&<><p>{item.collection_title}</p><p>{t('集合版本 {version} · 导出版本 {export} · {count} 个分析结果',{version:item.collection_revision!,export:item.export_revision!,count:item.result_count!})}</p></>}
            <div className="summary-artifact-source"><span>{t('来源文件')}</span><Source item={item} /></div></div>
          <ProjectDownloadLink href={item.download_url} filename={filename} ariaLabel={t('下载成果 {name}', { name: filename })}>{t("下载文件")}</ProjectDownloadLink>
        </li>})}</ul>
        <Pagination label={t("成果")} page={data.artifacts.page} total={data.artifacts.total} onChange={artifacts => refresh({ ...pages, artifacts })} />
      </>}
      </div>}
    </>}
  </section>
}
