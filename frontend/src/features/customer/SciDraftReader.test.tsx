import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { SciDraftReader } from './SciDraftReader'
import ThesisChapterContinuation from './ThesisChapterContinuation'
import {bundleFixture} from '../manuscripts/writingLiveFixtures'
import {setLocale} from '../../shared/i18n'

const props = { projectId: 'project1', manuscriptId: 'paper1', requestId: 'first', revision: 2, onRevise: vi.fn() }
const url = '/api/v1/projects/project1/manuscripts/paper1/writing-requests/first/draft-reader'
const citation = { number: 2, title: 'Frozen source title', project_reference_id: 'ref2',
  excerpts: [{ id: 'evidence2', quote: 'Exact words of the source.', reading_scope: 'abstract' }] }
const detail = { project_id: props.projectId, manuscript_id: props.manuscriptId, request_id: props.requestId,
  revision: 2, status: 'succeeded', previous_request_id: null, changes: [], error_code: null, can_revise: true,
  draft: { title: 'Draft title', output_language: 'en', sections: [
    { id: 'title', heading: 'Title', level: 1, groups: [], paragraphs: [{ id: 'title-p', parts: [{ text: 'Draft title', citations: [] }] }] },
    { id: 'discussion', heading: 'Discussion', level: 1, groups: [], paragraphs: [{ id: 'p', parts: [{ text: 'Manuscript prose.', citations: [citation] }] }] },
  ], keywords: [], acknowledgements: '', references: [{ number: 2, project_reference_id: 'ref2', text: 'Full bibliographic entry.' }] } }

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllMocks() })

it('places linked citation numbers before Chinese punctuation and preserves the excerpt in the reader', async () => {
  const parts = [
    {text:'建议保留记录。', citations:[citation], citation_layout:{before:'建议保留记录',after:'。 '}},
    {text:'Kim提出另一种方法。', citations:[]},
  ]
  const draft={...detail.draft,sections:[{...detail.draft.sections[1],paragraphs:[{id:'p',parts}]}]}
  vi.stubGlobal('fetch', vi.fn(async()=>Response.json({...detail,draft})))
  render(<SciDraftReader {...props}/>)
  const link=await screen.findByRole('button',{name:'[2]'})
  expect(link.closest('p')?.textContent).toBe('建议保留记录[2]。 Kim提出另一种方法。')
  fireEvent.click(link)
  expect(screen.getByText(citation.excerpts[0].quote)).toBeTruthy()
})

it('lists upcoming chapter titles with English punctuation without rewriting their content', async () => {
  setLocale('en')
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({...detail,status:'running',draft:null,
    chapter_progress:{completed:2,total:4,next:['用户章名','Discussion']}})))
  render(<SciDraftReader {...props} thesis/>)
  expect((await screen.findByText(/Discussion/)).textContent).toContain('用户章名, Discussion')
})

it('displays saved stages while a thesis is being written', async () => {
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({...detail,status:'running',draft:null,
    chapter_progress:{completed:2,total:4,next:['结果']}})))
  render(<SciDraftReader {...props} thesis/>)
  expect(await screen.findByText(/已保存 2\/4 步/)).toBeTruthy()
  expect(screen.getByText(/结果/)).toBeTruthy()
})

it('quotes only the remaining steps for the same failed request before a customer can continue',async()=>{
  const bundle={...bundleFixture(),reserved_micro_usd:42400,school_chapter_posts:6,
    school_chapter_resume:{request_id:'failed',completed_steps:4,total_steps:6,prefix_sha256:'1'.repeat(64)}}
  const fetcher=vi.fn(async()=>Response.json(bundle))
  vi.stubGlobal('fetch',fetcher)
  const input={projectId:bundle.project_id,manuscriptId:bundle.manuscript_id,requestId:'failed',revision:1,
    bundleId:bundle.id,onContinued:vi.fn()}
  const view=render(<ThesisChapterContinuation {...input}/>)
  expect(await screen.findByRole('button',{name:'继续写作'})).toBeTruthy()
  expect(screen.getByText(/已保存 4 步/)).toBeTruthy()
  expect(screen.getByText(/OpenAI.*新生成的内容使用本项目额度/)).toBeTruthy()
  expect(fetcher.mock.calls).toHaveLength(1)
  view.rerender(<ThesisChapterContinuation {...input} requestId="another-draft"/>)
  expect(screen.queryByRole('button',{name:'继续写作'})).toBeNull()
})

it('shows thesis body counts and separately measured Chinese and English abstracts', async () => {
  const sections = [
    {id:'zh',heading:'中文摘要',count:310,unit:'characters',purpose:'abstract'},
    {id:'en',heading:'Abstract',count:221,unit:'words',purpose:'abstract'},
    {id:'r',heading:'研究结果',count:1020,unit:'characters',purpose:'results',target:1100}]
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({...detail,draft:{...detail.draft,
    thesis_length:{body:1020,unit:'characters',body_target:1100,sections,
      requirement:{scope:'body',unit:'characters',minimum:900,maximum:1300,source_kind:'customer'}}}})))
  render(<SciDraftReader {...props} thesis/>)
  fireEvent.click(await screen.findByText(/正文 1020 个汉字/))
  expect(screen.getByText(/900–1300.*客户自定/)).toBeTruthy()
  expect(screen.getByText('中文摘要').closest('tr')?.textContent).toContain('310 个汉字')
  expect(screen.getByText('Abstract').closest('tr')?.textContent).toContain('221 词')
  expect(screen.getByText('研究结果').closest('tr')?.textContent).toContain('1100 个汉字')
})

it('shows the frozen body target beside the independent abstract and chapter counts', async () => {
  const length_summary = {target:{scope:'body', unit:'words', min:1800, max:2100}, body:1780, abstract:201,
    unit:'words', status:'below', sections:[{id:'discussion', heading:'Discussion', count:640}]}
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({...detail, draft:{...detail.draft, length_summary}})))
  render(<SciDraftReader {...props}/>)
  const toggle = await screen.findByText(/正文 1780，摘要 201（英文词数）.*低于下限/)
  fireEvent.click(toggle)
  const counts = within(toggle.closest('details')!)
  expect(counts.getByText(/1800–2100/)).toBeTruthy()
  expect(counts.getByText('Discussion · 640')).toBeTruthy()
})

it('renders school headings and bibliography in template order and offers draft revision', async () => {
  const thesis = {...detail.draft, sections: [
    {id:'cn-ref', purpose:'references', heading:'学校参考书目', level:1, output_language:'zh-CN', paragraphs:[], groups:[]},
    {id:'english-abstract', purpose:'abstract', heading:'Abstract', level:1, output_language:'en', paragraphs:[], groups:[]},
  ]}
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({...detail, draft:thesis})))
  render(<SciDraftReader {...props} thesis/>)
  expect(await screen.findByRole('heading', {name:'Draft title'})).toBeTruthy()
  expect(screen.getAllByRole('heading').map(h => h.textContent)).toEqual(['Draft title','学校参考书目','Abstract'])
  expect(screen.getByText(/Full bibliographic entry/).closest('section')?.getAttribute('lang')).toBe('zh-CN')
  expect(screen.getByRole('link', {name:'下载初稿 Word'}).getAttribute('href')).toBe(url + '/word?revision=2')
  fireEvent.click(screen.getByRole('button', {name:'修改初稿'}))
  expect(props.onRevise).toHaveBeenCalledOnce()
})

it('opens a numbered frozen excerpt beside the prose and downloads the exact draft', async () => {
  const fetcher = vi.fn(async () => Response.json(detail))
  vi.stubGlobal('fetch', fetcher)
  render(<SciDraftReader {...props}/>)
  expect(await screen.findByRole('heading', { name: 'Draft title' })).toBeTruthy()
  const marker = screen.getByRole('button', { name: '[2]' })
  expect(screen.queryByText(citation.excerpts[0].quote)).toBeNull()
  fireEvent.click(marker)
  expect(screen.getByText(citation.excerpts[0].quote)).toBeTruthy()
  expect(screen.getByText(citation.title)).toBeTruthy()
  fireEvent.click(marker)
  expect(screen.queryByText(citation.excerpts[0].quote)).toBeNull()
  expect(screen.getByRole('link', { name: '下载 Word' }).getAttribute('href')).toBe(url + '/word?revision=2')
  fireEvent.click(screen.getByRole('button', { name: '修改初稿' }))
  expect(props.onRevise).toHaveBeenCalledOnce()
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it('shows the exact evidence and fee upfront and checks the same sentence in one action', async () => {
  const sent: {url: string; body: Record<string, unknown>}[] = []
  const preview = {preview_digest:'a'.repeat(64), material:{sentence:'Manuscript prose.', excerpts:[{id:'e1',quote:citation.excerpts[0].quote}]}}
  vi.stubGlobal('fetch', vi.fn(async (input, init?:RequestInit) => {
    const path = String(input)
    if (!path.includes('/evidence-reviews')) return Response.json(detail)
    if (init?.method === 'POST') {
      sent.push({url:path, body:JSON.parse(String(init.body))})
      return Response.json(path.includes('/preview?') ? preview : {id:'check-1'}, {status:path.includes('/preview?') ? 200 : 202})
    }
    return Response.json({items:[],is_current:true,sentences:['Manuscript prose.'],call_estimate_micro_usd:93200})
  }))
  render(<SciDraftReader {...props}/>)
  fireEvent.click(await screen.findByRole('button', {name:'[2]'}))
  fireEvent.click(screen.getByRole('button', {name:'AI 证据核对'}))
  const send = await screen.findByRole('button', {name:'核对证据'})
  expect(sent).toEqual([])
  const form = within(send.closest('fieldset')!)
  expect(form.getByText(/OpenAI.*新生成的内容使用本项目额度/)).toBeTruthy()
  expect(form.getByText('Manuscript prose.')).toBeTruthy()
  expect(form.getByText(citation.excerpts[0].quote)).toBeTruthy()
  fireEvent.click(send)
  fireEvent.click(send)
  await screen.findByText('已提交证据核对。')
  expect(sent.map(x => x.url)).toEqual([url + '/evidence-reviews/preview?revision=2',url + '/evidence-reviews?revision=2'])
  expect(sent[1].body).toMatchObject({confirmed:true, preview_digest:preview.preview_digest,
    selection:{sentence:'Manuscript prose.', evidence_ids:['evidence2'], reference_id:'ref2'}})
})

it('keeps evidence history readable while new checks are disabled, then refreshes before offering the action', async () => {
  let enabled=false
  const posts:string[]=[]
  vi.stubGlobal('fetch',vi.fn(async (input,init?:RequestInit)=>{
    const path=String(input)
    if(init?.method==='POST')posts.push(path)
    return Response.json(!path.includes('/evidence-reviews')?detail:{
      items:[{id:'prior',status:'waiting_confirmation',material:{sentence:'Prior checked sentence.'},result:null,model_calls:[],error_code:null}],
      is_current:true,can_submit:enabled,sentences:['Manuscript prose.'],call_estimate_micro_usd:100000,
    })
  }))
  render(<SciDraftReader {...props}/>)
  fireEvent.click(await screen.findByRole('button',{name:'[2]'}))
  fireEvent.click(screen.getByRole('button',{name:'AI 证据核对'}))
  await screen.findByText('Prior checked sentence.')
  expect(screen.getByText('暂时无法发起新的证据核对。')).toBeTruthy()
  expect(screen.queryByRole('button',{name:'核对证据'})).toBeNull()
  expect(screen.queryByText(/US\$/)).toBeNull()
  enabled=true
  fireEvent.click(screen.getByRole('button',{name:'刷新核对状态'}))
  await screen.findByRole('button',{name:'核对证据'})
  expect(posts).toEqual([])
})

it('never submits an evidence check when the server returns a different sentence', async () => {
  const posts:string[] = []
  vi.stubGlobal('fetch', vi.fn(async (input, init?:RequestInit) => {
    const path = String(input)
    if (!path.includes('/evidence-reviews')) return Response.json(detail)
    if (init?.method === 'POST') {
      posts.push(path)
      return Response.json({preview_digest:'b'.repeat(64),material:{sentence:'Changed', excerpts:[{id:'e1',quote:citation.excerpts[0].quote}]}})
    }
    return Response.json({items:[],is_current:true,sentences:['Manuscript prose.']})
  }))
  render(<SciDraftReader {...props}/>)
  fireEvent.click(await screen.findByRole('button',{name:'[2]'}))
  fireEvent.click(screen.getByRole('button',{name:'AI 证据核对'}))
  fireEvent.click(await screen.findByRole('button',{name:'核对证据'}))
  expect((await screen.findByRole('alert')).textContent).toContain('证据已变化')
  expect(posts).toEqual([url + '/evidence-reviews/preview?revision=2'])
})

it('reloads read failures and shows before and after even if paragraph ids changed', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({}, {status: 503}))
    .mockResolvedValueOnce(Response.json({ ...detail, previous_request_id: 'original', changes: [
      { section_id: 'discussion', heading: 'Discussion', before: ['Original wording.'], after: ['Manuscript prose.[2]'], paragraph_ids: ['p'] },
    ] })))
  render(<SciDraftReader {...props} thesis/>)
  fireEvent.click(within(await screen.findByRole('alert')).getByRole('button', {name:'重试'}))
  const changes = await screen.findByText('查看修改处')
  fireEvent.click(changes)
  expect(screen.getByText('Original wording.')).toBeTruthy()
  expect(screen.getByText('Manuscript prose.[2]')).toBeTruthy()
})

it('polls the pinned queued request and stops after its body arrives', async () => {
  vi.useFakeTimers()
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({...detail, status:'queued', draft:null}))
    .mockResolvedValueOnce(Response.json(detail))
  vi.stubGlobal('fetch', fetcher)
  render(<SciDraftReader {...props}/>)
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(screen.getByRole('status').textContent).toContain('已排队')
  expect(screen.queryByRole('link', {name:'下载 Word'})).toBeNull()
  await act(() => vi.advanceTimersByTimeAsync(3000))
  expect(screen.getByRole('heading', {name:'Draft title'})).toBeTruthy()
  await act(() => vi.advanceTimersByTimeAsync(30000))
  expect(fetcher.mock.calls.map(call => call[0])).toEqual([url + '?revision=2', url + '?revision=2'])
})

it('keeps thesis task tracking internal while showing queue status', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({...detail, status:'queued', draft:null})))
  render(<SciDraftReader {...props} thesis/>)
  expect(await screen.findByText('初稿已排队，完成后将自动显示。')).toBeTruthy()
  expect(document.body.textContent).not.toContain(detail.request_id)
  expect(document.body.textContent).not.toContain('写作任务编号')
  expect(screen.getByRole('status').textContent).toContain('初稿已排队')
})

it('shows the download progress and hands off a distinctly named historical revision', async () => {
  let finishDownload!: (response: Response) => void
  const downloading = new Promise<Response>(resolve => {finishDownload = resolve})
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({...detail, previous_request_id:'earlier', can_revise:false}))
    .mockReturnValueOnce(downloading)
  vi.stubGlobal('fetch', fetcher)
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = vi.fn(() => 'blob:fixed-draft')
    static revokeObjectURL = vi.fn()
  })
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    expect(this.download).toBe('Draft title - 修订稿.docx')
    expect(this.download).not.toContain(props.requestId)
  })
  render(<SciDraftReader {...props}/>)
  const word = await screen.findByRole('link', {name:'下载 Word'})
  const toolbar = word.closest('.sci-draft-actions')
  fireEvent.click(word)
  expect(word.getAttribute('aria-busy')).toBe('true')
  expect(toolbar?.textContent).toContain('正在下载')
  expect(fetcher.mock.calls[1][0]).toBe(url + '/word?revision=2')
  await act(async () => {finishDownload(new Response('fixed bytes'))})
  expect(download).toHaveBeenCalledOnce()
  expect(word.getAttribute('aria-busy')).toBe('false')
  expect(toolbar?.textContent).toContain('已交给浏览器，请查看下载记录。')
  expect(screen.queryByRole('button', {name:'修改初稿'})).toBeNull()
})

it('dismisses a Word download error without removing the retry link', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(detail))
    .mockResolvedValueOnce(Response.json({}, {status: 503}))
    .mockReturnValueOnce(new Promise(() => {})))
  render(<SciDraftReader {...props}/>)
  await act(() => vi.advanceTimersByTimeAsync(0))
  const word = screen.getByRole('link', {name:'下载 Word'})
  fireEvent.click(word)
  await act(() => vi.advanceTimersByTimeAsync(0))

  const error = screen.getByRole('alert')
  expect(error.textContent).toBe('下载失败，请重试。')
  expect(error.getAttribute('popover')).toBe('manual')
  await act(() => vi.advanceTimersByTimeAsync(5000))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(word.isConnected).toBe(true)
  fireEvent.click(word)
  expect(screen.getByRole('status').textContent).toContain('正在下载')
  expect(screen.queryByRole('alert')).toBeNull()
})
