import ActionToast from '../../shared/components/ActionToast'
import DelayedStatus from '../../shared/components/DelayedStatus'
import { useEffect, type ReactNode } from 'react'
import { useI18n } from '../../shared/i18n'
import ProjectDownloadLink from '../../shared/components/ProjectDownloadLink'
import useResearchDraft from '../research-results/useResearchDraft'
import { useResearchRead } from '../research-results/api'
import { projectBase } from '../research-intake/api'
import type { Intake } from '../research-intake/contracts'
import { analystStatuses, type AnalystFeedback, type AnalystPublication, type AnalystSubmission, type AnalystWorkspace, type ProgressStatus } from './useAnalystWorkspace'
import './analystWorkspace.css'

function AnalystFeedbackList({ feedback }: { feedback: AnalystFeedback[] }) {
  const { t, locale } = useI18n()
  return feedback.length ? <ul className="analyst-feedback-list">{feedback.map(item => <li key={item.id}>
    <p>{item.message}</p><time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString(locale)}</time>
  </li>)}</ul> : <p className="muted">{t('暂无客户反馈。')}</p>
}

export function AnalystPublications({ publications, headerAction }: { publications: AnalystPublication[]; headerAction?: ReactNode }) {
  const { t, locale } = useI18n()
  return <section className="analyst-card" aria-label={t('交付记录')}>
    <div className="analyst-card-heading"><h3>{t('交付记录')}</h3>{headerAction}</div>
    {!publications.length && <p className="muted">{t('暂无已发布交付。')}</p>}
    {publications.map(item => <article key={item.id} className="analyst-publication">
      <h4>{item.title}</h4><time dateTime={item.published_at}>{new Date(item.published_at).toLocaleString(locale)}</time>
      {!!item.feedback.length && <AnalystFeedbackList feedback={item.feedback}/>}
    </article>)}
  </section>
}

// One feedback owner per assignment. Hidden steps must not dismiss another step's toast.
export function AnalystWorkspaceFeedback({ workspace }: { workspace: AnalystWorkspace }) {
  const { t } = useI18n()
  if (!workspace.value || !(workspace.error || workspace.notice)) return null
  return <ActionToast tone={workspace.error ? 'error' : 'success'} onDismiss={workspace.dismissFeedback}>
    {t(workspace.error || workspace.notice)}
  </ActionToast>
}

export function AnalystWorkspaceStatus({ workspace, showRefresh = true }: { workspace: AnalystWorkspace; showRefresh?: boolean }) {
  const { t } = useI18n()
  return <>
    {showRefresh && <button type="button" className="button-quiet" aria-label={t('刷新进度与反馈')} onClick={workspace.refresh} disabled={workspace.busy}>{t('刷新')}</button>}
    {workspace.busy && !workspace.value && <DelayedStatus>{t('正在读取处理进度……')}</DelayedStatus>}
    {workspace.error && !workspace.value && <p role="alert">{t(workspace.error)}</p>}
  </>
}

type ProgressDraft = { status: ProgressStatus; note: string }

type ProgressFormProps = { projectId: string; requirementId: string; workspace: AnalystWorkspace }

function ProgressForm({ projectId, requirementId, workspace, materialsOnly = false, noteLabel = '给客户的进度说明', submitLabel }: ProgressFormProps & {
  materialsOnly?: boolean
  noteLabel?: string
  submitLabel?: string
}) {
  const { t } = useI18n()
  const value = workspace.value!
  // Each form owns its draft; keep the original progress key for existing drafts.
  const draftKind = materialsOnly ? 'analyst-materials' : 'analyst-progress'
  const [draft, setDraft] = useResearchDraft<ProgressDraft | null>(projectId, `${draftKind}:${value.assignment_revision}:${requirementId}`, () => null)
  const synchronized = draft && draft.status === value.status && draft.note.trim() === (value.note ?? '')
  useEffect(() => {
    if (synchronized) setDraft(null)
  }, [setDraft, synchronized])
  const currentDraft = materialsOnly && draft?.status !== 'needs_materials' ? null : draft
  const status = materialsOnly || (currentDraft?.status ?? value.status) === 'needs_materials' ? 'needs_materials' : 'analyzing'
  const savedNote = materialsOnly && value.status !== 'needs_materials' ? null : value.note
  const note = currentDraft?.note ?? savedNote ?? ''
  const unchanged = status === value.status && note.trim() === (value.note ?? '')
  const canSave = !workspace.busy && !unchanged && (!materialsOnly || !!note.trim())
  return <form className="analyst-form" onSubmit={event => {
    event.preventDefault()
    if (canSave) workspace.saveProgress(requirementId, status, note)
  }}>
    {!materialsOnly && <label>{t('更新进度')}<select value={status} disabled={workspace.busy} onChange={event => setDraft({ status: event.target.value as ProgressStatus, note })}>
      <option value="analyzing">{t(analystStatuses.analyzing)}</option>
      <option value="needs_materials">{t(analystStatuses.needs_materials)}</option>
    </select></label>}
    <label>{t(noteLabel)}<textarea value={note} maxLength={4000} rows={2} disabled={workspace.busy}
      placeholder={status === 'needs_materials' ? t('填写需要客户补交的文件或样本信息。') : undefined}
      onChange={event => setDraft({ status, note: event.target.value })}/></label>
    <button type="submit" className="button-primary" disabled={!canSave}>{t(submitLabel ?? (materialsOnly ? '标记待补材料' : '保存进度'))}</button>
    {currentDraft && !unchanged && <div className="analyst-draft-note">
      <span>{t('未保存')}</span>
      {value.note && value.status !== 'materials_submitted' && <details>
        <summary>{t('客户当前看到的说明')}</summary>
        <p className="analyst-note">{value.note}</p>
      </details>}
    </div>}
  </form>
}

export function AnalystMaterialsRequest({ projectId, workspace, sampleSheet = false }: { projectId: string; workspace: AnalystWorkspace; sampleSheet?: boolean }) {
  const { t } = useI18n()
  const requirement = workspace.value?.requirement
  return <section className="analyst-material-request" aria-label={t('待补材料')} aria-busy={workspace.busy}>
    {requirement && <ProgressForm key={requirement.id} projectId={projectId} requirementId={requirement.id} workspace={workspace} materialsOnly
      noteLabel={sampleSheet ? '给客户的补料说明' : undefined} submitLabel={sampleSheet ? '请求补充样本表' : undefined}/>}
    <AnalystWorkspaceStatus workspace={workspace} showRefresh={!workspace.value}/>
  </section>
}

function SubmissionFiles({ projectId, submission }: { projectId: string; submission: AnalystSubmission }) {
  const { t } = useI18n()
  const files = `${projectBase(projectId)}/files`
  return <ul className="analyst-submission-files">{submission.files.map(file => <li key={file.id}>
    <span>{file.name}</span>
    <ProjectDownloadLink href={`${files}/${encodeURIComponent(file.id)}/download`} filename={file.name}
      ariaLabel={t('下载 {name}', { name: file.name })}>{t('下载')}</ProjectDownloadLink>
  </li>)}</ul>
}

// Wireframe 06: the latest customer resubmission, then "continue analysis" back to analyzing.
function SubmissionReview({ projectId, workspace }: { projectId: string; workspace: AnalystWorkspace }) {
  const { t, locale } = useI18n()
  const value = workspace.value!
  const latest = value.submissions[0]
  const requirement = value.requirement
  return <>
    <div className="analyst-submission-heading">
      {latest && <strong>{t('客户已补交 {count} 个文件 · {time}', { count: latest.files.length, time: new Date(latest.created_at).toLocaleString(locale) })}</strong>}
      {requirement && <button type="button" className="button-primary" disabled={workspace.busy}
        onClick={() => workspace.saveProgress(requirement.id, 'analyzing', '')}>{t('继续分析')}</button>}
    </div>
    {latest && <>
      {value.note && <p className="muted">{t('你的请求：{note}', { note: value.note })}</p>}
      {latest.note && <p className="analyst-note">{t('客户说明：{note}', { note: latest.note })}</p>}
      <SubmissionFiles projectId={projectId} submission={latest}/>
    </>}
  </>
}

export default function AnalystProgress({ projectId, workspace, onViewDelivery }: {
  projectId: string; workspace: AnalystWorkspace; onViewDelivery: (delivery: string, snapshot: string) => void
}) {
  const { t, locale } = useI18n()
  const value = workspace.value
  const latest = value?.publications[0]
  const withFeedback = value?.publications.find(item => item.feedback.length)
  const feedbackCount = value?.publications.reduce((count, item) => count + item.feedback.length, 0) ?? 0
  const intake = useResearchRead<Intake>(`${projectBase(projectId)}/research-intake`, !!latest)
  const delivery = intake.data?.deliveries?.find(item => item.kind === 'analysis')
  return <>
    <section className="analyst-card analyst-progress admin-selects" aria-label={t('处理进度')} aria-busy={workspace.busy}>
      <header className="analyst-card-heading">
        <h2>{t('处理进度')}</h2>
        {value && <strong className="status-badge" data-progress={value.status}>{t(analystStatuses[value.status])}</strong>}
        <AnalystWorkspaceStatus workspace={workspace}/>
      </header>
      {value && value.status === 'materials_submitted' && <SubmissionReview projectId={projectId} workspace={workspace}/>}
      {value && value.status !== 'materials_submitted' && (value.requirement && value.status !== 'delivered'
        ? <ProgressForm key={value.requirement.id} projectId={projectId} requirementId={value.requirement.id} workspace={workspace}/>
        : value.note && <p className="analyst-note">{value.note}</p>)}
    </section>
    {value?.status === 'materials_submitted' && value.requirement && <section className="analyst-card" aria-label={t('仍缺资料')}>
      <h3>{t('仍缺资料')}</h3>
      <ProgressForm key={value.requirement.id} projectId={projectId} requirementId={value.requirement.id} workspace={workspace}
        materialsOnly noteLabel="给客户的说明" submitLabel="再次请求补充资料"/>
    </section>}
    {value && <section className="analyst-card" aria-label={t('客户反馈')}>
      <div className="analyst-card-heading">
        <h3>{t('客户反馈')}</h3>
        {withFeedback && <button type="button" className="button-quiet" disabled={!delivery}
          onClick={() => delivery && onViewDelivery(delivery.id, withFeedback.id)}>
          {t('查看交付反馈（{count}）', { count: feedbackCount })}
        </button>}
      </div>
      {(!withFeedback || value.feedback.length > 0) && <AnalystFeedbackList feedback={value.feedback}/>}
    </section>}
    {latest && <section className="analyst-card analyst-latest" aria-label={t('最近交付')}>
      <h3>{t('最近交付')}</h3>
      <strong>{latest.title}</strong>
      <time dateTime={latest.published_at}>{new Date(latest.published_at).toLocaleString(locale)}</time>
      {intake.error ? <button type="button" onClick={intake.refresh}>{t('重新读取')}</button>
        : <button type="button" disabled={!delivery} onClick={() => delivery && onViewDelivery(delivery.id, latest.id)}>{t('查看交付')}</button>}
    </section>}
  </>
}
