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
    if (url.startsWith(base + '/file-batches?')) {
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
  const projectPager = screen.getByRole('navigation', { name: '项目分页' })
  expect(Array.from(projectPager.children, child => child.textContent)).toEqual(['上一页', '共 0 个项目 · 第 1 / 1 页', '下一页'])
  fireEvent.click(screen.getAllByRole('button', { name: '新建项目' })[0])
  const dialog = screen.getByRole('dialog', { name: '新建项目' })
  expect(within(dialog).getByLabelText('项目名称').closest('form')?.classList.contains('project-form')).toBe(true)
  fireEvent.change(within(dialog).getByLabelText('项目名称'), { target: { value: project.name } })
  fireEvent.change(within(dialog).getByLabelText('研究目标'), { target: { value: project.research_topic } })
  fireEvent.click(within(dialog).getByRole('button', { name: '创建项目' }))
  const firstUpload = await screen.findByRole('heading', { name: '上传资料', level: 1 })
  expect(document.activeElement).toBe(firstUpload)
  expect(window.location.hash).toContain('step=upload')
  fireEvent.click(screen.getByRole('button', { name: /第 1 步：项目资料/ }))
  const detailsHeading = await screen.findByRole('heading', { name: '项目资料', level: 1 })
  expect(screen.queryByRole('heading', { name: project.name })).toBeNull()
  expect(screen.getByRole('textbox', { name: '修改项目名称' })).toHaveProperty('value', project.name)
  expect(document.activeElement).toBe(detailsHeading)
  const stepper = screen.getByRole('navigation', { name: '项目操作步骤' })
  expect(within(stepper).getAllByRole('button')).toHaveLength(5)
  expect(within(stepper).queryByRole('button', { name: /执行分析/ })).toBeNull()
  const [, create] = fetch.mock.calls.find(([url]) => url === '/api/v1/projects')!
  expect(new Headers(create?.headers).get('Idempotency-Key')).toBeTruthy()
  expect(JSON.parse(String(create?.body))).toMatchObject({
    name: project.name, research_topic: project.research_topic, project_type: 'research', delivery_kinds: ['analysis'],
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
  await screen.findByLabelText('批量选择 Excel / Word / PDF / 图片 文件')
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
  expect(JSON.parse(String(create?.body))).toMatchObject({ project_type: 'sci', sci_settings: settings })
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
    name:value,research_topic:value,project_type:'thesis',default_output_language:'zh-CN',
  })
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
  fireEvent.change(screen.getByLabelText('项目名称'), { target: { value: thesis.name } })
  fireEvent.change(screen.getByLabelText('研究目标'), { target: { value: thesis.research_topic } })
  fireEvent.click(screen.getByRole('button', { name: '创建项目' }))
  expect(screen.getByRole('alert').textContent).toContain('请选择学位层次。')
  expect(fetch).not.toHaveBeenCalled()
  fireEvent.change(degree, { target: { value: requirements.education_level } })
  fireEvent.change(language, { target: { value: 'en' } })
  expect(await screen.findByText(/5000–7500/)).toBeTruthy()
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

it('opens an existing published analysis delivery from an older paper project', async () => {
  const legacy = { ...project, project_type: 'thesis', has_analysis_history: true }
  const fetch = vi.fn(async (url: string) => {
    if (url === base) return Response.json(legacy)
    if (url === customer + '/deliveries') return Response.json({ items: [delivery] })
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', fetch)
  window.history.replaceState(null, '', `#customer-project=${project.id}&step=deliveries`)
  render(<CustomerWorkspace />)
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
  const input = screen.getByRole('textbox', { name: '反馈内容' }) as HTMLTextAreaElement
  fireEvent.change(input, { target: { value: entry.message } })
  fireEvent.click(screen.getByRole('button', { name: '发送反馈' }))
  await screen.findByText('反馈发送结果待确认，请重试原请求。')
  expect(input.value).toBe(entry.message)
  expect(saved).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '重试发送反馈' }))
  await screen.findByText('反馈已发送。')
  expect(saved).toHaveBeenCalledOnce()
  const [first, second] = fetch.mock.calls.map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'))
  expect(first).toBeTruthy()
  expect(second).toBe(first)
})

// B02 task 5: summary landing (接口设计第一节 2–3) and the supplement round trip (第二节 4, 第六节 1).
const summaryTarget = {
  delivery_id: null, snapshot_id: null, manuscript_id: null, revision: null, round_id: null, item_id: null,
  template_version_id: null, view: null, mode: null,
}
function landing(kind: string, step: string, target: Partial<Record<keyof typeof summaryTarget, string | number>> = {}) {
  return { project_id: project.id, project_type: 'research', kind, actor: 'customer', step, target: { ...summaryTarget, ...target },
    message_key: 'summary.' + kind, message_params: {}, updated_at: project.updated_at }
}
const needsMaterials = {
  status: 'needs_materials', requirement_version: 2, submitted_at: project.created_at, updated_at: project.updated_at,
  note: '请补充 6 例对照组的分组表。', feedback: [], submissions: [],
}

function serveSummary(summary: () => Promise<Response> | Response, extra?: (url: string, init?: RequestInit) => Response | undefined) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const reply = extra?.(url, init)
    if (reply) return reply
    if (url === base) return Response.json(project)
    if (url === customer + '/summary') return summary()
    if (url === customer + '/progress') return Response.json(needsMaterials)
    const items = url.startsWith('/api/v1/projects?') ? [project] : []
    return Response.json({ items, total: items.length, page: 1, page_size: 5 })
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

it('opens the supplement page straight from the project list when the analyst needs materials', async () => {
  serveSummary(() => Response.json(landing('supplement_needed', 'upload', { mode: 'supplement' })))
  const push = vi.spyOn(window.history, 'pushState')
  render(<CustomerWorkspace />)
  fireEvent.click(await screen.findByRole('button', { name: '打开项目 ' + project.name }))
  const heading = await screen.findByRole('heading', { name: '补交资料', level: 1 })
  expect(new URLSearchParams(window.location.hash.slice(1)).get('step')).toBe('upload')
  expect(new URLSearchParams(window.location.hash.slice(1)).get('mode')).toBe('supplement')
  expect(push).toHaveBeenCalledTimes(1)
  await waitFor(() => expect(document.activeElement).toBe(heading))
  expect(await screen.findByText('请补充 6 例对照组的分组表。')).toBeTruthy()
  expect(screen.queryByRole('link', { name: '返回 任务进度' })).toBeNull()
})

it('writes delivery targets into the address when the report is ready', async () => {
  serveSummary(() => Response.json(landing('delivery_ready', 'deliveries', { delivery_id: 'delivery-1', snapshot_id: 'released-1', revision: 3 })),
    url => url === customer + '/deliveries' ? Response.json({ items: [] }) : undefined)
  render(<CustomerWorkspace />)
  fireEvent.click(await screen.findByRole('button', { name: '打开项目 ' + project.name }))
  await waitFor(() => expect(new URLSearchParams(window.location.hash.slice(1)).get('step')).toBe('deliveries'))
  const params = new URLSearchParams(window.location.hash.slice(1))
  expect([params.get('delivery'), params.get('snapshot'), params.get('revision'), params.has('mode')]).toEqual(['delivery-1', 'released-1', '3', false])
})

it('stays on project details with a retry when the summary cannot be read', async () => {
  let fail = true
  const fetch = serveSummary(() => fail
    ? Response.json({ detail: { code: 'internal_error' } }, { status: 500 })
    : Response.json(landing('supplement_needed', 'upload', { mode: 'supplement' })))
  render(<CustomerWorkspace />)
  fireEvent.click(await screen.findByRole('button', { name: '打开项目 ' + project.name }))
  expect(await screen.findByText('暂时无法读取项目进度。')).toBeTruthy()
  expect(screen.getByRole('heading', { name: '项目资料', level: 1 })).toBeTruthy()
  expect(screen.getByRole('textbox', { name: '修改项目名称' })).toHaveProperty('readOnly', false)
  fail = false
  fireEvent.click(screen.getByRole('button', { name: '重新读取' }))
  expect(await screen.findByRole('heading', { name: '补交资料', level: 1 })).toBeTruthy()
  expect(fetch.mock.calls.filter(([url]) => url === customer + '/summary')).toHaveLength(2)
})

it('does not read the summary for an address that already names a step', async () => {
  window.history.replaceState(null, '', `#customer-project=${project.id}&step=details`)
  const fetch = serveSummary(() => Response.json(landing('supplement_needed', 'upload', { mode: 'supplement' })))
  render(<CustomerWorkspace />)
  await screen.findByRole('heading', { name: '项目资料', level: 1 })
  await screen.findByRole('textbox', { name: '修改项目名称' })
  expect(fetch.mock.calls.some(([url]) => url === customer + '/summary')).toBe(false)
})

it('discards a late summary after the customer picks a step', async () => {
  let release: (response: Response) => void = () => {}
  serveSummary(() => new Promise<Response>(resolve => { release = resolve }))
  render(<CustomerWorkspace />)
  fireEvent.click(await screen.findByRole('button', { name: '打开项目 ' + project.name }))
  const stepper = await screen.findByRole('navigation', { name: '项目操作步骤' })
  fireEvent.click(within(stepper).getByRole('button', { name: /任务进度/ }))
  await screen.findByRole('heading', { name: '任务进度', level: 1 })
  release(Response.json(landing('supplement_needed', 'upload', { mode: 'supplement' })))
  await new Promise(resolve => setTimeout(resolve, 20))
  expect(new URLSearchParams(window.location.hash.slice(1)).get('step')).toBe('progress')
  expect(screen.getByRole('heading', { name: '任务进度', level: 1 })).toBeTruthy()
})

it('supplements materials from progress with a return token and comes back to the submitted state', async () => {
  let progress: Record<string, unknown> = needsMaterials
  let files = [{ id: 'file-old', filename: '历史资料.xlsx', file_type: 'xlsx', parse_status: 'parsed', uploaded_at: project.created_at }]
  const fetch = serveSummary(() => Response.json(landing('details', 'details')), (url, init) => {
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
  expect(screen.getByText(/^已补交 1 个文件 · .+，等待分析员核对$/)).toBeTruthy()
  expect(fetch.mock.calls.some(([url]) => url === customer + '/summary')).toBe(false)
})

it('drops the return token when the customer picks a step label from the supplement page', async () => {
  serveSummary(() => Response.json(landing('details', 'details')))
  window.history.replaceState(null, '', `#customer-project=${project.id}&step=progress`)
  render(<CustomerWorkspace />)
  fireEvent.click(await screen.findByRole('button', { name: '补交资料' }))
  await screen.findByRole('heading', { name: '补交资料', level: 1 })
  fireEvent.click(within(screen.getByRole('navigation', { name: '项目操作步骤' })).getByRole('button', { name: /上传资料/ }))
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
  expect(screen.getByRole('status').textContent).toBe('Loading project…')
  await act(async () => finish(Response.json(project)))
  expect(screen.queryByText('Loading project…')).toBeNull()
})
