import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import ProjectFileLibrary from './ProjectFileLibrary'
import FileDetails from './FileDetails'
import { setLocale } from '../../shared/i18n'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); setLocale('zh-CN') })

test('keeps files read-only during pagination and drops the old page after access is denied', async () => {
  const file = {id:'one', filename:'first.xlsx', file_type:'xlsx', size_bytes:17, parse_status:'parsed', uploaded_at:'2026-11-11T12:00:00Z'}
  const denied = vi.fn()
  let respond!: (value:Response) => void
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('page=1&')
    ? Response.json({items:[file], total:6, page:1, page_size:5})
    : new Promise<Response>(resolve => {respond = resolve})))
  render(<ProjectFileLibrary projectId="p" active uploadVersion={0} busy={false} previewState={null} onPreview={vi.fn()} onUnavailable={denied} />)
  const first = await screen.findByText(file.filename)
  fireEvent.click(screen.getByRole('button', {name:'下一页'}))
  expect(first.closest('ul')?.hasAttribute('inert')).toBe(true)
  expect(screen.getByText('第 1 / 2 页 · 共 6 个文件')).toBeTruthy()
  await act(async () => respond(new Response(null, {status:403})))
  expect(denied).toHaveBeenCalledOnce()
  expect(screen.queryByText(file.filename)).toBeNull()
  fireEvent.click(screen.getByRole('button', {name:'刷新文件列表'}))
  expect(screen.queryByText(file.filename)).toBeNull()
})

test('a failed parse explains the safe cause and unchanged purposes cannot be submitted', async () => {
 const detail = { id: 'f', filename: 'failed.xlsx', file_type: 'xlsx', size_bytes: 100, uploaded_at: '2026-10-13T01:01:00Z',
   parse_status: 'failed', error: {code: 'unsupported_file_type', message: 'PRIVATE DIAGNOSTIC'}, purposes: [],
   metadata_revision: 1, uploader_recorded: true, references: {}, source: {preview_available:false} }
 const fetch = vi.fn(async (_url:string, _init?:RequestInit) => Response.json(detail))
 vi.stubGlobal('fetch', fetch)
 render(<FileDetails projectId="p" fileId="f" active onUnavailable={vi.fn()} onUpdated={vi.fn()} />)
 const save = await screen.findByRole('button', { name: '保存用途' })
 expect(screen.getByText(/当前操作不支持此文件类型/)).toBeTruthy()
 expect(document.body.textContent).not.toContain('PRIVATE DIAGNOSTIC')
 expect(screen.queryByRole('region', {name:'文件引用汇总'})).toBeNull()
 expect(save).toHaveProperty('disabled', true)
 fireEvent.submit(save.closest('form')!)
 expect(fetch.mock.calls.filter(([,init]) => init?.method)).toHaveLength(0)
 fireEvent.click(screen.getByLabelText('原始数据'))
 expect(save).toHaveProperty('disabled', false)
 fireEvent.click(screen.getByLabelText('原始数据'))
 expect(save).toHaveProperty('disabled', true)
})

test.each(['zh-CN', 'en'] as const)('batch summaries survive pagination, refresh, details and purpose save (%s)', async locale => {
  setLocale(locale)
  const user = userEvent.setup()
  const batch = { created_at: '2026-10-13T01:00:00Z', item_count: 3, item_position: 2 }
  const file = { id: 'f', filename: 'same.xlsx', file_type: 'xlsx', size_bytes: 100, uploaded_at: '2026-10-13T01:01:00Z',
    parse_status: 'queued', error: null, purposes: [], metadata_revision: 1, uploader_recorded: true, upload_batch: batch }
  const other = { ...file, id: 'other', upload_batch: { ...batch, created_at: '2026-10-12T01:00:00Z', item_position: 1 } }
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/purposes')) return Response.json({ ...file, purposes: ['paper'], metadata_revision: 2 })
    if (url.endsWith('/details')) return Response.json({ ...file, references: {}, source: { kind: 'excel_parse', preview_available: false, preview_row_limit: 20 } })
    if (init?.method) throw new Error(`Unexpected mutation ${url}`)
    const page = Number(new URL(url, 'http://localhost').searchParams.get('page'))
    if (!page) throw new Error(`Unexpected request ${url}`)
    return Response.json({ items: page === 1 ? [file, other, { ...file, id: 'legacy', upload_batch: null }, { ...file, id: 'old', upload_batch: undefined }] : [{ ...other, id: 'page2' }], total: 6, page, page_size: 5 })
  })
  vi.stubGlobal('fetch', fetch)
  render(<ProjectFileLibrary projectId="p" active uploadVersion={0} busy={false} previewState={null} onPreview={() => {}} onUnavailable={() => {}} />)
  const text = locale === 'zh-CN'
    ? `上传批次：${new Date(batch.created_at).toLocaleString(locale)} · 本批登记 3 项 · 第 2 项`
    : `Upload batch: ${new Date(batch.created_at).toLocaleString(locale)} · 3 registered items · Item 2`
  expect(await screen.findByText(text)).toBeTruthy()
  expect(screen.queryByText(locale === 'zh-CN' ? '未记录上传批次' : 'Upload batch not recorded')).toBeNull()
  const row = screen.getByText(text).closest('li')!
  expect(within(row).getByRole('link', { name: locale === 'zh-CN' ? '下载 same.xlsx' : 'Download same.xlsx' }).getAttribute('href')).toContain('/f/download')
  await user.click(within(row).getByRole('button', { name: locale === 'zh-CN' ? '文件详情 same.xlsx' : 'File details same.xlsx' }))
  await screen.findByRole('checkbox', { name: locale === 'zh-CN' ? '论文' : 'Paper' })
  expect(screen.getByText(text)).toBeTruthy()
  await user.click(screen.getByRole('checkbox', { name: locale === 'zh-CN' ? '论文' : 'Paper' }))
  await user.click(screen.getByRole('button', { name: locale === 'zh-CN' ? '保存用途' : 'Save purposes' }))
  await screen.findByText(locale === 'zh-CN' ? '文件用途已保存。' : 'File purposes saved.')
  expect(screen.getByText(text)).toBeTruthy()
  await user.click(screen.getByRole('button', { name: locale === 'zh-CN' ? '返回文件列表' : 'Back to files' }))
  await user.click(await screen.findByRole('button', { name: locale === 'zh-CN' ? '下一页' : 'Next page' }))
  await screen.findByText(locale === 'zh-CN' ? /第 1 项$/ : /Item 1$/)
  await user.click(screen.getByRole('button', { name: locale === 'zh-CN' ? '上一页' : 'Previous page' }))
  await screen.findByText(text)
  await user.click(screen.getByRole('button', { name: locale === 'zh-CN' ? '刷新文件列表' : 'Refresh files' }))
  await screen.findByText(text)
  expect(fetch.mock.calls.filter(([url]) => url.includes('file-batches'))).toHaveLength(0)
})

test.each(['zh-CN', 'en'] as const)('labels sequencing materials and shows only positive reference counts (%s)', async locale => {
  setLocale(locale)
  const file = { id: 'bio1', filename: 'counts.tsv', file_type: 'bio_component', parse_status: 'stored',
    size_bytes: 2048, uploaded_at: '2026-10-13T01:01:00Z', purposes: [], metadata_revision: 1, uploader_recorded: false }
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/details')
    ? Response.json({ ...file, references: { tasks: 2, figures: 0 }, source: { kind: 'bio_component' } })
    : Response.json({ items: [file, { ...file, id: 'bio2', file_type: 'bio_bundle', filename: 'archive.tar.gz' }], page: 1, page_size: 5, total: 2 })))
  render(<ProjectFileLibrary projectId="p" active allowLifecycle={false} uploadVersion={0} busy={false} previewState={null} onPreview={vi.fn()} onUnavailable={vi.fn()}/>)
  const label = locale === 'zh-CN' ? '测序文件' : 'Sequencing file'
  const details = await screen.findByRole('button', { name: /^(文件详情|File details) counts.tsv$/ })
  expect(within(details.closest('li')!).getByText(new RegExp(label)).textContent).toContain('2 KB')
  expect(screen.getByText(/测序数据包|Sequencing archive/)).toBeTruthy()
  expect(document.body.textContent).not.toMatch(/BIO_COMPONENT|BIO_BUNDLE|未指定用途|未记录上传批次|No purpose assigned/i)
  fireEvent.click(details)
  await screen.findByText(label)
  const info = screen.getByRole('region', { name: /文件详情|File details/ })
  expect(within(info).getAllByText(/已保存，待生信导入|Saved; awaiting biological import/)).toHaveLength(1)
  expect(within(info).getByRole('link').getAttribute('href')).toContain('quality=bio-datasets')
  const summary = screen.getByRole('region', {name: /文件引用汇总|File reference summary/})
  expect(within(summary).getAllByRole('definition').map(node => node.textContent)).toEqual(['2'])
  expect(document.body.textContent).not.toMatch(/未记录上传者|未知类型|Unknown type/)
})
