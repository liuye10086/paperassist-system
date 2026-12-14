import '../../features/projects/ProjectResources'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import ProjectWorkspace from '../../features/projects/ProjectWorkspace'
import { clearApiSession, setApiSession } from '../../shared/api/client'
import { summaryFixture } from '../fixtures/summaryFixture'
import { filePageFixture } from '../fixtures/filePageFixture'
import { workflowStateFixture } from '../fixtures/workflowStateFixture'

// Keep permission requests, saved previews and all three download components real.
// Only replace the expensive configuration flow with saved-result assembly.
vi.mock('../../features/analysis/AnalysisSetup', async () => {
  const { default: BoxplotFigure } = await import('../../features/figures/BoxplotFigure')
  const { default: WordReport } = await import('../../features/reports/WordReport')
  const onBusyChange = () => {}
  return { default: ({ projectId }: { projectId: string }) => {
    const base = `/api/v1/projects/${projectId}/files/f1`
    return <section aria-label="已保存分析">
      <p>统计内容 {projectId}</p><label>分析草稿<input defaultValue={`草稿 ${projectId}`} /></label>
      <BoxplotFigure base={base} runId="run" revision={1} canGenerate={false} disabled={false} onBusyChange={onBusyChange} />
      <WordReport base={base} runId="run" revision={1} figureId="figure" explanationId="explanation" canGenerate={false} disabled={false} onBusyChange={onBusyChange} />
    </section>
  } }
})
vi.mock('../../features/explanations/AnalysisExplanation', () => ({ default: () => <p>已保存解释内容</p> }))

const project = { id: 'p1', name: '药学项目', research_topic: '分组比较', project_type: 'sci' as const, file_count: 1,
  created_at: '2026-09-29T10:00:00Z', updated_at: '2026-09-29T10:00:00Z' }
const other = { ...project, id: 'p2', name: '对照项目', file_count: 0 }
const file = { id: 'f1', filename: '实验.xlsx', file_type: 'xlsx', size_bytes: 123, uploaded_at: project.created_at, parse_status: 'parsed', error: null }
const preview = { filename: file.filename, sheets: [{ name: '数据', columns: ['组别', '数值'], row_count: 1,
  column_count: 2, preview_rows: [['A', 10]], warnings: [] }] }
const figure = { id: 'figure', analysis_run_id: 'run', setup_revision: 1, title: '已保存箱线图', caption: '完整记录',
  x_label: '组别', y_label: '数值', source_sha256: 'source', sha256: 'image', created_at: project.created_at,
  engine: { id: 'boxplot-v1', provider: 'openai_code_interpreter', model: 'model' }, verification: { status: 'matched', note: '核对一致' } }
const report = { id: 'report', analysis_run_id: 'run', figure_id: 'figure', explanation_id: 'explanation', setup_revision: 1,
  filename: '分析报告.docx', size_bytes: 12, source_sha256: 'source', figure_sha256: 'image', sha256: 'report',
  input_sha256: 'input', created_at: project.created_at, language: 'zh-CN', engine: { id: 'report-v1', python_docx: 'test' } }
const missing = () => Response.json({ detail: { code: 'project_not_found', message: '项目不存在或无权访问。' } }, { status: 404 })
const base = '/api/v1/projects/p1'
const downloads = [
  { label: '下载 实验.xlsx', endpoint: `${base}/files/f1/download`, filename: file.filename },
  { label: '下载箱线图 PNG', endpoint: `${base}/files/f1/analysis-runs/run/boxplot/image?download=true`, filename: '箱线图.png' },
  { label: '下载 Word 报告', endpoint: `${base}/files/f1/analysis-runs/run/report/report/download`, filename: report.filename },
]

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
// Override individual requests, never the api module or Response permission parsing.
function api() {
  let items = [project, other]
  let override: (url: string, init?: RequestInit) => Response | Promise<Response> | undefined = () => undefined
  const fetch = vi.fn(async (url: string, init?: RequestInit): Promise<Response> => {
    const result = override(url, init)
    if (result !== undefined) return result
    const summaryProject = items.find(item => url.startsWith(`/api/v1/projects/${item.id}/summary?`))
    if (summaryProject) return Response.json(summaryFixture(summaryProject.id, summaryProject.project_type))
    const flowProject = items.find(item => url === `/api/v1/projects/${item.id}/workflow-state`)
    if (flowProject) return Response.json(workflowStateFixture(flowProject, { services: ['analysis'], resultsAvailable: flowProject.id === project.id }))
    if (url.endsWith('/research-intake')) return Response.json({ current_requirement: { id: 'req1', version: 1, content: { schema_version: 1, services: ['analysis'] } } })
    const path = new URL(url, 'http://localhost')
    if (path.pathname === '/api/v1/projects') return Response.json({ items, total: items.length,
      page: Number(path.searchParams.get('page')), page_size: Number(path.searchParams.get('page_size')) })
    if (url === base || url === '/api/v1/projects/p2') return Response.json(url === base ? project : other)
    if (url === '/api/v1/excel/config') return Response.json({ max_upload_bytes: 10485760, preview_row_limit: 20 })
    if (url === '/api/v1/ai/plot-config') return Response.json({ configured: false, model: null, message: '测试不调用模型' })
    if (url.endsWith('/files')) return Response.json(url.startsWith(base) ? [file] : [])
    if (url.includes('/files?page=')) return Response.json(filePageFixture(url, url.startsWith(base) ? [file] : []))
    if (url.endsWith('/preview')) return Response.json(preview)
    if (url.endsWith('/boxplot')) return Response.json({ current_revision: 1, is_current: true, figure, job: null })
    if (url.endsWith('/report')) return Response.json({ current_revision: 1, is_current: true, ready: true, issues: [], report })
    if (downloads.some(item => item.endpoint === url)) return new Response(`bytes:${url}`)
    throw new Error(`Unexpected API: ${url}`)
  })
  vi.stubGlobal('fetch', fetch)
  return { fetch, override: (handler: typeof override) => { override = handler }, removeProject: () => { items = [other] } }
}

beforeEach(() => { window.history.replaceState(null, '', '/'); setApiSession('integration-csrf') })
afterEach(() => { cleanup(); clearApiSession(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })

async function open(name = project.name) {
  const user = userEvent.setup()
  if (!screen.queryByRole('button', { name: `打开项目 ${name}` })) await user.click(screen.getByRole('button', { name: '我的项目' }))
  await user.click(await screen.findByRole('button', { name: `打开项目 ${name}` }))
  await screen.findByRole('heading', { name })
  return user
}
const sidebar = () => within(screen.getByRole('complementary', { name: '主要导航' }))
async function navigateSection(user: ReturnType<typeof userEvent.setup>, label: '项目文件' | '数据分析') {
  const nav = sidebar()
  if (!nav.queryByRole('button', { name: label })) {
    const group = nav.getByRole<HTMLButtonElement>('button', { name: label === '项目文件' ? '材料准备' : '分析与成果' })
    await waitFor(() => expect(group.disabled).toBe(false))
    await user.click(group)
  } else {
    await user.click(nav.getByRole('button', { name: label }))
  }
  await act(() => vi.dynamicImportSettled())
  if (label === '数据分析' && !screen.queryByRole('region', { name: '已保存分析' })) {
    await user.click(await screen.findByRole('button', { name: /表格数据与统计/ }))
    await act(() => vi.dynamicImportSettled())
  }
  if (label === '项目文件') await user.click(await screen.findByRole('button', { name: '已上传文件' }))
}
async function savedWorkspace() {
  const user = await open()
  await navigateSection(user, '项目文件')
  await user.click(await screen.findByRole('button', { name: `预览 ${file.filename}` }))
  await screen.findByRole('cell', { name: '10' })
  await navigateSection(user, '数据分析')
  await screen.findByRole('link', { name: '下载 Word 报告' })
  await screen.findByAltText(figure.title)
  fireEvent.change(screen.getByLabelText('分析草稿'), { target: { value: '不能泄露的草稿' } })
  return user
}
async function showDownload(user: ReturnType<typeof userEvent.setup>, download: typeof downloads[number]) {
  await navigateSection(user, download.endpoint === downloads[0].endpoint ? '项目文件' : '数据分析')
}
async function expectCleared() {
  await screen.findByRole('button', { name: '重试打开项目' })
  expect(sidebar().queryByRole('button', { name: project.name })).toBeNull()
  expect(screen.queryByRole('heading', { name: project.name })).toBeNull()
  expect(screen.queryByLabelText('选择 Excel 文件')).toBeNull()
  expect(screen.queryByRole('button', { name: `预览 ${file.filename}` })).toBeNull()
  expect(screen.queryByRole('cell', { name: '10' })).toBeNull()
  expect(screen.queryByLabelText('分析草稿')).toBeNull()
  expect(screen.queryByText('统计内容 p1')).toBeNull()
  expect(screen.queryByText('已保存解释内容')).toBeNull()
  expect(screen.queryByLabelText('当前项目工作区')).toBeNull()
  expect(screen.queryByRole('region', { name: '项目任务概览' })).toBeNull()
  expect(screen.queryByRole('region', { name: '图表与报告' })).toBeNull()
  expect(screen.queryByAltText(figure.title)).toBeNull()
  for (const download of downloads) expect(screen.queryByRole('link', { name: download.label })).toBeNull()
  expect(window.location.hash).toBe('#workspace=home')
  expect(screen.queryByRole('button', { name: `打开项目 ${project.name}` })).toBeNull()
}

test('summary project 404 clears the whole workspace and file preview', async () => {
  const mock = api()
  render(<ProjectWorkspace />)
  const user = await savedWorkspace()
  await user.click(screen.getByRole('button', { name: '第 1 步：项目资料' }))
  await user.click(screen.getByRole('tab', { name: '进展记录' }))
  const summary = within(screen.getByRole('region', { name: '项目任务概览' }))
  await summary.findByText('期刊目标适配与投稿进展')
  mock.removeProject()
  mock.override(url => url.includes('/p1/summary?') ? missing() : undefined)
  await user.click(summary.getByRole('button', { name: '刷新项目摘要' }))
  await expectCleared()
})

test.each([404, 410])('ordinary resource %s preserves the selected project, draft and saved analysis', async status => {
  const mock = api(); render(<ProjectWorkspace />)
  const user = await savedWorkspace()
  mock.override(url => url.endsWith('/preview')
    ? Response.json({ detail: { code: status === 404 ? 'file_not_found' : 'file_missing', message: '普通资源不可用' } }, { status }) : undefined)
  await navigateSection(user, '项目文件')
  await user.click(screen.getByRole('button', { name: `预览 ${file.filename}` }))
  await screen.findByText(status === 404 ? '当前项目中没有此文件。' : '原始文件已缺失，请恢复数据目录或重新上传。')
  expect(screen.queryByText('普通资源不可用')).toBeNull()
  expect(sidebar().getByRole('button', { name: project.name })).toBeTruthy()
  await navigateSection(user, '数据分析')
  expect((screen.getByLabelText('分析草稿') as HTMLInputElement).value).toBe('不能泄露的草稿')
  expect(screen.getByAltText(figure.title)).toBeTruthy()
  expect(screen.getByRole('link', { name: '下载 Word 报告' })).toBeTruthy()
  expect(new URLSearchParams(window.location.hash.slice(1)).get('project')).toBe('p1')
  expect(screen.queryByRole('button', { name: '重试打开项目' })).toBeNull()
})

test.each(downloads)('$label project 404 clears the complete workspace and hash', async download => {
  const mock = api(); render(<ProjectWorkspace />); const user = await savedWorkspace()
  mock.removeProject(); mock.override(url => url === download.endpoint ? missing() : undefined)
  await showDownload(user, download)
  await user.click(screen.getByRole('link', { name: download.label }))
  await expectCleared()
  expect(mock.fetch.mock.calls.some(([url]) => url === download.endpoint)).toBe(true)
})

test.each(downloads)('$label downloads real bytes and its filename without generation', async download => {
  const mock = api(); const create = vi.fn((_blob: Blob) => 'blob:integration'); const revoke = vi.fn()
  vi.stubGlobal('URL', class extends URL { static createObjectURL = create; static revokeObjectURL = revoke })
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    expect(this.download).toBe(download.filename)
  })
  render(<ProjectWorkspace />); const user = await open()
  await showDownload(user, download)
  fireEvent.click(await screen.findByRole('link', { name: download.label }))
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
  expect(await create.mock.calls[0][0].text()).toBe(`bytes:${download.endpoint}`)
  expect(revoke).toHaveBeenCalledWith('blob:integration'); expect(click).toHaveBeenCalledTimes(1)
  const request = mock.fetch.mock.calls.find(([url]) => url === download.endpoint)
  expect(request?.[1]?.credentials).toBe('same-origin')
  expect(request?.[1]?.signal).toBeInstanceOf(AbortSignal)
  expect(mock.fetch.mock.calls.every(([, init]) => !init?.method)).toBe(true)
})

test('PNG image failure rechecks the project and clears all saved content on precise project 404', async () => {
  const mock = api(); render(<ProjectWorkspace />); await savedWorkspace()
  mock.removeProject(); mock.override(url => url === base ? missing() : undefined)
  fireEvent.error(screen.getByAltText(figure.title))
  await expectCleared()
  expect(mock.fetch.mock.calls.filter(([url]) => url === base)).toHaveLength(2)
  expect(mock.fetch.mock.calls.every(([, init]) => !init?.method)).toBe(true)
})

test('a successful list requested before project loss cannot restore the invalid project', async () => {
  const mock = api(); const pending = deferred<Response>(); render(<ProjectWorkspace />)
  const user = await savedWorkspace()
  let pendingIssued = false
  mock.override(url => {
    if (url.includes('q=stale') && !pendingIssued) { pendingIssued = true; return pending.promise }
    return url === downloads[0].endpoint ? missing() : undefined
  })
  await user.click(screen.getByRole('button', { name: '我的项目' }))
  await user.type(screen.getByLabelText('搜索项目名称'), 'stale')
  await user.click(screen.getByRole('button', { name: '搜索项目' }))
  await waitFor(() => expect(mock.fetch.mock.calls.some(([url]) => url.includes('q=stale'))).toBe(true))
  await showDownload(user, downloads[0])
  mock.removeProject(); await user.click(screen.getByRole('link', { name: downloads[0].label }))
  await expectCleared()
  await act(async () => { pending.resolve(Response.json({ items: [project], total: 1, page: 1, page_size: 5 })) })
  await expectCleared()
})

test('successful preview body consumed before loss cannot revive cleared private content', async () => {
  const mock = api(); const body = deferred<typeof preview>(); const started = deferred<void>()
  render(<ProjectWorkspace />); const user = await savedWorkspace()
  const response = Response.json(preview)
  vi.spyOn(response, 'json').mockImplementation(() => { started.resolve(undefined); return body.promise })
  mock.override(url => url.endsWith('/preview') ? response : url === downloads[0].endpoint ? missing() : undefined)
  await navigateSection(user, '项目文件')
  await user.click(screen.getByRole('button', { name: `预览 ${file.filename}` })); await started.promise
  await user.click(screen.getByRole('button', { name: '已上传文件' }))
  mock.removeProject(); await user.click(screen.getByRole('link', { name: downloads[0].label })); await expectCleared()
  await act(async () => { body.resolve(preview) }); await expectCleared()
})

test('A to B to A rejects the first A detail body instead of overwriting fresh metadata', async () => {
  const mock = api(); const body = deferred<typeof project>(); const started = deferred<void>()
  const old = Response.json(project); vi.spyOn(old, 'json').mockImplementation(() => { started.resolve(undefined); return body.promise })
  let reads = 0
  mock.override(url => url === base && reads++ === 0 ? old : undefined)
  render(<ProjectWorkspace />); const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: `打开项目 ${project.name}` })); await started.promise
  await open(other.name); await open()
  await navigateSection(user, '数据分析')
  expect(screen.getByRole('textbox', { name: '分析草稿' })).toBeTruthy()
  await act(async () => { body.resolve({ ...project, name: '迟到旧项目名称' }) })
  expect(sidebar().queryByRole('button', { name: '迟到旧项目名称' })).toBeNull()
  expect(sidebar().getByRole('button', { name: project.name })).toBeTruthy()
  expect(new URLSearchParams(window.location.hash.slice(1)).get('project')).toBe('p1')
})

test('A to B to A ignores a first-instance project 404 whose clone body arrives late', async () => {
  const mock = api(); const cloneBody = deferred<unknown>(); const started = deferred<void>()
  const old = missing(); const clone = old.clone()
  vi.spyOn(clone, 'json').mockImplementation(() => { started.resolve(undefined); return cloneBody.promise })
  vi.spyOn(old, 'clone').mockReturnValue(clone)
  const listRoute = '#project=p1&section=files'
  window.history.replaceState(null, '', listRoute)
  mock.override(url => url.endsWith('/preview') ? old : undefined)
  render(<ProjectWorkspace />)
  fireEvent.click(await screen.findByRole('button', { name: `预览 ${file.filename}` }))
  await started.promise

  window.history.pushState(null, '', '#project=p2')
  fireEvent.popState(window)
  await screen.findByRole('heading', { name: other.name })
  mock.override(() => undefined)
  window.history.pushState(null, '', listRoute)
  fireEvent.popState(window)
  await act(() => vi.dynamicImportSettled())
  await screen.findByRole('button', { name: '已上传文件' })
  fireEvent.click(await screen.findByRole('button', { name: `预览 ${file.filename}` }))
  await screen.findByRole('cell', { name: '10' })
  await act(async () => { cloneBody.resolve({ detail: { code: 'project_not_found' } }) })
  expect(sidebar().getByRole('button', { name: project.name })).toBeTruthy()
  expect(screen.getByRole('cell', { name: '10' })).toBeTruthy()
  expect(new URLSearchParams(window.location.hash.slice(1)).get('project')).toBe('p1')
  expect(screen.queryByRole('button', { name: '重试打开项目' })).toBeNull()
})
