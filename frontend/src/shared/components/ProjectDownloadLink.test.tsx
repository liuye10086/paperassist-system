import {STANDARD_REQUEST_TIMEOUT_MS,RESEARCH_REQUEST_TIMEOUT_MS} from '../api/requestTimeouts'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import ProjectDownloadLink from './ProjectDownloadLink'
import { clearApiSession, setApiSession, onSessionExpired } from '../api/client'
import { watchProjectAccess } from '../api/projectAccess'

const href = '/api/v1/projects/p1/files/f1/download'
let create: ReturnType<typeof vi.fn>; let revoke: ReturnType<typeof vi.fn>; let clicks: { href: string; download: string }[]
beforeEach(() => {
  clicks = []; create = vi.fn(() => 'blob:download'); revoke = vi.fn()
  vi.stubGlobal('URL', class extends URL { static createObjectURL = create; static revokeObjectURL = revoke })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicks.push({ href: this.href, download: this.download }) })
})
afterEach(() => { cleanup(); clearApiSession(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers() })
const link = () => screen.getByRole('link', { name: '下载原文件' })
const mount = (filename = '实验.xlsx') => render(<ProjectDownloadLink href={href} filename={filename}>下载原文件</ProjectDownloadLink>)
it('reports HTTP status and the complete error body to the optional context callback', async () => {
  const onHttpError = vi.fn()
  const body = { detail: { code: 'dataset_missing', message: 'missing', extra: 'evidence' } }
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(body, { status: 410 })))
  render(<ProjectDownloadLink href={href} filename="data.json" onHttpError={onHttpError}>下载原文件</ProjectDownloadLink>)
  fireEvent.click(link())
  await waitFor(() => expect(onHttpError).toHaveBeenCalledWith(410, body))
  expect(create).not.toHaveBeenCalled()
})
it('downloads exact successful bytes once and cleans the filename and object URL', async () => {
  let finish!: (response: Response) => void
  const fetch = vi.fn((_url: string, _init?: RequestInit) => new Promise<Response>(resolve => { finish = resolve })); vi.stubGlobal('fetch', fetch)
  mount('../目录\\实\u0000验.xlsx'); expect(link().getAttribute('href')).toBe(href)
  fireEvent.click(link()); fireEvent.click(link()); expect(fetch).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('status').textContent).toContain('正在下载')
  await act(async () => { finish(new Response('original bytes')) })
  expect(await create.mock.calls[0][0].text()).toBe('original bytes')
  expect(clicks).toEqual([{ href: 'blob:download', download: '实验.xlsx' }]); expect(revoke).toHaveBeenCalledWith('blob:download')
  expect(fetch.mock.calls[0][1]).toMatchObject({ credentials: 'same-origin' })
  expect(screen.getByRole('status').textContent).toBe('已交给浏览器，请查看下载记录。')
  expect(screen.getByRole('status').getAttribute('popover')).toBe('manual')
})
it('uses the fixed attachment name when the caller does not assign a display name', async () => {
  const filename = '分析交付 - 修订交付.zip'
  vi.stubGlobal('fetch', vi.fn(async () => new Response('fixed zip bytes', {headers:{
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
  }})))
  render(<ProjectDownloadLink href={href}>下载原文件</ProjectDownloadLink>)
  fireEvent.click(link())
  await waitFor(() => expect(clicks[0]?.download).toBe(filename))
})
it.each([401, 404, 410, 500])('does not download HTTP %s and allows retry for ordinary errors', async status => {
  setApiSession('owner'); const expired = vi.fn(); const off = onSessionExpired(expired)
  const unavailable = vi.fn(); const stop = watchProjectAccess('p1', unavailable)
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ detail: { code: status === 404 ? 'project_not_found' : 'file_missing', message: '下载失败' } }, { status })).mockResolvedValue(new Response('retry bytes'))
  vi.stubGlobal('fetch', fetch); mount(); fireEvent.click(link())
  await waitFor(() => expect(link().getAttribute('aria-busy')).toBe('false'))
  expect(create).not.toHaveBeenCalled()
  expect(expired).toHaveBeenCalledTimes(status === 401 ? 1 : 0)
  expect(unavailable).toHaveBeenCalledTimes(status === 404 ? 1 : 0)
  if (status >= 410) { expect(screen.getByRole('alert').textContent).toContain('原始文件已缺失'); fireEvent.click(link()); await waitFor(() => expect(create).toHaveBeenCalledTimes(1)) }
  stop(); off()
})
it.each(['unmount', 'href', 'session', 'scope'])('cancels late blob consumption after %s', async change => {
  const stop = watchProjectAccess('p1', vi.fn()); let finish!: (value: Blob) => void
  const response = new Response('private'); response.blob = () => new Promise(resolve => { finish = resolve })
  let signal!: AbortSignal; vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => { signal = init.signal as AbortSignal; return Promise.resolve(response) }))
  const view = mount(); fireEvent.click(link()); await waitFor(() => expect(finish).toBeTypeOf('function'))
  if (change === 'unmount') view.unmount()
  if (change === 'href') view.rerender(<ProjectDownloadLink href="/api/v1/projects/p2/files/f2/download" filename="other.xlsx">下载原文件</ProjectDownloadLink>)
  if (change === 'session') setApiSession('new-account')
  if (change === 'scope') stop()
  await act(async () => { finish(new Blob(['private'])) })
  expect(create).not.toHaveBeenCalled(); if (change !== 'scope') expect(signal.aborted).toBe(true)
  stop()
})
it('times out at the sixty-minute bound and retries without duplicating downloads', async () => {
  vi.useFakeTimers(); let signal!: AbortSignal
  const fetch = vi.fn((_url: string, init: RequestInit) => { signal = init.signal as AbortSignal; return new Promise<Response>(() => {}) })
  vi.stubGlobal('fetch', fetch); mount(); fireEvent.click(link())
  await act(async () => { vi.advanceTimersByTime(STANDARD_REQUEST_TIMEOUT_MS) })
  expect(signal.aborted).toBe(true); expect(screen.getByRole('alert').textContent).toContain('超时')
  expect(screen.getByRole('alert').getAttribute('popover')).toBe('manual')
  fireEvent.click(link()); expect(fetch).toHaveBeenCalledTimes(2)
})
it('accepts an ordinary authenticated download that takes twenty seconds',async()=>{
 vi.useFakeTimers();vi.stubGlobal('fetch',vi.fn(()=>new Promise<Response>(resolve=>window.setTimeout(()=>resolve(new Response('slow exact bytes')),20000))))
 mount();fireEvent.click(link());await act(()=>vi.advanceTimersByTimeAsync(20000));expect(create).toHaveBeenCalledTimes(1);expect(await create.mock.calls[0][0].text()).toBe('slow exact bytes');expect(revoke).toHaveBeenCalledWith('blob:download')
})
it('uses an explicitly supplied research deadline without guessing ownership from the URL',async()=>{
 vi.useFakeTimers();let signal!:AbortSignal;vi.stubGlobal('fetch',vi.fn((_url:string,init:RequestInit)=>{signal=init.signal as AbortSignal;return new Promise<Response>(()=>{})}))
 render(<ProjectDownloadLink href={href} filename="fixed.pdf" timeoutMs={RESEARCH_REQUEST_TIMEOUT_MS}>下载原文件</ProjectDownloadLink>);fireEvent.click(link());await act(()=>vi.advanceTimersByTimeAsync(RESEARCH_REQUEST_TIMEOUT_MS-1));expect(signal.aborted).toBe(false);await act(()=>vi.advanceTimersByTimeAsync(1));expect(signal.aborted).toBe(true);expect(screen.getByRole('alert').textContent).toContain('超时')
})
it('preserves modified and middle clicks as original authenticated navigation', () => {
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch); mount()
  const canceled: boolean[] = []
  const preventNavigation = (event: Event) => { canceled.push(event.defaultPrevented); event.preventDefault() }
  document.addEventListener('click', preventNavigation)
  try {
    fireEvent.click(link(), { ctrlKey: true }); fireEvent.click(link(), { metaKey: true }); fireEvent.click(link(), { shiftKey: true }); fireEvent.click(link(), { altKey: true }); fireEvent.click(link(), { button: 1 })
  } finally { document.removeEventListener('click', preventNavigation) }
  expect(canceled).toEqual([false, false, false, false, false])
  expect(fetch).not.toHaveBeenCalled(); expect(link().getAttribute('href')).toBe(href)
})
it('does not start a download from a component belonging to a changed session', () => {
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch); mount(); setApiSession('other'); fireEvent.click(link())
  expect(fetch).not.toHaveBeenCalled()
})

it.each([false,true])('keeps an ordinary/research=%s download waiting beyond its former deadline and preserves its bytes',async research=>{
 vi.useFakeTimers();const former=research?1200000:600000
 const fetch=vi.fn((_url:string,init?:RequestInit)=>new Promise<Response>((resolve,reject)=>{const timer=window.setTimeout(()=>resolve(new Response('late exact bytes')),former+1000);init?.signal?.addEventListener('abort',()=>{window.clearTimeout(timer);reject(new DOMException('Aborted','AbortError'))},{once:true})}));vi.stubGlobal('fetch',fetch)
 render(<ProjectDownloadLink href={href} filename="fixed.pdf" timeoutMs={research?RESEARCH_REQUEST_TIMEOUT_MS:undefined}>下载原文件</ProjectDownloadLink>);fireEvent.click(link())
 await act(()=>vi.advanceTimersByTimeAsync(former+1));expect(link().getAttribute('aria-busy')).toBe('true');expect(screen.queryByRole('alert')).toBeNull();expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(false);expect(create).not.toHaveBeenCalled()
 await act(()=>vi.advanceTimersByTimeAsync(999));expect(create).toHaveBeenCalledTimes(1);expect(await create.mock.calls[0][0].text()).toBe('late exact bytes');expect(fetch).toHaveBeenCalledTimes(1)
})

it('prepares a private native download without consuming the package as Blob',async()=>{
 const native='/api/v1/projects/p1/bulk-workflow/delivery/prepared/archive/'+'a'.repeat(64)
 const fetch=vi.fn(async()=>Response.json({download_url:native}));vi.stubGlobal('fetch',fetch)
 render(<ProjectDownloadLink href="/api/v1/projects/p1/bulk-workflow/delivery/prepare/archive" filename="result.zip" postBody={{facts_digest:'a'.repeat(64)}} nativePrepared>下载完整包</ProjectDownloadLink>)
 fireEvent.click(screen.getByRole('button',{name:'下载完整包'}))
 await waitFor(()=>expect(clicks).toHaveLength(1))
 expect(clicks[0].href).toContain(native);expect(create).not.toHaveBeenCalled()
 expect(fetch).toHaveBeenCalledTimes(1)
})

it('rejects a prepared URL outside the exact project delivery scope',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json({download_url:'/api/v1/projects/other/bulk-workflow/delivery/prepared/archive/'+'a'.repeat(64)})))
 render(<ProjectDownloadLink href="/api/v1/projects/p1/bulk-workflow/delivery/prepare/archive" filename="result.zip" postBody={{}} nativePrepared>下载完整包</ProjectDownloadLink>)
 fireEvent.click(screen.getByRole('button',{name:'下载完整包'}))
 await screen.findByRole('alert');expect(clicks).toHaveLength(0);expect(create).not.toHaveBeenCalled()
})
it('reports a finished download to the optional callback only after the bytes arrive', async () => {
  const onDownloaded = vi.fn()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({ detail: { code: 'file_missing', message: 'x' } }, { status: 410 }))
    .mockResolvedValue(new Response('bytes')))
  render(<ProjectDownloadLink href={href} filename="a.docx" onDownloaded={onDownloaded}>下载原文件</ProjectDownloadLink>)
  fireEvent.click(link())
  await waitFor(() => expect(link().getAttribute('aria-busy')).toBe('false'))
  expect(onDownloaded).not.toHaveBeenCalled()
  fireEvent.click(link())
  await waitFor(() => expect(onDownloaded).toHaveBeenCalledTimes(1))
})

it.each([
  ['fixed_data_only', true, '仅含固定数据'],
  ['partial', true, '部分结果仅含固定数据'],
  ['matched_environment', true, '需要匹配的运行环境'],
  ['matched_environment', false, '还需按清单提供外部资源'],
] as const)('shows the scope of a prepared archive (%s, inputs %s)', async (state, selfContained, notice) => {
  const path='/api/v1/projects/p1/bio-reader-reports/c1/reports/r1/bulk-reproduction/'
  const id='b'.repeat(64), facts='d'.repeat(64)
  const fetch=vi.fn(async()=>Response.json({artifact_id:id,download_url:path+id,facts_digest:facts,
    reproduction_state:state,analysis_inputs_self_contained:selfContained}))
  vi.stubGlobal('fetch',fetch)
  render(<ProjectDownloadLink href={path+'prepare'} filename="bundle.zip" nativePrepared preparedFactsDigest={facts}>下载完整包</ProjectDownloadLink>)
  const download=screen.getByRole('button',{name:'下载完整包'})
  fireEvent.click(download);fireEvent.click(download)
  await waitFor(()=>expect(clicks).toHaveLength(1))
  expect(fetch).toHaveBeenCalledOnce()
  expect(screen.getByRole('status').textContent).toContain('已交给浏览器')
  expect(screen.getByRole('status').textContent).toContain(notice)
  expect(clicks[0].href).toContain(path+id)
})
