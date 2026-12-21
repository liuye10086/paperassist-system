import { AnalysisActivityContext } from '../analysis/analysisActivityContext'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import WordReport from './WordReport'
import { setLocale } from '../../shared/i18n'
import { setApiSession, clearApiSession } from '../../shared/api/client'
import { readerEngine, readerPolicy, readerProjection, wordSha } from './statisticsReaderFixtures'
const props = { base: '/file', runId: 'run', revision: 1, figureId: 'figure', explanationId: 'exp', canGenerate: true, disabled: false, onBusyChange: vi.fn() }
const report = { id: 'report', analysis_run_id: 'run', figure_id: 'figure', explanation_id: 'exp', setup_revision: 1, source_sha256: 'source', figure_sha256: 'image', created_at: 'today', filename: '分析报告.docx', size_bytes: 2048, sha256: 'docx', language: 'zh-CN', engine: { id: 'word-v1', python_docx: '1' }, input_sha256: 'input' }
const state = { current_revision: 1, is_current: true, ready: true, issues: [], report: null }
const task = { id: 'word-task', project_id: 'project', task_type: 'word_report', status: 'queued', phase: 'export', display_status: 'queued', revision: 1, current_attempt: 0, reason_code: null, error_code: null, result_report_id: null }
const json = (value: unknown) => Promise.resolve({ ok: true, json: async () => value })
const generate = () => screen.getByRole('button', { name: '生成 Word 报告' }) as HTMLButtonElement
const reload = () => screen.getByRole('button', { name: '重新读取报告' }) as HTMLButtonElement
it('keeps historical Word downloadable without offering PDF generation',async()=>{
 const base='/api/v1/projects/p1/files/f1';const saved={...report,sha256:'a'.repeat(64),setup_revision:1}
 const fetcher=vi.fn(async(url:string,init?:RequestInit)=>{
  if(url.includes('/pdf-exports'))return init?.method==='POST'?Response.json({detail:{code:'pdf_renderer_unavailable'}},{status:503}):Response.json({items:[]})
  return Response.json({...state,current_revision:2,is_current:false,report:saved})
 });vi.stubGlobal('fetch',fetcher);render(<WordReport {...props} base={base} revision={2}/>);await screen.findByRole('link',{name:'下载 Word 报告'})
 expect(screen.queryByRole('button',{name:'生成 PDF'})).toBeNull()
 expect(screen.getByRole('button',{name:'排版与公式'})).toBeTruthy();expect(fetcher.mock.calls.some(([url])=>url.includes('/layout-exports'))).toBe(false)
 expect(screen.getByRole('link',{name:'下载 Word 报告'})).toBeTruthy();expect(screen.getByText('历史结果')).toBeTruthy()
 expect(fetcher.mock.calls.some(([,i])=>i?.method==='POST')).toBe(false)
 expect(fetcher.mock.calls.some(([url])=>url.includes('/pdf-exports'))).toBe(false);expect(screen.queryByRole('region',{name:/PDF/})).toBeNull()
})
afterEach(() => { cleanup(); setLocale('zh-CN'); vi.unstubAllGlobals(); vi.useRealTimers() })
it.each(['read', 'submit', 'retry'])('loads the artifact when %s already returns success without the report snapshot', async source => {
  vi.useFakeTimers(); let reads = 0
  const succeeded = { ...task, status: 'succeeded', revision: 5, result_report_id: report.id }
  const fetch = vi.fn((_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') return json(source === 'retry' ? succeeded : { ...state, task: succeeded })
    reads += 1
    if (reads > 1) return json({ ...state, report, task: succeeded })
    return json(source === 'read' ? { ...state, task: succeeded }
      : source === 'retry' ? { ...state, task: { ...task, status: 'failed', revision: 3 } } : state)
  })
  vi.stubGlobal('fetch', fetch); render(<WordReport {...props} />)
  await act(async () => {})
  if (source === 'submit') fireEvent.click(generate())
  if (source === 'retry') fireEvent.click(screen.getByRole('button', { name: '重试生成 Word 报告' }))
  await act(async () => {})
  await act(async () => { vi.advanceTimersByTime(3000) })
  expect(screen.getByRole('link', { name: '下载 Word 报告' })).toBeTruthy()
  expect(fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(source === 'read' ? 0 : 1)
})

it('submits once then polls unified state without blocking the workspace and loads completed bytes', async () => {
  vi.useFakeTimers(); let finished = false; const busy = vi.fn()
  const fetch = vi.fn((url: string, init?: RequestInit) => {
    if (init?.method === 'POST') return json({ ...state, task })
    if (url === '/api/v1/tasks/word-task') { finished = true; return json({ ...task, status: 'succeeded', revision: 3, result_report_id: 'report' }) }
    return json(finished ? { ...state, report, task: { ...task, status: 'succeeded' } } : state)
  })
  vi.stubGlobal('fetch', fetch); render(<WordReport {...props} onBusyChange={busy} />)
  await act(async () => {}); fireEvent.click(generate()); fireEvent.click(generate()); await act(async () => {})
  expect(screen.getByText(/等待生成 Word 报告/)).toBeTruthy()
  expect(generate().disabled).toBe(true); expect(busy).toHaveBeenLastCalledWith(false)
  const posts = fetch.mock.calls.filter(call => call[1]?.method === 'POST'); expect(posts).toHaveLength(1)
  expect(new Headers(posts[0][1]?.headers).get('Idempotency-Key')).toBe('word-report-r3:exp:1')
  await act(async () => { vi.advanceTimersByTime(3000) })
  expect(screen.getByRole('link', { name: '下载 Word 报告' })).toBeTruthy()
})

it('restores a pending task after remount and explicitly retries failure with its revision', async () => {
  const failed = { ...task, status: 'failed', revision: 3, reason_code: 'execution_failed', error_code: 'storage_unavailable' }
  const fetch = vi.fn((_url: string, init?: RequestInit) => json(init?.method === 'POST' ? { ...task, revision: 4 } : { ...state, task: failed }))
  vi.stubGlobal('fetch', fetch); render(<WordReport {...props} />)
  fireEvent.click(await screen.findByRole('button', { name: '重试生成 Word 报告' }))
  await screen.findByText(/等待生成 Word 报告/)
  const posts = fetch.mock.calls.filter(call => call[1]?.method === 'POST'); expect(posts).toHaveLength(1)
  expect(posts[0][0]).toBe('/api/v1/tasks/word-task/retry')
  expect(JSON.parse(posts[0][1]?.body as string)).toEqual({ expected_revision: 3 })
})

it('restores queued work by GET, keeps downloads on polling failure and never automatically posts', async () => {
  vi.useFakeTimers()
  const fetch = vi.fn((url: string) => url.startsWith('/api/v1/tasks/')
    ? Promise.resolve({ ok: false, json: async () => ({ detail: { code: 'storage_unavailable' } }) })
    : json({ ...state, report, task }))
  vi.stubGlobal('fetch', fetch); render(<WordReport {...props} />)
  await act(async () => {}); expect(screen.getByText(/等待生成 Word 报告/)).toBeTruthy()
  await act(async () => { vi.advanceTimersByTime(3000) })
  expect(screen.getByRole('alert')).toBeTruthy()
  expect(screen.getByRole('link', { name: '下载 Word 报告' })).toBeTruthy()
  const count = fetch.mock.calls.length
  await act(async () => { vi.advanceTimersByTime(9000) })
  expect(fetch).toHaveBeenCalledTimes(count)
  expect(fetch.mock.calls.every(([url]) => !url.endsWith('/retry'))).toBe(true)
})

it('aborts a poll and ignores its late completion after switching projects', async () => {
  vi.useFakeTimers(); let finish!: (value: unknown) => void; let signal!: AbortSignal
  const fetch = vi.fn((url: string, init?: RequestInit) => {
    if (url.startsWith('/api/v1/tasks/')) { signal = init?.signal as AbortSignal; return new Promise(resolve => { finish = resolve }) }
    return json(url.startsWith('/new-file') ? state : { ...state, task })
  })
  vi.stubGlobal('fetch', fetch); const view = render(<WordReport {...props} />)
  await act(async () => {}); await act(async () => { vi.advanceTimersByTime(3000) })
  view.rerender(<WordReport {...props} base="/new-file" />); expect(signal.aborted).toBe(true)
  await act(async () => { finish({ ok: true, json: async () => ({ ...task, status: 'succeeded' }) }) })
  expect(screen.queryByRole('link', { name: '下载 Word 报告' })).toBeNull()
  expect(fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0)
})

it('rereads an accepted task after submit timeout without resubmitting or changing its key', async () => {
  vi.useFakeTimers(); let accepted = false
  const fetch = vi.fn((_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') { accepted = true; return new Promise(() => {}) }
    return json(accepted ? { ...state, task } : state)
  })
  vi.stubGlobal('fetch', fetch); render(<WordReport {...props} />)
  await act(async () => {}); fireEvent.click(generate())
  await act(async () => { vi.advanceTimersByTime(30_000) })
  expect(screen.getByRole('alert').textContent).toMatch(/超时/)
  fireEvent.click(reload()); await act(async () => {})
  expect(screen.getByText(/等待生成 Word 报告/)).toBeTruthy()
  expect(fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
})
it('downloads restored Word bytes using the saved report filename without POST', async () => {
  const create = vi.fn((_blob: Blob) => 'blob:word'); const revoke = vi.fn()
  vi.stubGlobal('URL', class extends URL { static createObjectURL = create; static revokeObjectURL = revoke })
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { expect(this.download).toBe(report.filename) })
  const fetch = vi.fn((url: string, _init?: RequestInit) => Promise.resolve(url.endsWith('/download') ? new Response('docx bytes') : Response.json({ ...state, report })))
  vi.stubGlobal('fetch', fetch); render(<WordReport {...props} />)
  fireEvent.click(await screen.findByRole('link', { name: '下载 Word 报告' }))
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1)); expect(await create.mock.calls[0][0].text()).toBe('docx bytes')
  expect(fetch.mock.calls.every(([, init]) => !init?.method)).toBe(true); expect(revoke).toHaveBeenCalledWith('blob:word'); click.mockRestore()
})
it('generates once with exact source IDs and restores a download on remount without an API key', async () => {
  let saved = false
  const fetch = vi.fn((_url: string, init?: RequestInit) => { if (init?.method === 'POST') saved = true; return json(saved ? { ...state, report } : state) })
  vi.stubGlobal('fetch', fetch); const view = render(<WordReport {...props} />)
  await waitFor(() => expect(generate().disabled).toBe(false)); fireEvent.click(generate()); fireEvent.click(generate())
  expect((await screen.findByRole('link', { name: '下载 Word 报告' })).getAttribute('href')).toBe('/file/analysis-runs/run/report/report/download')
  const posts = fetch.mock.calls.filter(call => call[1]?.method === 'POST'); expect(posts).toHaveLength(1)
  expect(JSON.parse(posts[0][1]!.body as string)).toEqual({ expected_revision: 1, figure_id: 'figure', explanation_id: 'exp' })
  view.unmount(); render(<WordReport {...props} />); await screen.findByRole('link', { name: '下载 Word 报告' })
  expect(fetch.mock.calls.filter(call => call[1]?.method === 'POST')).toHaveLength(1)
})
it.each([{ canGenerate: false }, { disabled: true }, { explanationId: '' }])('blocks unsafe generation %j', async extra => {
  vi.stubGlobal('fetch', vi.fn(() => json(state))); render(<WordReport {...props} {...extra} />)
  await waitFor(() => expect(screen.getByRole('region', { name: 'Word 分析报告' }).getAttribute('aria-busy')).toBe('false')); expect(generate().disabled).toBe(true)
})
it('exports only when the server validates the historical source and the requested revision', async () => {
  const archived = {...state, is_current:false, current_revision:3, generation_compatible:true}
  const fetch = vi.fn((_url:string,init?:RequestInit)=>json(init?.method==='POST'?{...archived,report}:archived))
  vi.stubGlobal('fetch',fetch)
  render(<WordReport {...props}/>)
  await waitFor(()=>expect(generate().disabled).toBe(false))
  fireEvent.click(generate())
  expect(await screen.findByRole('link',{name:'下载 Word 报告'})).toBeTruthy()
  const submits=fetch.mock.calls.filter(([,init])=>init?.method==='POST')
  expect(submits).toHaveLength(1)
  expect(JSON.parse(String(submits[0][1]?.body))).toEqual({expected_revision:1,figure_id:'figure',explanation_id:'exp'})
})

it('preserves historical download but blocks stale generation', async () => {
  vi.stubGlobal('fetch', vi.fn(() => json({ ...state, is_current: false, current_revision: 2, report })))
  render(<WordReport {...props} />); await screen.findByRole('link', { name: '下载 Word 报告' }); expect(generate().disabled).toBe(true)
  expect(screen.getByText(/旧配置/)).toBeTruthy()
})
it.each(['GET', 'POST'])('recovers %s errors only through explicit reread', async method => {
  let fail = method === 'GET'
  const fetch = vi.fn((_url: string, init?: RequestInit) => fail || init?.method === 'POST' ? Promise.resolve({ ok: false, status: 500, json: async () => ({ detail: { message: '报告保存失败' } }) }) : json(state))
  vi.stubGlobal('fetch', fetch); render(<WordReport {...props} />)
  if (method === 'POST') { await waitFor(() => expect(generate().disabled).toBe(false)); fireEvent.click(generate()) }
  await screen.findByText('报告请求失败，请重新读取报告。'); expect(screen.queryByText('报告保存失败')).toBeNull(); expect(generate().disabled).toBe(true)
  fail = false; fireEvent.click(reload()); await waitFor(() => expect(generate().disabled).toBe(false))
})
it.each(['GET', 'POST'])('%s timeout aborts and releases busy for manual recovery', async method => {
  vi.useFakeTimers(); let stuck = method === 'GET'; let signal: AbortSignal | undefined; const busy = vi.fn()
  const fetch = vi.fn((_url: string, init?: RequestInit) => { if (stuck || init?.method === 'POST') { signal = init?.signal as AbortSignal; return new Promise(() => {}) } return json(state) })
  vi.stubGlobal('fetch', fetch); render(<WordReport {...props} onBusyChange={busy} />); await act(async () => {})
  if (method === 'POST') fireEvent.click(generate())
  await act(async () => { vi.advanceTimersByTime(30_000) }); expect(screen.getByRole('alert').textContent).toMatch(/超时/)
  expect(signal?.aborted).toBe(true); expect(busy).toHaveBeenLastCalledWith(false); expect(generate().disabled).toBe(true)
  stuck = false; fireEvent.click(reload()); await act(async () => {}); expect(generate().disabled).toBe(false)
  expect(fetch.mock.calls.filter(call => call[1]?.method === 'POST')).toHaveLength(method === 'POST' ? 1 : 0)
})
it('aborts reads and ignores late results when explanation changes', async () => {
  let done!: (value: unknown) => void; let signal!: AbortSignal
  vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => new Promise(resolve => { done = resolve; signal = init?.signal as AbortSignal })))
  const view = render(<WordReport {...props} />); const firstDone = done; const firstSignal = signal
  view.rerender(<WordReport {...props} explanationId="new" />); expect(firstSignal.aborted).toBe(true)
  await act(async () => { firstDone({ ok: true, json: async () => ({ ...state, report }) }) }); expect(screen.queryByRole('link')).toBeNull()
  view.unmount(); expect(signal.aborted).toBe(true)
})
it('aborts in-flight generation on file switching and ignores late report', async () => {
  let finish!: (value: unknown) => void; let signal!: AbortSignal
  const fetch = vi.fn((_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') { signal = init.signal as AbortSignal; return new Promise(resolve => { finish = resolve }) }
    return json(state)
  })
  vi.stubGlobal('fetch', fetch); const view = render(<WordReport {...props} />)
  await waitFor(() => expect(generate().disabled).toBe(false)); fireEvent.click(generate())
  view.rerender(<WordReport {...props} base="/new-file" runId="new-run" />); expect(signal.aborted).toBe(true)
  await act(async () => { finish({ ok: true, json: async () => ({ ...state, report }) }) })
  expect(screen.queryByRole('link', { name: '下载 Word 报告' })).toBeNull()
})
it('shows readiness issues and rejects mismatched report source IDs', async () => {
  vi.stubGlobal('fetch', vi.fn(() => json({ ...state, ready: false, issues: ['请完成来源核对'], report: { ...report, explanation_id: 'other' } })))
  render(<WordReport {...props} />); await screen.findByText('请完成来源核对')
  expect(generate().disabled).toBe(true); expect(screen.getByRole('link', { name: '下载 Word 报告' })).toBeTruthy()
})

it('shows readable artifact details without system metadata', async () => { vi.stubGlobal('fetch', vi.fn(() => json({ ...state, report }))); render(<WordReport {...props} />); await screen.findByRole('link', { name: '下载 Word 报告' }); expect(screen.queryAllByText(/SHA256|配置版本|报告编号|统计结果编号|图表编号|解释编号|word-v1|python-docx/)).toHaveLength(0); expect(screen.getByText(/分析报告.docx/)).toBeTruthy(); expect(screen.getByText(/today/)).toBeTruthy() })

it('hides revision and UUID in actual report filenames and saves a readable filename', async () => {
  const actual = { ...report, id: 'a1b2c3d4-1234-4567-8901-123456789abc', setup_revision: 12, filename: '分析报告-v12-a1b2c3d4.docx' }
  vi.stubGlobal('URL', class extends URL { static createObjectURL = vi.fn(() => 'blob:word'); static revokeObjectURL = vi.fn() })
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { expect(this.download).toBe('analysis-report.docx') })
  const fetcher = vi.fn(async (url: string) => url.endsWith('/download') ? new Response('report bytes') : Response.json({ ...state, report: actual }))
  vi.stubGlobal('fetch', fetcher)
  const { container } = render(<WordReport {...props} />)
  const link = await screen.findByRole('link', { name: '下载 Word 报告' })
  expect(screen.getByText(/文件：分析报告.docx/)).toBeTruthy()
  expect(container.textContent).not.toContain('v12-a1b2c3d4')
  expect(link.getAttribute('href')).toBe(`/file/analysis-runs/run/report/${actual.id}/download`)
  act(() => setLocale('en'))
  expect(screen.getByText(/File: analysis-report.docx/)).toBeTruthy()
  expect(fetcher).toHaveBeenCalledTimes(1)
  try { fireEvent.click(screen.getByRole('link', { name: 'Download Word report' })); await waitFor(() => expect(click).toHaveBeenCalledTimes(1)) } finally { click.mockRestore() }
})

it('protects an unresolved Word submission and permits explicit confirmation after its response is unknown',async()=>{
 const guards=new Set<()=>boolean>()
 const register=(guard:()=>boolean)=>{guards.add(guard);return()=>guards.delete(guard)}
 const confirm=vi.spyOn(window,'confirm').mockReturnValue(false),alert=vi.spyOn(window,'alert').mockImplementation(()=>{})
 let reject!:(e:Error)=>void
 vi.stubGlobal('fetch',vi.fn((_url:string,init?:RequestInit)=>init?.method==='POST'?new Promise<Response>((_resolve,r)=>{reject=r}):Promise.resolve(Response.json(state))))
 render(<AnalysisActivityContext.Provider value={{register,canLeave:()=>[...guards].every(g=>g())}}><WordReport {...props}/></AnalysisActivityContext.Provider>)
 await act(async()=>{});fireEvent.click(generate());await act(async()=>{})
 expect([...guards].every(g=>g())).toBe(false);expect(alert).not.toHaveBeenCalled()
 await act(async()=>{reject(new TypeError('offline'))})
 expect([...guards].every(g=>g())).toBe(false);expect(confirm).toHaveBeenCalled()
 confirm.mockReturnValue(true);expect([...guards].every(g=>g())).toBe(true)
 confirm.mockRestore();alert.mockRestore()
})

const readerBase = '/api/v1/projects/p1/files/f1'
const detail = { ...report, id: 'detailed-doc', size_bytes: 200, sha256: wordSha,
  engine: { id: readerEngine, python_docx: '1' }, ...readerProjection('word_report', 'word-task') }

it('can generate for a revised question while the preceding Word remains downloadable', async () => {
  const updated = { ...state, output_policy: readerPolicy, report: detail,
    report_matches_question: false, report_request_key: 'word-report:revised-question',
    report_question: { source: 'confirmed_requirement', question: '两组平均值相差多少？', comparisons: 'A 组与 B 组' } }
  const server = vi.fn(async (_url: string, _init?: RequestInit) => Response.json(updated))
  vi.stubGlobal('fetch', server)
  render(<WordReport {...props} base={readerBase} />)
  const create = await screen.findByRole('button', { name: '生成详细报告' })
  expect(screen.getByText('两组平均值相差多少？')).toBeTruthy()
  expect(screen.getByText('A 组与 B 组')).toBeTruthy()
  expect(screen.getByRole('link', { name: /下载.*Word/ })).toBeTruthy()
  fireEvent.click(create)
  await waitFor(() => expect(server.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true))
  const post = server.mock.calls.find(([, init]) => init?.method === 'POST')![1]!
  expect(new Headers(post.headers).get('Idempotency-Key')).toBe(updated.report_request_key)
})

it('creates a detailed report beside a short historical Word and uses only its three protected members', async () => {
  const initial = { ...state, output_policy: readerPolicy, historical_report: report }
  const server = vi.fn(async (_url: string, init?: RequestInit) => Response.json(init?.method === 'POST'
    ? { ...initial, report: detail, task: { ...task, project_id: 'p1', status: 'succeeded', result_report_id: detail.id } }
    : initial))
  vi.stubGlobal('fetch', server)
  render(<WordReport {...props} base={readerBase} />)
  const historical = await screen.findByRole('link', { name: '下载历史 Word 报告' })
  expect(historical.getAttribute('href')).toBe(`${readerBase}/analysis-runs/run/report/report/download`)
  expect(server.mock.calls.every(([, init]) => !init?.method)).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: '生成详细报告' }))
  expect(await screen.findByText('Fixed results for this report.')).toBeTruthy()
  const narrative = screen.getByRole('region', { name: '详细报告解读' })
  const inspect = within(narrative).getByRole('button', { name: '查看逐图解读（1 张）' })
  fireEvent.click(inspect)
  const figure = within(screen.getByRole('dialog', { name: '逐图解读' }))
  expect(figure.getByRole('heading', { name: '图 1 Fixed result panel', level: 6 })).toBeTruthy()
  expect(figure.getByText('读图方式').nextElementSibling?.textContent).toBe('Read the axes.')
  expect(figure.getByText('解释').nextElementSibling?.textContent).toBe('Descriptive evidence.')
  fireEvent.click(figure.getByRole('button', { name: '关闭详情' }))
  expect(screen.queryByRole('dialog', { name: '逐图解读' })).toBeNull()
  expect(document.activeElement).toBe(inspect)
  expect(screen.queryByText(/解读由模型生成/)).toBeNull()
  expect(screen.getByRole('link',{name:'下载 Word 报告'}).getAttribute('href')).toBe(detail.members[0].download_url)
  expect(screen.getByRole('link',{name:'下载 XLSX 结果表'}).getAttribute('href')).toBe(detail.members[1].download_url)
  expect(screen.getByRole('link',{name:'下载复现资料（ZIP）'}).getAttribute('href')).toBe(detail.members[2].download_url)
  expect(screen.getByRole('link',{name:'查看任务'}).getAttribute('href')).toContain('task=word-task')
  expect(screen.getByRole('link', { name: '下载历史 Word 报告' }).getAttribute('href')).toBe(historical.getAttribute('href'))
  const posts = server.mock.calls.filter(([,init])=>init?.method==='POST')
  expect(posts).toHaveLength(1)
  expect(new Headers(posts[0][1]?.headers).get('Idempotency-Key')).toBe('word-report-r3:exp:1')
})

it('keeps a replayed old POST artifact historical and does not identify it as detailed from the policy alone', async () => {
  const initial = { ...state, output_policy: readerPolicy }
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => Response.json(init?.method === 'POST'
    ? { ...initial, report, task: { ...task, project_id: 'p1', status: 'succeeded', result_report_id: report.id } }
    : initial)))
  render(<WordReport {...props} base={readerBase} />)
  const create = await screen.findByRole('button', { name: '生成详细报告' }) as HTMLButtonElement
  await waitFor(() => expect(create.disabled).toBe(false))
  fireEvent.click(create)
  expect((await screen.findByRole('link', { name: '下载历史 Word 报告' })).getAttribute('href')).toMatch(/\/report\/report\/download$/)
  expect(screen.queryByRole('region', { name: '详细报告解读' })).toBeNull()
  expect(screen.queryByRole('link', { name: '下载 XLSX 结果表' })).toBeNull()
})

it.each([
  { ...detail, reader_export: undefined },
  { ...detail, figure_id: 'other-figure' },
  { ...detail, members: detail.members.slice(0, 2) },
  { ...detail, members: detail.members.map(m => ({ ...m, download_url: m.download_url.replace('/p1/', '/other/') })) },
])('rejects an unbound or incomplete detailed projection', async invalid => {
  vi.stubGlobal('fetch', vi.fn(() => json({ ...state, output_policy: readerPolicy, report: invalid })))
  render(<WordReport {...props} base={readerBase} />)
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(screen.queryByRole('link')).toBeNull()
})

it('clears detailed text and protected file links when the API session changes', async () => {
  setApiSession('report-session')
  vi.stubGlobal('fetch', vi.fn(() => json({ ...state, output_policy: readerPolicy, report: detail })))
  render(<WordReport {...props} base={readerBase} />)
  try {
    await screen.findByText('Fixed results for this report.')
    act(() => clearApiSession())
    expect(screen.queryByText('Fixed results for this report.')).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
  } finally { clearApiSession() }
})
