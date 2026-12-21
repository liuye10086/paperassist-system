import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { createRef, useState } from 'react'
import { setLocale } from '../../shared/i18n'
import CustomerDeliveries from './CustomerDeliveries'

const base = '/api/v1/projects/history/customer-workspace/deliveries'
const summary = { id: 'original-snapshot', delivery_id: 'writing-delivery', title: '固定历史成果',
  kind: 'sci_draft', revision: 2, published_at: '2026-11-17T00:00:00Z', member_count: 1 }
const guard = () => () => {}

afterEach(() => {
  cleanup()
  setLocale('zh-CN')
  vi.unstubAllGlobals()
})

it('filters the published snapshots to the exact legacy delivery', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items: [
    summary, { ...summary, id: 'other-snapshot', delivery_id: 'other-delivery', title: '另一个项目交付' },
  ] })))
  const select = vi.fn()
  render(<CustomerDeliveries projectId="history" initialDeliveryId="writing-delivery"
    onSelectSnapshot={select} headingRef={createRef()} registerLeaveGuard={guard} />)
  expect(await screen.findByText('固定历史成果')).toBeTruthy()
  expect(screen.queryByText('另一个项目交付')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '查看交付 固定历史成果' }))
  expect(select).toHaveBeenCalledWith('original-snapshot')
})

it.each([true, false])('matches the delivery and exact fixed snapshot before showing material, exact = %s', async exact => {
  const fetch = vi.fn(async () => Response.json({ ...summary, delivery_id: exact ? 'writing-delivery' : 'other-delivery',
    members: [], package_url: null, feedback: [] }))
  const select = vi.fn()
  vi.stubGlobal('fetch', fetch)
  render(<CustomerDeliveries projectId="history" initialDeliveryId="writing-delivery" initialSnapshotId="original-snapshot"
    onSelectSnapshot={select} headingRef={createRef()} registerLeaveGuard={guard} />)
  if (exact) expect(await screen.findByRole('heading', { name: '固定历史成果' })).toBeTruthy()
  else {
    expect(await screen.findByText('该交付版本与链接不匹配。')).toBeTruthy()
    expect(screen.queryByText('固定历史成果')).toBeNull()
  }
  expect(fetch.mock.calls).toHaveLength(1)
  expect(fetch).toHaveBeenCalledWith(base + '/original-snapshot', expect.anything())
  fireEvent.click(screen.getByRole('button', { name: '返回交付列表' }))
  expect(select).toHaveBeenCalledWith(null)
})

// Published snapshots, newest first, as the list endpoint returns them. Revision 2 of the report was
// confirmed but never published, so the customer sees versions 1 and 3 only.
const report = { delivery_id: 'report-delivery', title: '血清指标比较报告', kind: 'analysis' }
const reportV3 = { ...report, id: 'report-v3', revision: 3, published_at: '2026-11-18T08:30:00Z', member_count: 3 }
const figures = { id: 'figures-v1', delivery_id: 'figure-delivery', title: '补充图件', kind: 'analysis', revision: 1,
  published_at: '2026-11-15T02:00:00Z', member_count: 2 }
// Published under the earlier requirement version, before the customer updated the requirements.
const reportV1 = { ...report, title: '血清指标描述报告', id: 'report-v1', revision: 1, published_at: '2026-11-12T01:10:00Z', member_count: 1 }
const member = (snapshot: string, id: string, name: string) => ({ id, name, format: 'docx', size_bytes: 10,
  download_url: `${base}/${snapshot}/members/${id}/download` })
const details: Record<string, unknown> = {
  'report-v3': { ...reportV3, package_url: `${base}/report-v3/download`, feedback: [],
    members: [member('report-v3', 'm1', 'a.docx'), member('report-v3', 'm2', 'b.png'), member('report-v3', 'm3', 'c.xlsx')] },
  'figures-v1': { ...figures, package_url: null, feedback: [],
    members: [member('figures-v1', 'f1', 'f1.png'), member('figures-v1', 'f2', 'f2.png')] },
  'report-v1': { ...reportV1, package_url: null, feedback: [], members: [member('report-v1', 'old', '旧版报告.docx')] },
}
const versions = (group: HTMLElement) => Array.from(group.querySelectorAll('.version-label'), label => label.textContent)
const minute = (time: string, locale = 'zh-CN') => new Date(time).toLocaleString(locale,
  { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })

const shortcuts={
  [reportV3.id]: {delivery_id:reportV3.delivery_id,kind:'package'},
  [reportV1.id]: {delivery_id:reportV1.delivery_id,kind:'member',member_id:'old'},
}
function serveGrouped() {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url === base
    ? Response.json({ items: [reportV3, figures, reportV1], downloads:shortcuts })
    : Response.json(details[url.slice(base.length + 1)])))
}

it('refreshes the download target when a package becomes ready for an already published snapshot', async () => {
  let ready=false
  const detail=details['figures-v1'] as Record<string,unknown>
  const fetch=vi.fn(async (url:string)=>Response.json(url===base?{items:[figures],downloads:ready?{[figures.id]:{delivery_id:figures.delivery_id,kind:'package'}}:{}}:
    {...detail,package_url:ready?base+'/figures-v1/download':null}))
  vi.stubGlobal('fetch',fetch)
  render(<CustomerDeliveries projectId="history" onSelectSnapshot={vi.fn()} headingRef={createRef()} registerLeaveGuard={guard}/>)
  const refresh=await screen.findByRole('button',{name:'刷新交付'})
  const title = await screen.findByRole('heading',{name:'补充图件'})
  ready=true
  fireEvent.click(refresh)
  expect(screen.getByRole('heading',{name:'补充图件'})).toBe(title)
  expect(title.closest('section')?.hasAttribute('inert')).toBe(true)
  expect((await screen.findByRole('link',{name:'下载交付 补充图件'})).getAttribute('href')).toBe(base+'/figures-v1/download')
  expect(title.closest('section')?.hasAttribute('inert')).toBe(false)
  expect(fetch.mock.calls.map(([url])=>url)).toEqual([base,base])
})

it('refreshes a published package in place without losing a feedback draft or changing the snapshot',async()=>{
  const path=base+'/figures-v1'
  const detail=details['figures-v1'] as Record<string,unknown>
  const fetch=vi.fn(async (_url:string)=>Response.json({...detail,package_url:path+'/download'}))
    .mockResolvedValueOnce(Response.json(detail))
  vi.stubGlobal('fetch',fetch)
  render(<CustomerDeliveries projectId="history" initialSnapshotId={figures.id} initialDeliveryId={figures.delivery_id}
    onSelectSnapshot={vi.fn()} headingRef={createRef()} registerLeaveGuard={guard}/>)
  const input=await screen.findByRole('textbox',{name:'反馈内容'})
  expect(screen.getByRole('heading', {name:'本次交付反馈'})).toBeTruthy()
  expect(screen.queryByRole('heading', {name:'项目留言'})).toBeNull()
  fireEvent.change(input,{target:{value:'未提交的客户反馈'}})
  expect(screen.queryByRole('link',{name:'下载交付包'})).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'刷新交付'}))
  expect((await screen.findByRole('link',{name:'下载交付包'})).getAttribute('href')).toBe(path+'/download')
  expect(screen.getByRole('textbox',{name:'反馈内容'})).toBe(input)
  expect(input).toHaveProperty('value','未提交的客户反馈')
  expect(fetch.mock.calls.map(([url])=>url)).toEqual([path,path])
  fireEvent.change(input,{target:{value:''}})
})

it('does not offer a list download when a response belongs to another delivery',async()=>{
  const wrong={...reportV3,delivery_id:'unrelated',members:[],package_url:base+'/report-v3/download'}
  vi.stubGlobal('fetch',vi.fn(async (url:string)=>Response.json(url===base?{items:[reportV3,reportV1], downloads:{
    ...shortcuts,[reportV3.id]:{kind:'package',delivery_id:wrong.delivery_id}
  }}:
    url.endsWith('/report-v3')?wrong:details['report-v1'])))
  render(<CustomerDeliveries projectId="history" onSelectSnapshot={vi.fn()} headingRef={createRef()} registerLeaveGuard={guard}/>)
  fireEvent.click(await screen.findByRole('button', { name: '历史版本' }))
  await screen.findByRole('link',{name:'下载交付 血清指标描述报告 第 1 版'})
  expect(screen.queryByRole('link',{name:'下载交付 血清指标比较报告'})).toBeNull()
})

it('never turns a foreign, malformed or ambiguous shortcut into a file link',async()=>{
  const downloads={
    [reportV1.id]:{delivery_id:reportV1.delivery_id,kind:'member',member_id:'../another'},
    [reportV3.id]:{delivery_id:reportV3.delivery_id,kind:'member',member_id:'m1'},
  }
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({items:[reportV1,reportV3],downloads})))
  render(<CustomerDeliveries projectId="history" onSelectSnapshot={vi.fn()} headingRef={createRef()} registerLeaveGuard={guard}/>)
  fireEvent.click(await screen.findByRole('button', { name: '历史版本' }))
  const open = await screen.findAllByRole('button',{name:/查看交付/})
  expect(open.map(button => button.textContent)).toEqual(['查看并下载','查看并下载'])
  expect(screen.queryAllByRole('button',{name:/下载交付/})).toHaveLength(0)
  expect(screen.queryByRole('link')).toBeNull()
})

it('describes an unavailable publication without exposing a generic research source message',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({detail:{code:'research_source_not_found'}},{status:404})))
  render(<CustomerDeliveries projectId="history" initialSnapshotId="report-v3" onSelectSnapshot={vi.fn()}
    headingRef={createRef()} registerLeaveGuard={guard}/>)
  expect((await screen.findByRole('alert')).textContent).toContain('此交付版本不可用，请返回交付列表查看已发布的版本。')
  expect(screen.queryByRole('link')).toBeNull()
})

it('groups published snapshots by delivery and marks the newest one as the current delivery', async () => {
  serveGrouped()
  render(<CustomerDeliveries projectId="history" onSelectSnapshot={vi.fn()} headingRef={createRef()} registerLeaveGuard={guard} />)
  const reportGroup = await screen.findByRole('region', { name: '血清指标比较报告' })
  const figureGroup = screen.getByRole('region', { name: '补充图件' })
  expect(screen.getAllByRole('region')).toEqual([reportGroup, figureGroup])
  const current = within(reportGroup).getByText('最新版')
  expect(current.closest('.customer-delivery-row')?.textContent).toContain('第 3 版')
  expect(within(reportGroup).getAllByText('最新版')).toHaveLength(1)
  const history = within(reportGroup).getByRole('button', { name: '历史版本', expanded: false })
  expect(within(reportGroup).queryByText('血清指标描述报告')).toBeNull()
  fireEvent.click(history)
  expect(within(reportGroup).getByText('血清指标描述报告')).toBeTruthy()
  expect(versions(reportGroup)).toEqual([`第 3 版 · ${minute(reportV3.published_at)}`, `第 1 版 · ${minute(reportV1.published_at)}`])
  expect(within(reportGroup).queryByText(/版次可能不连续/)).toBeNull()
  fireEvent.click(history)
  expect(within(reportGroup).queryByText('血清指标描述报告')).toBeNull()
  expect(within(figureGroup).getByText('最新版')).toBeTruthy()
  expect(within(figureGroup).queryByRole('button', { name: '历史版本' })).toBeNull()
})

it('downloads the package or the only file straight from the list and opens the details otherwise', async () => {
  serveGrouped()
  const select = vi.fn()
  render(<CustomerDeliveries projectId="history" onSelectSnapshot={select} headingRef={createRef()} registerLeaveGuard={guard} />)
  const pack = await screen.findByRole('link', { name: '下载交付 血清指标比较报告' })
  expect(pack.getAttribute('href')).toBe(`${base}/report-v3/download`)
  expect(pack.textContent).toBe('下载')
  expect(vi.mocked(fetch).mock.calls.map(([url])=>url)).toEqual([base])
  // The older version from before the requirement update stays listed and downloadable (its only file).
  fireEvent.click(screen.getByRole('button', { name: '历史版本' }))
  const old = await screen.findByRole('link', { name: '下载交付 血清指标描述报告 第 1 版' })
  expect(old.getAttribute('href')).toBe(`${base}/report-v1/members/old/download`)
  // Without a package there is a single path to the individual file downloads.
  const group = within(screen.getByRole('region', { name: '补充图件' }))
  const several = group.getByRole('button', { name: '查看交付 补充图件' })
  expect(several.textContent).toBe('查看并下载')
  expect(group.getAllByRole('button')).toEqual([several])
  expect(group.queryByRole('link')).toBeNull()
  fireEvent.click(several)
  expect(select).toHaveBeenCalledWith('figures-v1')
  fireEvent.click(screen.getByRole('button', { name: '查看交付 血清指标描述报告 第 1 版' }))
  expect(select).toHaveBeenLastCalledWith('report-v1')
})

it('returns to the selected page of older versions with the original download link', async () => {
  const items = [5, 4, 3, 2, 1].map(revision => ({ ...reportV1, id: 'report-v' + revision, revision }))
  vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    Response.json(url === base ? { items, downloads: shortcuts } : details['report-v1'])))
  function View() {
    const [id, setId] = useState<string | null>(null)
    return <CustomerDeliveries projectId="history" initialSnapshotId={id ?? undefined}
      onSelectSnapshot={setId} headingRef={createRef()} registerLeaveGuard={guard} />
  }
  render(<View />)
  fireEvent.click(await screen.findByRole('button', { name: '历史版本' }))
  fireEvent.click(screen.getByRole('button', { name: '下一页' }))
  const name = '查看交付 血清指标描述报告 第 1 版'
  fireEvent.click(screen.getByRole('button', { name }))
  await screen.findByText('旧版报告.docx')
  fireEvent.click(screen.getByRole('button', { name: '返回交付列表' }))
  expect(await screen.findByRole('button', { name })).toBe(document.activeElement)
  expect(screen.getByRole('link', { name: '下载交付 血清指标描述报告 第 1 版' }).getAttribute('href'))
    .toBe(`${base}/report-v1/members/old/download`)
})

it('labels the current delivery and versions in English', async () => {
  setLocale('en')
  serveGrouped()
  render(<CustomerDeliveries projectId="history" onSelectSnapshot={vi.fn()} headingRef={createRef()} registerLeaveGuard={guard} />)
  const reportGroup = await screen.findByRole('region', { name: '血清指标比较报告' })
  expect(within(reportGroup).getByText('Latest version')).toBeTruthy()
  fireEvent.click(within(reportGroup).getByRole('button', { name: 'Version history' }))
  expect(versions(reportGroup)).toEqual([`Version 3 · ${minute(reportV3.published_at, 'en')}`,
    `Version 1 · ${minute(reportV1.published_at, 'en')}`])
  expect(await screen.findByRole('link', { name: 'Download deliverable 血清指标比较报告' })).toBeTruthy()
  expect(within(reportGroup).getByText('1 file')).toBeTruthy()
  expect(within(reportGroup).getByText('3 files')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'View deliverable 补充图件' }).textContent).toBe('View and download')
})

it.each(['zh-CN', 'en'] as const)('shows readable file formats when opening a delivery from the list in %s', async locale => {
  setLocale(locale)
  const formats = ['Docx', 'XLSX', 'pdf', 'PNG', 'jpg', 'jpeg', 'tiff', 'svg', 'zip', 'csv', 'tsv', 'bin']
  const snapshot = { ...reportV3, member_count: formats.length }
  const members = formats.map((format, index) => ({
    ...member(snapshot.id, format, 'result.' + format), format, size_bytes: 7_724_755 + index,
  }))
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(url === base ? { items: [snapshot] }
    : { ...snapshot, package_url: null, feedback: [], members })))
  function View() {
    const [id, setId] = useState<string | null>(null)
    return <CustomerDeliveries projectId="history" initialSnapshotId={id ?? undefined}
      onSelectSnapshot={setId} headingRef={createRef()} registerLeaveGuard={guard} />
  }
  render(<View />)
  const english = locale === 'en'
  fireEvent.click(await screen.findByRole('button', { name: english ? /View deliverable/ : /查看交付/ }))
  const list = await screen.findByRole('list', { name: english ? 'Delivery files' : '交付文件' })
  const published = screen.getByText(minute(snapshot.published_at, locale), { selector: 'time' })
  expect(published.getAttribute('datetime')).toBe(snapshot.published_at)
  const rows = within(list).getAllByRole('listitem')
  const img = english ? 'Image' : '图片'
  expect(rows.map(row => row.querySelector('p')?.textContent?.split(' · ')[0])).toEqual([
    'Word', 'Excel', 'PDF', img, img, img, img, img,
    english ? 'ZIP archive' : 'ZIP 压缩包', english ? 'CSV table' : 'CSV 数据表',
    english ? 'TSV table' : 'TSV 数据表', english ? 'File' : '文件',
  ])
  expect(rows.map(row => row.querySelector('strong')?.textContent)).toEqual(members.map(file => file.name))
  expect(rows.map(row => row.querySelector('p')?.textContent?.split(' · ')[1])).toEqual(members.map(()=>'7.4 MB'))
  expect(rows.map(row => row.querySelector('p span')?.getAttribute('title'))).toEqual(
    members.map(file => `${file.size_bytes.toLocaleString(locale)} ${english ? 'bytes' : '字节'}`),
  )
  const preview = within(rows[3]).getByRole('button',{name:english?'Preview figure':'预览图件'})
  expect(screen.queryByRole('img')).toBeNull()
  fireEvent.click(preview)
  const modal=screen.getByRole('dialog',{name:members[3].name})
  expect(within(modal).getByRole('img').getAttribute('src')).toBe(members[3].download_url)
  fireEvent.click(within(modal).getByRole('button'))
  expect(screen.queryByRole('img')).toBeNull()
  expect(document.activeElement).toBe(preview)
})
