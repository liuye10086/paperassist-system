import ActionToast from '../../shared/components/ActionToast'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createArtifactSubmission, type ArtifactSubmission } from '../../shared/api/artifactSubmission'
import { safeError, useI18n } from '../../shared/i18n'
import useDraftLeaveGuard, { type RegisterLeaveGuard } from '../projects/useDraftLeaveGuard'
import { IntakeError, intakeRequest } from '../research-intake/api'
import useResearchDraft from '../research-results/useResearchDraft'
import { customerBase, type Feedback } from './customerWorkspaceApi'

type Draft = { message: string; submission: ArtifactSubmission | null }
const emptyDraft = (): Draft => ({ message: '', submission: null })

export default function CustomerFeedback({ projectId, snapshotId, entries, onSaved, registerLeaveGuard }: {
  projectId: string
  snapshotId?: string
  entries: Feedback[]
  onSaved: () => void
  registerLeaveGuard?: RegisterLeaveGuard
}) {
  const { t, locale } = useI18n()
  const title = t(snapshotId ? '本次交付反馈' : '项目留言')
  const [draft, setDraft] = useResearchDraft(projectId, `customer-feedback:${snapshotId ?? 'project'}`, emptyDraft)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  useDraftLeaveGuard(registerLeaveGuard, !!draft.message.trim(), busy)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (request.current || !draft.message.trim()) return
    const submission = draft.submission ?? createArtifactSubmission({ message: draft.message.trim(), snapshot_id: snapshotId ?? null })
    setDraft({ ...draft, submission })
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setSaved(false)
    setError('')
    try {
      const result = await intakeRequest<Feedback>(customerBase(projectId) + '/feedback', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': submission.key },
        body: submission.body, signal: controller.signal,
      })
      if (controller.signal.aborted) return
      if (!result?.id || typeof result.message !== 'string' || !Number.isFinite(Date.parse(result.created_at))) {
        throw new Error('Invalid feedback receipt')
      }
      setDraft(emptyDraft())
      setSaved(true)
      onSaved()
    } catch (cause) {
      if (controller.signal.aborted) return
      if (cause instanceof IntakeError && cause.status < 500 && cause.status !== 408) {
        setDraft({ ...draft, submission: null })
        setError(safeError(cause, snapshotId ? '反馈发送失败，请重试。' : '留言发送失败，请重试。'))
      } else {
        setError(snapshotId ? '反馈发送结果待确认，请重试发送。' : '留言发送结果待确认，请重试发送。')
      }
    } finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  const sendLabel = draft.submission ? (snapshotId ? '重试发送反馈' : '重试发送留言') : (snapshotId ? '发送反馈' : '发送留言')
  return <section className="customer-feedback" aria-label={title}>
    <h3>{title}</h3>
    <form onSubmit={event => void submit(event)}>
      <label><span className="visually-hidden">{t(snapshotId ? '反馈内容' : '留言内容')}</span>
        <textarea placeholder={t(snapshotId ? '请填写需要调整的内容' : '给分析员留言，例如补充项目要求')} rows={3} maxLength={4000} required value={draft.message} readOnly={!!draft.submission}
          disabled={busy} onChange={event => { setDraft({ message: event.target.value, submission: null }); setSaved(false) }} />
      </label>
      <button type="submit" className="button-primary" disabled={busy || !draft.message.trim()}>
        {t(busy ? '正在发送……' : sendLabel)}
      </button>
    </form>
    {saved && <ActionToast onDismiss={() => setSaved(false)}>{t(snapshotId ? '反馈已发送。' : '留言已发送。')}</ActionToast>}
    {error && <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}
    {entries.length > 0 && <ul className="customer-feedback-history" aria-label={t(snapshotId ? '反馈记录' : '留言记录')}>
      {entries.map(entry => <li key={entry.id}><time dateTime={entry.created_at}>{new Date(entry.created_at).toLocaleString(locale)}</time>
        <p>{entry.message}</p></li>)}
    </ul>}
  </section>
}
