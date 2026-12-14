import {act, cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react'
import {afterEach, expect, it, vi} from 'vitest'
import CustomerSciTemplate from '../customer/CustomerSciTemplate'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('finds a journal from the customer template page, distinguishes matching names, saves a year and reopens its source', async () => {
  const journal = {id:'a'.repeat(32), name:'Same Title', publisher:'First Press', issns:['1932-6203'], source_url:'https://doaj.org/api/journals/a',
    guide_url:'https://example.org/guide', homepage:'', languages:['EN'], topics:[], disciplines:[]}
  const record = {id:'record1', project_id:'p1', name:journal.name, open_catalog:{journal, retrieved_on:'2026-12-01',
    statistic:{year:2024, count:0, issn:'1932-6203', source_url:'https://api.crossref.org/journals/1932-6203/works', method:'Crossref DOI records'}}}
  let saved = false
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if(url.endsWith('/sci-template')) return Response.json({})
    if(url.includes('/catalog/search?')) return Response.json({items:[journal,{...journal,id:'b'.repeat(32),publisher:'Second Press',issns:['0028-0836']}]})
    if(url.endsWith('/catalog/profiles') && init?.method==='POST') {
      expect(JSON.parse(String(init.body))).toEqual({doaj_id:journal.id,year:2024})
      saved = true
      return Response.json(record)
    }
    return Response.json({items:saved?[record]:[]})
  })
  vi.stubGlobal('fetch', fetch)
  function openTemplate() {
    render(<CustomerSciTemplate projectId="p1" language="zh-CN" headingRef={null} registerLeaveGuard={() => () => {}} onDetails={() => {}} onContinue={() => {}} />)
    fireEvent.click(screen.getByRole('button',{name:'检索开放期刊'}))
  }
  openTemplate()
  fireEvent.change(screen.getByLabelText('期刊名称或 ISSN'),{target:{value:'Same Title'}})
  fireEvent.change(screen.getByLabelText('统计年份'),{target:{value:'2024'}})
  fireEvent.click(screen.getByRole('button',{name:'搜索 DOAJ'}))
  const publisher = await screen.findByText(/First Press/)
  expect(screen.getByText(/Second Press/)).toBeTruthy()
  fireEvent.click(within(publisher.closest('li')!).getByRole('button',{name:'保存并查询年度统计'}))
  expect(await screen.findByText('2024 年 · 0 条')).toBeTruthy()
  expect(screen.getByRole('link',{name:'Crossref 统计来源'}).getAttribute('href')).toContain('/works')
  cleanup()
  openTemplate()
  fireEvent.click(await screen.findByRole('button',{name:/Same Title.*2024/}))
  expect(await screen.findByText('2024 年 · 0 条')).toBeTruthy()
  expect(screen.getByRole('link',{name:'投稿指南'}).getAttribute('href')).toEqual(journal.guide_url)
  expect(fetch.mock.calls.filter(([url])=>url.includes('/catalog/search'))).toHaveLength(1)
})

it('prefills only the saved journal name, reuses the same DOAJ identity and year, and keeps a zero count', async () => {
  const a = {id:'a'.repeat(32), name:'Shared Title', publisher:'North Press', issns:['1932-6203'], source_url:'https://doaj.org/api/journals/a',
    guide_url:'', homepage:'', languages:['EN'], topics:[], disciplines:[]}
  const b = {...a, id:'b'.repeat(32), publisher:'South Press'}
  const saved = {id:'prior', project_id:'p1', name:a.name, open_catalog:{journal:a, retrieved_on:'2026-09-01',
    statistic:{year:2024, count:0, issn:'1932-6203', source_url:'https://api.crossref.org/journals/1932-6203/works', method:'Crossref'}}}
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/sci-template')) return Response.json({target_journal:{choice:'other',name:a.name}})
    if (url.includes('/catalog/search?')) return Response.json({items:[a,b]})
    if (init?.method === 'POST') return Response.json({...saved,id:'updated'})
    return Response.json({items:[saved]})
  })
  vi.stubGlobal('fetch', fetch)
  render(<CustomerSciTemplate projectId="p1" language="zh-CN" headingRef={null} registerLeaveGuard={()=>()=>{}} onDetails={()=>{}} onContinue={()=>{}}/>)
  fireEvent.click(screen.getByRole('button',{name:'检索开放期刊'}))
  await waitFor(() => expect(screen.getByLabelText('期刊名称或 ISSN')).toHaveProperty('value', a.name))
  expect(fetch.mock.calls.some(([url])=>url.includes('/catalog/search'))).toBe(false)
  const year = screen.getByLabelText('统计年份')
  fireEvent.change(year,{target:{value:'2024'}})
  fireEvent.click(screen.getByRole('button',{name:'搜索 DOAJ'}))
  await screen.findByText(/North Press/)
  const results = screen.getAllByRole('listitem').filter(row => row.textContent?.includes(a.name))
  expect(results).toHaveLength(2)
  expect(within(results[1]).getByRole('button',{name:'保存并查询年度统计'})).toBeTruthy()
  fireEvent.click(within(results[0]).getByRole('button',{name:'查看已保存的期刊资料'}))
  expect(screen.getByText('2024 年 · 0 条')).toBeTruthy()
  expect(fetch.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(0)
  fireEvent.change(year,{target:{value:'2023'}})
  expect(screen.queryByText('2024 年 · 0 条')).toBeNull()
  expect(screen.queryByRole('button',{name:'查看已保存的期刊资料'})).toBeNull()
  expect(screen.getAllByRole('button',{name:'保存并查询年度统计'})).toHaveLength(2)
})

it('never replaces a typed ISSN when the saved journal arrives late', async () => {
  let done!: (value:Response) => void
  vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/sci-template')
    ? new Promise<Response>(resolve => {done = resolve}) : Promise.resolve(Response.json({items:[]}))))
  render(<CustomerSciTemplate projectId="p1" language="zh-CN" headingRef={null} registerLeaveGuard={()=>()=>{}} onDetails={()=>{}} onContinue={()=>{}}/>)
  fireEvent.click(screen.getByRole('button',{name:'检索开放期刊'}))
  fireEvent.change(screen.getByLabelText('期刊名称或 ISSN'),{target:{value:'1932-6203'}})
  await act(async () => {done(Response.json({target_journal:{choice:'science',name:null}}))})
  expect(screen.getByLabelText('期刊名称或 ISSN')).toHaveProperty('value','1932-6203')
})
