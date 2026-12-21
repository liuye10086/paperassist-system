import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import BoxplotFigure from './BoxplotFigure'
import { WorkflowProvider, WorkflowNavigation } from '../analysis/AnalysisWorkflow'
import { captureProjectAccess, watchProjectAccess } from '../../shared/api/projectAccess'
import { setLocale } from '../../shared/i18n'

const figure = { id: 'figure', analysis_run_id: 'run', setup_revision: 1, title: '图 1 测量值箱线图', caption: '完整记录；n=3', x_label: '分组', y_label: '测量值', source_sha256: 'source', sha256: 'image', created_at: '2026-09-29', engine: { id: 'boxplot-v1', provider: 'openai_code_interpreter', model: 'model' }, verification: { status: 'matched', note: '统计核对一致' } }
const empty = { current_revision: 1, is_current: true, figure: null, job: null }
it.each([
  '结构化数值、标签及图注已核对；图片视觉内容仍需人工确认。',
  'Structured values, labels and captions were checked; image pixels still require visual review.',
])('shows the saved verification note once and verbatim: %s', async note => {
  vi.stubGlobal('fetch', api({ ...empty, figure: { ...figure, verification: { status: 'matched', note } } }))
  render(<BoxplotFigure {...props} />)
  await screen.findByAltText(figure.title)
  expect(screen.getByText(note, { exact: true })).toBeTruthy()
})
const props = { base: '/file', runId: 'run', revision: 1, canGenerate: true, disabled: false, onBusyChange: vi.fn() }
const disclosure = { version: 1, provider: 'openai', task_type: 'boxplot', source_digest: 'source', has_saved_result: false, summary: { valid_count: 3, excluded_count: 0, group_count: 1 }, labels: [{ key: 'numeric_name', value: '测量值' }, { key: 'unit', value: '' }] }
const json = (value: unknown) => Promise.resolve({ ok: true, json: async () => value })
function api(state: unknown = empty, configured = true) {
  return vi.fn((url: string, _init?: RequestInit) => url.endsWith('/disclosure') ? json(disclosure) : json((url === '/api/v1/ai/plot-config' || url === '/api/v1/ai/explanation-config') ? { configured, model: 'model', message: '请在 backend/.env 配置 API。' } : state))
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); setLocale('zh-CN') })

it('recovers the current original local candidate when new-generation fields are not selected or configured',async()=>{
 const original={...empty,job:{id:'original-local-job',status:'failed',message:'',message_code:'storage_quota_exceeded',response_id:'saved-response',created_at:'2026-10-26',recovery_mode:'local_candidate',recovery_requires_provider:false}}
 const fetcher=vi.fn((url:string,init?:RequestInit)=>json(init?.method==='POST'?{...empty,figure,job:{...original.job,status:'completed'}}:url==='/api/v1/ai/plot-config'?{configured:false}:original))
 vi.stubGlobal('fetch',fetcher);render(<BoxplotFigure {...props} canGenerate={false}/>);const button=await screen.findByRole('button',{name:'恢复原绘图候选'});await waitFor(()=>expect(button.hasAttribute('disabled')).toBe(false));expect(screen.queryByText('请保存当前字段并执行对应配置的描述统计后，再生成图表。')).toBeNull();fireEvent.click(button);await screen.findByAltText(figure.title);const posts=fetcher.mock.calls.filter(([,init])=>init?.method==='POST');expect(posts).toHaveLength(1);expect(posts[0][0]).toBe('/file/analysis-runs/run/boxplot');expect(JSON.parse(String(posts[0][1]?.body))).toEqual({expected_revision:1,retry:true,expected_predecessor_id:'original-local-job'});expect(fetcher.mock.calls.some(([url])=>url.endsWith('/disclosure'))).toBe(false)
})

it.each(['local_candidate','original_response'])('recovers legacy %s with original job while provider disabled and retains unknown request identity',async mode=>{
 const state={...empty,job:{id:'legacy-job',status:'failed',message:'',message_code:'storage_quota_exceeded',response_id:'original-response',created_at:'2026-10-26',recovery_mode:mode,recovery_requires_provider:mode==='original_response'}}
 let posts=0;const fetcher=vi.fn((url:string,init?:RequestInit)=>{if(init?.method==='POST'){posts++;return posts===1?Promise.reject(new TypeError('lost acknowledgement')):json({...empty,job:{...state.job,status:'running'}})}return json(url==='/api/v1/ai/plot-config'?{configured:false}:state)})
 vi.stubGlobal('fetch',fetcher);render(<BoxplotFigure {...props}/>);const button=await screen.findByRole('button',{name:mode==='local_candidate'?'恢复原绘图候选':'读取原远端响应恢复'});await waitFor(()=>expect(button.hasAttribute('disabled')).toBe(false));fireEvent.click(button);await screen.findByText('上次提交尚未确认。请先重新读取，再确认上次提交；确认不会另建一次生成。');fireEvent.click(screen.getByRole('button',{name:'重新读取图表'}));await waitFor(()=>expect(screen.getByRole('button',{name:'确认上次提交'}).hasAttribute('disabled')).toBe(false));fireEvent.click(screen.getByRole('button',{name:'确认上次提交'}));await waitFor(()=>expect(posts).toBe(2));const submitted=fetcher.mock.calls.filter(([,init])=>init?.method==='POST');expect(submitted[0][1]?.body).toBe(submitted[1][1]?.body);expect(submitted[0][1]?.headers).toEqual(submitted[1][1]?.headers);expect(JSON.parse(String(submitted[0][1]?.body))).toEqual({expected_revision:1,retry:true,expected_predecessor_id:'legacy-job'});expect(fetcher.mock.calls.some(([url])=>url.endsWith('/disclosure'))).toBe(false)
})
it('does not offer a new paid retry when the legacy storage candidate is blocked',async()=>{vi.stubGlobal('fetch',api({...empty,job:{id:'legacy',status:'failed',message:'',response_id:'r',recovery_mode:'blocked',recovery_requires_provider:false}}));render(<BoxplotFigure {...props}/>);await screen.findByText('原候选无法安全恢复，请联系管理员核对。');expect(screen.queryByRole('button',{name:'重试生成（再次调用 API）'})).toBeNull()})
it('uses server workspace capability for a modern storage failure without a paid-generation fallback',async()=>{vi.stubGlobal('fetch',vi.fn((url:string)=>json(url.endsWith('/workspace')?{task:{id:'storage-task',revision:3},allowed_actions:[]}:url==='/api/v1/ai/plot-config'?{configured:true}:{...empty,task:{id:'storage-task',status:'failed',revision:3,reason_code:null,error_code:'storage_quota_exceeded'}})));render(<BoxplotFigure {...props}/>);await screen.findByText('存储配额不足；已有成果仍可查看下载。请查看“本人存储”，联系管理员申请扩容后显式重试原操作。');await act(async()=>{});expect(screen.queryByRole('button',{name:'继续绘图任务'})).toBeNull();expect(screen.queryByRole('button',{name:'重试生成（再次调用 API）'})).toBeNull()})
it('resumes the original modern storage task only when server allows retry, even with provider disabled',async()=>{
 const original={id:'storage-task',status:'failed',revision:3,reason_code:null,error_code:'storage_quota_exceeded'};let resumed=false
 const fetcher=vi.fn((url:string,init?:RequestInit)=>{if(init?.method==='POST'){resumed=true;return json({...original,status:'queued',revision:4,error_code:null})}return json(url.endsWith('/workspace')?{task:original,allowed_actions:['retry']}:url==='/api/v1/ai/plot-config'?{configured:false}:{...empty,task:resumed?{...original,status:'queued',revision:4,error_code:null}:original})})
 vi.stubGlobal('fetch',fetcher);render(<BoxplotFigure {...props} canGenerate={false}/>);const button=await screen.findByRole('button',{name:'继续绘图任务'});await waitFor(()=>expect(button.hasAttribute('disabled')).toBe(false));fireEvent.click(button);await waitFor(()=>expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1));const post=fetcher.mock.calls.find(([,init])=>init?.method==='POST')!;expect(post[0]).toBe('/api/v1/tasks/storage-task/retry');expect(JSON.parse(String(post[1]?.body))).toEqual({expected_revision:3});expect(fetcher.mock.calls.some(([url])=>url.endsWith('/disclosure'))).toBe(false)
})

it.each(['分析解释', 'Word报告'])('surfaces figure read loading and errors in %s with read-only recovery', async step => {
  let rejectRead!: (error: Error) => void
  let initial = true
  const fetch = vi.fn((url: string, _init?: RequestInit) => {
    if (url.endsWith('/disclosure')) return json(disclosure)
    if (url.endsWith('/boxplot') && initial) {
      initial = false
      return new Promise((_resolve, reject) => { rejectRead = reject })
    }
    return json((url === '/api/v1/ai/plot-config' || url === '/api/v1/ai/explanation-config') ? { configured: true } : url.endsWith('/explanation') ? { explanation: null, job: null } : { ...empty, figure })
  })
  vi.stubGlobal('fetch', fetch)
  render(<WorkflowProvider><WorkflowNavigation /><BoxplotFigure {...props} /></WorkflowProvider>)
  fireEvent.click(screen.getByRole('button', { name: step }))
  expect(screen.queryByText('正在读取图表……')).toBeNull()
  expect(await screen.findByText('正在读取图表……')).toBeTruthy()
  await act(async () => { rejectRead(new TypeError('offline')) })
  expect(screen.getByRole('alert').textContent).toContain('重新读取图表')
  expect(screen.queryByText('请先生成并保存箱线图，再生成分析解释。')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '重新读取图表' }))
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  fireEvent.click(screen.getByRole('button', { name: '图表' }))
  expect(await screen.findByAltText(figure.title)).toBeTruthy()
  expect(fetch.mock.calls.every(([, init]) => !init?.method)).toBe(true)
})

it.each([
  [404, 'project_not_found', true], [404, 'file_not_found', false], [410, 'project_not_found', false], [200, '', false], [500, '', false],
])('rechecks project after image failure (%s %s)', async (status, code, loss) => {
  const base = '/api/v1/projects/p1/files/f1'; const unavailable = vi.fn(); const stop = watchProjectAccess('p1', unavailable)
  const fetch = vi.fn((url: string, _init?: RequestInit) => Promise.resolve(url === '/api/v1/projects/p1'
    ? Response.json({ detail: { code } }, { status })
    : Response.json((url === '/api/v1/ai/plot-config' || url === '/api/v1/ai/explanation-config') ? { configured: true } : url.endsWith('/explanation') ? { explanation: null, job: null } : { ...empty, figure })))
  vi.stubGlobal('fetch', fetch); const view = render(<BoxplotFigure {...props} base={base} />)
  fireEvent.error(await screen.findByAltText(figure.title))
  expect(screen.getByRole('alert').textContent).toContain('图片读取失败')
  await waitFor(() => expect(fetch.mock.calls.some(([url]) => url === '/api/v1/projects/p1')).toBe(true))
  await act(async () => {})
  expect(unavailable).toHaveBeenCalledTimes(loss ? 1 : 0)
  if (loss) expect(() => captureProjectAccess(base).check()).toThrow()
  expect(fetch.mock.calls.every(([, init]) => !init?.method)).toBe(true)
  view.unmount(); stop()
})
it('aborts the 15 second image recheck and never infers project loss from timeout', async () => {
  vi.useFakeTimers(); let signal!: AbortSignal
  const unavailable = vi.fn(); const stop = watchProjectAccess('p1', unavailable)
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    if (url.endsWith('/disclosure')) return json(disclosure)
    if (url === '/api/v1/projects/p1') { signal = init?.signal as AbortSignal; return new Promise<Response>(() => {}) }
    return Response.json((url === '/api/v1/ai/plot-config' || url === '/api/v1/ai/explanation-config') ? { configured: true } : url.endsWith('/explanation') ? { explanation: null, job: null } : { ...empty, figure })
  }))
  const view = render(<BoxplotFigure {...props} base="/api/v1/projects/p1/files/f1" />); await act(async () => {})
  fireEvent.error(screen.getByAltText(figure.title)); await act(async () => { vi.advanceTimersByTime(15_000) })
  expect(signal.aborted).toBe(true); expect(unavailable).not.toHaveBeenCalled(); expect(screen.getByRole('alert').textContent).toContain('图片读取失败')
  view.unmount(); stop()
})
it('aborts the image recheck when the figure panel unmounts', async () => {
  let signal!: AbortSignal
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    if (url.endsWith('/disclosure')) return json(disclosure)
    if (url === '/api/v1/projects/p1') { signal = init?.signal as AbortSignal; return new Promise<Response>(() => {}) }
    return Response.json((url === '/api/v1/ai/plot-config' || url === '/api/v1/ai/explanation-config') ? { configured: true } : url.endsWith('/explanation') ? { explanation: null, job: null } : { ...empty, figure })
  }))
  const view = render(<BoxplotFigure {...props} base="/api/v1/projects/p1/files/f1" />)
  fireEvent.error(await screen.findByAltText(figure.title)); view.unmount(); expect(signal.aborted).toBe(true)
})
it('downloads saved PNG bytes with a safe default filename without generation', async () => {
  const create = vi.fn((_blob: Blob) => 'blob:png'); const revoke = vi.fn()
  vi.stubGlobal('URL', class extends URL { static createObjectURL = create; static revokeObjectURL = revoke })
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { expect(this.download).toBe('箱线图.png') })
  const fetch = vi.fn((url: string, _init?: RequestInit) => Promise.resolve(url.endsWith('/image?download=true') ? new Response('png bytes') : Response.json((url === '/api/v1/ai/plot-config' || url === '/api/v1/ai/explanation-config') ? { configured: true } : url.endsWith('/explanation') ? { explanation: null, job: null } : { ...empty, figure })))
  vi.stubGlobal('fetch', fetch); render(<BoxplotFigure {...props} />)
  fireEvent.click(await screen.findByRole('link', { name: '下载箱线图 PNG' }))
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1)); expect(await create.mock.calls[0][0].text()).toBe('png bytes')
  expect(fetch.mock.calls.every(([, init]) => !init?.method)).toBe(true); expect(revoke).toHaveBeenCalledWith('blob:png'); click.mockRestore()
})

it('restores saved image without POST and keeps its provenance', async () => {
  const fetch = api({ ...empty, figure }); vi.stubGlobal('fetch', fetch)
  render(<BoxplotFigure {...props} />)
  expect(await screen.findByAltText(figure.title)).toBeTruthy()
  expect(screen.getByText(figure.caption)).toBeTruthy()
  expect(fetch.mock.calls.every(call => !call[1]?.method)).toBe(true)
})
it('missing configuration disables generation but permits restored image', async () => {
  vi.stubGlobal('fetch', api({ ...empty, figure }, false))
  render(<BoxplotFigure {...props} />)
  await within(screen.getByRole('region', { name: 'OpenAI 箱线图' })).findByText('云端模型尚未配置，请联系管理员配置后重试。')
  expect((screen.getByRole('button', { name: '使用 OpenAI 生成箱线图' }) as HTMLButtonElement).disabled).toBe(true)
  expect(screen.getByAltText(figure.title)).toBeTruthy()
})
it('dirty or stale configuration disables generation and retains old image', async () => {
  vi.stubGlobal('fetch', api({ ...empty, is_current: false, current_revision: 2, figure }))
  render(<BoxplotFigure {...props} canGenerate={false} />)
  await screen.findByAltText(figure.title)
  expect((screen.getByRole('button', { name: '使用 OpenAI 生成箱线图' }) as HTMLButtonElement).disabled).toBe(true)
  expect(screen.getByText(/以下图表对应旧配置/)).toBeTruthy()
})
it.each(['failed'])('explicit %s retry sends retry true and duplicate clicks submit once', async status => {
  const fetch = vi.fn((url: string, init?: RequestInit) => url.endsWith('/disclosure') ? json(disclosure) : init?.method === 'POST' ? new Promise(() => {}) : json((url === '/api/v1/ai/plot-config' || url === '/api/v1/ai/explanation-config') ? { configured: true, model: 'model', message: '' } : { ...empty, job: { id: 'job', status, message: '需要重试', response_id: null, created_at: '' } }))
  vi.stubGlobal('fetch', fetch); render(<BoxplotFigure {...props} />)
  const button = await screen.findByRole('button', { name: '重试生成（再次调用 API）' })
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(button); fireEvent.click(button); await act(async () => {})
  const posts = fetch.mock.calls.filter(call => call[1]?.method === 'POST')
  expect(posts).toHaveLength(1); expect(JSON.parse(posts[0][1]!.body as string)).toEqual({ expected_revision: 1, retry: true, expected_predecessor_id: 'job', external_processing: { version: 1, confirmed: true, source_digest: 'source', labels: Object.fromEntries(disclosure.labels.map(label => [label.key, label.value])) } })
})
it('polls a submitted task to completion without another POST', async () => {
  vi.useFakeTimers()
  let submitted = false
  let polls = 0
  const fetch = vi.fn((url: string, init?: RequestInit) => {
    if (url.endsWith('/disclosure')) return json(disclosure)
    if ((url === '/api/v1/ai/plot-config' || url === '/api/v1/ai/explanation-config')) return json({ configured: true, model: 'model', message: '' })
    if (init?.method === 'POST') { submitted = true; return json({ ...empty, job: { id: 'job', status: 'submitting', message: '正在提交', response_id: null, created_at: '' } }) }
    if (submitted && polls++ === 0) return json({ ...empty, job: { id: 'job', status: 'running', message: '处理中', response_id: 'response', created_at: '' } })
    return json(submitted ? { ...empty, figure } : empty)
  })
  vi.stubGlobal('fetch', fetch); render(<BoxplotFigure {...props} />)
  await act(async () => {})
  fireEvent.click(screen.getByRole('button', { name: '使用 OpenAI 生成箱线图' })); await act(async () => {})
  await act(async () => {})
  await act(async () => { vi.advanceTimersByTime(3000) })
  expect(screen.getByAltText(figure.title)).toBeTruthy()
  expect(fetch.mock.calls.filter(call => call[1]?.method === 'POST')).toHaveLength(1)
})
it('ignores late responses after switching runs', async () => {
  let resolve!: (value: unknown) => void
  vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('/run/boxplot') ? new Promise(done => { resolve = done }) : json((url === '/api/v1/ai/plot-config' || url === '/api/v1/ai/explanation-config') ? { configured: true, model: '', message: '' } : empty)))
  const view = render(<BoxplotFigure {...props} />)
  view.rerender(<BoxplotFigure {...props} runId="new" />)
  await act(async () => { resolve({ ok: true, json: async () => ({ ...empty, figure }) }) })
  expect(screen.queryByAltText(figure.title)).toBeNull()
})
it('image failure provides explicit reload feedback', async () => {
  vi.stubGlobal('fetch', api({ ...empty, figure })); render(<BoxplotFigure {...props} />)
  fireEvent.error(await screen.findByAltText(figure.title))
  expect(screen.getByRole('alert').textContent).toMatch(/图片读取失败/)
  expect(screen.getByRole('button', { name: '重新读取图表' })).toBeTruthy()
})

it('failed GET preserves an existing image and allows rereading without POST', async () => {
  const fetch = api({ ...empty, figure }); vi.stubGlobal('fetch', fetch)
  render(<BoxplotFigure {...props} />); await screen.findByAltText(figure.title)
  const original = fetch.getMockImplementation()!
  let fail = true
  fetch.mockImplementation((url: string, init?: RequestInit) => {
    if (url.endsWith('/disclosure')) return json(disclosure)
    if (url.endsWith('/boxplot') && fail) { fail = false; return Promise.reject(new TypeError('offline')) }
    return original(url, init)
  })
  fireEvent.click(screen.getByRole('button', { name: '重新读取图表' }))
  await screen.findByRole('alert')
  expect(screen.getByAltText(figure.title)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '重新读取图表' }))
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  expect(fetch.mock.calls.every(call => !call[1]?.method)).toBe(true)
})
it('GET timeout stops automatic polling and exposes reread action', async () => {
  vi.useFakeTimers()
  const fetch = vi.fn((url: string) => (url === '/api/v1/ai/plot-config' || url === '/api/v1/ai/explanation-config') ? json({ configured: true, model: 'model', message: '' }) : new Promise(() => {}))
  vi.stubGlobal('fetch', fetch); render(<BoxplotFigure {...props} />)
  await act(async () => {})
  await act(async () => { vi.advanceTimersByTime(30_000) })
  expect(screen.getByRole('alert').textContent).toMatch(/超时/)
  expect((screen.getByRole('button', { name: '重新读取图表' }) as HTMLButtonElement).disabled).toBe(false)
  await act(async () => { vi.advanceTimersByTime(9000) })
  expect(fetch).toHaveBeenCalledTimes(2)
})
it('retries configuration loading independently without generation', async () => {
  let fail = true
  const fetch = vi.fn((url: string) => {
    if (url.endsWith('/disclosure')) return json(disclosure)
    if ((url === '/api/v1/ai/plot-config' || url === '/api/v1/ai/explanation-config') && fail) { fail = false; return Promise.reject(new TypeError('offline')) }
    return json((url === '/api/v1/ai/plot-config' || url === '/api/v1/ai/explanation-config') ? { configured: true, model: 'model', message: '' } : empty)
  })
  vi.stubGlobal('fetch', fetch); render(<BoxplotFigure {...props} />)
  fireEvent.click(await screen.findByRole('button', { name: '重试读取 OpenAI 配置' }))
  await waitFor(() => expect((screen.getByRole('button', { name: '使用 OpenAI 生成箱线图' }) as HTMLButtonElement).disabled).toBe(false))
  expect(screen.queryByRole('alert')).toBeNull()
})

it('server read conflict marks a retained saved image as old without regenerating', async () => {
  let reread = false
  const fetch = vi.fn((url: string, _init?: RequestInit) => url.endsWith('/boxplot') && reread
    ? Promise.resolve({ ok: false, status: 409, json: async () => ({ detail: { code: 'setup_conflict' } }) })
    : json(url.endsWith('config') ? { configured: true } : { ...empty, figure }))
  vi.stubGlobal('fetch', fetch); render(<BoxplotFigure {...props} />)
  await screen.findByAltText(figure.title)
  await waitFor(() => expect((screen.getByRole('button', { name: '使用 OpenAI 生成箱线图' }) as HTMLButtonElement).disabled).toBe(false))
  reread = true; fireEvent.click(screen.getByRole('button', { name: '使用 OpenAI 生成箱线图' }))
  await screen.findByText('分析配置已变化，请读取当前配置并重新执行统计。')
  expect(screen.getByText(/以下图表对应旧配置/)).toBeTruthy()
  expect(screen.getByAltText(figure.title)).toBeTruthy()
  expect(fetch.mock.calls.every(([, init]) => !init?.method)).toBe(true)
  expect(fetch.mock.calls.some(([url]) => url.endsWith('/disclosure'))).toBe(false)
})

it.each([
  ['zh-CN', '使用 OpenAI 生成箱线图', '此箱线图绑定统计配置修订 1。请重新读取图表，回到分析方案核对已发布版本后再次预览。'],
  ['en', 'Generate a boxplot with OpenAI', 'This boxplot is bound to statistical setup revision 1. Reload the figure, check the published plan, then preview the materials again.'],
] as const)('a disclosure source conflict identifies the boxplot revision and blocks external submission in %s', async (locale, label, guidance) => {
  setLocale(locale)
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') throw new Error('Unexpected external submission')
    if (url.endsWith('/disclosure')) return Response.json({ detail: { code: 'task_source_conflict' } }, { status: 409 })
    return Response.json(url.endsWith('/plot-config') ? { configured: true } : empty)
  })
  vi.stubGlobal('fetch', fetch); render(<BoxplotFigure {...props} />)
  const generate = await screen.findByRole('button', { name: label })
  await waitFor(() => expect((generate as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(generate)
  await screen.findByText(guidance)
  expect((generate as HTMLButtonElement).disabled).toBe(true)
  expect(fetch.mock.calls.some(([,init]) => init?.method === 'POST')).toBe(false)
})

it('labels a stale historical boxplot with the saved and current statistical revisions', async () => {
  const fetch = api({ ...empty, current_revision: 2, is_current: false, figure }); vi.stubGlobal('fetch', fetch)
  render(<BoxplotFigure {...props} />)
  await screen.findByAltText(figure.title)
  expect(screen.getByText('此箱线图绑定统计配置修订 1，当前修订为 2。请载入已发布分析计划并完成对应统计，再预览外发材料。')).toBeTruthy()
  expect((screen.getByRole('button', { name: '使用 OpenAI 生成箱线图' }) as HTMLButtonElement).disabled).toBe(true)
  expect(fetch.mock.calls.some(([url]) => url.endsWith('/disclosure'))).toBe(false)
})

it('offers analysis explanation after a saved figure without locking on background work', async () => {
  const onBusyChange = vi.fn()
  const fetch = vi.fn((url: string, _init?: RequestInit) => url.endsWith('/disclosure') ? json(disclosure) : json((url === '/api/v1/ai/plot-config' || url === '/api/v1/ai/explanation-config')
    ? { configured: true, model: 'model', message: '' }
    : url.endsWith('/explanation') ? { current_revision: 1, is_current: true, figure_id: 'figure', explanation: null, job: { id: 'job', status: 'running', message: '解释生成中', response_id: null, created_at: '' } }
    : { ...empty, figure }))
  vi.stubGlobal('fetch', fetch); render(<BoxplotFigure {...props} onBusyChange={onBusyChange} />)
  expect(await screen.findByText('分析解释')).toBeTruthy()
  await screen.findByText('云端任务正在运行，请稍候。')
  await waitFor(() => expect(onBusyChange).toHaveBeenLastCalledWith(false))
  expect((screen.getByRole('button', { name: '使用 OpenAI 生成箱线图' }) as HTMLButtonElement).disabled).toBe(false)
})

it('releases plot controls when a restored explanation task completes without deadlock', async () => {
  vi.useFakeTimers(); let reads = 0; const onBusyChange = vi.fn()
  const fetch = vi.fn((url: string, _init?: RequestInit) => url.endsWith('/disclosure') ? json(disclosure) : json((url === '/api/v1/ai/plot-config' || url === '/api/v1/ai/explanation-config') ? { configured: true }
    : url.endsWith('/explanation') ? { current_revision: 1, is_current: true, figure_id: 'figure', explanation: null,
      job: reads++ === 0 ? { id: 'job', status: 'running', message: '解释生成中', response_id: null, created_at: '' } : null }
    : { ...empty, figure }))
  vi.stubGlobal('fetch', fetch); render(<BoxplotFigure {...props} onBusyChange={onBusyChange} />); await act(async () => {})
  expect((screen.getByRole('button', { name: '重新读取图表' }) as HTMLButtonElement).disabled).toBe(false)
  await act(async () => { vi.advanceTimersByTime(3000) })
  expect((screen.getByRole('button', { name: '使用 OpenAI 生成箱线图' }) as HTMLButtonElement).disabled).toBe(false)
  expect((screen.getByRole('button', { name: '使用 OpenAI 生成解释' }) as HTMLButtonElement).disabled).toBe(false)
  expect(onBusyChange).toHaveBeenLastCalledWith(false)
})
it('prompts for a saved figure before reading or generating explanations', async () => {
  const fetch = api(); vi.stubGlobal('fetch', fetch); render(<BoxplotFigure {...props} />)
  expect(await screen.findByText('请先生成并保存箱线图，再生成分析解释。')).toBeTruthy()
  expect(fetch.mock.calls.some(call => call[0].endsWith('/explanation'))).toBe(false)
})

it('shows readable artifact details without system metadata', async () => { vi.stubGlobal('fetch', api({ ...empty, figure })); render(<BoxplotFigure {...props} />); await screen.findByAltText(figure.title); expect(screen.queryAllByText(/SHA256|配置版本|统计结果编号|boxplot-v1/)).toHaveLength(0); expect(screen.getByText(/统计核对一致/)).toBeTruthy(); expect(screen.getByText(/横轴：分组；纵轴：测量值/)).toBeTruthy() })

it('keeps each later stage understandable when no chart has been saved', async () => {
  const fetch = api(); vi.stubGlobal('fetch', fetch)
  render(<WorkflowProvider><WorkflowNavigation /><BoxplotFigure {...props} /></WorkflowProvider>)
  await act(async () => {})
  fireEvent.click(screen.getByRole('button', { name: '分析解释' }))
  expect(screen.getByRole('heading', { name: '分析解释与论文表述' })).toBeTruthy()
  expect(screen.getByText('请先生成并保存箱线图，再生成分析解释。').closest('[hidden]')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Word报告' }))
  expect(screen.getByRole('heading', { name: '含图表和解释的 Word 报告' })).toBeTruthy()
  expect(screen.getByText('此报告使用已保存的图表和分析解释。').closest('[hidden]')).toBeNull()
  expect(screen.queryByText('请先完成图表和分析解释，再生成 Word 报告。')).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'前往图表'}))
  expect(screen.getByRole('button',{name:'图表'}).getAttribute('aria-current')).toBe('step')
  expect(fetch.mock.calls.some(([url]) => url.endsWith('/explanation') || url.endsWith('/report'))).toBe(false)
})
it('keeps explanation polling mounted while switching between workflow stages', async () => {
  vi.useFakeTimers(); let reads = 0; const onBusyChange = vi.fn()
  const saved = { id: 'exp', analysis_run_id: 'run', figure_id: 'figure', setup_revision: 1, language: 'zh-CN', created_at: 'today', sections: [{ key: 'results', title: '研究结果', text: '中位数为3。', evidence: [] }], limitations: [], verification: { note: '统计证据已核对' } }
  const fetch = vi.fn((url: string) => url.endsWith('/disclosure') ? json(disclosure) : json((url === '/api/v1/ai/plot-config' || url === '/api/v1/ai/explanation-config') ? { configured: true }
    : url.endsWith('/explanation') ? { current_revision: 1, is_current: true, figure_id: 'figure', explanation: reads++ === 0 ? null : saved, job: reads === 1 ? { status: 'running' } : null }
    : url.endsWith('/report') ? { current_revision: 1, is_current: true, ready: true, issues: [], report: null } : { ...empty, figure }))
  vi.stubGlobal('fetch', fetch)
  render(<WorkflowProvider><WorkflowNavigation /><BoxplotFigure {...props} onBusyChange={onBusyChange} /></WorkflowProvider>); await act(async () => {})
  fireEvent.click(screen.getByRole('button', { name: '图表' }))
  expect(onBusyChange).toHaveBeenLastCalledWith(false)
  fireEvent.click(screen.getByRole('button', { name: 'Word报告' }))
  await act(async () => { vi.advanceTimersByTime(3000) })
  expect(onBusyChange).toHaveBeenLastCalledWith(false)
  expect(screen.getByRole('button', { name: '生成 Word 报告' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '分析解释' }))
  expect(screen.getByText('中位数为3。').closest('[hidden]')).toBeNull()
  expect(reads).toBe(2)
})
