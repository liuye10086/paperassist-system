import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearApiSession, setApiSession } from '../../shared/api/client'
import { setLocale } from '../../shared/i18n'
import { emptyProfile, type Profile } from '../school-templates/contracts'
import CustomerFeedback from './CustomerFeedback'
import CustomerProjectCreate from './CustomerProjectCreate'
import CustomerWorkspace from './CustomerWorkspace'
import { customerBase, type Feedback } from './customerWorkspaceApi'

const project = {
  id: 'customer-project-1', name: '客户项目样例', research_topic: '比较病例与对照',
  project_type: 'research', file_count: 0, created_at: '2026-11-11T00:00:00Z', updated_at: '2026-11-11T00:00:00Z',
}
const base = '/api/v1/projects/' + project.id
const customer = customerBase(project.id)
const delivery = {
  id: 'released-1', kind: 'analysis', title: '已发布演示成果', revision: 1,
  member_count: 1, published_at: project.created_at,
}
const memberUrl = customer + '/deliveries/released-1/members/figure-1/download'

beforeEach(() => { setApiSession('csrf', 'customer-test'); sessionStorage.clear() })
afterEach(() => {
  cleanup()
  setLocale('zh-CN')
  clearApiSession()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', window.location.pathname)
})

it.each([
  ['sci', '上传资料'],
  ['thesis', '上传资料'],
  ['research', '上传资料'],
])('opens the original file list link in a %s project', async (projectType, heading) => {
  window.history.replaceState(null, '', `#project=${project.id}&section=files`)
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === base) return Response.json({ ...project, project_type: projectType })
    if (url === base + '/sci-settings') return Response.json({ settings: null, revision: 1 })
    if (url === base + '/thesis-requirements') return Response.json({ revision: 0, language: 'zh-CN', title: '', keywords: [], sections: [], template: null })
    if (url.startsWith(base + '/files?')) return Response.json({ items: [{ id: 'file-1', filename: '历史材料.xlsx', file_type: 'xlsx', parse_status: 'parsed' }], total: 1, page: 1, page_size: 5 })
    if (url.startsWith(base + '/paper-materials')) return Response.json({ items: [], targets: [] })
    return Response.json({ items: [], total: 0, page: 1, page_size: 5 })
  }))

  render(<CustomerWorkspace />)

  await screen.findByRole('heading', { name: heading, level: 1 })
  expect(await screen.findByText('历史材料.xlsx')).toBeTruthy()
})

it('shows saved SCI findings as plain text under one label', async () => {
  const findings = ['处理组的测量值较高。\n当前结果为描述性观察。', '两组的离散程度不同。']
  const settings = {
    article_type: 'research', proposed_title: '测量结果对照', keywords: ['甲', '乙', '丙', '丁'],
    target_journal: { choice: 'other', name: 'PLOS ONE' },
    figure_findings: findings.map((finding, index) => ({ id: `finding-${index}`, finding })),
  }
  window.history.replaceState(null, '', `#customer-project=${project.id}&step=details`)
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === base) return Response.json({ ...project, project_type: 'sci' })
    if (url === base + '/sci-settings') return Response.json({ settings, revision: 1 })
    return new Response(null, { status: 404 })
  }))
  render(<CustomerWorkspace />)

  const details = within(await screen.findByRole('region', { name: 'SCI 建项资料' }))
  const label = await details.findByText('主要发现')
  expect(label.nextElementSibling?.textContent).toBe(findings.join('\n\n'))
})

it('creates a customer project, opens five steps, and sends feedback on a published delivery', async () => {
  const feedback: Feedback[] = []
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith('/api/v1/projects?')) return Response.json({ items: [], total: 0, page: 1, page_size: 5 })
    if (url === '/api/v1/projects' && init?.method === 'POST') return Response.json(project, { status: 201 })
    if (url === base) return Response.json(project)
    if (url === customer + '/progress') return Response.json({
      status: 'needs_materials', requirement_version: 1, submitted_at: project.created_at,
      updated_at: project.updated_at, note: '请补充样本分组表。', feedback: [],
    })
    if (url.startsWith(base + '/files?')) {
      const page = Number(new URL(url, 'http://testserver').searchParams.get('page'))
      return Response.json({ items: [{ id: `file-${page}`, filename: `资料-${page}.xlsx`, parse_status: 'stored' }],
        total: 6, page, page_size: 5 })
    }
    if (url.startsWith(base + '/bio-upload-batches?') || url.startsWith(base + '/file-batches?')) {
      return Response.json({ items: [], total: 0, page: 1, page_size: 5 })
    }
    if (url === customer + '/deliveries') return Response.json({ items: [delivery] })
    if (url === customer + '/deliveries/released-1') return Response.json({
      ...delivery, members: [{ id: 'figure-1', name: 'heatmap.png', format: 'png', size_bytes: 1000, download_url: memberUrl }],
      package_url: null, feedback,
    })
    if (url === customer + '/feedback' && init?.method === 'POST') {
      const entry = { id: 'feedback-1', message: JSON.parse(String(init.body)).message, created_at: project.created_at }
      feedback.push(entry)
      return Response.json(entry, { status: 201 })
    }
    return Response.json({ detail: { code: 'project_not_found' } }, { status: 404 })
  })
  vi.stubGlobal('fetch', fetch)
  render(<CustomerWorkspace />)
  // B05 task 9: the project list has its own page heading, which takes focus.
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: '我的项目', level: 1 })))
  expect(screen.queryByRole('navigation', { name: '项目分页' })).toBeNull()
  fireEvent.click(screen.getAllByRole('button', { name: '新建项目' })[0])
  const dialog = screen.getByRole('dialog', { name: '新建项目' })
  expect(within(dialog).getByLabelText('项目名称').closest('form')?.classList.contains('project-form')).toBe(true)
  expect(within(dialog).getByLabelText('项目名称')).toHaveProperty('required', true)
  expect(within(dialog).getByPlaceholderText('例如，比较两组样本的指标差异。')).toHaveProperty('required', true)
  fireEvent.change(within(dialog).getByLabelText('项目名称'), { target: { value: project.name } })
  fireEvent.change(within(dialog).getByLabelText('研究目标'), { target: { value: project.research_topic } })
  fireEvent.click(within(dialog).getByRole('button', { name: '创建项目' }))
  const firstUpload = await screen.findByRole('heading', { name: '上传资料', level: 1 })
  expect(document.activeElement).toBe(firstUpload)
  const uploadTypes = within(screen.getByRole('group', { name: '资料类型' }))
  expect(uploadTypes.getAllByRole('button').map(button => button.textContent)).toEqual(['测序数据与样本表', '表格、文档与图片'])
  expect(uploadTypes.getByRole('button', { name: '测序数据与样本表', pressed: true })).toBeTruthy()
  expect(window.location.hash).toContain('step=upload')
  fireEvent.click(screen.getByRole('button', { name: /第 1 步：项目资料/ }))
  const detailsHeading = await screen.findByRole('heading', { name: '项目资料', level: 1 })
  expect(screen.queryByRole('heading', { name: project.name })).toBeNull()
  expect(screen.getByRole('textbox', { name: '修改项目名称' })).toHaveProperty('value', project.name)
  expect(document.activeElement).toBe(detailsHeading)
  const goal = screen.getByRole('textbox', { name: '修改研究目标' })
  expect(screen.queryByRole('button', { name: /保存修改/ })).toBeNull()
  fireEvent.change(goal, { target: { value: '一个新的目标' } })
  expect(screen.getByRole('button', { name: '保存修改：研究目标' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '取消修改：研究目标' }))
  expect(goal).toHaveProperty('value', project.research_topic)
  expect(screen.queryByRole('button', { name: /取消修改/ })).toBeNull()
  const stepper = screen.getByRole('navigation', { name: '项目操作步骤' })
  expect(within(stepper).getAllByRole('button')).toHaveLength(5)
  expect(within(stepper).queryByRole('button', { name: /执行分析/ })).toBeNull()
  const [, create] = fetch.mock.calls.find(([url]) => url === '/api/v1/projects')!
  expect(new Headers(create?.headers).get('Idempotency-Key')).toBeTruthy()
  expect(JSON.parse(String(create?.body))).toMatchObject({
    name: project.name, research_topic: project.research_topic, project_type: 'research', default_output_language: 'en', delivery_kinds: ['analysis'],
  })
  fireEvent.click(within(stepper).getByRole('button', { name: /任务进度/ }))
  const progressHeading = await screen.findByRole('heading', { name: '任务进度', level: 1 })
  expect(screen.queryByRole('heading', { name: project.name })).toBeNull()
  expect(document.activeElement).toBe(progressHeading)
  await screen.findByText('待补资料')
  expect(screen.getByText('请补充样本分组表。')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '补交资料' }))
  const uploadHeading = await screen.findByRole('heading', { name: '补交资料', level: 1 })
  expect(screen.queryByRole('heading', { name: project.name })).toBeNull()
  expect(document.activeElement).toBe(uploadHeading)
  const filePager = await screen.findByRole('navigation', { name: '文件分页' })
  expect(Array.from(filePager.children, child => child.textContent)).toEqual(['上一页', '第 1 / 2 页 · 共 6 个文件', '下一页'])
  fireEvent.click(within(filePager).getByRole('button', { name: '下一页' }))
  await screen.findByText('资料-2.xlsx')
  expect(within(await screen.findByRole('navigation', { name: '文件分页' })).getByText('第 2 / 2 页 · 共 6 个文件')).toBeTruthy()
  fireEvent.click(within(stepper).getByRole('button', { name: /查看交付/ }))
  const deliveriesHeading = await screen.findByRole('heading', { name: '已发布交付', level: 1 })
  expect(screen.queryByRole('heading', { name: project.name })).toBeNull()
  expect(document.activeElement).toBe(deliveriesHeading)
  fireEvent.click(await screen.findByRole('button', { name: '查看交付 已发布演示成果' }))
  expect((await screen.findByRole('link', { name: '下载 heatmap.png' })).getAttribute('href')).toBe(memberUrl)
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: delivery.title, level: 1 }))
  fireEvent.change(screen.getByRole('textbox', { name: '反馈内容' }), { target: { value: '热图配色清晰。' } })
  fireEvent.click(screen.getByRole('button', { name: '发送反馈' }))
  const receipt = await screen.findByText('反馈已发送。')
  expect(receipt.getAttribute('popover')).toBe('manual')
  expect(receipt.classList.contains('visually-hidden')).toBe(false)
  expect(receipt.getAttribute('role')).toBe('status')
  await screen.findByText('热图配色清晰。')
  const [, sent] = fetch.mock.calls.find(([url]) => url === customer + '/feedback')!
  expect(JSON.parse(String(sent?.body))).toEqual({ message: '热图配色清晰。', snapshot_id: delivery.id })
  expect(new Headers(sent?.headers).get('Idempotency-Key')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '返回交付列表' }))
  expect(document.activeElement).toBe(await screen.findByRole('button', { name: '查看交付 已发布演示成果' }))
})

it('preserves Back and Forward after a cancelled departure from an upload', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === base) return Response.json(project)
    const items = url.startsWith('/api/v1/projects?') ? [project] : []
    return Response.json({ items, total: items.length, page: 1, page_size: 5 })
  }))
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
  render(<CustomerWorkspace />)
  fireEvent.click(await screen.findByRole('button', { name: '打开项目 ' + project.name }))
  const details = window.location.hash
  fireEvent.click(await screen.findByRole('button', { name: '下一步 上传资料' }))
  const upload = window.location.hash
  fireEvent.click(screen.getByRole('button', { name: '表格、文档与图片' }))
  const input = await screen.findByLabelText('批量选择 Excel / Word / PDF / 图片 文件')
  fireEvent.change(input, { target: { files: [new File(['sample'], 'sample.xlsx')] } })

  await act(async () => window.history.back())
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(window.location.hash).toBe(upload))
  expect(screen.getByText(/sample\.xlsx/)).toBeTruthy()

  await act(async () => window.history.back())
  await waitFor(() => expect(window.location.hash).toBe(details))
  await screen.findByRole('button', { name: '下一步 上传资料' })
  await act(async () => window.history.forward())
  await waitFor(() => expect(window.location.hash).toBe(upload))
  await screen.findByRole('button', { name: '测序数据与样本表', pressed: true })
})

it('keeps a foreign project address outside the customer steps and delivery API', async () => {
  window.history.replaceState(null, '', '#customer-project=foreign&step=deliveries')
  const fetch = vi.fn(async () => Response.json({ detail: { code: 'project_not_found' } }, { status: 404 }))
  vi.stubGlobal('fetch', fetch)
  render(<CustomerWorkspace />)
  await screen.findByText('项目不存在或无权访问。')
  expect(screen.queryByRole('navigation', { name: '项目操作步骤' })).toBeNull()
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
  expect(fetch).toHaveBeenCalledWith('/api/v1/projects/foreign', expect.anything())
})

it('validates SCI inputs, creates a review project, and reads its saved SCI settings', async () => {
  const sci = { ...project, id: 'sci-project', project_type: 'sci' }
  const settings = {
    article_type: 'narrative_review', proposed_title: '单细胞研究的文献综述',
    target_journal: { choice: 'other', name: 'Example Research Journal' },
    keywords: ['RNA-seq', '细胞分化', '单细胞', '转录组'],
    body_length: { unit: 'words', min: 5000, max: 10000 },
    review_sections: [],
  }
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith('/api/v1/projects?')) return Response.json({ items: [], total: 0, page: 1, page_size: 5 })
    if (url === '/api/v1/projects' && init?.method === 'POST') return Response.json(sci, { status: 201 })
    if (url === '/api/v1/projects/sci-project') return Response.json(sci)
    if (url === '/api/v1/projects/sci-project/sci-settings') return Response.json({ revision: 1, settings })
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', fetch)
  render(<CustomerWorkspace />)
  fireEvent.click(screen.getAllByRole('button', { name: '新建项目' })[0])
  const dialog = within(screen.getByRole('dialog'))
  fireEvent.change(dialog.getByLabelText('项目类型'), { target: { value: 'sci' } })
  const articleType = dialog.getByRole('combobox', { name: '论文类型' })
  expect(within(articleType).getAllByRole('option').map(option => option.textContent)).toEqual(['研究型论文', '综述'])
  fireEvent.change(dialog.getByLabelText('项目名称'), { target: { value: sci.name } })
  fireEvent.change(dialog.getByLabelText('研究目标'), { target: { value: sci.research_topic } })
  fireEvent.click(dialog.getByRole('button', { name: '创建项目' }))
  expect(dialog.getByRole('alert').textContent).toContain('请选择论文类型。')
  expect(fetch.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false)
  fireEvent.change(articleType, { target: { value: 'narrative_review' } })
  fireEvent.change(dialog.getByLabelText('拟定论文题目'), { target: { value: settings.proposed_title } })
  for (const keyword of settings.keywords) {
    fireEvent.change(dialog.getByLabelText('关键词'), { target: { value: ` ${keyword} ` } })
    fireEvent.click(dialog.getByRole('button', { name: '添加关键词' }))
  }
  expect(dialog.queryByLabelText('主要结果或结论')).toBeNull()
  expect(dialog.queryByRole('button', { name: '添加小标题' })).toBeNull()
  fireEvent.click(dialog.getByRole('button', { name: '创建项目' }))
  expect(dialog.getByRole('alert').textContent).toContain('请选择一个目标期刊。')
  expect(fetch.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false)

  const journalGroup = dialog.getByRole('group', { name: '目标期刊' })
  const bodyLengthGroup = dialog.getByRole('group', { name: '正文篇幅目标（可选）' })
  expect(journalGroup.compareDocumentPosition(bodyLengthGroup)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  const minimum = within(bodyLengthGroup).getByRole('combobox', { name: '正文下限' })
  const maximum = within(bodyLengthGroup).getByRole('combobox', { name: '正文上限' })
  for (const select of [minimum, maximum]) {
    expect(select).toHaveProperty('value', '')
    expect(within(select).getAllByRole('option').map(option => option.getAttribute('value')))
      .toEqual(['', '3000', '5000', '8000', '10000', '15000'])
  }
  fireEvent.change(minimum, { target: { value: String(settings.body_length.min) } })
  fireEvent.change(maximum, { target: { value: String(settings.body_length.max) } })
  const journals = within(journalGroup)
  const nature = journals.getByRole('radio', { name: 'Nature' })
  const cell = journals.getByRole('radio', { name: 'Cell' })
  const journalName = journals.getByRole('textbox', { name: '期刊名称' })
  fireEvent.click(nature)
  fireEvent.click(cell)
  expect(nature).toHaveProperty('checked', false)
  expect(cell).toHaveProperty('checked', true)
  expect(journalName).toHaveProperty('disabled', true)
  fireEvent.click(journals.getByRole('radio', { name: '其他期刊' }))
  expect(journalName).toHaveProperty('disabled', false)
  fireEvent.click(dialog.getByRole('button', { name: '创建项目' }))
  expect(dialog.getByRole('alert').textContent).toContain('请填写具体期刊名称。')
  expect(fetch.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false)
  fireEvent.change(journalName, { target: { value: ` ${settings.target_journal.name} ` } })
  fireEvent.click(dialog.getByRole('button', { name: '创建项目' }))
  expect(await screen.findByRole('heading', { name: '上传资料', level: 1 })).toBeTruthy()
  expect(screen.getByRole('button', { name: '第 2 步：上传资料', current: 'step' })).toBeTruthy()
  const [, create] = fetch.mock.calls.find(([url]) => url === '/api/v1/projects')!
  expect(JSON.parse(String(create?.body))).toMatchObject({ project_type: 'sci', default_output_language: 'en', sci_settings: settings })
  expect(JSON.parse(String(create?.body))).not.toHaveProperty('delivery_kinds')
})

it.each([
  ['项目名称', '已知论文题目'],
  ['研究目标', '待研究的校园阅读活动'],
])('creates a thesis working project with only %s', async (field, value) => {
  const thesis = {...project, name:value, research_topic:value, project_type:'thesis'}
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => Response.json(thesis, {status:201}))
  const created = vi.fn()
  vi.stubGlobal('fetch',fetch)
  render(<CustomerProjectCreate onCreated={created} onClose={vi.fn()}/>)
  fireEvent.change(screen.getByLabelText('项目类型'), {target:{value:'thesis'}})
  fireEvent.change(screen.getByLabelText(field), {target:{value}})
  expect(screen.queryByLabelText('学校名称')).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'创建项目'}))
  await waitFor(() => expect(created).toHaveBeenCalledWith(thesis))
  expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({
    name:value,research_topic:value,project_type:'thesis',default_output_language:'en',
  })
})

it('retains the saved Chinese language when a billing draft adds thesis requirements', () => {
  const restored = { id: 'draft-1', created_at: project.created_at, project: {
    name: project.name, research_topic: project.research_topic, project_type: 'thesis', default_output_language: 'zh-CN',
  } } as const
  render(<CustomerProjectCreate restored={restored} onCreated={vi.fn()} onClose={vi.fn()} />)
  fireEvent.click(screen.getByRole('checkbox', { name: '同时填写正式写作要求' }))
  expect(screen.getByLabelText('论文语种')).toHaveProperty('value', 'zh-CN')
})

it('keeps the selected thesis language when reopening a local draft', () => {
  const create = <CustomerProjectCreate onCreated={vi.fn()} onClose={vi.fn()} />
  const view = render(create)
  fireEvent.change(screen.getByLabelText('项目类型'), { target: { value: 'thesis' } })
  fireEvent.click(screen.getByRole('checkbox', { name: '同时填写正式写作要求' }))
  fireEvent.change(screen.getByLabelText('论文语种'), { target: { value: 'zh-CN' } })
  view.unmount()
  render(create)
  expect(screen.getByLabelText('论文语种')).toHaveProperty('value', 'zh-CN')
})

it('creates a thesis with its own requirements after switching away from an SCI draft', async () => {
  const thesis = { ...project, project_type: 'thesis' }
  const requirements = { education_level: '硕士', school: '合成大学', title: '单细胞表达特征', keywords: ['单细胞', '表达', '分群', '验证'] }
  const fetch = vi.fn(async (url: string, _init?: RequestInit) => url.startsWith('/api/v1/projects/thesis-length-suggestion?')
    ? Response.json({source:'按学位层次、论文类型和正文语种预填的产品建议',source_kind:'product',language:'en',unit:'words',
      scope:'body',minimum:5000,maximum:7500,draft_body_maximum:7500,school_minimum:null,school_maximum:null})
    : Response.json(thesis, { status: 201 }))
  const created = vi.fn()
  vi.stubGlobal('fetch', fetch)
  render(<CustomerProjectCreate onCreated={created} onClose={vi.fn()} />)
  const type = screen.getByLabelText('项目类型')
  fireEvent.change(type, { target: { value: 'sci' } })
  fireEvent.change(screen.getByLabelText('拟定论文题目'), { target: { value: 'Saved SCI draft' } })
  fireEvent.change(type, { target: { value: 'thesis' } })
  expect(screen.queryByLabelText('拟定论文题目')).toBeNull()
  fireEvent.click(screen.getByRole('checkbox',{name:'同时填写正式写作要求'}))
  const degree = screen.getByRole('combobox', { name: '学位层次' })
  const language = screen.getByRole('combobox', { name: '论文语种' })
  expect(within(degree).getAllByRole('option').map(option => option.textContent)).toEqual(['本科', '硕士', '博士'])
  expect(within(language).getAllByRole('option').map(option => option.textContent)).toEqual(['中文', '英文'])
  expect(language).toHaveProperty('value', 'en')
  fireEvent.change(screen.getByLabelText('项目名称'), { target: { value: thesis.name } })
  fireEvent.change(screen.getByLabelText('研究目标'), { target: { value: thesis.research_topic } })
  fireEvent.click(screen.getByRole('button', { name: '创建项目' }))
  expect(screen.getByRole('alert').textContent).toContain('请选择学位层次。')
  expect(fetch).not.toHaveBeenCalled()
  fireEvent.change(degree, { target: { value: requirements.education_level } })
  expect(await screen.findByText(/5000–7500/)).toBeTruthy()
  expect(new URL(fetch.mock.calls[0][0], 'http://localhost').searchParams.get('language')).toBe('en')
  expect(screen.getByRole('spinbutton',{name:'篇幅下限'})).toHaveProperty('value','5000')
  fireEvent.change(screen.getByLabelText('学校名称'), { target: { value: requirements.school } })
  fireEvent.change(screen.getByLabelText('论文题目'), { target: { value: requirements.title } })
  for (const word of requirements.keywords) {
    fireEvent.change(screen.getByLabelText('关键词'), { target: { value: word } })
    fireEvent.click(screen.getByRole('button', { name: '添加关键词' }))
  }
  fireEvent.click(screen.getByRole('button', { name: '创建项目' }))
  await waitFor(() => expect(created).toHaveBeenCalledWith(thesis))
  const posts = fetch.mock.calls.filter(([, init])=>init?.method === 'POST')
  expect(posts).toHaveLength(1)
  const [, init] = posts[0]
  expect(JSON.parse(String(init?.body))).toEqual({
    name: thesis.name, research_topic: thesis.research_topic, project_type: 'thesis', default_output_language: 'en',
    thesis_requirements: requirements,
  })
})

it.each(['sci','thesis'])('opens an existing published analysis delivery from an older %s project', async project_type => {
  const legacy = { ...project, project_type, has_analysis_history: true }
  const fetch = vi.fn(async (url: string) => {
    if (url === base) return Response.json(legacy)
    if (url === customer + '/deliveries') return Response.json({ items: [delivery] })
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', fetch)
  window.history.replaceState(null, '', `#customer-project=${project.id}&step=details`)
  render(<CustomerWorkspace />)
  fireEvent.click(await screen.findByRole('button', { name: '历史分析交付' }))
  expect(await screen.findByRole('heading', { name: '已发布交付' })).toBeTruthy()
  expect(await screen.findByText(delivery.title)).toBeTruthy()
  const stepper = within(screen.getByRole('navigation', { name: '项目操作步骤' }))
  expect(stepper.queryByRole('button', { current: 'step' })).toBeNull()
})

it('confirms and explicitly binds a Word school template from the thesis customer workspace', async () => {
  let profile: Profile = emptyProfile
  let templateCreated = false
  let confirmed = false
  const template = {
    id: 'template-old', name: '合成毕业论文模板', school: '合成大学', version_label: '2026',
    analysis_sha256: 'a'.repeat(64), task: { id: 'template-task', status: 'succeeded' },
    sources: [{ id: 'template-source', role: 'template', file_id: 'template-word', filename: '论文模板.docx' }],
    analysis: {
      chapters: [{ id: 'chapter-1', title: '第 1 章 绪论', level: 1 }],
      rules: [{ id: 'rule-1', label: '正文字体', value: '宋体' }],
      sections: [], notes: [], missing: ['发布日期未注明'], unsupported: ['手写签名待核对'],
      identity_fields: [{ label: '作者签名', required: true }],
      conflicts: [{ id: 'size', label: '正文字号冲突', options: [{ id: 'body-size', value: '12 磅' }] }],
    },
  }
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {}
    if (url === base) return Response.json({ ...project, project_type: 'thesis' })
    if (url === base + '/thesis-requirements') return Response.json({title:'', keywords:[], sections:[], language:'zh-CN', revision:profile.revision,
      template:profile.bound_confirmation_id ? {name:template.name, confirmation_id:profile.bound_confirmation_id,
        chapters:template.analysis.chapters, source_file:{file_id:'template-word',filename:'论文模板.docx'}} : null})
    if (url === base + '/thesis-profile') {
      if (init?.method === 'PUT') {
        const { expected_revision, ...fields } = body
        profile = { ...profile, ...fields, revision: expected_revision + 1 }
      }
      return Response.json(profile)
    }
    if (url.startsWith(base + '/files?')) return Response.json({
      items: [
        { id: 'template-word', filename: '论文模板.docx', parse_status: 'parsed' },
        { id: 'historical-pdf', filename: '旧项目规范.pdf', parse_status: 'parsed' },
      ], total: 2, page: 1, page_size: 50,
    })
    if (url.startsWith(base + '/file-batches?')) return Response.json({ items: [], total: 0, page: 1, page_size: 5 })
    if (url === base + '/school-templates') {
      const item = { ...template, confirmation: confirmed ? { id: 'rules-1', chapters: template.analysis.chapters } : null }
      if (init?.method === 'POST') {
        templateCreated = true
        return Response.json(item, { status: 202 })
      }
      return Response.json({ items: templateCreated ? [item] : [] })
    }
    if (url === base + '/school-templates/template-old/confirm') {
      confirmed = true
      return Response.json({ id: 'rules-1' }, { status: 201 })
    }
    if (url === base + '/thesis-template-binding') {
      profile = { ...profile, revision: profile.revision + 1, bound_confirmation_id: body.confirmation_id }
      return Response.json(profile)
    }
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', fetch)
  window.history.replaceState(null, '', `#customer-project=${project.id}&step=details&schoolView=list`)
  render(<CustomerWorkspace />)
  const steps = await screen.findByRole('navigation', { name: '项目操作步骤' })
  expect(within(steps).getByRole('button', { name: '第 4 步：模板与资料整理', current: 'step' })).toBeTruthy()
  await act(() => vi.dynamicImportSettled())
  fireEvent.click(await screen.findByRole('button', { name: '学校资料' }))
  const school = screen.getByRole('textbox', { name: '学校' })
  await waitFor(() => expect(school.matches(':disabled')).toBe(false))
  fireEvent.change(school, { target: { value: '合成大学' } })
  fireEvent.change(screen.getByRole('textbox', { name: '学位类型' }), { target: { value: '硕士' } })
  fireEvent.change(screen.getByRole('textbox', { name: '适用年份 / 版本' }), { target: { value: '2026' } })
  fireEvent.click(screen.getByRole('button', { name: '保存学校资料' }))
  await waitFor(() => expect(profile).toMatchObject({ school: '合成大学', degree_type: '硕士', revision: 1 }))
  fireEvent.click(screen.getByRole('button', { name: '新建模板版本' }))
  const picker = screen.getByLabelText('批量选择 Word 文件')
  expect(picker.getAttribute('accept')).toBe('.docx')
  fireEvent.change(picker, { target: { files: [new File(['test'], '旧项目规范.pdf')] } })
  fireEvent.click(screen.getByRole('button', { name: '开始上传' }))
  expect(screen.getByRole('alert').textContent).toContain('学校模板和补充规范请选择 Word 文件。')
  expect(fetch.mock.calls.some(([url, init]) => url === base + '/file-batches' && init?.method === 'POST')).toBe(false)
  fireEvent.change(picker, { target: { files: [] } })
  await within(screen.getByLabelText('模板 Word 原件')).findByRole('option', { name: '论文模板.docx' })
  expect(within(screen.getByLabelText('补充规范 Word')).queryByRole('option', { name: '旧项目规范.pdf' })).toBeNull()
  fireEvent.change(screen.getByLabelText('模板 Word 原件'), { target: { value: 'template-word' } })
  fireEvent.click(screen.getByRole('button', { name: '提交模板解析' }))
  await screen.findByRole('heading', { name: '合成毕业论文模板' })
  // B04 task 5: one customer view; "采用这份模板" confirms and binds in one step.
  expect(screen.queryByRole('button', { name: '解析规则' })).toBeNull()
  expect(screen.getByRole('group', { name: '章节核对' })).toBeTruthy()
  expect(screen.getByRole('link', { name: '下载原文件' }).getAttribute('href')).toBe(base + '/files/template-word/download')
  const confirm = screen.getByRole('button', { name: '采用这份模板' })
  expect(confirm.matches(':disabled')).toBe(true)
  fireEvent.click(screen.getByRole('radio', { name: /12 磅/ }))
  fireEvent.click(confirm)
  await waitFor(() => expect(profile.bound_confirmation_id).toBe('rules-1'))
  expect(await screen.findByText('已采用学校模板 · 合成毕业论文模板')).toBeTruthy()
  expect(screen.getByRole('link', { name: '下载模板原件' }).getAttribute('href')).toBe(base + '/files/template-word/download')
  expect(fetch.mock.calls.every(([url]) => !url.includes('rule-suggestion') && !url.includes('/tasks/'))).toBe(true)
  const call = fetch.mock.calls.find(([url]) => url.endsWith('/confirm'))!
  expect(JSON.parse(String(call[1]?.body))).toMatchObject({
    decisions: [{ conflict_id: 'size', option_id: 'body-size' }],
    chapters: template.analysis.chapters,
  })
})

it.each(['research', 'thesis'] as const)('does not fetch SCI modules from a %s deep link', async project_type => {
  const fetch = vi.fn(async (url: string) => {
    if (url === base) return Response.json({ ...project, project_type })
    if (url === customer + '/progress') return Response.json(needsMaterials)
    if (project_type === 'thesis' && url === base + '/thesis-requirements') {
      return Response.json({ revision: 0, education_level: '', language: 'zh-CN', school: '', title: '', keywords: [], sections: [], template: null })
    }
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', fetch)
  window.history.replaceState(null, '', `#customer-project=${project.id}&step=journals`)
  render(<CustomerWorkspace />)
  await screen.findByRole('heading', { name: '项目资料', level: 1 })
  expect(screen.queryByRole('heading', { name: '期刊适配与 Word' })).toBeNull()
  const expectedRequests = [base, '/api/v1/billing/projects/' + project.id]
  if (project_type === 'thesis') expectedRequests.push(base + '/thesis-requirements')
  else expectedRequests.push(customer + '/progress')
  await waitFor(() => expect(fetch.mock.calls.map(([url]) => url)).toEqual(expectedRequests))
})

it('accepts Word, Excel and images including TIFF in the SCI upload picker without creating a PDF batch', async () => {
  const fetch = vi.fn(async (url: string, _init?: RequestInit) => {
    if (url === base) return Response.json({ ...project, project_type: 'sci' })
    if (url === base + '/sci-settings') return Response.json({ settings: null, revision: 0 })
    return Response.json({ items: [], total: 0, page: 1, page_size: 5 })
  })
  vi.stubGlobal('fetch', fetch)
  window.history.replaceState(null, '', `#customer-project=${project.id}&step=materials`)
  render(<CustomerWorkspace />)
  const upload = await screen.findByLabelText('批量选择 Excel / Word / 图片文件')
  expect(upload.getAttribute('accept')).toBe('.xlsx,.docx,.png,.jpg,.jpeg,.tif,.tiff')
  act(() => setLocale('en'))
  expect(screen.getByText('(multiple allowed)', { exact: true })).toBeTruthy()
  const choose = screen.getByRole('button', { name: 'Choose files' })
  expect(choose.getAttribute('aria-describedby')).toBe(screen.getByText('No files selected').id)
  fireEvent.change(upload, { target: { files: [new File(['test'], 'not-a-fact-source.pdf')] } })
  expect(screen.getByText('Files selected: 1')).toBeTruthy()
  act(() => setLocale('zh-CN'))
  fireEvent.click(screen.getByRole('button', { name: '开始上传' }))
  expect(screen.getByRole('alert').textContent).toContain('SCI 写作资料请选择 Word、Excel 或图片。')
  expect(fetch.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false)
})

it('recovers the original project by idempotency key when creation receipt was lost', async () => {
  const fetch = vi.fn(async (url: string, _init?: RequestInit) => {
    if (url === '/api/v1/projects') throw new TypeError('Response lost')
    return Response.json(project)
  })
  const created = vi.fn()
  vi.stubGlobal('fetch', fetch)
  render(<CustomerProjectCreate onCreated={created} onClose={vi.fn()} />)
  fireEvent.change(screen.getByLabelText('项目名称'), { target: { value: project.name } })
  fireEvent.change(screen.getByLabelText('研究目标'), { target: { value: project.research_topic } })
  fireEvent.click(screen.getByRole('button', { name: '创建项目' }))
  const retry = await screen.findByRole('button', { name: '重试创建项目' })
  const [, request] = fetch.mock.calls[0]
  const key = new Headers(request?.headers).get('Idempotency-Key')
  expect(key).toBeTruthy()
  fireEvent.click(retry)
  await waitFor(() => expect(created).toHaveBeenCalledWith(project))
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/v1/projects', `/api/v1/project-create-requests/${key}`])
})

it('keeps the feedback draft and idempotency key after an invalid success receipt', async () => {
  const entry = { id: 'saved', message: '请补充颜色说明。', created_at: project.created_at }
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
    .mockResolvedValueOnce(new Response('<html></html>'))
    .mockResolvedValueOnce(Response.json(entry))
  vi.stubGlobal('fetch', fetch)
  const saved = vi.fn()
  render(<CustomerFeedback projectId={project.id} entries={[]} onSaved={saved} />)
  const input = screen.getByRole('textbox', { name: '留言内容' }) as HTMLTextAreaElement
  fireEvent.change(input, { target: { value: entry.message } })
  fireEvent.click(screen.getByRole('button', { name: '发送留言' }))
  await screen.findByText('留言发送结果待确认，请重试发送。')
  expect(input.value).toBe(entry.message)
  expect(saved).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '重试发送留言' }))
  await screen.findByText('留言已发送。')
  expect(saved).toHaveBeenCalledOnce()
  const [first, second] = fetch.mock.calls.map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'))
  expect(first).toBeTruthy()
  expect(second).toBe(first)
})

const needsMaterials = {
  status: 'needs_materials', requirement_version: 2, submitted_at: project.created_at, updated_at: project.updated_at,
  note: '请补充 6 例对照组的分组表。', feedback: [], submissions: [],
}

function serveProject(projectType: string, extra?: (url: string, init?: RequestInit) => Response | undefined) {
  const item = { ...project, project_type: projectType }
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const reply = extra?.(url, init)
    if (reply) return reply
    if (url === base) return Response.json(item)
    if (url === base + '/sci-settings') return Response.json({ settings: null, revision: 0 })
    if (url === base + '/thesis-requirements') return Response.json({ revision: 0, language: 'zh-CN', school: '', title: '', keywords: [], sections: [], template: null })
    if (url === customer + '/progress') return Response.json(needsMaterials)
    const items = url.startsWith('/api/v1/projects?') ? [item] : []
    return Response.json({ items, total: items.length, page: 1, page_size: 12 })
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

it.each(['research', 'sci', 'thesis'])('opens a %s project at step one without requesting a suggested step', async projectType => {
  const fetch = serveProject(projectType)
  render(<CustomerWorkspace />)
  fireEvent.click(await screen.findByRole('button', { name: '打开项目 ' + project.name }))
  const heading = await screen.findByRole('heading', { name: '项目资料', level: 1 })
  expect(document.activeElement).toBe(heading)
  expect(screen.getByRole('button', { name: '第 1 步：项目资料', current: 'step' })).toBeTruthy()
  expect(window.location.hash).toBe(`#customer-project=${project.id}&step=details`)
  expect(fetch.mock.calls.some(([url]) => url === customer + '/summary')).toBe(false)
})

it('holds the project cards while opening, and drops them if access is denied', async () => {
  let finish!: (response: Response) => void
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === base) return new Promise<Response>(resolve => { finish = resolve })
    if (url.startsWith('/api/v1/projects?')) return Response.json({ items: [project], total: 1, page: 1, page_size: 12 })
    return Response.json({ items: [] })
  }))
  render(<CustomerWorkspace />)
  const open = await screen.findByRole('button', { name: '打开项目 ' + project.name })
  fireEvent.click(open)
  expect(open.isConnected).toBe(true)
  expect(open.closest('[inert]')).toBeTruthy()
  expect(screen.queryByText('正在读取项目……')).toBeNull()
  expect(screen.queryByLabelText('修改项目名称')).toBeNull()
  await act(async () => finish(new Response(null, { status: 403 })))
  expect(open.isConnected).toBe(false)
  expect(screen.queryByLabelText('修改项目名称')).toBeNull()
  expect(screen.getByRole('alert')).toBeTruthy()
})

it('reopens at step one after the customer visits task progress and returns to the list', async () => {
  serveProject('research')
  render(<CustomerWorkspace />)
  fireEvent.click(await screen.findByRole('button', { name: '打开项目 ' + project.name }))
  fireEvent.click(await screen.findByRole('button', { name: '第 4 步：任务进度' }))
  await screen.findByRole('button', { name: '补交资料' })
  fireEvent.click(screen.getByRole('button', { name: '我的项目' }))
  fireEvent.click(await screen.findByRole('button', { name: '打开项目 ' + project.name }))
  await screen.findByRole('button', { name: '第 1 步：项目资料', current: 'step' })
  expect(window.location.hash).toBe(`#customer-project=${project.id}&step=details`)
})

it('keeps returning analysis steps visible but read-only until the current project replies', async () => {
  window.history.replaceState(null, '', `#customer-project=${project.id}&step=requirements`)
  const waiting = new Map<string, (value: Response) => void>()
  const seen = new Set<string>()
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === base) return Response.json(project)
    const data = url === base + '/research-intake' ? { project_id: project.id, revision: 1, deliveries: [] }
      : url === customer + '/progress' ? needsMaterials
      : url === customer + '/deliveries' ? { items: [delivery] } : null
    if (!data) return Response.json([])
    if (seen.has(url)) return new Promise<Response>(resolve => waiting.set(url, resolve))
    seen.add(url)
    return Response.json(data)
  }))
  render(<CustomerWorkspace />)
  const step = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  await screen.findByText('提交需求')
  step('第 4 步：任务进度')
  await screen.findByText(needsMaterials.note)
  step('第 5 步：查看交付')
  await screen.findByText(delivery.title)
  step('第 3 步：选择需求')
  expect(screen.getByText('提交需求')).toHaveProperty('disabled', true)
  step('第 4 步：任务进度')
  expect(screen.getByText(needsMaterials.note).closest('[inert]')).toBeTruthy()
  await act(async () => waiting.get(customer + '/progress')!(Response.json({ ...needsMaterials, note: '更新后的说明' })))
  expect(screen.getByText('更新后的说明').closest('[inert]')).toBeNull()
  step('第 5 步：查看交付')
  expect(screen.getByText(delivery.title).closest('[inert]')).toBeTruthy()
  await act(async () => waiting.get(customer + '/deliveries')!(Response.json({ items: [] })))
  expect(screen.queryByText(delivery.title)).toBeNull()
  expect(screen.getByText('此项目暂无已发布交付。')).toBeTruthy()
})

it('does not briefly direct a customer to ordinary upload while the supplement status is pending', async () => {
  let respond!: (response: Response) => void
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === base) return Response.json(project)
    if (url === customer + '/progress') return new Promise<Response>(resolve => { respond = resolve })
    return Response.json({ items: [] })
  }))
  window.history.replaceState(null, '', `#customer-project=${project.id}&step=details`)
  render(<CustomerWorkspace />)
  await screen.findByRole('button', { name: '第 1 步：项目资料', current: 'step' })
  await waitFor(() => expect(respond).toBeTypeOf('function'))
  expect(screen.queryByRole('button', { name: '下一步 上传资料' })).toBeNull()
  await act(async () => respond(Response.json(needsMaterials)))
  expect(screen.getByRole('button', { name: '补交资料' })).toBeTruthy()
})

it('offers a direct supplement from step one only while the analyst is waiting', async () => {
  serveProject('research')
  window.history.replaceState(null, '', `#customer-project=${project.id}&step=details`)
  render(<CustomerWorkspace />)
  const upload = await screen.findByRole('button', { name: '补交资料' })
  expect(screen.getByRole('button', { name: '第 1 步：项目资料', current: 'step' })).toBeTruthy()
  fireEvent.click(upload)
  expect(await screen.findByRole('button', { name: '提交补充资料' })).toBeTruthy()
  expect(screen.getByRole('link', {name:'返回 任务进度'}).getAttribute('href')).toBe(`#customer-project=${project.id}&step=progress`)
  cleanup()
  serveProject('research', url => url === customer + '/progress' ? Response.json({ ...needsMaterials, status: 'materials_submitted' }) : undefined)
  window.history.replaceState(null, '', `#customer-project=${project.id}&step=details`)
  render(<CustomerWorkspace />)
  await screen.findByRole('button', { name: '下一步 上传资料' })
  expect(screen.queryByRole('button', { name: '补交资料' })).toBeNull()
})

it('supplements materials from progress with a return token and comes back to the submitted state', async () => {
  let progress: Record<string, unknown> = needsMaterials
  let files = [{ id: 'file-old', filename: '历史资料.xlsx', file_type: 'xlsx', parse_status: 'parsed', uploaded_at: project.created_at }]
  const fetch = serveProject('research', (url, init) => {
    if (url === customer + '/progress') return Response.json(progress)
    if (url.startsWith(base + '/files?')) return Response.json({ items: files, total: files.length, page: 1, page_size: 5 })
    if (url === customer + '/material-submissions' && init?.method === 'POST') {
      const created = { id: 'submission-1', requirement_version: 2, file_ids: ['file-new'], note: null, created_at: project.updated_at,
        files: [{ id: 'file-new', name: '对照组分组表.xlsx' }] }
      progress = { ...needsMaterials, status: 'materials_submitted', submissions: [created] }
      return Response.json(created, { status: 201 })
    }
  })
  window.history.replaceState(null, '', `#customer-project=${project.id}&step=progress`)
  render(<CustomerWorkspace />)
  fireEvent.click(await screen.findByRole('button', { name: '补交资料' }))
  await screen.findByRole('heading', { name: '补交资料', level: 1 })
  const params = new URLSearchParams(window.location.hash.slice(1))
  expect([params.get('step'), params.get('mode'), params.get('returnLabel'), params.get('return')])
    .toEqual(['upload', 'supplement', 'progress', `customer-project=${project.id}&step=progress`])
  expect(screen.getByRole('link', { name: '返回 任务进度' })).toBeTruthy()
  await screen.findByText('历史资料.xlsx')
  files = [{ id: 'file-new', filename: '对照组分组表.xlsx', file_type: 'xlsx', parse_status: 'parsed', uploaded_at: project.updated_at }, ...files]
  fireEvent.click(screen.getByRole('button', { name: '刷新资料' }))
  expect((await screen.findByRole('checkbox', { name: '对照组分组表.xlsx' }) as HTMLInputElement).checked).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: '提交补充资料' }))
  await screen.findByRole('heading', { name: '任务进度', level: 1 })
  expect(window.location.hash).toBe(`#customer-project=${project.id}&step=progress`)
  expect(await screen.findByText('已补交，等待核对')).toBeTruthy()
  expect(screen.getByText('已补交 1 个文件，无需再次提交。')).toBeTruthy()
  expect(fetch.mock.calls.some(([url]) => url === customer + '/summary')).toBe(false)
})

it('keeps supplement mode on its current step and resets it when leaving for another step', async () => {
  serveProject('research')
  window.history.replaceState(null, '', `#customer-project=${project.id}&step=progress`)
  render(<CustomerWorkspace />)
  fireEvent.click(await screen.findByRole('button', { name: '补交资料' }))
  await screen.findByRole('heading', { name: '补交资料', level: 1 })
  const stepper = within(screen.getByRole('navigation', { name: '项目操作步骤' }))
  const original = window.location.hash
  fireEvent.click(stepper.getByRole('button', { name: '第 2 步：补交资料', current: 'step' }))
  expect(window.location.hash).toBe(original)
  expect(await screen.findByRole('button', { name: '提交补充资料' })).toBeTruthy()
  expect(screen.getByRole('button', { name: '测序数据与样本表', pressed: true })).toBeTruthy()
  fireEvent.click(stepper.getByRole('button', { name: /项目资料/ }))
  await screen.findByRole('heading', { name: '项目资料', level: 1 })
  expect(window.location.hash).toBe(`#customer-project=${project.id}&step=details`)
  fireEvent.click(stepper.getByRole('button', { name: /上传资料/ }))
  await screen.findByRole('heading', { name: '上传资料', level: 1 })
  expect(window.location.hash).toBe(`#customer-project=${project.id}&step=upload`)
})

it('shows the customer project list with a heading, twelve projects per page and a way to create the first one', async () => {
  const fetch = vi.fn(async (url: string) => url.startsWith('/api/v1/projects?')
    ? Response.json({ items: [], total: 0, page: 1, page_size: 12 }) : new Response(null, { status: 404 }))
  vi.stubGlobal('fetch', fetch)
  render(<CustomerWorkspace />)
  const heading = screen.getByRole('heading', { name: '我的项目', level: 1 })
  expect(document.activeElement).toBe(heading)
  expect(await screen.findByText('还没有项目。新建一个项目，开始数据分析或论文写作。')).toBeTruthy()
  expect(fetch.mock.calls.some(([url]) => url === '/api/v1/projects?page=1&page_size=12')).toBe(true)
  const list = screen.getByRole('region', { name: '项目列表区域' })
  fireEvent.click(within(list).getByRole('button', { name: '新建项目' }))
  expect(screen.getByRole('dialog', { name: '新建项目' })).toBeTruthy()
})

it('filters, searches, refreshes and clears customer cards without showing a single page pager', async () => {
  const fetch = vi.fn(async (url: string) => url.startsWith('/api/v1/projects?')
    ? Response.json({ items: [project], total: 1, page: 1, page_size: 12 }) : Response.json({ items: [] }))
  vi.stubGlobal('fetch', fetch)
  render(<CustomerWorkspace />)
  const list = within(screen.getByRole('region', { name: '项目列表区域' }))
  const card = within(await list.findByRole('article'))
  expect(card.getByRole('heading', { name: project.name })).toBeTruthy()
  expect(card.getAllByRole('button')).toHaveLength(1)
  expect(card.getByRole('button', { name: '打开项目 客户项目样例' }).textContent).toBe('打开项目')
  expect(list.queryByRole('navigation', { name: '项目分页' })).toBeNull()
  fireEvent.click(list.getByRole('button', { name: '分析项目' }))
  const search = list.getByRole('searchbox', { name: '项目名称' })
  fireEvent.change(search, { target: { value: ' demo ' } })
  await waitFor(() => expect(list.getByRole('button', { name: '搜索' })).toHaveProperty('disabled', false))
  fireEvent.click(list.getByRole('button', { name: '搜索' }))
  const requests = () => fetch.mock.calls.filter(([url]) => url.startsWith('/api/v1/projects?')).map(([url]) => url)
  const filtered = '/api/v1/projects?page=1&page_size=12&q=demo&type=research'
  await waitFor(() => expect(requests().at(-1)).toBe(filtered))
  await waitFor(() => expect(list.getByRole('button', { name: '刷新' })).toHaveProperty('disabled', false))
  fireEvent.click(list.getByRole('button', { name: '刷新' }))
  await waitFor(() => expect(requests().slice(-2)).toEqual([filtered, filtered]))
  fireEvent.click(list.getByRole('button', { name: '清除筛选' }))
  expect(search).toHaveProperty('value', '')
  await waitFor(() => expect(requests().at(-1)).toBe('/api/v1/projects?page=1&page_size=12'))
})

it('keeps the cards, count and matching balances while filter responses arrive out of order', async () => {
  const paper = { ...project, id: 'paper', name: '写作项目', project_type: 'sci' }
  const page = (items: typeof project[]) => Response.json({ items, total: items.length, page: 1, page_size: 12 })
  let finishResearch!: (response: Response) => void
  let finishPaper!: (response: Response) => void
  let finishBalance!: (response: Response) => void
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('&type=research')) return new Promise<Response>(resolve => { finishResearch = resolve })
    if (url.endsWith('&type=sci')) return new Promise<Response>(resolve => { finishPaper = resolve })
    if (url.startsWith('/api/v1/projects?')) return page([project, paper])
    if (url.endsWith('?ids=paper')) return new Promise<Response>(resolve => { finishBalance = resolve })
    return Response.json({ items: [{ project_id: paper.id, kind: 'exempt' }] })
  }))
  render(<CustomerWorkspace />)
  const region = screen.getByRole('region', { name: '项目列表区域' })
  const list = within(region)
  const badge = await list.findByText('免付费')
  const card = list.getByRole('heading', { name: paper.name })
  const content = list.getByRole('region', { name: '项目列表' })
  content.scrollTop = 180
  for (const name of ['分析项目', 'SCI 论文']) {
    fireEvent.click(list.getByRole('button', { name }))
    expect(list.getByRole('button', { name, pressed: true })).toBeTruthy()
    expect(region.getAttribute('aria-busy')).toBe('true')
    expect(list.queryByText('正在读取项目列表……')).toBeNull()
    expect(list.getByText('共 2 个项目')).toBeTruthy()
    expect(list.getByRole('heading', { name: paper.name })).toBe(card)
    expect(list.getByText('免付费')).toBe(badge)
    expect(content.scrollTop).toBe(180)
  }
  await act(async () => finishPaper(page([paper])))
  expect(content.scrollTop).toBe(0)
  expect(list.getByText('共 1 个项目')).toBeTruthy()
  expect(list.getByText('免付费')).toBe(badge)
  await act(async () => finishResearch(page([project])))
  expect(list.queryByText(project.name)).toBeNull()
  expect(list.getByRole('heading', { name: paper.name })).toBe(card)
  await act(async () => finishBalance(Response.json({ items: [{ project_id: paper.id, frozen: true }] })))
  expect(list.getByText('已冻结')).toBeTruthy()
  expect(region.getAttribute('aria-busy')).toBe('false')
})

it('keeps the displayed page number until the next page arrives and drops stale cards on failure', async () => {
  let respond!: (response: Response) => void
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (!url.startsWith('/api/v1/projects?')) return Response.json({ items: [] })
    return new Promise<Response>(resolve => { respond = resolve })
  }))
  render(<CustomerWorkspace />)
  const list = within(screen.getByRole('region', { name: '项目列表区域' }))
  expect(list.queryByText('正在读取项目列表……')).toBeNull()
  expect(await list.findByText('正在读取项目列表……')).toBeTruthy()
  await act(async () => respond(Response.json({ items: [project], total: 13, page: 1, page_size: 12 })))
  fireEvent.click(list.getByRole('button', { name: '下一页' }))
  expect(list.getByText('共 13 个项目 · 第 1 / 2 页')).toBeTruthy()
  expect(list.queryByText('正在读取项目列表……')).toBeNull()
  await act(async () => respond(Response.json({ items: [project], total: 13, page: 2, page_size: 12 })))
  expect(list.getByText('共 13 个项目 · 第 2 / 2 页')).toBeTruthy()
  fireEvent.click(list.getByRole('button', { name: '毕业论文' }))
  expect(list.getByText('共 13 个项目 · 第 2 / 2 页')).toBeTruthy()
  await act(async () => respond(Response.json({}, { status: 500 })))
  expect(list.queryByRole('article')).toBeNull()
  fireEvent.click(list.getByRole('button', { name: '重试项目列表' }))
  await act(async () => respond(Response.json({ items: [], total: 0, page: 1, page_size: 12 })))
  expect(list.getByText('没有匹配的项目。')).toBeTruthy()
  fireEvent.click(list.getByRole('button', { name: '清除筛选' }))
  expect(list.getByText('没有匹配的项目。')).toBeTruthy()
  expect(list.queryByRole('button', { name: '新建项目' })).toBeNull()
  await act(async () => respond(Response.json({ items: [project], total: 1, page: 1, page_size: 12 })))
  expect(list.getByRole('article')).toBeTruthy()
})

it('returns to the last available customer project page after a refresh shrinks the results', async () => {
  let total = 13
  serveProject('research', url => {
    if (!url.startsWith('/api/v1/projects?')) return
    const page = Number(new URL(url, 'http://testserver').searchParams.get('page'))
    const items = page === 1 ? [project] : total === 13 ? [{ ...project, name: '末页项目' }] : []
    return Response.json({ items, total, page, page_size: 12 })
  })
  render(<CustomerWorkspace />)
  fireEvent.click(await screen.findByRole('button', { name: '下一页' }))
  await screen.findByText('末页项目')
  total = 12
  fireEvent.click(screen.getByRole('button', { name: '刷新' }))
  await screen.findByText('共 12 个项目')
  expect(screen.getByRole('button', { name: '打开项目 ' + project.name })).toBeTruthy()
})

it('counts customer pages by twelve projects', async () => {
  const items = Array.from({ length: 12 }, (_, index) => ({ ...project, id: 'p' + index, name: '项目 ' + index }))
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.startsWith('/api/v1/projects?')
    ? Response.json({ items, total: 13, page: 1, page_size: 12 }) : new Response(null, { status: 404 })))
  render(<CustomerWorkspace />)
  expect(await screen.findByText('共 13 个项目 · 第 1 / 2 页')).toBeTruthy()
})

it('names the project list in English', async () => {
  setLocale('en')
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items: [], total: 0, page: 1, page_size: 12 })))
  render(<CustomerWorkspace />)
  expect(screen.getByRole('heading', { name: 'My projects', level: 1 })).toBeTruthy()
  expect(await screen.findByText('No projects yet. Create a project to start a data analysis or paper writing.')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Back to my projects' })).toBeTruthy()
})

it('uses singular and plural file counts on English project cards', async () => {
  setLocale('en')
  const items = [0, 1, 2].map(count => ({ ...project, id: 'p' + count, name: 'Project ' + count, file_count: count }))
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items, total: items.length, page: 1, page_size: 12 })))
  render(<CustomerWorkspace />)
  const rows = await screen.findAllByRole('article')
  expect(rows.map(row => row.querySelector('.research-project-meta span')?.textContent)).toEqual(['0 files', '1 file', '2 files'])
})

it('uses English for the pending project detail read', async () => {
  setLocale('en')
  window.history.replaceState(null, '', '#customer-project=' + project.id + '&step=details')
  let finish!: (response: Response) => void
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url === base
    ? new Promise<Response>(resolve => { finish = resolve })
    : Response.json({ items: [], total: 0, page: 1, page_size: 12 })))
  render(<CustomerWorkspace />)
  expect(screen.queryByText('Loading project…')).toBeNull()
  expect((await screen.findByRole('status')).textContent).toBe('Loading project…')
  await act(async () => finish(Response.json(project)))
  expect(screen.queryByText('Loading project…')).toBeNull()
})

it('keeps a pending save on the same step and reports the confirmed change in a toast', async () => {
  window.history.replaceState(null, '', '#customer-project=' + project.id + '&step=details')
  const alert = vi.spyOn(window, 'alert').mockImplementation(() => {})
  let finish!: (response: Response) => void
  let current = project
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === base && init?.method === 'PATCH') return new Promise<Response>(resolve => { finish = resolve })
    return Response.json(url === base ? current : { items: [] })
  }))
  render(<CustomerWorkspace />)
  fireEvent.change(await screen.findByLabelText('修改项目名称'), { target: { value: '新名称' } })
  fireEvent.click(screen.getByRole('button', { name: '保存修改：项目名称' }))
  fireEvent.click(screen.getByRole('button', { name: '第 2 步：上传资料' }))
  expect(window.location.hash).toContain('step=details')
  expect(alert).not.toHaveBeenCalled()
  expect(screen.getByText(/当前保存请求尚未完成/).matches('.action-toast')).toBe(true)
  current = { ...project, name: '新名称' }
  await act(async () => finish(Response.json(current)))
  expect(screen.getByText('项目资料已保存。').matches('.action-toast')).toBe(true)
})

it('previews the current SCI file list but waits for the actual next destination', async () => {
  window.history.replaceState(null, '', '#customer-project=' + project.id + '&step=details')
  let finishAssembly!: (response: Response) => void
  let finishFiles!: (response: Response) => void
  let filesRead = 0
  const filePage = (filename: string) => Response.json({
    items: [{id: 'file1', filename, file_type: 'docx', parse_status: 'parsed'}], page: 1, page_size: 5, total: 1,
  })
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === base) return Response.json({ ...project, project_type: 'sci', file_count: 1 })
    if (url === base + '/sci-settings') return Response.json({ settings: null, revision: 1 })
    if (url.startsWith(base + '/files?')) return ++filesRead === 1 ? filePage('旧资料.docx')
      : new Promise<Response>(resolve => { finishFiles = resolve })
    if (url.includes('/assembly?')) return new Promise<Response>(resolve => { finishAssembly = resolve })
    return Response.json({ items: [], total: 0, page: 1, page_size: 5 })
  }))
  render(<CustomerWorkspace />)
  await screen.findByText('此项目尚未填写 SCI 建项资料。')
  expect(filesRead).toBe(1)
  fireEvent.click(screen.getByRole('button', { name: '第 2 步：上传资料' }))
  expect(screen.getByText('旧资料.docx').closest('[inert]')).toBeTruthy()
  expect(screen.queryByText('正在读取文件列表……')).toBeNull()
  expect(screen.queryByRole('button', { name: '下一步 图件拼版' })).toBeNull()
  expect(screen.queryByRole('button', { name: /^下一步/ })).toBeNull()
  expect(screen.queryByText('正在读取拼版列表……')).toBeNull()
  await act(async () => finishFiles(filePage('最新资料.docx')))
  expect(screen.getByText('最新资料.docx').closest('[inert]')).toBeNull()
  await act(async () => finishAssembly(Response.json({available:{total:0},groups:{total:0},has_pending:false})))
  expect((screen.getByRole('button', { name: '下一步 论文模板与配图' }) as HTMLButtonElement).disabled).toBe(false)
})
