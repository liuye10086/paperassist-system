import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react'
import {afterEach, expect, it, vi} from 'vitest'
import CustomerSciResources from './CustomerSciResources'
import {ReadPreviews} from '../../shared/hooks/useReadPreview'
import {setLocale} from '../../shared/i18n'

const path = '/api/v1/projects/p1/sci-resources'
const chapters = [{id:'results', label:'结果'}, {id:'discussion', label:'讨论'}]
const figures = ['主图甲', '主图乙', '主图丙'].map((title, i) => ({
  id:`f${i + 1}`, title, preview_url:`/api/v1/projects/p1/sci-figures/f${i + 1}/members/png/download`, revision:1,
}))
type Placement = {figure_id:string; chapter_id:string; caption:string}
function open(initial: Placement[], conflict = false, projectType: 'sci' | 'thesis' = 'sci') {
  let revision = 5
  let placements = initial
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url !== (projectType === 'thesis' ? '/api/v1/projects/p1/thesis-figure-resources' : path)) throw new Error(`Unexpected request ${url}`)
    if (init?.method === 'PUT') {
      if (conflict && revision === 5) {
        revision = 6
        return Response.json({detail:{code:'sci_settings_revision_conflict'}}, {status:409})
      }
      const input = JSON.parse(String(init.body))
      expect(input.expected_revision).toBe(revision)
      placements = [...input.placements].sort((left, right) => chapters.findIndex(ch => ch.id === left.chapter_id) -
        chapters.findIndex(ch => ch.id === right.chapter_id))
      revision += 1
    }
    return Response.json({revision, template_id:'template1', chapters, figures, placements})
  })
  vi.stubGlobal('fetch', fetcher)
  const next = vi.fn()
  const shared = {projectId:'p1', registerLeaveGuard:() => () => {}, onFigures:vi.fn(), onTemplate:vi.fn()}
  render(projectType === 'thesis' ? <CustomerSciResources {...shared} projectType="thesis" onSaved={next}/>
    : <CustomerSciResources {...shared} onContinue={next}/>)
  return {fetcher, next}
}

afterEach(() => {cleanup(); vi.unstubAllGlobals()})

it('localizes built-in SCI chapters without changing figure names or placement IDs', async () => {
  setLocale('en')
  open([{figure_id:'f1', chapter_id:'results', caption:'原图注'}])
  const card = within((await screen.findByRole('heading', {name:'主图甲'})).closest('li')!)
  const field = card.getByRole('combobox') as HTMLSelectElement
  expect(field.value).toBe('results')
  expect(field.selectedOptions[0].textContent).toBe('Results')
  expect(card.getByDisplayValue('原图注')).toBeTruthy()
})

it('saves an academic figure title separately from the original asset name and caption', async () => {
  const {fetcher} = open([{figure_id:'f1', chapter_id:'results', caption:'每个点为一次测量。'}])
  const field = await screen.findByLabelText('图题 主图甲')
  fireEvent.change(field, {target:{value:'不同季节的体质量'}})
  fireEvent.click(screen.getByRole('button', {name:'保存资源配置'}))
  await waitFor(() => expect(fetcher.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(true))
  const [, init] = fetcher.mock.calls.find(([, options]) => options?.method === 'PUT')!
  expect(JSON.parse(String(init?.body)).placements).toEqual([
    {figure_id:'f1', chapter_id:'results', title:'不同季节的体质量', caption:'每个点为一次测量。'},
  ])
  expect(screen.getByRole('heading', {name:'主图甲'})).toBeTruthy()
})

function pointer(element: HTMLElement, type: string, clientY: number) {
  const event = new MouseEvent(type, {bubbles:true, cancelable:true, button:0, clientY})
  Object.defineProperty(event, 'pointerId', {value:1})
  fireEvent(element, event)
}

it.each(['sci', 'thesis'] as const)('sorts and saves %s figure cards with or without a caption', async projectType => {
  const {fetcher, next} = open([{figure_id:'f1', chapter_id:'results', caption:'第一张图。'}], false, projectType)
  expect(screen.getByText('正在读取资源配置……').classList.contains('visually-hidden')).toBe(true)
  const title = await screen.findByRole('heading', {name:'主图乙', level:3})
  const card = within(title.closest('li')!)
  const tools = within(title.closest('header')!)
  const chapter = card.getByRole('combobox', {name:'入稿章节 主图乙'})
  expect(tools.getByRole('button', {name:'预览 主图乙'})).toBeTruthy()
  const refresh = screen.getByRole('button', {name:'刷新资源'})
  fireEvent.click(refresh)
  expect(screen.getByText('正在读取资源配置……').classList.contains('visually-hidden')).toBe(true)
  await waitFor(() => expect(refresh).toHaveProperty('disabled', false))
  expect(fetcher).toHaveBeenCalledTimes(2)
  expect(screen.queryByText('资源已刷新。')).toBeNull()
  expect(screen.queryAllByText('第 1 版')).toHaveLength(0)
  const third = screen.getByRole('combobox', {name:'入稿章节 主图丙'})
  fireEvent.change(third, {target:{value:'discussion'}})
  fireEvent.change(screen.getByRole('textbox', {name:'图注 主图丙'}), {target:{value:'第三张图。'}})
  fireEvent.change(chapter, {target:{value:'results'}})
  expect(screen.getByRole('button', {name:'保存资源配置'})).toHaveProperty('disabled', false)
  expect(card.getByRole('textbox', {name:'图注 主图乙'})).toHaveProperty('required', false)
  expect(screen.getAllByText('图注（选填）')).toHaveLength(3)
  const grip = tools.getByRole('button', {name:'拖动 主图乙'})
  expect(tools.queryByRole('button', {name:'主图乙 在本章前移'})).toBeNull()
  const list = title.closest('ol')!
  const order = () => within(list).getAllByRole('heading', {level:3}).map(heading => heading.textContent)
  fireEvent.keyDown(grip, {key:'ArrowDown'})
  expect(order()).toEqual(['主图甲','主图乙','主图丙'])
  const firstGrip = screen.getByRole('button', {name:'拖动 主图甲'})
  Array.from(list.children).forEach((row, index) => {
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, index * 100, 800, 92))
  })
  Object.defineProperty(firstGrip, 'setPointerCapture', {value:vi.fn()})
  pointer(firstGrip, 'pointerdown', 20)
  pointer(firstGrip, 'pointermove', 240)
  pointer(firstGrip, 'pointerup', 240)
  expect(order()).toEqual(['主图乙','主图甲','主图丙'])
  fireEvent.click(screen.getByRole('button', {name:projectType === 'thesis' ? '保存资源配置' : '下一步 文献与初稿'}))
  await waitFor(() => expect(next).toHaveBeenCalledTimes(1))
  const write = fetcher.mock.calls.find(([, init]) => init?.method === 'PUT')
  expect(JSON.parse(String(write?.[1]?.body))).toEqual({expected_revision:5, placements:[
    {figure_id:'f2', chapter_id:'results', caption:''}, {figure_id:'f1', chapter_id:'results', caption:'第一张图。'},
    {figure_id:'f3', chapter_id:'discussion', caption:'第三张图。'},
  ]})
})

it('requires explicit repair of an obsolete chapter and retains edits across a revision conflict', async () => {
  const {fetcher} = open([{figure_id:'f1', chapter_id:'removed', caption:'保留的图注。'}], true)
  const chapter = await screen.findByRole('combobox', {name:'入稿章节 主图甲'})
  expect(chapter).toHaveProperty('value','removed')
  expect(within(chapter).getByRole('option', {name:'原章节已失效'})).toBeTruthy()
  expect(screen.getByRole('button', {name:'保存资源配置'})).toHaveProperty('disabled', true)
  fireEvent.change(chapter, {target:{value:'discussion'}})
  fireEvent.click(screen.getByRole('button', {name:'保存资源配置'}))
  fireEvent.click(await screen.findByRole('button', {name:'重新读取并核对'}))
  expect(await screen.findByText('已读取最新资源。请核对当前草稿后再保存。')).toBeTruthy()
  expect(chapter).toHaveProperty('value','discussion')
  expect(screen.getByRole('textbox', {name:'图注 主图甲'})).toHaveProperty('value','保留的图注。')
  fireEvent.click(screen.getByRole('button', {name:'保存资源配置'}))
  expect(screen.getByText('正在保存……').classList.contains('visually-hidden')).toBe(true)
  await waitFor(() => expect(chapter).toHaveProperty('disabled', false))
  expect(screen.queryByText('资源配置已保存。')).toBeNull()
  const writes = fetcher.mock.calls.filter(([, init]) => init?.method === 'PUT')
  expect(writes.map(([, init]) => JSON.parse(String(init?.body)).expected_revision)).toEqual([5,6])
})

it('directs the customer to the missing school template before choosing chapters for figures', async () => {
  const template = vi.fn()
  const fetcher = vi.fn(async () => Response.json({revision:1, template_id:null, chapters:[], figures:[figures[0]], placements:[]}))
  vi.stubGlobal('fetch', fetcher)
  render(<CustomerSciResources projectType="thesis" projectId="p1" registerLeaveGuard={() => () => {}} onFigures={vi.fn()} onTemplate={template} />)
  await screen.findByText('请先采用学校模板。')
  expect(screen.queryByRole('button', {name:'保存资源配置'})).toBeNull()
  fireEvent.click(screen.getByRole('button', {name:'前往学校模板'}))
  expect(template).toHaveBeenCalledOnce()
})

it('does not repeat a previous missing-template instruction while checking the latest selection', async () => {
  const previews = new Map([['/api/v1/projects/p1/thesis-figure-resources',
    {revision:1,template_id:null,chapters:[],figures:[],placements:[]}]])
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({revision:2,template_id:'template1',chapters,figures,placements:[]})))
  render(<ReadPreviews.Provider value={previews}>
    <CustomerSciResources projectType="thesis" projectId="p1" registerLeaveGuard={() => () => {}} onFigures={vi.fn()} onTemplate={vi.fn()} />
  </ReadPreviews.Provider>)
  expect(screen.queryByText('请先采用学校模板。')).toBeNull()
  expect(await screen.findByText('主图甲')).toBeTruthy()
})

it('lets the customer clear the last thesis placement when its figure is unavailable', async () => {
  const state = {revision:5, template_id:'template1', chapters, figures:[],
    placements:[{figure_id:'removed',chapter_id:'old-chapter',caption:'原配置的说明。'}]}
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) => init?.method === 'PUT' ?
    Response.json({...state,revision:6,placements:[]}) : Response.json(state))
  vi.stubGlobal('fetch', fetcher)
  render(<CustomerSciResources projectType="thesis" projectId="p1" registerLeaveGuard={() => () => {}} onFigures={vi.fn()} onTemplate={vi.fn()} />)
  expect((await screen.findByRole('alert')).textContent).toContain('请为失效的图件配置重新指定章节，或设为未选用。')
  const chapter = screen.getByRole('combobox', {name:/入稿章节 原配图/})
  fireEvent.change(chapter, {target:{value:''}})
  fireEvent.click(screen.getByRole('button', {name:'保存资源配置'}))
  await waitFor(() => expect(screen.queryByRole('button', {name:'保存资源配置'})).toBeNull())
  const write = fetcher.mock.calls.find(([, init]) => init?.method === 'PUT')
  expect(JSON.parse(String(write?.[1]?.body))).toEqual({expected_revision:5, placements:[]})
})
