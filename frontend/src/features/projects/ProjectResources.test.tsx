import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import ProjectResources from './ProjectResources'
import { setLocale } from '../../shared/i18n'
import { clearApiSession } from '../../shared/api/client'
import { lifecycleResponse } from '../files/lifecycleFixtures'
import { batchUploadFixture } from '../../test/fixtures/batchUploadFixture'
import {rawFixture} from '../bioinformatics/spatialFixtures'

const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
afterEach(() => {
  cleanup(); sessionStorage.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks()
  vi.useRealTimers(); setLocale('zh-CN')
  if (originalScroll) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScroll)
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
})

const files = Array.from({ length: 12 }, (_, index) => ({ id: `f${index}`, filename: `研究${index}.xlsx`, file_type: 'xlsx',
  size_bytes: 1024, uploaded_at: '2026-10-01T01:00:00Z', parse_status: 'parsed', error: null }))
const workbook = { filename: files[0].filename, sheets: [{ name: '数据', columns: ['值'], row_count: 1,
  column_count: 1, preview_rows: [[5]], warnings: [] }] }
const props = { projectId: 'p1', onSaved: vi.fn(), onSectionChange: vi.fn() }
test('opens plotting settings from file quality in the analysis workspace',async()=>{
 const raw={...rawFixture,parser_version:'tabular_assay_import_v1'}
 const figure={id:'qc-plot',config:{kind:'expression_distribution',output_language:'en'},task:null,
  manifest_sha256:'c'.repeat(64),members:[],processed_source:{kind:'bio_processed_dataset_version',
   schema_version:2,project_id:'p1',processed_dataset_version_id:'frozen',analysis_run_id:'run',raw_source:raw,
   recipe_version_id:'recipe',manifest_sha256:'a'.repeat(64),environment_digest:'b'.repeat(64),
   engine_version:'tabular_quantitative_v1.0.0',assay:'bulk_rna_counts',observation_level:'sample'}}
 const fetch=libraryApi(),original=fetch.getMockImplementation()!
 fetch.mockImplementation(async(url,init)=>url.endsWith('/bio-figures/qc-plot')?Response.json(figure):original(url,init))
 const openAnalysis=vi.fn(),openFiles=vi.fn()
 render(<ProjectResources {...props} section="files" onAnalysisNavigate={openAnalysis} onResourceNavigate={openFiles}
  resourceNavigation={{view:'quality',fileId:'',bio:{view:'bio-figure',fileId:'',figureId:'qc-plot'}}}/>)
 await act(() => vi.dynamicImportSettled())
 fireEvent.click(await screen.findByRole('button',{name:'调整此图的绘图参数'}))
 expect(openAnalysis).toHaveBeenCalledWith({view:'bio-insight-result',fileId:'',processedId:'frozen',bulkPanel:'qc_ecdf'})
 expect(openFiles).not.toHaveBeenCalled()
})
test('offers the next requirement step at the end of the upload and整理 page without claiming originals are analysis ready',async()=>{
 const saved={...files[0],id:'raw',filename:'matrix.h5',file_type:'bio_component',parse_status:'stored'}
 const fetch=api(async()=>Response.json([saved]));const original=fetch.getMockImplementation()!
 fetch.mockImplementation(async(url,init)=>url.includes('/tasks?task_type=bio_import')?Response.json({items:[],total:0}):original(url,init))
 const onRequirements=vi.fn();const {container}=render(<ProjectResources {...props} section="files" onRequirements={onRequirements}/>);
 fireEvent.click(await screen.findByRole('button',{name:'下一步：选择分析'}));expect(onRequirements).toHaveBeenCalledOnce()
 expect(screen.getAllByText(/原件已保存，待导入核对/).length).toBeGreaterThan(0)
 const body=container.querySelector('.resource-module-body')!;const footer=container.querySelector('.upload-preparation-summary')!;expect(body.compareDocumentPosition(footer)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
 expect(fetch.mock.calls.every(([,init])=>!init?.method)).toBe(true)
})
test('restores the bio upload mode after reopening so its recovered batch remains visible',async()=>{
 libraryApi()
 const resourceNavigation={view:'upload' as const,fileId:''}
 const view=render(<ProjectResources {...props} section="files" resourceNavigation={resourceNavigation}/>);
 fireEvent.click(screen.getByRole('button',{name:'组学与生信数据包'}))
 expect(screen.getByLabelText('选择生信文件').closest('[hidden]')).toBeNull()
 view.unmount();render(<ProjectResources {...props} section="files" resourceNavigation={resourceNavigation}/>);
 expect(screen.getByRole('button',{name:'组学与生信数据包'}).getAttribute('aria-pressed')).toBe('true')
 expect(screen.getByLabelText('选择生信文件').closest('[hidden]')).toBeNull()
 expect(screen.getByLabelText('批量选择 Excel / Word / PDF / 图片 文件').closest('[hidden]')).not.toBeNull()
})
function api(readFiles: () => Promise<Response>, readPreview = async () => Response.json(workbook)) {
  const fetch = vi.fn(async (url: string, _init?: RequestInit) => {
    if (url.includes('/structure-versions?')) return Response.json({ items: [], total: 0, page: 1, page_size: 5, latest_version: 0 })
    if (url.includes('/file-batches?')) return Response.json({ items: [], total: 0, page: 1, page_size: 5 })
    if (url === '/api/v1/excel/config') return Response.json({ max_upload_bytes: 100000, preview_row_limit: 20 })
    if (url.endsWith('/files')) return readFiles()
    if (url.includes('/files?page=')) {
      const rows = await (await readFiles()).json()
      const page = Number(new URL(url, 'http://localhost').searchParams.get('page'))
      return Response.json({ items: rows.slice((page - 1) * 5, page * 5).map((file: object) => ({ ...file,
        purposes: [], metadata_revision: 1, uploader_recorded: false })), total: rows.length, page, page_size: 5 })
    }
    if (url.endsWith('/preview')) return readPreview()
    throw new Error(`Unexpected request: ${url}`)
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

test('shares the file list between materials and analysis, checking again after leaving both', async () => {
  const read = api(async () => Response.json(files))
  const listReads = () => read.mock.calls.filter(([url]) => url.endsWith('/files'))
  const view = render(<ProjectResources {...props} section="files" />)
  await screen.findByText('材料已保存，可以选择本次分析并核对参数。')
  const before = listReads().length
  expect(before).toBeGreaterThan(0)
  view.rerender(<ProjectResources {...props} section="analysis" analysisNavigation={{ view: 'setup', fileId: '' }} />)
  await act(() => vi.dynamicImportSettled())
  await waitFor(() => expect(screen.getByLabelText('用于分析的文件').textContent).toContain(files[0].filename))
  expect(listReads()).toHaveLength(before)
  view.rerender(<ProjectResources {...props} section="overview" />)
  view.rerender(<ProjectResources {...props} section="files" />)
  await waitFor(() => expect(listReads()).toHaveLength(before + 1))
})

test('checks unfinished files again when moving from materials to analysis', async () => {
  let ready = false
  const read = api(async () => Response.json(ready ? files : [{ ...files[0], parse_status: 'parsing' }]))
  const view = render(<ProjectResources {...props} section="files" />)
  await screen.findByText('材料仍在解析或解析失败，请先查看材料状态。')
  ready = true
  view.rerender(<ProjectResources {...props} section="analysis" analysisNavigation={{ view: 'setup', fileId: '' }} />)
  await waitFor(() => expect(screen.getByLabelText('用于分析的文件').textContent).toContain(files[0].filename))
  expect(read.mock.calls.filter(([url]) => url.endsWith('/files'))).toHaveLength(2)
})

test('analysis shows file loading and failure with a read-only recovery instead of an empty-upload message', async () => {
  let rejectFiles!: (error: Error) => void
  const fetch = api(() => new Promise((_resolve, reject) => { rejectFiles = reject }))
  const user = userEvent.setup()
  render(<ProjectResources {...props} section="analysis" analysisNavigation={{view:'setup',fileId:''}} />)
  expect(screen.queryByText('正在读取文件列表……')).toBeNull()
  expect(await screen.findByText('正在读取文件列表……')).toBeTruthy()
  expect(screen.queryByText('请先在当前项目上传一份可预览的 Excel。')).toBeNull()
  await act(async () => { rejectFiles(new TypeError('offline')) })
  expect(screen.getByRole('alert').textContent).toContain('文件列表读取失败')
  expect(screen.queryByText('请先在当前项目上传一份可预览的 Excel。')).toBeNull()
  fetch.mockImplementation(async (url: string) => {
    if (url.endsWith('/files')) return Response.json(files)
    throw new Error(`Unexpected recovery: ${url}`)
  })
  await user.click(screen.getByRole('button', { name: '刷新文件列表' }))
  await waitFor(() => expect(screen.getByLabelText('用于分析的文件').textContent).toContain(files[0].filename))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(fetch.mock.calls.every(([, init]) => !init?.method)).toBe(true)
})

const detail = { ...files[0], file_type: 'xlsx', purposes: [], metadata_revision: 1, uploader_recorded: false,
  source: { kind: 'legacy_excel', preview_available: true, preview_row_limit: 20, parser_version: null },
  references: { analysis_setups: 1, analysis_runs: 2, figures: 3, explanations: 4, reports: 5, tasks: 6,
    structure_versions: 0, dataset_versions: 0, legacy_jobs: 7, active_tasks: 8, recovery_candidates: 9 },
  retention: { policy: 'internal_testing_keep', automatic_deletion: false, deletion_available: false } }

function libraryApi(save = async (_init?: RequestInit) => Response.json({ ...detail, purposes: ['raw_data'], metadata_revision: 2 })) {
  let reads = 0
  const fetch = api(async () => Response.json(files))
  const original = fetch.getMockImplementation()!
  fetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/details')) { reads++; return Response.json({ ...detail, metadata_revision: reads }) }
    if (url.endsWith('/purposes')) return save(init)
    if (url.endsWith('/research-intake')) return Response.json({current_requirement:null, deliveries:[]})
    if (url.endsWith('/analysis-sheets')) return Response.json({ sheets: ['数据'] })
    if (url.endsWith('/analysis-setup')) return Response.json(null)
    if (url.includes('/analysis-profile?')) return Response.json({ sheet_name: '数据', row_count: 1, columns: [], warnings: [] })
    return lifecycleResponse(url, detail.id) ?? original(url, init)
  })
  return fetch
}

test('opens table structure from quality control and retains file purpose drafts', async () => {
  const fetch = libraryApi(), user = userEvent.setup()
  const {container}=render(<ProjectResources {...props} section="files" />)
  await user.click(await screen.findByRole('button',{name:`文件详情 ${files[0].filename}`}))
  await user.click(await screen.findByRole('checkbox',{name:'原始数据'}))
  await user.click(screen.getByRole('button',{name:'质量控制'}))
  await user.click(await screen.findByRole('button',{name:`检查表格 ${files[0].filename}`}))
  expect(screen.getByRole('button',{name:'结构与数据整理'}).getAttribute('aria-pressed')).toBe('true')
  await user.click(screen.getByRole('button',{name:'文件信息与用途'}))
  expect((screen.getByRole('checkbox',{name:'原始数据'}) as HTMLInputElement).checked).toBe(true)
  expect(container.querySelector('details,summary')).toBeNull()
  expect(fetch.mock.calls.every(([,init])=>!init?.method||init.method==='GET')).toBe(true)
})

test('file pagination preserves preview, the full analysis selection and page across sections', async () => {
  const fetch = libraryApi()
  const user = userEvent.setup()
  const view = render(<ProjectResources {...props} section="files" />)
  await user.click(await screen.findByRole('button', { name: `预览 ${files[0].filename}` }))
  await screen.findByRole('table')
  await user.click(screen.getByRole('button', { name: /^(返回文件列表|已上传文件)$/ }))
  await user.click(await screen.findByRole('button', { name: '下一页' }))
  await screen.findByRole('button', { name: `预览 ${files[5].filename}` })
  expect(screen.queryByRole('button', { name: `预览 ${files[0].filename}` })).toBeNull()
  expect(screen.getByRole('table', { hidden: true })).toBeTruthy()
  const setup = <ProjectResources {...props} section="analysis" />
  view.rerender(setup)
  await user.click(await screen.findByRole('button', {name:/表格数据与统计/}))
  await act(() => vi.dynamicImportSettled())
  await user.selectOptions(await screen.findByLabelText('用于分析的文件'), files[11].id)
  const pageReads = fetch.mock.calls.filter(([url]) => url.includes('/files?page=')).length
  view.rerender(<ProjectResources {...props} section="tasks" />)
  expect(fetch.mock.calls.filter(([url]) => url.includes('/files?page=')).length).toBe(pageReads)
  view.rerender(<ProjectResources {...props} section="files" />)
  await screen.findByRole('button', { name: `预览 ${files[5].filename}` })
  view.rerender(setup)
  expect((screen.getByLabelText('用于分析的文件') as HTMLSelectElement).value).toBe(files[11].id)
})

test('upload refreshes the first page without removing a purpose draft', async () => {
  const fetch = libraryApi()
  const original = fetch.getMockImplementation()!
  const uploadBatch = batchUploadFixture('p1', () => files[0])
  fetch.mockImplementation(async (url, init) => uploadBatch(url, init) ?? original(url, init))
  const user = userEvent.setup()
  render(<ProjectResources {...props} section="files" />)
  await user.click(await screen.findByRole('button', { name: `文件详情 ${files[0].filename}` }))
  await user.click(await screen.findByLabelText('原始数据'))
  await user.click(screen.getByRole('button', { name: /^(返回文件列表|已上传文件)$/ }))
  await user.click(await screen.findByRole('button', { name: '下一页' }))
  await screen.findByRole('button', { name: `预览 ${files[5].filename}` })
  await user.click(screen.getByRole('button', { name: '上传文件' }))
  await user.upload(screen.getByLabelText('批量选择 Excel / Word / PDF / 图片 文件'), new File(['xlsx'], 'new.xlsx'))
  await user.click(screen.getByRole('button', { name: '开始上传' }))
  await screen.findByText(/解析完成/)
  await user.click(screen.getByRole('button', { name: /^(返回文件列表|已上传文件)$/ }))
  await screen.findByRole('button', { name: `预览 ${files[0].filename}` })
  expect((screen.getByLabelText('原始数据') as HTMLInputElement).checked).toBe(true)
  expect(fetch.mock.calls.filter(([url]) => url.endsWith('/files')).length).toBeGreaterThan(1)
})

test('purpose conflict preserves draft and reread adopts current revision before saving', async () => {
  let conflict = true
  const fetch = libraryApi(async () => conflict
    ? Response.json({ detail: { code: 'file_metadata_conflict' } }, { status: 409 })
    : Response.json({ ...detail, purposes: ['raw_data'], metadata_revision: 3 }))
  const user = userEvent.setup()
  render(<ProjectResources {...props} section="files" />)
  await user.click(await screen.findByRole('button', { name: `文件详情 ${files[0].filename}` }))
  await user.click(await screen.findByLabelText('原始数据'))
  await user.click(screen.getByRole('button', { name: '保存用途' }))
  expect((await screen.findByRole('alert')).textContent).toContain('用途已被更新')
  expect((screen.getByLabelText('原始数据') as HTMLInputElement).checked).toBe(true)
  await user.click(screen.getByRole('button', { name: '重新读取文件详情' }))
  await waitFor(() => expect(screen.getByRole('button', { name: '保存用途' }).hasAttribute('disabled')).toBe(false))
  expect((screen.getByLabelText('原始数据') as HTMLInputElement).checked).toBe(true)
  conflict = false
  await user.click(screen.getByRole('button', { name: '保存用途' }))
  await screen.findByText('文件用途已保存。')
  const writes = fetch.mock.calls.filter(([url]) => url.endsWith('/purposes'))
  expect(JSON.parse(writes[1][1]!.body as string)).toEqual({ expected_revision: 2, purposes: ['raw_data'] })
})

test('purpose timeout keeps draft, offers reread and guards duplicate submission synchronously', async () => {
  const fetch = libraryApi(init => new Promise((_resolve, reject) => {
    init!.signal!.addEventListener('abort', () => reject(new DOMException('timeout', 'AbortError')))
  }))
  const user = userEvent.setup()
  render(<ProjectResources {...props} section="files" />)
  await user.click(await screen.findByRole('button', { name: `文件详情 ${files[0].filename}` }))
  await user.click(await screen.findByLabelText('原始数据'))
  vi.useFakeTimers()
  const form = screen.getByRole('button', { name: '保存用途' }).closest('form')!
  fireEvent.submit(form); fireEvent.submit(form)
  expect(fetch.mock.calls.filter(([url]) => url.endsWith('/purposes'))).toHaveLength(1)
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000) })
  expect(screen.getByRole('alert').textContent).toContain('保存用途超时')
  expect((screen.getByLabelText('原始数据') as HTMLInputElement).checked).toBe(true)
  expect(screen.getByRole('button', { name: '重新读取文件详情' })).toBeTruthy()
})

test('English details show all reference counts and retention without internal metadata', async () => {
  setLocale('en'); const fetch = libraryApi()
  const user = userEvent.setup()
  render(<ProjectResources {...props} section="files" />)
  await user.click(await screen.findByRole('button', { name: `File details ${files[0].filename}` }))
  await screen.findByRole('group', { name: 'File purposes' })
  const details = within(screen.getByRole('region', { name: 'File details' }))
  expect(screen.getByText('Uploader not recorded')).toBeTruthy()
  expect(screen.getByText('Existing preview: first 20 rows')).toBeTruthy()
  for (const label of ['Analysis setups', 'Analysis runs', 'Figures', 'Explanations', 'Reports', 'Tasks', 'Legacy jobs', 'Active tasks', 'Recovery candidates']) {
    expect(details.getByText(label).nextElementSibling?.textContent).toMatch(/^\d$/)
  }
  await user.click(screen.getByRole('button', { name: 'Lifecycle' }))
  const lifecycle = within(details.getByRole('region', { name: 'File retention and deletion requests' }))
  expect(lifecycle.getByText('You may submit a deletion request. Its retained or blocked outcome is recorded immediately; no future automatic deletion is scheduled.')).toBeTruthy()
  expect(lifecycle.getByText('This operation preserves originals, historical versions and backups without deleting or hiding files. Historical artifact availability requires separate verification.')).toBeTruthy()
  expect(lifecycle.getByRole('button', { name: 'Submit deletion request' }).hasAttribute('disabled')).toBe(false)
  expect(await lifecycle.findByText('No deletion requests yet.')).toBeTruthy()
  expect(lifecycle.getByText('0 deletion requests')).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
  const historyReads = fetch.mock.calls.filter(([url]) => url.includes('/lifecycle/deletion-requests'))
  expect(historyReads).toHaveLength(1)
  expect(historyReads[0][0]).toBe('/api/v1/projects/p1/files/f0/lifecycle/deletion-requests?page=1&page_size=10')
  expect(fetch.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true)
  expect(screen.queryByText(/legacy_excel|metadata_revision|internal_testing_keep|f0/)).toBeNull()
})

test('switching projects isolates late details and clears drafts; logout clears visible data', async () => {
  const fetch = libraryApi()
  const original = fetch.getMockImplementation()!
  let finish!: (response: Response) => void
  fetch.mockImplementation(async (url, init) => url === '/api/v1/projects/p1/files/f0/details'
    ? new Promise(resolve => { finish = resolve }) : original(url, init))
  const user = userEvent.setup()
  const view = render(<ProjectResources {...props} section="files" />)
  await user.click(await screen.findByRole('button', { name: `文件详情 ${files[0].filename}` }))
  view.rerender(<ProjectResources {...props} projectId="p2" section="files" />)
  await act(async () => { finish(Response.json(detail)) })
  expect(screen.queryByLabelText('原始数据')).toBeNull()
  await user.click(await screen.findByRole('button', { name: `文件详情 ${files[0].filename}` }))
  await user.click(await screen.findByLabelText('原始数据'))
  act(() => clearApiSession())
  expect(screen.queryByLabelText('原始数据')).toBeNull()
  expect(screen.queryByRole('button', { name: `预览 ${files[0].filename}` })).toBeNull()
})

test('lost project access clears all file information', async () => {
  const fetch = libraryApi()
  const original = fetch.getMockImplementation()!
  fetch.mockImplementation(async (url, init) => url.endsWith('/details')
    ? Response.json({ detail: { code: 'project_not_found' } }, { status: 404 }) : original(url, init))
  const user = userEvent.setup()
  render(<ProjectResources {...props} section="files" />)
  await user.click(await screen.findByRole('button', { name: `文件详情 ${files[0].filename}` }))
  expect((await screen.findByRole('alert')).textContent).toContain('项目不存在或无权访问')
  expect(screen.queryByRole('button', { name: `预览 ${files[0].filename}` })).toBeNull()
})

test('file library reads only while its workspace is visible', async () => {
  const fetch = libraryApi()
  const view = render(<ProjectResources {...props} section="files" active={false} />)
  expect(fetch.mock.calls.some(([url]) => url.endsWith('/files'))).toBe(false)
  expect(fetch.mock.calls.some(([url]) => url.includes('/files?page='))).toBe(false)
  view.rerender(<ProjectResources {...props} section="files" active />)
  await screen.findByRole('button', { name: `文件详情 ${files[0].filename}` })
  expect(fetch.mock.calls.filter(([url]) => url.includes('/files?page='))).toHaveLength(1)
})

test('keyboard pagination retains a usable focus target after page loading', async () => {
  libraryApi()
  const user = userEvent.setup()
  render(<ProjectResources {...props} section="files" />)
  const next = await screen.findByRole('button', { name: '下一页' })
  next.focus()
  await user.keyboard('{Enter}')
  await screen.findByRole('button', { name: `文件详情 ${files[5].filename}` })
  expect(document.activeElement).toBe(next)
  await user.keyboard('{Shift>}{Tab}{/Shift}{Enter}')
  await screen.findByRole('button', { name: `文件详情 ${files[0].filename}` })
})

test('a network save failure retains choices and does not clear the existing metadata', async () => {
  libraryApi(async () => { throw new TypeError('offline') })
  const user = userEvent.setup()
  render(<ProjectResources {...props} section="files" />)
  await user.click(await screen.findByRole('button', { name: `文件详情 ${files[0].filename}` }))
  await user.click(await screen.findByLabelText('修订材料'))
  await user.click(screen.getByRole('button', { name: '保存用途' }))
  await screen.findByRole('alert')
  expect((screen.getByLabelText('修订材料') as HTMLInputElement).checked).toBe(true)
  expect(screen.getByText('文件引用汇总')).toBeTruthy()
})

test('purpose timeout releases the form even if the pending response ignores abort', async () => {
  libraryApi(async () => new Promise<Response>(() => {}))
  const user = userEvent.setup()
  render(<ProjectResources {...props} section="files" />)
  await user.click(await screen.findByRole('button', { name: `文件详情 ${files[0].filename}` }))
  await user.click(await screen.findByLabelText('原始数据'))
  vi.useFakeTimers()
  fireEvent.submit(screen.getByRole('button', { name: '保存用途' }).closest('form')!)
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000) })
  expect(screen.getByRole('alert').textContent).toContain('保存用途超时')
  expect(screen.getByRole('button', { name: '重新读取文件详情' }).hasAttribute('disabled')).toBe(false)
  expect((screen.getByLabelText('原始数据') as HTMLInputElement).checked).toBe(true)
})

test('reread shows the latest saved purposes alongside the preserved local draft', async () => {
  const fetch = libraryApi(async () => Response.json({ detail: { code: 'file_metadata_conflict' } }, { status: 409 }))
  const original = fetch.getMockImplementation()!
  let reads = 0
  fetch.mockImplementation(async (url, init) => url.endsWith('/details')
    ? Response.json({ ...detail, metadata_revision: ++reads, purposes: reads > 1 ? ['figure'] : [] }) : original(url, init))
  const user = userEvent.setup()
  render(<ProjectResources {...props} section="files" />)
  await user.click(await screen.findByRole('button', { name: `文件详情 ${files[0].filename}` }))
  await user.click(await screen.findByLabelText('原始数据'))
  await user.click(screen.getByRole('button', { name: '保存用途' }))
  await screen.findByRole('alert')
  await user.click(screen.getByRole('button', { name: '重新读取文件详情' }))
  await screen.findByText('已保存用途：图表资料')
  expect((screen.getByLabelText('原始数据') as HTMLInputElement).checked).toBe(true)
  expect((screen.getByLabelText('图表资料') as HTMLInputElement).checked).toBe(false)
})

test('late detail GET cannot roll back successful purpose revision or the next save', async () => {
  let finishSave!: (response: Response) => void
  let finishRead!: (response: Response) => void
  let writes = 0
  const fetch = libraryApi(async () => ++writes === 1 ? new Promise(resolve => { finishSave = resolve })
    : Response.json({ ...detail, metadata_revision: 3, purposes: ['raw_data', 'figure'] }))
  const original = fetch.getMockImplementation()!
  let reads = 0
  fetch.mockImplementation(async (url, init) => url.endsWith('/details')
    ? ++reads === 1 ? Response.json(detail) : new Promise(resolve => { finishRead = resolve }) : original(url, init))
  const user = userEvent.setup()
  const view = render(<ProjectResources {...props} section="files" />)
  await user.click(await screen.findByRole('button', { name: `文件详情 ${files[0].filename}` }))
  await user.click(await screen.findByLabelText('原始数据'))
  await user.click(screen.getByRole('button', { name: '保存用途' }))
  view.rerender(<ProjectResources {...props} section="analysis" />)
  view.rerender(<ProjectResources {...props} section="files" />)
  await waitFor(() => expect(reads).toBe(2))
  await act(async () => { finishSave(Response.json({ ...detail, metadata_revision: 2, purposes: ['raw_data'] })) })
  await act(async () => { finishRead(Response.json({ ...detail, references: { ...detail.references, tasks: 99 } })) })
  expect(screen.getByText('已保存用途：原始数据')).toBeTruthy()
  expect(screen.getByText('任务引用').nextElementSibling?.textContent).toBe('99')
  expect((screen.getByLabelText('原始数据') as HTMLInputElement).checked).toBe(true)
  await user.click(screen.getByLabelText('图表资料'))
  await user.click(screen.getByRole('button', { name: '保存用途' }))
  await screen.findByText('文件用途已保存。')
  const requests = fetch.mock.calls.filter(([url]) => url.endsWith('/purposes'))
  expect(JSON.parse(requests[1][1]!.body as string)).toEqual({ expected_revision: 2, purposes: ['raw_data', 'figure'] })
})

test('late page GET cannot roll back saved purposes when the file was on another page', async () => {
  let finishSave!: (response: Response) => void
  let finishPage!: (response: Response) => void
  const fetch = libraryApi(async () => new Promise(resolve => { finishSave = resolve }))
  const original = fetch.getMockImplementation()!
  let firstPageReads = 0
  fetch.mockImplementation(async (url, init) => url.includes('/files?page=1&') && ++firstPageReads > 2
    ? new Promise(resolve => { finishPage = resolve }) : original(url, init))
  const user = userEvent.setup()
  render(<ProjectResources {...props} section="files" />)
  await user.click(await screen.findByRole('button', { name: `文件详情 ${files[0].filename}` }))
  await user.click(await screen.findByLabelText('原始数据'))
  await user.click(screen.getByRole('button', { name: '保存用途' }))
  await user.click(screen.getByRole('button', { name: /^(返回文件列表|已上传文件)$/ }))
  await user.click(await screen.findByRole('button', { name: '下一页' }))
  await screen.findByRole('button', { name: `文件详情 ${files[5].filename}` })
  await user.click(screen.getByRole('button', { name: '上一页' }))
  await act(async () => { finishSave(Response.json({ ...detail, metadata_revision: 2, purposes: ['raw_data'] })) })
  await act(async () => { finishPage(Response.json({ items: files.slice(0, 5).map(file => ({ ...file,
    purposes: [], metadata_revision: 1, uploader_recorded: false })), total: files.length, page: 1, page_size: 5 })) })
  const row = (await screen.findByRole('button', { name: `文件详情 ${files[0].filename}` })).closest('li')!
  expect(within(row).getByText('原始数据')).toBeTruthy()
})

test('saved preview gives feedback beside the clicked file and scrolls to the completed preview', async () => {
  let finish!: (response: Response) => void
  api(async () => Response.json(files), () => new Promise(resolve => { finish = resolve }))
  const scroll = vi.fn()
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scroll })
  const user = userEvent.setup()
  render(<ProjectResources {...props} section="files" />)
  const preview = await screen.findByRole('button', { name: `预览 ${files[0].filename}` })
  const row = preview.closest('li')!
  await user.click(preview)
  expect(within(row).getByRole('status', { hidden: true }).textContent).toContain('正在读取预览')
  await act(async () => { finish(Response.json(workbook)) })
  expect(row.getAttribute('aria-current')).toBe('true')
  expect(within(row).getByRole('status', { hidden: true }).textContent).toContain('当前预览')
  expect(scroll).toHaveBeenCalledWith({ block: 'start', behavior: 'auto' })
  expect(scroll.mock.instances.at(-1)).toBe(screen.getByRole('table').closest('.preview-panel'))
})

test('preview completion in a hidden section does not move the visible page and remains available on return', async () => {
  let finish!: (response: Response) => void
  api(async () => Response.json(files), () => new Promise(resolve => { finish = resolve }))
  const scroll = vi.fn()
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scroll })
  const user = userEvent.setup()
  const view = render(<ProjectResources {...props} section="files" />)
  await user.click(await screen.findByRole('button', { name: `预览 ${files[0].filename}` }))
  view.rerender(<ProjectResources {...props} section="analysis" />)
  await act(async () => { finish(Response.json(workbook)) })
  expect(scroll).not.toHaveBeenCalled()
  view.rerender(<ProjectResources {...props} section="files" />)
  expect(screen.getByRole('table')).toBeTruthy()
  expect(scroll).not.toHaveBeenCalled()
})

test('saved preview failure gives a short row status, one detailed alert and a working retry', async () => {
  let attempts = 0
  api(async () => Response.json(files), async () => {
    if (++attempts === 1) throw new TypeError('offline')
    return Response.json(workbook)
  })
  const user = userEvent.setup()
  render(<ProjectResources {...props} section="files" />)
  const preview = await screen.findByRole('button', { name: `预览 ${files[0].filename}` })
  const row = preview.closest('li')!
  await user.click(preview)
  expect((await within(row).findByRole('status', { hidden: true })).textContent).toBe('读取预览失败。')
  expect(screen.getAllByRole('alert')).toHaveLength(1)
  expect(screen.getByRole('alert').textContent).toContain('无法连接后端')
  expect(row.getAttribute('aria-current')).toBeNull()
  await user.click(screen.getByRole('button', { name: '重新读取预览' }))
  await screen.findByRole('table')
  expect(within(row).queryByRole('alert')).toBeNull()
  expect(row.getAttribute('aria-current')).toBe('true')
})

test('batch file validation preserves the saved preview without scrolling or exposing a single-file upload', async () => {
  api(async () => Response.json(files))
  const scroll = vi.fn()
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scroll })
  const user = userEvent.setup({ applyAccept: false })
  render(<ProjectResources {...props} section="files" />)
  const preview = await screen.findByRole('button', { name: `预览 ${files[0].filename}` })
  await user.click(preview)
  await screen.findByRole('table')
  expect(scroll).toHaveBeenCalledOnce()
  await user.click(screen.getByRole('button', { name: /^(返回文件列表|已上传文件)$/ }))
  await user.click(screen.getByRole('button', { name: '上传文件' }))
  await user.upload(screen.getByLabelText('批量选择 Excel / Word / PDF / 图片 文件'), new File(['bad'], 'invalid.xls'))
  expect(await screen.findByText(/仅支持 .xlsx/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: '单份 Excel 预览' })).toBeNull()
  expect(screen.queryByRole('button', { name: '上传并预览', hidden: true })).toBeNull()
  expect(screen.getByRole('button', { name: `预览 ${files[0].filename}`, hidden: true }).closest('li')!.getAttribute('aria-current')).toBe('true')
  expect(scroll).toHaveBeenCalledOnce()
})

test('batch completion preserves the opened sheet and purpose draft without opening the new file',async()=>{
 const fetch=libraryApi();const original=fetch.getMockImplementation()!;let snapshot:Record<string,unknown>|null=null
 fetch.mockImplementation(async(url:string,init?:RequestInit)=>{
  if(url.endsWith('/preview'))return Response.json({...workbook,sheets:[...workbook.sheets,{...workbook.sheets[0],name:'第二张表',preview_rows:[[42]]}]})
  if(url.endsWith('/file-batches')&&init?.method==='POST'){
   const body=JSON.parse(String(init.body));snapshot={id:'b1',project_id:'p1',created_at:'2026-10-10T00:00:00Z',revision:1,items:body.items.map((i:{client_id:string;filename:string;size_bytes:number},ordinal:number)=>({id:i.client_id,ordinal,filename:i.filename,size_bytes:i.size_bytes,status:'pending',file_id:null,task:null,error:null}))};return Response.json(snapshot)
  }
  if(url.includes('/items/')){const items=(snapshot!.items as Record<string,unknown>[]).map(i=>({...i,status:'parsed',file_id:'new-file'}));snapshot={...snapshot,revision:4,items};return Response.json(items[0])}
  if(url.endsWith('/file-batches/b1'))return Response.json(snapshot)
  if(url.includes('/file-batches?'))return Response.json({items:snapshot?[snapshot]:[],total:snapshot?1:0,page:1,page_size:5})
  return original(url,init)
 });const user=userEvent.setup();render(<ProjectResources {...props} section="files"/>);
 await user.click(await screen.findByRole('button',{name:`预览 ${files[0].filename}`}));await screen.findByRole('table');await user.selectOptions(screen.getByLabelText('工作表'),'1');
 await user.click(screen.getByRole('button',{name:'文件详情'}));await user.click(await screen.findByRole('checkbox',{name:'原始数据'}));
 await user.click(screen.getByRole('button',{name:/^(返回文件列表|已上传文件)$/}));await user.click(screen.getByRole('button',{name:'上传文件'}));
 await user.upload(screen.getByLabelText('批量选择 Excel / Word / PDF / 图片 文件'),new File(['a'],'new.xlsx'));await user.click(screen.getByRole('button',{name:'开始上传'}));await screen.findByText(/解析完成/);
 expect((screen.getByLabelText('工作表') as HTMLSelectElement).value).toBe('1');expect(screen.getByRole('table',{hidden:true}).textContent).toContain('42');
 await user.click(screen.getByRole('button',{name:/^(返回文件列表|已上传文件)$/}));await user.click(await screen.findByRole('button',{name:`文件详情 ${files[0].filename}`}));
 expect((await screen.findByRole('checkbox',{name:'原始数据'}) as HTMLInputElement).checked).toBe(true);expect(fetch.mock.calls.filter(([url])=>url.endsWith('/preview'))).toHaveLength(1)
})

test('materials list separates uploads and retains the selected local file on return', async () => {
  libraryApi()
  const user = userEvent.setup()
  render(<ProjectResources {...props} section="files" />)
  await screen.findByRole('button', { name: `文件详情 ${files[0].filename}` })
  expect(screen.queryByLabelText('批量选择 Excel / Word / PDF / 图片 文件')).toBeNull()
  await user.click(screen.getByRole('button', { name: '上传文件' }))
  await user.upload(screen.getByLabelText('批量选择 Excel / Word / PDF / 图片 文件'), new File(['a'], 'draft.xlsx'))
  await user.click(screen.getByRole('button', { name: '已上传文件' }))
  expect(screen.queryByRole('button', { name: '开始上传' })).toBeNull()
  await user.click(screen.getByRole('button', { name: '上传文件' }))
  expect((screen.getByLabelText('批量选择 Excel / Word / PDF / 图片 文件') as HTMLInputElement).files?.[0].name).toBe('draft.xlsx')
  await user.click(screen.getByRole('button', { name: '组学与生信数据包' }))
  await user.upload(screen.getByLabelText('选择生信文件'), new File(['cells'], 'matrix.csv'))
  await user.click(screen.getByRole('button', { name: '表格、报告与图片' }))
  expect((screen.getByLabelText('批量选择 Excel / Word / PDF / 图片 文件') as HTMLInputElement).files?.[0].name).toBe('draft.xlsx')
  await user.click(screen.getByRole('button', { name: '组学与生信数据包' }))
  expect((screen.getByLabelText('选择生信文件') as HTMLInputElement).files?.[0].name).toBe('matrix.csv')
})

test('material details replace the list and preserve page and purpose draft through task views', async () => {
  libraryApi()
  const user = userEvent.setup()
  render(<ProjectResources {...props} section="files" />)
  await user.click(await screen.findByRole('button', { name: '下一页' }))
  await user.click(await screen.findByRole('button', { name: `文件详情 ${files[5].filename}` }))
  await user.click(await screen.findByRole('checkbox', { name: '原始数据' }))
  expect(screen.queryByRole('button', { name: '下一页' })).toBeNull()
  await user.click(screen.getByRole('button', { name: '生命周期' }))
  expect(screen.queryByRole('button', { name: '保存用途' })).toBeNull()
  await user.click(screen.getByRole('button', { name: '返回文件信息' }))
  expect((screen.getByRole('checkbox', { name: '原始数据' }) as HTMLInputElement).checked).toBe(true)
  await user.click(screen.getByRole('button', { name: /^(返回文件列表|已上传文件)$/ }))
  await screen.findByRole('button', { name: `文件详情 ${files[5].filename}` })
  expect(screen.queryByRole('button', { name: `文件详情 ${files[0].filename}` })).toBeNull()
  await user.click(screen.getByRole('button', { name: `文件详情 ${files[5].filename}` }))
  expect((await screen.findByRole('checkbox', { name: '原始数据' }) as HTMLInputElement).checked).toBe(true)
})

test('direct material detail is checked by the backend and clears the whole resource scope on denial', async () => {
  const fetch = libraryApi()
  const original = fetch.getMockImplementation()!
  fetch.mockImplementation(async (url, init) => url.endsWith('/files/forbidden/details')
    ? Response.json({ detail: 'Forbidden' }, { status: 403 }) : original(url, init))
  render(<ProjectResources {...props} section="files" resourceNavigation={{ view: 'detail', fileId: 'forbidden' }} />)
  expect((await screen.findByRole('alert')).textContent).toContain('项目不存在或无权访问')
  expect(screen.queryByRole('button', { name: '上传文件' })).toBeNull()
  expect(screen.queryByRole('checkbox', { name: '原始数据' })).toBeNull()
})
