// B03 task 7: a file that appears after the page opened counts as the material added for the paragraph.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearApiSession, setApiSession } from '../../shared/api/client'
import { setLocale } from '../../shared/i18n'
import { canLeaveDrafts, type LeaveGuard } from '../projects/useDraftLeaveGuard'
import CustomerMaterials from './CustomerMaterials'

const base = '/api/v1/projects/customer-project-1'
const file = (id: string, filename: string) =>
  ({ id, filename, file_type: 'docx', parse_status: 'parsed', size_bytes: 10, uploaded_at: '2026-11-19T06:20:00Z', error: null })
let items = [file('file-old', 'methods.docx')]
beforeEach(() => {
  setApiSession('csrf', 'customer-test')
  items = [file('file-old', 'methods.docx')]
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.startsWith(base + '/files?')
    ? Response.json({ items, total: items.length, page: 1, page_size: 5 })
    : Response.json({ items: [], total: 0, page: 1, page_size: 5 })))
})
afterEach(() => { cleanup(); clearApiSession(); setLocale('zh-CN'); vi.unstubAllGlobals() })

it('translates built-in SCI targets beside uploaded tables while keeping custom titles', async () => {
  setLocale('en')
  items = [file('first', 'table-a.docx'), file('second', 'table-b.docx')]
  const notes = items.map(({id}, index) => ({
    id: 'note-' + id, file_id: id, revision: 1, result: '', target_available: true,
    target_id: 'sci:figure:' + id, target_label: index ? '自定标题' : '发现 2',
  }))
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.startsWith(base + '/paper-materials')) return Response.json({items: notes, targets: []})
    const rows = url.startsWith(base + '/files?') ? items : []
    return Response.json({items: rows, total: rows.length, page: 1, page_size: 5})
  }))
  render(<CustomerMaterials projectId="customer-project-1" forWriting="sci" onRequirements={vi.fn()}
    onContinue={vi.fn()} onUnavailable={vi.fn()} registerLeaveGuard={() => () => {}} />)
  expect(await screen.findByText('Finding 2')).toBeTruthy()
  expect(screen.getByText('自定标题')).toBeTruthy()
  act(() => setLocale('zh-CN'))
  expect(screen.getByText('发现 2')).toBeTruthy()
})

it('keeps uploaded files visible across pages and upload filters without showing an older response', async () => {
  let nextPage!: (response: Response) => void, docs!: (response: Response) => void
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('outside_document_batches')) return new Promise<Response>(resolve => { docs = resolve })
    if (url.startsWith(base + '/files?page=2')) return new Promise<Response>(resolve => { nextPage = resolve })
    if (url.startsWith(base + '/files?')) return Response.json({items, total:6, page:1, page_size:5})
    return Response.json({items:[], total:0, page:1, page_size:5})
  }))
  render(<CustomerMaterials projectId="customer-project-1" onContinue={vi.fn()} onUnavailable={vi.fn()} registerLeaveGuard={() => () => {}} />)
  const first = await screen.findByText('methods.docx')
  fireEvent.click(screen.getByRole('button', { name: '下一页' }))
  expect(screen.getByText('methods.docx')).toBe(first)
  expect(first.closest('article')?.hasAttribute('inert')).toBe(true)
  expect(screen.getByText('第 1 / 2 页 · 共 6 个文件')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '表格、文档与图片' }))
  expect(screen.getByText('methods.docx')).toBeTruthy()
  expect(screen.queryByText('正在读取文件列表……')).toBeNull()
  await act(async () => docs(Response.json({items:[file('other','other.docx')], total:1, page:1, page_size:5})))
  await act(async () => nextPage(Response.json({items:[file('late','late.docx')], total:6, page:2, page_size:5})))
  expect(screen.getByText('other.docx').closest('article')?.hasAttribute('inert')).toBe(false)
  expect(screen.queryByText('late.docx')).toBeNull()
})

it('protects active uploads with an inline status and releases navigation once bytes are received', async () => {
  const guards = new Set<LeaveGuard>()
  const next = vi.fn(), alert = vi.fn()
  vi.stubGlobal('alert', alert)
  let accept!: () => void
  const receipt = {id:'batch-1', project_id:'customer-project-1', revision:1, created_at:items[0].uploaded_at,
    items:[{id:'',filename:'sample.xlsx',ordinal:0,size_bytes:1,status:'pending',file_id:null as string|null,task:null,error:null}]}
  vi.stubGlobal('fetch', vi.fn(async (url:string, init:RequestInit) => {
    if (url.endsWith('/file-batches') && init.method === 'POST') {
      receipt.items[0].id = JSON.parse(String(init.body)).items[0].client_id
      return Response.json(receipt)
    }
    if (url.includes('/items/')) return new Promise<Response>(resolve => {
      accept = () => {
        receipt.items[0].file_id = 'received'
        receipt.items[0].status = 'queued'
        receipt.revision++
        resolve(Response.json(receipt.items[0]))
      }
    })
    if (url.endsWith('/batch-1')) return Response.json(receipt)
    const rows = url.includes('/file-batches?') && receipt.items[0].id ? [receipt] : []
    return Response.json({items:rows,total:rows.length,page:1,page_size:5})
  }))
  render(<CustomerMaterials projectId="customer-project-1" onContinue={next} onUnavailable={vi.fn()}
    registerLeaveGuard={guard => {guards.add(guard); return () => guards.delete(guard)}} />)
  const button = screen.getByRole('button',{name:'下一步 选择需求'})
  fireEvent.click(screen.getByRole('button', {name:'表格、文档与图片'}))
  fireEvent.change(screen.getByLabelText('批量选择 Excel / Word / PDF / 图片 文件'),{target:{files:[new File(['a'],'sample.xlsx')]}})
  fireEvent.click(screen.getByRole('button',{name:'开始上传'}))
  await waitFor(() => expect(accept).toBeTypeOf('function'))
  expect(button).toHaveProperty('disabled',true)
  expect(screen.getByText('文件正在上传，请稍候再继续。')).toBeTruthy()
  fireEvent.click(button)
  expect(next).not.toHaveBeenCalled()
  expect(canLeaveDrafts(guards)).toBe(false)
  expect(alert).not.toHaveBeenCalled()
  accept()
  await waitFor(() => expect(button).toHaveProperty('disabled',false))
  expect(canLeaveDrafts(guards)).toBe(true)
  expect(screen.queryByText('文件正在上传，请稍候再继续。')).toBeNull()
  fireEvent.click(button)
  expect(next).toHaveBeenCalledOnce()
})

it('shows batched and older files once, with the description editor in the uploaded materials section', async () => {
  const methods = file('file-batched', 'methods.docx')
  const legacy = file('file-legacy', 'legacy.docx')
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.startsWith(base + '/files?')) {
      const items = url.includes('outside_document_batches=true') ? [legacy] : [methods, legacy]
      return Response.json({ items, total: items.length, page: 1, page_size: 5 })
    }
    if (url.startsWith(base + '/paper-materials')) return Response.json({ items: [], targets: [] })
    return Response.json({ items: [{
      id: 'batch-1', project_id: 'customer-project-1', created_at: methods.uploaded_at, revision: 2,
      items: [{ id: 'item-1', ordinal: 0, filename: methods.filename, file_id: methods.id,
        size_bytes: 10, status: 'parsed', task: null, error: null }],
    }], total: 1, page: 1, page_size: 5 })
  }))
  render(<CustomerMaterials projectId="customer-project-1" onContinue={vi.fn()} onUnavailable={vi.fn()}
    registerLeaveGuard={() => () => {}} forWriting="sci" />)

  const history = within(await screen.findByRole('region', { name: '已上传资料' }))
  const row = within((await history.findByText('methods.docx')).closest('li')!)
  await history.findByText('legacy.docx')
  expect(screen.queryByRole('heading', { name: '已上传批次' })).toBeNull()
  const batch = within(history.getByRole('heading', { name: /^上传批次 ·/ }).closest('article')!)
  expect(batch.queryByText(/已保存原件/)).toBeNull()
  for (const column of ['文件名', '文件性质', '解析状态', '操作']) {
    expect(batch.getByText(column)).toBeTruthy()
  }
  expect(history.getAllByText('文件性质')).toHaveLength(2)
  expect(screen.getAllByText('methods.docx')).toHaveLength(1)
  expect(row.getByText('Word 文档')).toBeTruthy()
  expect(row.getByRole('link', { name: '下载 methods.docx' }).getAttribute('href')).toBe(base + '/files/file-batched/download')
  const edit = row.getByRole('button', { name: '添加说明' })
  await waitFor(() => expect(edit).toHaveProperty('disabled', false))
  fireEvent.click(edit)
  expect(history.getByRole('textbox', { name: '文件说明（选填）' })).toBeTruthy()
})

it('reports an upload only for a file that was not there when the page opened', async () => {
  const onUploaded = vi.fn()
  render(<CustomerMaterials projectId="customer-project-1" onContinue={vi.fn()} onUnavailable={vi.fn()}
    registerLeaveGuard={() => () => {}} forWriting="sci" onUploaded={onUploaded} />)
  await screen.findByText('methods.docx')
  fireEvent.click(screen.getByRole('button', { name: '刷新资料' }))
  await screen.findByText('methods.docx')
  expect(onUploaded).not.toHaveBeenCalled()
  items = [file('file-new', 'figure-notes.docx'), ...items]
  fireEvent.click(screen.getByRole('button', { name: '刷新资料' }))
  await screen.findByText('figure-notes.docx')
  await waitFor(() => expect(onUploaded).toHaveBeenCalledTimes(1))
})
