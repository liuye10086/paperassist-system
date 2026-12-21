import {STANDARD_REQUEST_TIMEOUT_MS} from '../api/requestTimeouts'
import ActionToast from './ActionToast'
import { useI18n, apiError, safeError } from '../i18n'
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { apiFetch, captureApiSession, onApiSessionChanged } from '../api/client'
import { captureProjectAccess } from '../api/projectAccess'
type Props = {
  href: string
  filename?: string
  children: ReactNode
  ariaLabel?: string
  className?: string
  nativePrepared?: boolean
  preparedFactsDigest?: string
  timeoutMs?: number
  postBody?: unknown
  onHttpError?: (status: number, body: unknown) => void
  /** Called once the browser was handed the downloaded file. */
  onDownloaded?: () => void
}
export default function ProjectDownloadLink(props: Props) {
  return <DownloadLink key={props.href} {...props} />
}

function attachmentFilename(response: Response) {
  const disposition = response.headers.get('Content-Disposition') ?? ''
  const encoded = /;\s*filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1]
  if (encoded) {
    try { return decodeURIComponent(encoded.trim()) } catch { /* use the plain name if supplied */ }
  }
  return /;\s*filename=(?:"([^"]+)"|([^;]+))/i.exec(disposition)?.slice(1).find(Boolean)
}

function packageNotes(state:unknown, selfContained:unknown) {
  const notes:string[]=[]
  if (state==='fixed_data_only') notes.push('分析结果包仅含固定数据和记录，当前没有匹配的复现环境。')
  if (state==='partial') notes.push('部分结果仅含固定数据和记录，请查看包内清单。')
  if (state==='matched_environment') notes.push('复现脚本需要匹配的运行环境。')
  if (selfContained===false) notes.push('复现还需按清单提供外部资源。')
  return notes
}

function DownloadLink({href, filename, children, ariaLabel, className, postBody,
  nativePrepared = false, preparedFactsDigest, onHttpError, onDownloaded, timeoutMs = STANDARD_REQUEST_TIMEOUT_MS}: Props) {
  const { t } = useI18n()
  const post = nativePrepared || postBody !== undefined
  const [checkSession] = useState(captureApiSession)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<{kind: 'status' | 'alert'; message: string; notes?:string[]} | null>(null)
  const active = useRef(true)
  const request = useRef<AbortController | null>(null)
  useEffect(() => {
    active.current = true
    const unsubscribe = onApiSessionChanged(() => { request.current?.abort(); setBusy(false); setFeedback(null) })
    return () => { active.current = false; request.current?.abort(); unsubscribe() }
  }, [])

  function onLinkClick(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    void download()
  }

  async function download() {
    if (request.current) return
    const scope = captureProjectAccess(href)
    try { checkSession(); scope.check() } catch { return }
    const controller = new AbortController()
    request.current = controller; setBusy(true); setFeedback(null)
    let timer = 0
    const check = () => {
      checkSession(); scope.check()
      if (!active.current || controller.signal.aborted) throw new DOMException('下载已取消', 'AbortError')
    }
    try {
      const result = await Promise.race([
        apiFetch(href, {signal:controller.signal, ...(post?{method:'POST'}:{}), ...(postBody===undefined?{}:{
          headers:{'Content-Type':'application/json'},body:JSON.stringify(postBody),
        })}).then(async response => {
          if (!response.ok) {
            const body = await response.json().catch(() => null)
            // Reject stale responses before notifying the owning context. A 401 already
            // clears that context through the API session change listener.
            check()
            onHttpError?.(response.status, body)
            throw new Error(apiError(body, '下载失败，请重试。'))
          }
          if (nativePrepared) {
            const body = await response.json()
            const bulkReport=href.endsWith('/bulk-reproduction/prepare')
            const prefix = bulkReport?href.slice(0,-'prepare'.length):href.replace(/\/prepare\/(word|archive)$/, '/prepared/$1/')
            if (prefix === href || typeof body?.download_url !== 'string'
                || !body.download_url.startsWith(prefix) || !/^[a-f0-9]{64}$/.test(body.download_url.slice(prefix.length))
                || bulkReport&&(body.artifact_id!==body.download_url.slice(prefix.length)||body.facts_digest!==preparedFactsDigest)) {
              throw new Error('下载失败，请重试。')
            }
            return {url: body.download_url as string, notes: packageNotes(body.reproduction_state,body.analysis_inputs_self_contained)}
          }
          return {blob: await response.blob(), name: filename ?? attachmentFilename(response)}
        }),
        new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => { controller.abort(); reject(new Error('下载超时，请重试。')) }, timeoutMs)
        }),
      ])
      check()
      const url = result.blob ? URL.createObjectURL(result.blob) : result.url
      try {
        const anchor = document.createElement('a')
        anchor.href = url
        if (nativePrepared) { anchor.target = '_blank'; anchor.rel = 'noopener' }
        // Keep only the final path segment and remove characters unsafe for file names.
        // eslint-disable-next-line no-control-regex
        anchor.download = (result.name ?? filename ?? '').split(/[\\/]/).pop()?.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').replace(/[. ]+$/g, '').trim() || 'download'
        document.body.append(anchor)
        try { anchor.click() } finally { anchor.remove() }
      } finally { if (!nativePrepared) URL.revokeObjectURL(url) }
      setFeedback({kind:'status', message:'已交给浏览器，请查看下载记录。', notes:result.notes})
      onDownloaded?.()
    } catch (cause) {
      if (active.current && !(cause instanceof DOMException && cause.name === 'AbortError')) {
        setFeedback({kind:'alert', message:safeError(cause, '下载失败，请重试。')})
      }
    } finally {
      window.clearTimeout(timer)
      if (request.current === controller) request.current = null
      if (active.current) setBusy(false)
    }
  }
  return <>
    {post
      ? <button type="button" className={className} aria-label={ariaLabel} aria-busy={busy} disabled={busy}
          onClick={() => void download()}>{children}</button>
      : <a href={href} className={className} aria-label={ariaLabel} aria-busy={busy} aria-disabled={busy}
          onClick={onLinkClick}>{children}</a>}
    {busy && <span role="status" className="project-download-feedback muted">
      {t('正在下载……')} {t('大文件可能需要数分钟，请保持页面打开。')}
    </span>}
    {feedback && <ActionToast tone={feedback.kind === 'alert' ? 'error' : 'success'} onDismiss={() => setFeedback(null)}>
      {[feedback.message, ...(feedback.notes ?? [])].map(note => t(note)).join(' ')}
    </ActionToast>}
  </>
}
