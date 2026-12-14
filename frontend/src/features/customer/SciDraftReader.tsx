import { Fragment, useId, useState } from 'react'
import { useI18n } from '../../shared/i18n'
import { taskStatusLabel } from '../../shared/i18n/protocolLabels'
import { readingScopeLabels } from '../manuscripts/readingScopeLabels'
import ManuscriptImage from '../manuscripts/ManuscriptImage'
import { RESEARCH_TIMEOUT_MS, useResearchRead } from '../research-results/api'
import TaskPendingAction from '../tasks/TaskPendingAction'
import { taskErrorMessage } from '../tasks/taskApi'
import { isWorkspace, type TaskWorkspace } from '../tasks/taskTypes'
import ProjectDownloadLink from '../../shared/components/ProjectDownloadLink'
import { isWordExport, reviewedWordDigest } from '../manuscripts/manuscriptTypes'
import { historicalBlind } from '../manuscripts/presentationTypes'
import CustomerDownloadLink from './CustomerDownloadLink'
import SciDraftReplyStream from './SciDraftReplyStream'
import DraftEvidenceCheck from './DraftEvidenceCheck'
import { inProgress, useAdoptedThesisVersion, useSciDraftRead, type Citation, type Draft, type DraftChange, type DraftRead, type DraftRequest, type Group, type Paragraph, type Section } from './useSciDraftRead'
import './sciDraftReader.css'
import SciLengthTarget from './SciLengthTarget'
import ThesisLengthTarget from './ThesisLengthTarget'

type Props = DraftRequest & { thesis?: boolean; onRevise?: () => void }
type RevisionScope = {
  editable: ReadonlySet<string>; selected: ReadonlySet<string>; choosing: boolean; toggle: (sectionId: string) => void
  focus?: (sectionId: string) => void
}

type FigureView = {reader: string; revision: number; english: boolean}

function DraftFigure({figure, reader, revision, english}: FigureView & {figure: Group['figures'][number]}) {
  const number = `${english ? 'Figure' : '图'} ${figure.number}`
  const captionAsHeading = 'sci_figure_title_version' in figure && figure.sci_figure_title_version === 1 && !figure.title
  return <figure className="sci-review-figure">
    <ManuscriptImage url={`${reader}/figures/${figure.number}?revision=${revision}`} title={figure.title || number} timeoutMs={RESEARCH_TIMEOUT_MS}/>
    <figcaption><strong>{number} {captionAsHeading ? figure.caption : figure.title}</strong>
      {!captionAsHeading && figure.caption && <p>{figure.caption}</p>}{figure.panels?.map((panel, i) => <p key={i}><b>{panel.label}</b> {panel.description}</p>)}
    </figcaption>
  </figure>
}

function Illustrations({group, section, reader, revision, english}: FigureView & {group: Group; section: Section}) {
  return <section className="sci-draft-illustrations">
    {section.heading !== group.title && <h4>{group.title}</h4>}
    {group.tables.map(table => <div key={table.id} className="field-table-scroll"><table className="field-table">
      <caption>{table.title}</caption>
      <thead><tr>{table.columns.map((column, i) => <th key={i} scope="col">{column}</th>)}</tr></thead>
      <tbody>{table.rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody>
    </table></div>)}
    {group.figures.map(figure => <DraftFigure key={figure.id} figure={figure} reader={reader} revision={revision} english={english}/>)}
  </section>
}

function DraftParagraph({paragraph, titleLevel, changed, base, revision, section}: {
  paragraph: Paragraph; titleLevel?: number; changed: boolean; base:string; revision:number; section:string
}) {
  const { t } = useI18n()
  const [selected, setSelected] = useState<{part: number; citation: Citation} | null>(null)
  const excerptId = useId()
  const Body = titleLevel !== undefined ? 'h2' : 'p'
  return <div className={changed ? 'sci-draft-paragraph sci-draft-modified' : 'sci-draft-paragraph'}>
    <Body aria-level={titleLevel === undefined ? undefined : titleLevel + 2}>{paragraph.parts.map((part, index) => <Fragment key={index}>{part.citation_layout?.before ?? part.text}{part.citations.map(citation => {
      const open = selected?.part === index && selected.citation.number === citation.number
      return <button key={citation.number} type="button" className="sci-draft-citation"
        aria-expanded={open} aria-controls={open ? excerptId : undefined}
        onClick={() => setSelected(open ? null : {part: index, citation})}>[{citation.number}]</button>
    })}{part.citation_layout?.after}</Fragment>)}</Body>
    {selected && <aside id={excerptId} className="sci-draft-excerpt">
      <strong>[{selected.citation.number}] <span>{selected.citation.title}</span></strong>
      {selected.citation.excerpts.map(e => <blockquote key={e.id}>
        <small>{t('初稿关联的原文摘录')} · {t(readingScopeLabels[e.reading_scope])}</small><p>{e.quote}</p>
      </blockquote>)}
      {!!selected.citation.excerpts.length && <DraftEvidenceCheck key={selected.part+':'+selected.citation.project_reference_id}
        base={base} revision={revision} section={section} paragraph={paragraph.id} part={selected.part}
        citation={selected.citation}/>}
    </aside>}
  </div>
}

function DraftHeading({heading, level}: {heading: string; level: number}) {
  return level === 1 ? <h3>{heading}</h3> : <h4 aria-level={level + 2}>{heading}</h4>
}

function DraftKeywords({section, draft, thesis}: {section: Section; draft: Draft; thesis: boolean}) {
  if ((section.purpose ?? section.id) !== 'abstract') return null
  const language = section.output_language ?? draft.output_language
  const keywords = section.keywords ?? (!thesis || language === draft.output_language ? draft.keywords : [])
  return keywords.length > 0
    ? <p><strong>{language === 'en' ? 'Keywords: ' : '关键词：'}</strong>{keywords.join(language === 'en' ? ', ' : '、')}</p>
    : null
}

function Recovery({projectId, requestId, refresh}: {projectId: string; requestId: string; refresh: () => void}) {
  const { t } = useI18n()
  const recovery = useResearchRead<TaskWorkspace>(`/api/v1/tasks/${encodeURIComponent(requestId)}/workspace`, true)
  if (recovery.error) return <p role="alert">{t(recovery.error)} <button onClick={recovery.refresh}>{t('重试')}</button></p>
  const workspace = recovery.data
  if (!isWorkspace(workspace, projectId, requestId) || workspace.task.task_type !== 'manuscript_writing') return null
  return <TaskPendingAction workspace={workspace} blocked={recovery.loading} customerView
    onChanged={() => { recovery.refresh(); refresh() }}/>
}

export function SciDraftProgress({projectId, requestId, read, thesis, reply = false, sections = [], onReveal}: Pick<DraftRequest,'projectId' | 'requestId'> & {
  read: DraftRead; thesis?: boolean; reply?: boolean; sections?: Pick<Section, 'id' | 'heading'>[]; onReveal?: () => void
}) {
  const { t } = useI18n()
  const { data: detail, error, refresh } = read
  if (error) return <p role="alert" className={reply ? 'sci-revision-reply' : 'error-panel'}>
    {t(error)} {!reply && <button onClick={refresh}>{t('重试')}</button>}
  </p>
  if (!detail) return <p role="status" className={reply ? 'sci-revision-reply' : undefined}>
    {t(reply ? '正在读取修改进度……' : '正在读取初稿……')}
  </p>
  const status = detail.draft_advice
    ? detail.status === 'queued' ? '建议请求已排队。' : '正在整理修改建议……'
    : detail.previous_request_id
      ? detail.status === 'queued' ? '修改稿已排队。' : '正在按意见修改初稿……'
      : detail.status === 'queued' ? '初稿已排队，完成后将自动显示。' : '正在生成正文，完成后将自动显示。'
  const partials = reply ? detail.partial_reply ?? [] : []
  return <section className={reply ? 'sci-revision-reply sci-revision-progress' : 'manuscript-panel'}>
    {thesis && <p className="muted">{t('写作任务编号 {id}', {id:detail.request_id})}</p>}
    {detail.chapter_progress && <p>{t('已保存 {completed}/{total} 步',{
      completed:detail.chapter_progress.completed,total:detail.chapter_progress.total})}
      {!!detail.chapter_progress.reused && <> · {t('沿用上次完成的 {count} 步',{count:detail.chapter_progress.reused})}</>}
      {detail.chapter_progress.next.length>0 && <> · {t('下一步 {name}',{name:detail.chapter_progress.next.join('、')})}</>}</p>}
    {inProgress(detail) ? <>
      <p role="status">{t(status)}</p>
      {partials.length > 0 && <SciDraftReplyStream key={requestId} parts={partials} sections={sections} onReveal={onReveal}/>}
    </>
      : <><p role="status">{t('写作任务')} · {taskStatusLabel(detail.status)}</p>
        {detail.error_code && <p role="alert">{t(taskErrorMessage(detail.error_code, '任务暂未完成，请查看处理说明。', true))}</p>}
        {['failed', 'waiting_confirmation', 'waiting_input'].includes(detail.status) &&
          <Recovery projectId={projectId} requestId={requestId} refresh={refresh}/>}</>}
    {!reply && <button type="button" className="button-quiet" onClick={refresh}>{t('重新读取')}</button>}
  </section>
}

function AdoptedWord({projectId, manuscriptId, revision}: Omit<DraftRequest, 'requestId'>) {
  const {t} = useI18n()
  const {version} = useAdoptedThesisVersion(projectId, manuscriptId, revision)
  if (version?.status !== 'published') return null
  const digest = reviewedWordDigest(version)
  const word = version.exports.find(item => item.status === 'succeeded' && isWordExport(item)
    && !historicalBlind(item.presentation?.binding) && (!digest || item.sha256 === digest))
  if (!word?.download_url) return null
  return <CustomerDownloadLink href={word.download_url} filename={word.filename ?? undefined} timeoutMs={RESEARCH_TIMEOUT_MS}>
    {t('下载第 {number} 版正式稿 Word', {number:revision})}
  </CustomerDownloadLink>
}

export function SciDraftWordDownload({read, thesis, workingDraft}: {read: DraftRead; thesis?: boolean; workingDraft?: boolean}) {
  const { t } = useI18n()
  const detail = read.data
  if (detail?.status !== 'succeeded' || !detail.draft) return null
  const title = detail.draft.title.slice(0, 80).replace(/[\\/]/g, '-').trimEnd()
  const work = workingDraft || !!detail.draft.thesis_work_draft
  const revision = !thesis && detail.previous_request_id
    ? ` - ${t('修订稿')} ${detail.request_id.slice(0, 8)}` : ''
  const adopted = thesis && detail.published_revision === detail.revision + 1
  const Download = adopted ? ProjectDownloadLink : CustomerDownloadLink
  const suffix = work ? ' - ' + t('工作稿') : adopted ? ' - ' + t('初稿') : revision
  return <>
    {adopted && !workingDraft && <AdoptedWord projectId={detail.project_id} manuscriptId={detail.manuscript_id} revision={detail.revision + 1}/>}
    <Download href={`${read.base}/word?revision=${detail.revision}`} filename={title + suffix + '.docx'} timeoutMs={RESEARCH_TIMEOUT_MS}>
      {t(thesis && work ? '下载工作稿 Word' : adopted ? '下载初稿 Word' : thesis ? '按学校模板下载 Word' : '下载 Word')}
    </Download>
  </>
}

export function SciDraftFormalButton({read, onClick}: {read:DraftRead;onClick:()=>void}) {
  const {t} = useI18n()
  const detail = read.data
  if (detail?.status !== 'succeeded') return null
  const adopted = detail.published_revision === detail.revision + 1
  if (!detail.can_review && !adopted) return null
  return <button type="button" onClick={onClick}>{t(adopted ? '查看正式稿与 Word' : '正式审核与 Word')}</button>
}

export function SciDraftChanges({changes}: {changes: DraftChange[]}) {
  const { t } = useI18n()
  return <>
    {changes.map((change, index) => <section key={index}>
      <h3>{change.heading}</h3>
      {change.before.length > 0 && <><strong>{t('修改前')}</strong>{change.before.map((text, i) => <p key={i}>{text}</p>)}</>}
      {change.after.length > 0 && <><strong>{t('修改后')}</strong>{change.after.map((text, i) => <p key={i}>{text}</p>)}</>}
    </section>)}
  </>
}

export function SciDraftView({ projectId, manuscriptId, revision, requestId, thesis, onRevise, read, bodyOnly, revisionScope }: Props & {
  read: DraftRead; bodyOnly?: boolean; revisionScope?: RevisionScope
}) {
  const { t } = useI18n()
  const { base, data: detail } = read
  if (detail?.status !== 'succeeded' || !detail.draft) return <SciDraftProgress projectId={projectId} requestId={requestId} read={read} thesis={thesis}/>
  const draft = detail.draft
  const work = draft.thesis_work_draft
  const length = draft.length_summary
  const thesisLength = draft.thesis_length
  const thesisCount = (count:number,unit:'words'|'characters') => t(unit==='words' ? '{count} 词':'{count} 个汉字',{count})
  const en = draft.output_language === 'en'
  const changedIds = new Set(detail.changes.flatMap(change => change.paragraph_ids))
  const bibliography = draft.references.length > 0 && <ol className="sci-draft-references">{draft.references.map(ref =>
    <li key={ref.project_reference_id} value={ref.number}>[{ref.number}] {ref.text}</li>)}</ol>
  return <section className="sci-draft-reader">
    {!bodyOnly && <div className="sci-draft-actions">
      <SciDraftWordDownload read={read} thesis={thesis}/>
      {detail.can_revise && onRevise && <button type="button" onClick={onRevise}>{t('修改初稿')}</button>}
    </div>}
    {thesis && !bodyOnly && detail.previous_request_id && <details className="sci-draft-changes">
      <summary>{t('查看修改处')}</summary>
      <SciDraftChanges changes={detail.changes}/>
      <a href={'#' + new URLSearchParams({'customer-project': projectId, step:'manuscripts', view:'writing',
        manuscript: manuscriptId, revision: String(revision), writingRequest: detail.previous_request_id})}>{t('阅读修改前的全文')}</a>
    </details>}
    {!bodyOnly && length && <details className="sci-draft-length">
      <summary>{t('正文 {body}，摘要 {abstract}（{unit}）', {body:length.body, abstract:length.abstract,
        unit:t(length.unit === 'words' ? '英文词数' : '中文汉字数')})}
        {length.status && <> · {t({within:'符合范围', below:'低于下限', above:'高于上限'}[length.status])}</>}</summary>
      <p>{t('本次稿件篇幅要求')} · <SciLengthTarget target={length.target}/></p>
      <ul>{length.sections.map(s => <li key={s.id}>{s.heading} · {s.count}</li>)}</ul>
    </details>}
    {thesis && thesisLength && <details className="sci-draft-length">
      <summary>{t('正文 {actual} · 分章计划 {target}',{actual:thesisCount(thesisLength.body,thesisLength.unit),
        target:thesisCount(thesisLength.body_target,thesisLength.unit)})}</summary>
      {thesisLength.requirement && <ThesisLengthTarget target={thesisLength.requirement}/>}
      <table className="field-table"><thead><tr><th scope="col">{t('章节')}</th><th scope="col">{t('实际篇幅')}</th>
        <th scope="col">{t('计划篇幅')}</th></tr></thead><tbody>
        {thesisLength.sections.map(s=><tr key={s.id}><th scope="row">{s.heading}</th><td>{thesisCount(s.count,s.unit)}</td>
          <td>{s.target==null?'—':thesisCount(s.target,s.unit)}</td></tr>)}
      </tbody></table>
    </details>}
    <article lang={draft.output_language} className="sci-draft-body">
      {thesis && <h2>{draft.title}</h2>}
      {work && <div className="sci-draft-status">
        <p><strong>{t('工作稿。请补齐待办项后再正式提交。')}</strong></p>
        {work.outline === 'general' && <p>{t('当前使用通用提纲，尚未绑定学校模板。')}</p>}
        {work.missing.includes('study_results') && <p>{t('依赖实际结果的章节已标记待补。')}</p>}
        {work.missing.includes('review_evidence') && <p>{t('依赖已核验文献的章节已标记待补。')}</p>}
        {work.missing.includes('references') && <p>{t('尚未选用已核验的参考文献，可在后续补充。')}</p>}
        {work.missing.includes('length_requirement') && <p>{t('学校篇幅要求待核对。')}</p>}
      </div>}
      {draft.sections.map(section => <Fragment key={section.id}>
        <section lang={section.output_language}
          data-sci-revision-section={revisionScope?.editable.has(section.id) ? section.id : undefined}
          data-sci-revision-selected={revisionScope?.selected.has(section.id) ? '' : undefined}
          onClick={revisionScope?.focus && revisionScope.editable.has(section.id) ? event => {
            if (event.target instanceof Element && !event.target.closest('a, button, input') && window.getSelection()?.isCollapsed !== false) {
              revisionScope.focus?.(section.id)
            }
          } : undefined}>
          {revisionScope?.choosing && revisionScope.editable.has(section.id) &&
            <input type="checkbox" className="sci-revision-section-checkbox"
              aria-label={t('选择 {section}', {section:section.heading})} checked={revisionScope.selected.has(section.id)}
              onChange={() => revisionScope.toggle(section.id)}/>}
          {(thesis || section.id !== 'title') && <DraftHeading heading={section.heading} level={section.level}/>}
          {thesis && section.purpose === 'abstract' && section.output_language === 'en' && draft.english_title &&
            <p className="sci-draft-english-title"><strong>{draft.english_title}</strong></p>}
          {section.paragraphs.map(p => <Fragment key={p.id}>
            <DraftParagraph paragraph={p} titleLevel={!thesis && section.id === 'title' ? section.level : undefined}
              changed={changedIds.has(p.id)} base={base} revision={revision} section={section.id}/>
            {p.figures?.map(figure => <DraftFigure key={figure.id} figure={figure} reader={base} revision={revision} english={(section.output_language ?? draft.output_language) === 'en'}/>)}
          </Fragment>)}
          <DraftKeywords section={section} draft={draft} thesis={!!thesis}/>
          {section.purpose === 'references' && bibliography}
          {section.groups.map(group => <Illustrations key={group.id} group={group} section={section} reader={base} revision={revision} english={(section.output_language ?? draft.output_language) === 'en'}/>)}
        </section>
        {!thesis && section.id === 'title' && !!draft.title_fields?.length && <dl className="sci-draft-title-fields">
          {draft.title_fields.map(label => <div key={label}><dt>{label}</dt><dd>{t('在 Word 填写')}</dd></div>)}
        </dl>}
      </Fragment>)}
      {draft.acknowledgements && <section><h3>{en ? 'Acknowledgements' : '致谢'}</h3><p>{draft.acknowledgements}</p></section>}
      {!draft.sections.some(s => s.purpose === 'references') && bibliography && <section>
        <DraftHeading heading={draft.reference_heading?.heading ?? (en ? 'References' : '参考文献')} level={draft.reference_heading?.level ?? 1}/>
        {bibliography}
      </section>}
    </article>
  </section>
}

function Reader(props: Props) {
  const read = useSciDraftRead(props)
  return <SciDraftView {...props} read={read}/>
}

export function SciDraftReader(props: Props) {
  return <Reader key={JSON.stringify([props.projectId, props.manuscriptId, props.revision, props.requestId])} {...props}/>
}
