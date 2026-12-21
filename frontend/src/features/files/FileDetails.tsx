import DelayedStatus from '../../shared/components/DelayedStatus'
import ActionToast from '../../shared/components/ActionToast'
import DocumentVersions from '../documents/DocumentVersions'
import StructureVersions from '../datasets/StructureVersions'
import ManuscriptImage from '../manuscripts/ManuscriptImage'
import { useEffect, useRef, useState } from 'react'
import { apiError, safeError, useI18n } from '../../shared/i18n'
import { fileRequest, fileTypeLabel, isAnalysisWorkbook, mergeFileMetadata, parseStatusLabels, purposeLabels, referenceLabels } from './fileLibraryApi'
import type { FileDetail, FilePurpose, LibraryFile } from './fileLibraryApi'
import FileLifecyclePanel from './FileLifecyclePanel'
import {onApiSessionChanged} from '../../shared/api/client'
import useDraftLeaveGuard, { type RegisterLeaveGuard } from '../projects/useDraftLeaveGuard'

type DetailTask = 'info' | 'lifecycle' | 'structure' | 'document'

function FileDetailsContent({ projectId, fileId, active, onUnavailable, onUpdated, initialTask: requestedTask = 'info', registerLeaveGuard, allowLifecycle = true }: {
  projectId: string; fileId: string; active: boolean; onUnavailable: () => void; onUpdated: (file: LibraryFile) => void
  initialTask?: DetailTask; registerLeaveGuard?: RegisterLeaveGuard; allowLifecycle?: boolean
}) {
  const { t, locale } = useI18n()
  const initialTask = !allowLifecycle && requestedTask === 'lifecycle' ? 'info' : requestedTask
  const [detail, setDetail] = useState<FileDetail | null>(null)
  const [draft, setDraft] = useState<FilePurpose[]>([])
  const draftInitialized = useRef(false)
  const confirmedMetadata = useRef<LibraryFile | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [task, setTask] = useState<DetailTask>(initialTask)
  const [visitedTasks, setVisitedTasks] = useState<DetailTask[]>([initialTask])
  function showTask(next: DetailTask) { setTask(next); setVisitedTasks(current => current.includes(next) ? current : [...current, next]) }
  const [previousInitialTask, setPreviousInitialTask] = useState(initialTask)
  if (previousInitialTask !== initialTask) {
    setPreviousInitialTask(initialTask)
    if (initialTask !== 'info') { setTask(initialTask); setVisitedTasks(current => current.includes(initialTask) ? current : [...current, initialTask]) }
  }
  const mounted = useRef(true)
  const saveController = useRef<AbortController | null>(null)
  const generation = useRef(0)
  const [scopeValid,setScopeValid] = useState(true)
  const changed = detail !== null && JSON.stringify([...draft].sort()) !== JSON.stringify([...detail.purposes].sort())
  useDraftLeaveGuard(registerLeaveGuard, changed, busy)
  const base = `/api/v1/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(fileId)}`
  const requestKey = `${base}:${active}:${attempt}`
  const [previousRequest, setPreviousRequest] = useState(requestKey)
  if (previousRequest !== requestKey) {
    setPreviousRequest(requestKey)
    if (active) { setLoading(true); setError(''); setNotice('') }
  }

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; saveController.current?.abort() }
  }, [])
  useEffect(()=>onApiSessionChanged(()=>{generation.current++;saveController.current?.abort();setScopeValid(false);setDetail(null);setDraft([]);confirmedMetadata.current=null;draftInitialized.current=false;setError('');setNotice('');setLoading(false);setBusy(false)}),[])
  useEffect(() => {
    if (!active || !scopeValid) return
    const controller = new AbortController()
    const captured = generation.current
    let current = true
    const timeout = window.setTimeout(() => controller.abort(), 15_000)
    void fileRequest<FileDetail>(`${base}/details`, controller.signal, onUnavailable)
      .then(result => {
        if (!current || controller.signal.aborted || captured!==generation.current) return
        const merged = mergeFileMetadata(result, confirmedMetadata.current)
        confirmedMetadata.current = merged
        setDetail(merged)
        onUpdated(merged)
        // Re-reading confirms the latest revision, without discarding unsaved choices.
        if (!draftInitialized.current) { setDraft(merged.purposes); draftInitialized.current = true }
        else setNotice('已重新读取文件详情，草稿已保留，请核对后保存。')
      })
      .catch(cause => {
        if (current && captured===generation.current) setError(controller.signal.aborted ? '读取文件详情超时，请重试。'
          : safeError(cause, '读取文件详情失败，请重试。'))
      })
      .finally(() => { window.clearTimeout(timeout); if (current && captured===generation.current) setLoading(false) })
    return () => { current = false; controller.abort(); window.clearTimeout(timeout) }
  }, [base, active, attempt, onUnavailable, onUpdated, scopeValid])

  async function save() {
    if (!detail || !changed || loading || saveController.current) return
    const controller = new AbortController()
    saveController.current = controller
    let timedOut = false
    const timeout = window.setTimeout(() => { timedOut = true; controller.abort() }, 15_000)
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await fileRequest<LibraryFile>(`${base}/purposes`, controller.signal, onUnavailable, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expected_revision: detail.metadata_revision, purposes: draft }),
      })
      if (mounted.current && !controller.signal.aborted) {
        const merged = mergeFileMetadata(result, confirmedMetadata.current)
        confirmedMetadata.current = merged
        setDetail(current => current && ({ ...current, ...merged })); setDraft(merged.purposes)
        onUpdated(merged); setNotice('文件用途已保存。')
      }
    } catch (cause) {
      if (mounted.current && (!controller.signal.aborted || timedOut)) setError(timedOut
        ? '保存用途超时，草稿已保留，请重新读取以确认结果。'
        : safeError(cause, '保存用途失败，草稿已保留，请重试或重新读取。'))
    } finally {
      window.clearTimeout(timeout)
      if (saveController.current === controller) saveController.current = null
      if (mounted.current) setBusy(false)
    }
  }

  const references = (Object.keys(referenceLabels) as (keyof typeof referenceLabels)[])
    .filter(key => (detail?.references[key] ?? 0) > 0)
  return <section className="file-details" aria-label={t('文件详情')} aria-busy={loading || busy}>
    <div className="preview-heading"><h3>{t('文件详情')}{detail && ` · ${detail.filename}`}</h3>
      <button type="button" disabled={loading || busy} onClick={() => setAttempt(value => value + 1)}>{t('重新读取文件详情')}</button></div>
    {loading && !detail && <DelayedStatus>{t('正在读取文件详情……')}</DelayedStatus>}
    {error && (detail ? <ActionToast tone="error">{t(error)}</ActionToast> : <p className="error-panel" role="alert">{t(error)}</p>)}
    {detail && <>
      <nav className="material-task-nav" aria-label={t('文件任务')}>
        <button type="button" aria-pressed={task === 'info'} onClick={() => showTask('info')}>{t('文件信息与用途')}</button>
        {allowLifecycle && <button type="button" aria-pressed={task === 'lifecycle'} onClick={() => showTask('lifecycle')}>{t('生命周期')}</button>}
        {isAnalysisWorkbook(detail) && <button type="button" aria-pressed={task === 'structure'} onClick={() => showTask('structure')}>{t('结构与数据整理')}</button>}
        {['docx','pdf','png','jpeg'].includes(detail.file_type) && <button type="button" aria-pressed={task === 'document'} onClick={() => showTask('document')}>{t('解析与文字核对')}</button>}
        {['bio_bundle','bio_component'].includes(detail.file_type) && <a href={`#project=${encodeURIComponent(projectId)}&section=files&view=quality&quality=bio-datasets`}>{t('生信数据集')}</a>}
      </nav>
      {task !== 'info' && <button type="button" className="material-back" onClick={() => showTask('info')}>{t('返回文件信息')}</button>}
      <div hidden={task !== 'info'}>
      <dl className="file-metadata">
        <div><dt>{t('文件大小')}</dt><dd>{t('{count} 字节', { count: detail.size_bytes.toLocaleString(locale) })}</dd></div>
        <div><dt>{t('文件类型')}</dt><dd>{t(fileTypeLabel(detail.file_type))}</dd></div>
        <div><dt>{t('解析状态')}</dt><dd>{t(detail.file_type === 'tiff' && detail.parse_status === 'stored' ? '已上传' : parseStatusLabels[detail.parse_status])}</dd></div>
        {allowLifecycle && <div><dt>{t('上传者记录')}</dt><dd>{t(detail.uploader_recorded ? '已记录上传者' : '未记录上传者')}</dd></div>}
      </dl>
      {detail.parse_status === 'failed' && <p className="warning-panel">{t(apiError({ code:detail.error?.code }, '文件解析失败，请核对文件格式与内容。'))}</p>}
      {detail.file_type === 'tiff' && task === 'info' && active && <div className="paper-material-preview">
        <ManuscriptImage url={`${base}/image-preview`} title={t('预览 {name}', { name: detail.filename })} />
        <p className="muted">{t('TIFF 预览和 Word 使用第一页，可下载完整原件。')}</p>
      </div>}
      {detail.file_type === 'xlsx' && detail.source.preview_available && <p className="muted">{t('既有预览：前 {count} 行', { count: detail.source.preview_row_limit ?? 20 })}</p>}
      {(changed || allowLifecycle && !!detail.purposes.length) && <p className="muted">{t('已保存用途：{purposes}', { purposes: detail.purposes.length
        ? detail.purposes.map(purpose => t(purposeLabels[purpose])).join(' · ') : t('未指定用途') })}</p>}
      <form onSubmit={event => { event.preventDefault(); void save() }}>
        <fieldset disabled={loading || busy}><legend>{t('文件用途')}</legend>
          <div className="file-purpose-options">{(Object.keys(purposeLabels) as FilePurpose[]).map(purpose =>
            <label key={purpose}><input type="checkbox" checked={draft.includes(purpose)} onChange={event => {
              setDraft(current => event.target.checked ? [...current, purpose] : current.filter(value => value !== purpose))
              setNotice('')
            }} />{t(purposeLabels[purpose])}</label>)}</div>
        </fieldset>
        <button type="submit" className="button-primary" disabled={loading || busy || !changed}>{t(busy ? '正在保存用途……' : '保存用途')}</button>
      </form>
      {references.length > 0 && <section className="file-reference-summary" aria-label={t('文件引用汇总')}><h4>{t('文件引用汇总')}</h4><dl className="file-reference-counts">
        {references.map(key =>
          <div key={key}><dt>{t(referenceLabels[key])}</dt><dd>{(detail.references[key] ?? 0).toLocaleString(locale)}</dd></div>)}
      </dl>
      {allowLifecycle && <p className="muted">{t('引用数量描述当前依赖，不代表可以删除文件。')}</p>}</section>}
      </div>
      {allowLifecycle && visitedTasks.includes('lifecycle') && <div hidden={task !== 'lifecycle'}><FileLifecyclePanel projectId={projectId} fileId={fileId} active={active && task === 'lifecycle'} observedVersion={detail.parse_revision} registerLeaveGuard={registerLeaveGuard} onUnavailable={onUnavailable}/></div>}
    </>}
    {visitedTasks.includes('structure') && detail && isAnalysisWorkbook(detail) && <div hidden={task !== 'structure'}><StructureVersions readerView={!allowLifecycle} projectId={projectId} fileId={fileId} filename={detail.filename} active={active && task === 'structure'} registerLeaveGuard={registerLeaveGuard} onUnavailable={onUnavailable} /></div>}
    {visitedTasks.includes('document') && detail && ['docx','pdf','png','jpeg'].includes(detail.file_type) && <div hidden={task !== 'document'}><DocumentVersions readerView={!allowLifecycle} fileType={detail.file_type as 'docx' | 'pdf' | 'png' | 'jpeg'} projectId={projectId} fileId={fileId} filename={detail.filename} active={active && task === 'document'} registerLeaveGuard={registerLeaveGuard} onUnavailable={onUnavailable} /></div>}
    {notice && <ActionToast tone={notice === '文件用途已保存。' ? 'success' : 'info'} onDismiss={() => setNotice('')}>{t(notice)}</ActionToast>}
  </section>
}
export default function FileDetails(props:Parameters<typeof FileDetailsContent>[0]){return <FileDetailsContent key={JSON.stringify([props.projectId,props.fileId,props.allowLifecycle])} {...props}/>}
