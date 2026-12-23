import '../preloadWorkspaces'
import { afterEach, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../../app/App'
import AuthBoundary from '../../features/auth/AuthBoundary'
import ProjectWorkspace from '../../features/projects/ProjectWorkspace'
import type { Project } from '../../features/projects/projectTypes'
import { summaryFixture } from '../fixtures/summaryFixture'
import { filePageFixture } from '../fixtures/filePageFixture'
import { batchUploadFixture } from '../fixtures/batchUploadFixture'
import { workflowStateFixture } from '../fixtures/workflowStateFixture'

afterEach(() => { cleanup(); sessionStorage.clear(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })

const project: Project = { id: 'p1', name: '药学项目', research_topic: '分组比较', project_type: 'research', file_count: 1,
  created_at: '2026-09-29T10:00:00Z', updated_at: '2026-09-29T10:00:00Z' }
const record = { id: 'f1', project_id: 'p1', filename: '实验.xlsx', file_type: 'xlsx', size_bytes: 123,
  sha256: 'a'.repeat(64), uploaded_at: '2026-09-29T10:00:00Z', parse_status: 'parsed', error: null }
const bioOriginal = { ...record, id: 'bio-f1', filename: 'counts.csv', file_type: 'bio_component', parse_status: 'stored' }
const bioBatch = { id: 'bio-b1', project_id: 'p1', created_at: record.uploaded_at, items: [
  { id: 'bi1', filename: bioOriginal.filename, file_id: bioOriginal.id, status: 'stored' },
  { id: 'bi2', filename: 'samples.tsv', file_id: null, status: 'pending' },
] }
const preview = { filename: '实验.xlsx', file_type: 'xlsx', sheets: [
  { name: '数据', columns: ['组别', '数值'], row_count: 1, column_count: 2, preview_rows: [['A', 10]], warnings: [] },
  { name: '空表', columns: [], row_count: 0, column_count: 0, preview_rows: [], warnings: ['这是空表，没有可预览的数据。'] },
] }

function api(options: { role?: 'analyst' | 'customer'; empty?: boolean; failed?: boolean; uploadFailed?: boolean; bioHistory?: boolean; listFailsOnce?: boolean; slowPreview?: Promise<Response> } = {}) {
  const role = options.role ?? 'analyst'
  const projectListPath = role === 'analyst' ? '/api/v1/assigned-projects' : '/api/v1/projects'
  let projects: Project[] = options.empty ? [] : [project, { ...project, id: 'p2', name: '毕业论文项目', project_type: 'thesis', file_count: 0 }]
  let files: Array<Omit<typeof record, 'error'> & { error: { code: string; message: string } | null }> = options.empty ? [] : options.failed
    ? [{ ...record, parse_status: 'failed', error: { code: 'parse_failed', message: '文件损坏，请重新上传。' } }] : [record]
  if (options.bioHistory) files.push(bioOriginal)
  const batchedFileIds = new Set<string>()
  const uploadBatch = batchUploadFixture('p1', () => {
    const uploaded = options.uploadFailed
      ? { ...record, id: 'f2', parse_status: 'failed', error: { code: 'parse_failed', message: '文件损坏，请重新上传。' } }
      : { ...record, id: 'f2' }
    files = [...files, uploaded]
    batchedFileIds.add(uploaded.id)
    projects = projects.map(item => item.id === 'p1' ? { ...item, file_count: files.length } : item)
    return uploaded
  })
  const mock = vi.fn(async (url: string, init?: RequestInit) => {
    const batchResponse = uploadBatch(url, init)
    if (batchResponse) return batchResponse
    const summaryProject = projects.find(item => url.startsWith(`/api/v1/projects/${item.id}/summary?`))
    if (summaryProject) return Response.json(summaryFixture(summaryProject.id, summaryProject.project_type))
    const flowProject = projects.find(item => url === `/api/v1/projects/${item.id}/workflow-state`)
    if (flowProject) {
      const readyFiles = flowProject.id === project.id ? files.filter(file => file.parse_status === 'parsed').length : 0
      return Response.json(workflowStateFixture(flowProject, { readyFiles }))
    }
    if (url.includes('/file-batches?')) return Response.json({ items: [], total: 0, page: 1, page_size: 5 })
    const current = projects.find(item => url.startsWith(`/api/v1/projects/${item.id}/`))
    if (current && url.endsWith('/analyst-workspace')) {
      return Response.json({ assignment_revision: 1, status: 'assigned', requirement: null, note: null, feedback: [], publications: [] })
    }
    if (current && url.endsWith('/research-intake')) {
      return Response.json({ project_id: current.id, current_requirement: null, current_design: null, deliveries: [], capabilities: {}, gaps: [] })
    }
    if (url.startsWith('/api/v1/projects/thesis-length-suggestion?')) {
      return Response.json({
        scope: 'body', language: 'zh-CN', unit: 'characters', minimum: 10000, maximum: 15000,
        draft_body_maximum: 15000, source_kind: 'product', source: '产品建议', school_minimum: null, school_maximum: null,
      })
    }
    if (current && url.endsWith('/thesis-requirements')) {
      return Response.json({ revision: 1, language: 'zh-CN', education_level: '硕士', school: '示例大学', title: '比较研究', keywords: ['甲','乙','丙','丁'], sections: [], template: null })
    }
    if (url.endsWith('/me')) return Response.json({ user: { id: 'test-user', email: 'test@paperassist.local', role, ui_language: 'zh-CN' }, csrf_token: 'test-csrf' })
    if (url.endsWith('/health')) return Response.json({ status: 'ok', service: 'paperassist-system' })
    if (url.endsWith('/config')) return Response.json({ max_upload_bytes: 10485760, preview_row_limit: 20 })
    if (new URL(url, 'http://localhost').pathname === projectListPath) {
      if (init?.method === 'POST') {
        if (role !== 'customer') throw new Error('Unexpected project creation in the analyst workspace')
        const created = { ...project, ...JSON.parse(init.body as string), file_count: 0 }
        projects = [created]
        return Response.json(created, { status: 201 })
      }
      if (options.listFailsOnce) { options.listFailsOnce = false; throw new TypeError('offline') }
      const parameters = new URL(url, 'http://localhost').searchParams
      return Response.json({ items: role === 'analyst' ? projects.map(item => ({ ...item, assignment_revision: 1 })) : projects, total: projects.length, page: Number(parameters.get('page')), page_size: Number(parameters.get('page_size')) })
    }
    const detail = projects.find(item => url === `/api/v1/projects/${item.id}`)
    if (detail) return Response.json(role === 'analyst' ? { ...detail, assignment_revision: 1 } : detail)
    if (url.endsWith('/files') && init?.method === 'POST') {
      files = [...files, options.uploadFailed
        ? { ...record, id: 'f2', parse_status: 'failed', error: { code: 'parse_failed', message: '文件损坏，请重新上传。' } }
        : { ...record, id: 'f2' }]
      projects = projects.map(item => item.id === 'p1' ? { ...item, file_count: files.length } : item)
      return Response.json({ file: files[files.length - 1], preview: options.uploadFailed ? null : preview }, { status: 201 })
    }
    if (url === '/api/v1/projects/p1/files') return Response.json(files)
    if (url === '/api/v1/projects/p2/files') return Response.json([])
    if (url.includes('/files?page=')) {
      const projectFiles = url.includes('/p1/') ? files : []
      const items = url.includes('outside_document_batches=true')
        ? projectFiles.filter(file => !batchedFileIds.has(file.id)) : url.includes('outside_batch_profile=bioinformatics_v1')
          ? projectFiles.filter(file => file.id !== bioOriginal.id) : projectFiles
      return Response.json(filePageFixture(url, items))
    }
    if (url.includes('/bio-upload-batches?')) return Response.json(options.bioHistory ? { items: [bioBatch], total: 1 } : { items: [], total: 0 })
    if (url.endsWith('/preview')) return options.slowPreview ?? Response.json(preview)
    throw new Error(`Unexpected API: ${url}`)
  })
  vi.stubGlobal('fetch', mock)
  return mock
}

async function openFiles(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: '第 3 步：执行分析' }))
  await user.click(await screen.findByRole('button', { name: '查看客户资料' }))
}

async function fillThesisFields(user: ReturnType<typeof userEvent.setup>) {
  await user.selectOptions(screen.getByLabelText('项目类型'), 'thesis')
  expect(screen.queryByLabelText('学位层次')).toBeNull()
  await user.click(screen.getByRole('checkbox', { name: '同时填写正式写作要求' }))
  await user.selectOptions(screen.getByLabelText('学位层次'), '硕士')
  await user.selectOptions(screen.getByLabelText('论文语种'), 'zh-CN')
  await waitFor(() => expect(screen.getByRole('spinbutton', { name: '篇幅下限' })).toHaveProperty('value', '10000'))
  for (const [label, value] of [['学校名称', '示例大学'], ['论文题目', '比较研究']]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  }
  for (const keyword of ['甲', '乙', '丙', '丁']) {
    fireEvent.change(screen.getByLabelText('关键词'), { target: { value: keyword } })
    fireEvent.click(screen.getByRole('button', { name: '添加关键词' }))
  }
}

const sidebar = () => within(screen.getByRole('complementary', { name: '主要导航' }))

test('creates a thesis project and continues to its upload step', async () => {
  const mock = api({ role: 'customer', empty: true })
  const user = userEvent.setup()
  render(<App />)
  expect(await screen.findByRole('button', { name: '账号' })).toBeTruthy()
  expect(await screen.findByText('还没有项目。新建一个项目，开始数据分析或论文写作。')).toBeTruthy()
  expect(screen.queryByLabelText('批量选择 Excel / Word / 图片文件')).toBeNull()
  await user.click(sidebar().getByRole('button', { name: '新建项目' }))
  await user.type(screen.getByRole('textbox', {name:'项目名称'}), '新的毕业论文')
  await user.type(screen.getByLabelText('研究目标'), '药物疗效比较')
  await fillThesisFields(user)
  await user.click(screen.getByRole('button', { name: '创建项目' }))
  await user.click(await screen.findByRole('button', { name: '下一步 上传资料' }))
  await screen.findByLabelText('批量选择 Excel / Word / 图片文件')
  const call = mock.mock.calls.find(([url, init]) => url === '/api/v1/projects' && init?.method === 'POST')
  expect(JSON.parse(call![1]!.body as string)).toEqual({ name: '新的毕业论文', research_topic: '药物疗效比较', project_type: 'thesis', default_output_language: 'zh-CN',
    thesis_requirements: { education_level: '硕士', school: '示例大学', title: '比较研究', keywords: ['甲', '乙', '丙', '丁'] } })
  expect(screen.getByRole('button', { name: '第 2 步：上传资料', current: 'step' })).toBeTruthy()
  expect(window.location.hash).toBe('#customer-project=p1&step=materials')
})

test('defaults to research and offers only actual project types', async () => {
  api({ role: 'customer', empty: true })
  const user = userEvent.setup()
  render(<AuthBoundary><ProjectWorkspace /></AuthBoundary>)
  await screen.findByText('还没有项目，请先创建一个项目。')
  await user.click(screen.getByRole('button', { name: '新建研究项目' }))
  const type = screen.getByLabelText<HTMLSelectElement>('项目类型')
  expect(type.value).toBe('research')
  expect(Array.from(type.options, option => option.value)).toEqual(['research', 'sci', 'thesis'])
})

test('resets to research after creating another project type', async () => {
  api({ role: 'customer', empty: true })
  const user = userEvent.setup()
  render(<App />)
  await screen.findByText('还没有项目。新建一个项目，开始数据分析或论文写作。')
  await user.click(sidebar().getByRole('button', { name: '新建项目' }))
  await user.type(screen.getByRole('textbox', {name:'项目名称'}), '新项目')
  await user.type(screen.getByLabelText('研究目标'), '新主题')
  await fillThesisFields(user)
  await user.click(screen.getByRole('button', { name: '创建项目' }))
  await sidebar().findByRole('button', { name: '当前项目 新项目' })
  expect(screen.queryByRole('dialog')).toBeNull()
  await user.click(sidebar().getByRole('button', { name: '新建项目' }))
  const dialog = within(screen.getByRole('dialog'))
  expect((dialog.getByLabelText('项目类型') as HTMLSelectElement).value).toBe('research')
  expect((dialog.getByLabelText('项目名称') as HTMLInputElement).value).toBe('')
  expect((dialog.getByLabelText('研究目标') as HTMLTextAreaElement).value).toBe('')
})

test('opens a saved file, switches sheets, then reloads its project without uploading', async () => {
  const mock = api()
  const user = userEvent.setup()
  const first = render(<App />)
  await user.click(await screen.findByRole('button', { name: '打开项目 药学项目' }))
  await openFiles(user)
  await user.click(await screen.findByRole('button', { name: '预览 实验.xlsx' }))
  expect(await screen.findByRole('cell', { name: '10' })).toBeTruthy()
  await user.selectOptions(screen.getByLabelText('工作表'), '1')
  expect(screen.getByText('这是空表，没有可预览的数据。')).toBeTruthy()
  first.unmount()
  render(<App />)
  await screen.findByRole('cell', { name: '10' })
  expect(sidebar().getByRole('button', { name: '药学项目' })).toBeTruthy()
  expect(window.location.hash).toBe('#project=p1&section=files&view=preview&file=f1')
  expect(mock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false)
})

test('uploads into selected project and refreshes file history', async () => {
  const mock = api({ role: 'customer' })
  const user = userEvent.setup()
  render(<App />)
  await user.click(await screen.findByRole('button', { name: '打开项目 药学项目' }))
  await user.click(await screen.findByRole('button', { name: '下一步 上传资料' }))
  await user.click(await screen.findByRole('button', { name: '表格、文档与图片' }))
  const input = await screen.findByLabelText('批量选择 Excel / Word / PDF / 图片 文件')
  await waitFor(() => expect((input as HTMLInputElement).disabled).toBe(false))
  await user.upload(input, new File(['sample'], '实验.xlsx'))
  await user.click(screen.getByRole('button', { name: '开始上传' }))
  const history = within(screen.getByRole('region', { name: '已上传资料' }))
  const batch = within(await history.findByRole('article', { name: /^上传批次/ }))
  await batch.findByText('解析完成')
  expect(screen.getByRole('heading', { name: '上传资料', level: 1 })).toBeTruthy()
  expect(screen.queryByRole('region', { name: '数据预览，可横向滚动' })).toBeNull()
  expect(mock.mock.calls.some(([url, init]) => url.includes('/file-batches/b1/items/') && init?.method === 'POST')).toBe(true)
  const downloadLinks = () => screen.getAllByRole('link', { name: '下载 实验.xlsx' }).map(link => link.getAttribute('href')).sort()
  const originals = ['/api/v1/projects/p1/files/f1/download', '/api/v1/projects/p1/files/f2/download']
  await waitFor(() => expect(downloadLinks()).toEqual(originals))
  expect(batch.getByText('文件性质')).toBeTruthy()
  expect(batch.getByText('Excel 表格')).toBeTruthy()
  expect(batch.getByRole('link', { name: '下载 实验.xlsx' }).getAttribute('href')).toBe(originals[1])
  expect(within(history.getByRole('article', { name: '其他上传资料' })).getByRole('link', { name: '下载 实验.xlsx' }).getAttribute('href')).toBe(originals[0])
  await user.click(screen.getByRole('button', { name: '测序数据与样本表' }))
  await waitFor(() => expect(downloadLinks()).toEqual(originals))
})

test('shows sequencing originals once in the shared history and can restore an unfinished batch', async () => {
  api({ role: 'customer', bioHistory: true })
  const user = userEvent.setup()
  render(<App />)
  await user.click(await screen.findByRole('button', { name: '打开项目 药学项目' }))
  await user.click(await screen.findByRole('button', { name: '下一步 上传资料' }))
  await screen.findByRole('button', { name: '测序数据与样本表', pressed: true })
  const history = within(await screen.findByRole('region', { name: '已上传资料' }))
  const batch = within(await history.findByRole('article', { name: /^上传批次/ }))
  expect(batch.getByText('已上传')).toBeTruthy()
  await history.findByRole('link', { name: '下载 实验.xlsx' })
  expect(history.getAllByRole('link', { name: '下载 counts.csv' })).toHaveLength(1)
  expect(batch.getByRole('link', { name: '下载 counts.csv' }).getAttribute('href')).toBe('/api/v1/projects/p1/files/bio-f1/download')
  await user.click(batch.getByRole('button', { name: '继续上传' }))
  expect(batch.getByLabelText('重新选择同一文件')).toBeTruthy()
  expect(history.getAllByRole('article', { name: /^上传批次/ })).toHaveLength(1)
})

test('failed files show their localized error code and can download original', async () => {
  api({ failed: true })
  const user = userEvent.setup()
  render(<App />)
  await user.click(await screen.findByRole('button', { name: '打开项目 药学项目' }))
  await openFiles(user)
  expect(await screen.findByText('Excel 解析失败，请用 Excel 打开并另存为 .xlsx 后重试。')).toBeTruthy()
  expect(screen.queryByText('文件损坏，请重新上传。')).toBeNull()
  expect(screen.getByText('解析失败')).toBeTruthy()
  expect(screen.getByRole('link', { name: '下载 实验.xlsx' }).getAttribute('href')).toBe('/api/v1/projects/p1/files/f1/download')
  expect(screen.queryByRole('button', { name: '预览 实验.xlsx' })).toBeNull()
})

test('downloads original Excel bytes using its original filename without uploading', async () => {
  const mock = api({ failed: true }); const normal = mock.getMockImplementation()!
  const create = vi.fn((_blob: Blob) => 'blob:excel'); const revoke = vi.fn()
  vi.stubGlobal('URL', class extends URL { static createObjectURL = create; static revokeObjectURL = revoke })
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { expect(this.download).toBe(record.filename) })
  mock.mockImplementation((url, init) => url.endsWith('/download') ? Promise.resolve(new Response('excel bytes')) : normal(url, init))
  const user = userEvent.setup(); render(<App />)
  await user.click(await screen.findByRole('button', { name: '打开项目 药学项目' }))
  await openFiles(user)
  fireEvent.click(await screen.findByRole('link', { name: '下载 实验.xlsx' }))
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1)); expect(await create.mock.calls[0][0].text()).toBe('excel bytes')
  expect(revoke).toHaveBeenCalledWith('blob:excel'); expect(mock.mock.calls.every(([, init]) => !init?.method)).toBe(true)
  click.mockRestore()
})

test('late preview response cannot appear in another project', async () => {
  let finish: (value: Response) => void = () => {}
  const mock = api({ slowPreview: new Promise(resolve => { finish = resolve }) })
  const user = userEvent.setup()
  render(<App />)
  await user.click(await screen.findByRole('button', { name: '打开项目 药学项目' }))
  await openFiles(user)
  await user.click(await screen.findByRole('button', { name: '预览 实验.xlsx' }))
  await waitFor(() => expect(mock.mock.calls.some(([url]) => url === '/api/v1/projects/p1/files/f1/preview')).toBe(true))
  await user.click(screen.getByRole('button', { name: '分配给我的项目' }))
  await user.click(screen.getByRole('button', { name: '打开项目 毕业论文项目' }))
  await openFiles(user)
  expect(await screen.findByText('此项目还没有文件。')).toBeTruthy()
  await act(async () => { finish(Response.json(preview)) })
  expect(screen.queryByRole('cell', { name: '10' })).toBeNull()
  expect(sidebar().getByRole('button', { name: '毕业论文项目' })).toBeTruthy()
})

test('project list network failure can be retried', async () => {
  api({ listFailsOnce: true })
  const user = userEvent.setup()
  render(<App />)
  expect((await screen.findByRole('alert')).textContent).toContain('项目列表')
  await user.click(screen.getByRole('button', { name: '重试项目列表' }))
  expect(await screen.findByRole('button', { name: '打开项目 药学项目' })).toBeTruthy()
})

test('failed batch parsing remains in history with a downloadable original', async () => {
  api({ role: 'customer', uploadFailed: true })
  const user = userEvent.setup()
  render(<App />)
  await user.click(await screen.findByRole('button', { name: '打开项目 药学项目' }))
  await user.click(await screen.findByRole('button', { name: '下一步 上传资料' }))
  await user.click(await screen.findByRole('button', { name: '表格、文档与图片' }))
  const input = await screen.findByLabelText('批量选择 Excel / Word / PDF / 图片 文件')
  await waitFor(() => expect((input as HTMLInputElement).disabled).toBe(false))
  await user.upload(input, new File(['broken'], '实验.xlsx'))
  await user.click(screen.getByRole('button', { name: '开始上传' }))
  const history = within(await screen.findByRole('region', { name: '已上传资料' }))
  await history.findByText('Excel 解析失败，请用 Excel 打开并另存为 .xlsx 后重试。')
  expect(history.getByText(/解析失败$/)).toBeTruthy()
  expect(screen.getAllByRole('link', { name: '下载 实验.xlsx' }).map(link => link.getAttribute('href')).sort())
    .toEqual(['/api/v1/projects/p1/files/f1/download', '/api/v1/projects/p1/files/f2/download'])
  expect(screen.queryByRole('region', { name: '数据预览，可横向滚动' })).toBeNull()
})

test('missing saved original clears old preview and allows retry', async () => {
  const mock = api()
  const normal = mock.getMockImplementation()!
  const user = userEvent.setup()
  render(<App />)
  await user.click(await screen.findByRole('button', { name: '打开项目 药学项目' }))
  await openFiles(user)
  await user.click(await screen.findByRole('button', { name: '预览 实验.xlsx' }))
  await screen.findByRole('cell', { name: '10' })
  mock.mockImplementation(async (url, init) => url.endsWith('/preview')
    ? Response.json({ detail: { code: 'file_missing', message: '原始文件已缺失，请恢复数据目录或重新上传。' } }, { status: 410 })
    : normal(url, init))
  await user.click(screen.getByRole('button', { name: '重新读取预览' }))
  expect((await screen.findByRole('alert')).textContent).toContain('原始文件已缺失')
  expect(screen.queryByRole('region', { name: '数据预览，可横向滚动' })).toBeNull()
  mock.mockImplementation(normal)
  await user.click(screen.getByRole('button', { name: '重新读取预览' }))
  expect(await screen.findByRole('cell', { name: '10' })).toBeTruthy()
})
