import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearApiSession, setApiSession } from '../../shared/api/client'
import { setLocale } from '../../shared/i18n'
import ProjectAssignmentsPanel from './ProjectAssignmentsPanel'

const base = '/api/v1/admin/project-assignments'
const row = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, name, research_topic: '比较两组', project_type: 'research', customer_email: id + '@example.test',
  analyst_id: null as string | null, analyst_email: null as string | null, revision: 0, submitted_version: 1,
  progress_status: 'pending_assignment', required_analyses: ['single_cell', 'bulk'], updated_at: '2026-11-19T00:00:00Z', ...extra,
})
const analyst = { id: 'analyst-a', email: 'analyst-a@example.test', role: 'analyst', active: true }
let rows: ReturnType<typeof row>[] = []
let fetchMock: ReturnType<typeof vi.fn>
const dialogMethods = ['showModal', 'close'] as const
const originalDialogMethods = dialogMethods.map(name => Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, name))

beforeEach(() => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false } },
  })
  rows = [row('p1', '第一项目'), row('p2', '第二项目', { required_analyses: [] })]
  setApiSession('csrf', 'admin')
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith(base + '?')) return Response.json({ items: rows, total: rows.length, page: 1, page_size: 10 })
    if (url.startsWith('/api/v1/admin/users?')) return Response.json({ items: [analyst], total: 1, page: 1, page_size: 10 })
    const id = url.slice(base.length + 1)
    if (init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body))
      const current = rows.find(item => item.id === id)!
      return Response.json({ ...current, analyst_id: body.analyst_id, analyst_email: body.analyst_id ? analyst.email : null,
        revision: current.revision + 1, progress_status: body.analyst_id ? 'assigned' : 'pending_assignment' })
    }
    return Response.json({ detail: { code: 'invalid_request' } }, { status: 422 })
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  dialogMethods.forEach((name, index) => {
    const original = originalDialogMethods[index]
    if (original) Object.defineProperty(HTMLDialogElement.prototype, name, original)
    else Reflect.deleteProperty(HTMLDialogElement.prototype, name)
  })
  vi.unstubAllGlobals()
  clearApiSession()
  setLocale('zh-CN')
})

function mount() {
  render(<ProjectAssignmentsPanel active onForbidden={() => undefined} registerLeaveGuard={() => () => undefined} />)
}
const listUrls = () => fetchMock.mock.calls.map(([url]) => String(url)).filter(url => url.startsWith(base + '?'))
const statuses = (url: string) => new URL(url, 'http://test').searchParams.getAll('status')

it('filters by pending, in-progress and all with repeated status parameters', async () => {
  mount()
  const group = await screen.findByRole('group', { name: '筛选项目' })
  const toolbar = within(group.closest<HTMLElement>('.admin-account-toolbar')!)
  expect(toolbar.getByRole('button', { name: '搜索' })).toBeTruthy()
  expect(toolbar.getByRole('button', { name: '刷新' })).toBeTruthy()
  const filter = within(group)
  expect(filter.getByRole('button', { name: '待分配' }).getAttribute('aria-pressed')).toBe('true')
  await screen.findByText('第一项目')
  expect(statuses(listUrls().at(-1)!)).toEqual(['pending_assignment'])

  fireEvent.click(filter.getByRole('button', { name: '处理中' }))
  await waitFor(() => expect(statuses(listUrls().at(-1)!)).toEqual(['assigned', 'analyzing', 'needs_materials', 'materials_submitted']))
  expect(filter.getByRole('button', { name: '处理中' }).getAttribute('aria-pressed')).toBe('true')

  fireEvent.click(filter.getByRole('button', { name: '全部' }))
  await waitFor(() => expect(listUrls().at(-1)).not.toContain('status='))
  expect(new URL(listUrls().at(-1)!, 'http://test').searchParams.get('page')).toBe('1')
})

it('shows the required analyses with the customer requirement labels and the resubmitted status', async () => {
  rows = [row('p1', '第一项目', { progress_status: 'materials_submitted' })]
  mount()
  const table = within(await screen.findByRole('table'))
  expect(table.getByRole('columnheader', { name: '所需分析' })).toBeTruthy()
  expect(await table.findByText('单细胞 RNA 测序数据分析、RNA 转录组学分析')).toBeTruthy()
  expect(table.getByText('已补交，等待核对')).toBeTruthy()
})

it('removes assigned rows from pending, shows a receipt and focuses the next row without refetching', async () => {
  mount()
  await screen.findByText('第一项目')
  const [first] = screen.getAllByRole('button', { name: '分配分析员' })
  fireEvent.click(first)
  const dialog = within(screen.getByRole('dialog', { name: '分配分析员' }))
  const candidates = dialog.getByRole('group', {name: '选择分析员'})
  expect(dialog.getByText('所需分析：单细胞 RNA 测序数据分析、RNA 转录组学分析')).toBeTruthy()
  fireEvent.click(await within(candidates).findByRole('radio', { name: 'analyst-a@example.test' }))
  const listReads = listUrls().length
  fireEvent.click(dialog.getByRole('button', { name: '确认分配' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  const table = within(screen.getByRole('table'))
  expect(table.queryByText('第一项目')).toBeNull()
  expect(table.queryByRole('button', { name: '更换分析员' })).toBeNull()
  expect(screen.getByRole('status').textContent).toBe('已将「第一项目」分配给 analyst-a@example.test。')
  expect(screen.getByText('第 1 页，共 1 条')).toBeTruthy()
  const next = within(screen.getByText('第二项目').closest('tr')!).getByRole('button', { name: '分配分析员' })
  expect(document.activeElement).toBe(next)
  expect(listUrls()).toHaveLength(listReads)
  expect(screen.queryByText('待分配项目已处理完。')).toBeNull()

  fireEvent.click(next)
  const second = within(await screen.findByRole('dialog', { name: '分配分析员' }))
  expect(second.getByText('所需分析：—')).toBeTruthy()
  fireEvent.click(await second.findByRole('radio', { name: 'analyst-a@example.test' }))
  fireEvent.click(second.getByRole('button', { name: '确认分配' }))
  expect(await screen.findByText('待分配项目已处理完。')).toBeTruthy()
  expect(table.queryByText('第二项目')).toBeNull()
  expect(screen.getByText('第 1 页，共 0 条')).toBeTruthy()
  expect(screen.queryByText('没有符合筛选条件的记录。')).toBeNull()
  expect(listUrls()).toHaveLength(listReads)
})

it('limits the completion message to the applied search and clears the receipt on refresh', async () => {
  mount()
  await screen.findByText('第二项目')
  rows = rows.slice(0, 1)
  fireEvent.change(screen.getByLabelText('搜索项目或客户'), { target: { value: '第一项目' } })
  fireEvent.click(screen.getByRole('button', { name: '搜索' }))
  fireEvent.click(await screen.findByRole('button', { name: '分配分析员' }))
  fireEvent.click(await screen.findByRole('radio', { name: analyst.email }))
  fireEvent.click(screen.getByRole('button', { name: '确认分配' }))
  expect(await screen.findByText('符合搜索条件的待分配项目已处理完。')).toBeTruthy()
  expect(screen.queryByText('待分配项目已处理完。')).toBeNull()
  expect(screen.getByText('第 1 页，共 0 条')).toBeTruthy()
  rows = []
  fireEvent.click(screen.getByRole('button', { name: '刷新' }))
  expect(await screen.findByText('没有符合筛选条件的记录。')).toBeTruthy()
  expect(screen.queryByText(/已处理完|已将/)).toBeNull()
})

it('explains why the current analyst cannot be replaced when there is no alternative', async () => {
  rows = [row('p1', '第一项目', { analyst_id: analyst.id, analyst_email: analyst.email, revision: 1, progress_status: 'assigned' })]
  mount()
  fireEvent.click(screen.getByRole('button', { name: '处理中' }))
  fireEvent.click(await screen.findByRole('button', { name: '更换分析员' }))
  expect(await screen.findByRole('radio', { name: analyst.email })).toHaveProperty('disabled', true)
  expect(screen.getByText('暂无其他可用分析员。可在账号管理中启用其他分析员。')).toBeTruthy()
  expect(screen.getByRole('button', { name: '确认分配' })).toHaveProperty('disabled', true)
})

it('labels the revoke field as the revoke reason', async () => {
  rows = [row('p1', '第一项目', { analyst_id: 'analyst-a', analyst_email: analyst.email, revision: 1, progress_status: 'assigned' })]
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '撤回授权' }))
  const dialog = within(await screen.findByRole('dialog', { name: '撤回授权' }))
  expect(dialog.queryByLabelText('分配理由')).toBeNull()
  fireEvent.change(dialog.getByLabelText('撤回理由'), { target: { value: '短' } })
  fireEvent.submit(dialog.getByRole('button', { name: '确认撤回' }).closest('form')!)
  expect(await dialog.findByText('请填写 5 至 500 字的撤回理由。')).toBeTruthy()
})

it('fills the pending page after assignments so shifting offsets never skip the next project', async () => {
  const queue = [row('p1', '第一项目'), row('p2', '第二项目'), row('p3', '第三项目')]
  rows = queue.slice()
  const original = fetchMock.getMockImplementation()!
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.startsWith(base + '?')) {
      const page = Number(new URL(url, 'http://test').searchParams.get('page'))
      return Response.json({ items: queue.slice(2 * (page - 1), 2 * page), total: queue.length, page, page_size: 2 })
    }
    const response = await original(url, init)
    if (init?.method === 'PATCH') queue.splice(queue.findIndex(item => url.endsWith('/' + item.id)), 1)
    return response
  })
  mount()
  for (const name of ['第一项目', '第二项目', '第三项目']) {
    const target = await screen.findByText(name)
    fireEvent.click(within(target.closest('tr')!).getByRole('button', { name: '分配分析员' }))
    const dialog = within(await screen.findByRole('dialog', { name: '分配分析员' }))
    fireEvent.click(await dialog.findByRole('radio', { name: analyst.email }))
    fireEvent.click(dialog.getByRole('button', { name: '确认分配' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    if (queue.length) expect(screen.queryByText('待分配项目已处理完。')).toBeNull()
  }
  expect(await screen.findByText('待分配项目已处理完。')).toBeTruthy()
  expect(listUrls().every(url => url.includes('page=1&'))).toBe(true)
})

it('returns to the last active page after revoking its only remaining assignment', async () => {
  rows = rows.map(project => ({ ...project, analyst_id: analyst.id, analyst_email: analyst.email, revision: 1, progress_status: 'assigned' }))
  const original = fetchMock.getMockImplementation()!
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.startsWith(base + '?')) {
      const query = new URL(url, 'http://test').searchParams
      const page = Number(query.get('page'))
      const active = rows.filter(item => query.getAll('status').includes(item.progress_status))
      return Response.json({ items: active.slice(page - 1, page), total: active.length, page, page_size: 1 })
    }
    if (init?.method === 'PATCH') rows[1].progress_status = 'pending_assignment'
    return original(url, init)
  })
  mount()
  fireEvent.click(screen.getByRole('button', { name: '处理中' }))
  await screen.findByText('第一项目')
  fireEvent.click(screen.getByRole('button', { name: '下一页' }))
  await screen.findByText('第二项目')
  fireEvent.click(screen.getByRole('button', { name: '撤回授权' }))
  fireEvent.change(screen.getByLabelText('撤回理由'), { target: { value: '客户撤回本次分析' } })
  fireEvent.click(screen.getByRole('button', { name: '确认撤回' }))
  expect(await screen.findByText('第 1 页，共 1 条')).toBeTruthy()
  expect(screen.getByText('第一项目')).toBeTruthy()
})

it('never calls the whole queue finished after assigning the last row of page two', async () => {
  const original = fetchMock.getMockImplementation()!
  let pending = true
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.startsWith(base + '?')) {
      const page = Number(new URL(url, 'http://test').searchParams.get('page'))
      return Response.json({ items: rows.slice(page - 1, pending ? page : 1), total: pending ? 2 : 1, page, page_size: 1 })
    }
    if (init?.method === 'PATCH') pending = false
    return original(url, init)
  })
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '下一页' }))
  await screen.findByText('第二项目')
  fireEvent.click(screen.getByRole('button', { name: '分配分析员' }))
  fireEvent.click(await screen.findByRole('radio', { name: analyst.email }))
  fireEvent.click(screen.getByRole('button', { name: '确认分配' }))
  await screen.findByText('第一项目')
  expect(screen.queryByText('待分配项目已处理完。')).toBeNull()
})

it('translates default assignment reasons and preserves manually entered revocation notes', async () => {
  rows = [row('p1', '验收项目', { revision: 3 })]
  const readList = fetchMock.getMockImplementation()!
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (!url.startsWith(base + '/p1/events?')) return readList(url, init)
    const history = [
      { reason: '权限管理分配分析员', previous_analyst_email: null, analyst_email: analyst.email },
      { reason: '权限管理更换分析员', previous_analyst_email: analyst.email, analyst_email: 'second@example.test' },
      { reason: '权限管理分配分析员', previous_analyst_email: 'second@example.test', analyst_email: null },
    ]
    const items = history.map((change, i) => ({ ...change, id: 'event-' + i, revision: i + 1,
      actor_email: 'operator@example.test', created_at: '2026-12-11T07:00:00Z' }))
    return Response.json({ page: 1, page_size: 10, total: items.length, items })
  })
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '分配记录' }))
  await screen.findByText('权限管理更换分析员')
  act(() => setLocale('en'))
  const dialog = within(screen.getByRole('dialog', { name: 'Assignment history' }))
  expect(dialog.getByText('Analyst assigned')).toBeTruthy()
  expect(dialog.getByText('Analyst reassigned')).toBeTruthy()
  expect(dialog.getByText('权限管理分配分析员')).toBeTruthy()
})

it('opens the selected project’s paged assignment records, including a revoked assignment, without changing access', async () => {
  rows = [row('p1', '验收项目', { revision: 2 }), row('p2', '另一项目')]
  const readList = fetchMock.getMockImplementation()!
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (!url.startsWith(base + '/p1/events?')) return readList(url, init)
    const page = Number(new URL(url, 'http://test').searchParams.get('page'))
    return Response.json({ page, page_size: 10, total: 11, items: [{
      id: 'event-' + page, revision: page === 1 ? 2 : 1, actor_email: 'operator@example.test',
      previous_analyst_email: page === 1 ? analyst.email : null, analyst_email: page === 1 ? null : analyst.email,
      reason: page === 1 ? '本轮复测结束' : '指派验收任务', created_at: '2026-12-11T07:00:00Z',
    }] })
  })
  mount()
  const audit = within((await screen.findByText('验收项目')).closest('tr')!).getByRole('button', { name: '分配记录' })
  expect(within(screen.getByText('另一项目').closest('tr')!).queryByRole('button', { name: '分配记录' })).toBeNull()
  expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/events?'))).toBe(false)
  audit.focus()
  fireEvent.click(audit)
  const dialog = within(screen.getByRole('dialog', { name: '分配记录' }))
  const table = dialog.getByRole('table')
  expect(within(table).getByRole('columnheader', { name: '分配版本' })).toBeTruthy()
  expect(dialog.queryByText('没有符合筛选条件的记录。')).toBeNull()
  expect(dialog.getByText('验收项目')).toBeTruthy()
  expect(await within(table).findByText('本轮复测结束')).toBeTruthy()
  expect(dialog.getByText('operator@example.test')).toBeTruthy()
  expect(dialog.getByText(analyst.email)).toBeTruthy()
  expect(dialog.getByText('未分配')).toBeTruthy()
  fireEvent.click(dialog.getByRole('button', { name: '下一页' }))
  expect(await dialog.findByText('指派验收任务')).toBeTruthy()
  expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/events?')).map(([url, init]) => [
    new URL(String(url), 'http://test').pathname, init?.method ?? 'GET',
  ])).toEqual([[base + '/p1/events', 'GET'], [base + '/p1/events', 'GET']])
  act(() => setLocale('en'))
  expect(screen.getByRole('dialog', { name: 'Assignment history' })).toBeTruthy()
  expect(dialog.getByRole('columnheader', { name: 'Analyst after change' })).toBeTruthy()
  expect(dialog.getByText('Unassigned')).toBeTruthy()
  fireEvent.click(dialog.getByRole('button', { name: 'Close details' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(audit)
})
