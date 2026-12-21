import ActionToast from '../../shared/components/ActionToast'
import DelayedStatus from '../../shared/components/DelayedStatus'
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import ProjectDownloadLink from '../../shared/components/ProjectDownloadLink'
import { fileCountLabel, safeError, useI18n } from '../../shared/i18n'
import { parseStatusLabels, type FilePage } from '../files/fileLibraryApi'
import { IntakeError, projectBase } from '../research-intake/api'
import useResearchDraft from '../research-results/useResearchDraft'
import { shortTime, submitMaterials, type Progress } from './customerWorkspaceApi'

// Supplement mode of the upload step (接口设计第二节 4, wireframe 02).

export type ClosedSupplement = { kind: 'revision'; submitted: number } | { kind: 'not_requested' }

export function SupplementRequest({ progress, error, closed, onRetry, onProgress }: {
  progress: Progress | null; error: string; closed: ClosedSupplement | null; onRetry: () => void; onProgress: () => void
}) {
  const { t, locale } = useI18n()
  if (closed || (progress && (progress.status !== 'needs_materials' || progress.requirement_version == null))) {
    let message = t('分析员当前没有请求补充资料。')
    if (closed?.kind === 'not_requested') message = t('分析员已不再等待补充资料，无需再提交。')
    if (closed?.kind === 'revision') {
      const current = progress?.requirement_version
      message = current != null && current !== closed.submitted
        ? t('需求已更新为第 {version} 版，这次补交请求已失效，已上传的文件仍保留在项目中。', { version: current })
        : t('需求已更新，这次补交请求已失效，已上传的文件仍保留在项目中。')
    }
    return <div className={closed ? 'error-panel customer-supplement-error' : 'customer-supplement-error'}>
      <p role={closed ? 'alert' : 'status'}>{message}</p>
      <button type="button" className="button-primary" onClick={onProgress}>{t('查看任务进度')}</button>
    </div>
  }
  if (error) return <p role="alert" className="error-panel">{t(error)}{' '}
    <button type="button" onClick={onRetry}>{t('重新读取')}</button></p>
  if (!progress) return <DelayedStatus>{t('正在读取补充说明……')}</DelayedStatus>
  return <div className="customer-supplement-request">
    <p><strong>{t('分析员需要你补充：')}</strong><span>{progress.note || t('请查看补充说明并上传所需资料。')}</span></p>
    {progress.requirement_version != null && <p className="muted">{t('需求第 {version} 版 · {date}', {
      version: progress.requirement_version, date: shortTime(progress.updated_at ?? progress.submitted_at, locale),
    })}</p>}
  </div>
}

type Pending = { key: string; body: string }

export function SupplementForm({ projectId, version, files, refreshing, pagination, onClosed, onSubmitted }: {
  projectId: string
  version: number
  files: FilePage | null
  refreshing: boolean
  pagination: ReactNode
  onClosed: (reason: ClosedSupplement) => void
  onSubmitted: () => void
}) {
  const { t } = useI18n()
  const noteId = useId()
  const firstPage = useRef<FilePage['items'] | null>(null)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useResearchDraft(projectId, `customer-supplement-note:${projectId}:${version}`, () => '')
  const pending = useRef<Pending | null>(null)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  // Only new arrivals on the newest page are preselected. Older pages are opt-in.
  useLayoutEffect(() => {
    if (files?.page !== 1) return
    const previous = firstPage.current
    firstPage.current = files.items
    if (!previous) return
    const known = new Set(previous.map(file => file.id))
    const newest = previous[0]?.uploaded_at ?? ''
    const added = files.items.filter(file => file.uploaded_at >= newest && !known.has(file.id)).map(file => file.id)
    if (added.length) setSelected(current => new Set([...current, ...added]))
  }, [files])

  function toggle(id: string, checked: boolean) {
    setSelected(current => {
      const next = new Set(current)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  const canSubmit = !!files && !refreshing && selected.size > 0 && selected.size <= 50
  async function submit() {
    if (!canSubmit || request.current) return
    const body = { requirement_version: version, file_ids: [...selected], note: note.trim() || null }
    const text = JSON.stringify(body)
    // Retrying the same content reuses the key, so an unknown result is never submitted twice.
    if (pending.current?.body !== text) pending.current = { key: crypto.randomUUID(), body: text }
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError('')
    try {
      await submitMaterials(projectId, body, pending.current.key, controller.signal)
      if (controller.signal.aborted) return
      pending.current = null
      setNote('')
      onSubmitted()
    } catch (cause) {
      if (controller.signal.aborted) return
      const code = cause instanceof IntakeError ? cause.code : ''
      if (cause instanceof IntakeError && cause.status < 500 && cause.status !== 408) pending.current = null
      if (code === 'research_revision_conflict') {
        onClosed({ kind: 'revision', submitted: version })
      } else if (code === 'materials_not_requested') {
        onClosed({ kind: 'not_requested' })
      } else {
        setError(pending.current ? '补交结果待确认，请重试原请求。' : safeError(cause, '补充资料提交失败，请重试。'))
      }
    } finally {
      if (request.current === controller) request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return <section className="customer-supplement" aria-label={t('本次补交的文件')}>
    <p role="status" className="customer-supplement-hint">
      {selected.size > 50 ? t('每次最多补交 50 个文件，请减少选择。')
        : selected.size ? t('已选 {files}，请点击“提交补充资料”。', { files: fileCountLabel(selected.size) })
        : t('上传新文件，或勾选已有文件。')}
    </p>
    {!!files?.items.length && <ul key={files.page} className="customer-list customer-supplement-files" aria-label={t('已上传资料')} inert={refreshing}>
        {files.items.map(file => <li key={file.id}>
          <label>
            <input type="checkbox" checked={selected.has(file.id)} disabled={busy}
              onChange={event => toggle(file.id, event.target.checked)} />
            <span>{file.filename}</span>
          </label>
          <div className="sci-inline-controls">
            <span className="muted">{t(file.parse_status === 'stored' ? '已上传' : parseStatusLabels[file.parse_status])}</span>
            <ProjectDownloadLink href={`${projectBase(projectId)}/files/${encodeURIComponent(file.id)}/download`} filename={file.filename}
              ariaLabel={t('下载 {name}', { name: file.filename })}>{t('下载原文件')}</ProjectDownloadLink>
          </div>
        </li>)}
      </ul>}
    {pagination}
    <label htmlFor={noteId}>{t('给分析员的说明（选填）')}</label>
    <textarea id={noteId} rows={3} maxLength={4000} value={note} disabled={busy}
      onChange={event => { setNote(event.target.value); setError('') }} />
    {error && <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}
    <div className="customer-supplement-actions">
      <button type="button" className="button-primary" disabled={busy || !canSubmit}
        onClick={() => void submit()}>{t(busy ? '正在提交……' : '提交补充资料')}</button>
    </div>
  </section>
}
