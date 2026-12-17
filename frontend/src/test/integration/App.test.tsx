import '../preloadWorkspaces'
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../../app/App'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.location.hash = '' })
const session = { user: { id: 'a', email: 'customer@paperassist.local', role: 'customer' }, csrf_token: 'csrf' }
function empty(url: string) {
  const { pathname, searchParams: parameters } = new URL(url, 'http://localhost')
  return Response.json(['/api/v1/projects', '/api/v1/assigned-projects', '/api/v1/admin/registrations'].includes(pathname)
    ? { items: [], total: 0, page: Number(parameters.get('page')), page_size: Number(parameters.get('page_size')) } : [])
}
it('keeps workspace hidden for anonymous visitors and shows labelled login', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 401 })))
  render(<App />)
  expect(await screen.findByLabelText('邮箱')).toBeTruthy()
  expect(screen.getByLabelText('验证码')).toBeTruthy()
  expect(screen.queryByText('创建项目')).toBeNull()
})
it('offers retry when session restoration fails without pretending anonymous', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network')))
  render(<App />)
  expect(await screen.findByRole('button', { name: '重试' })).toBeTruthy()
  expect(screen.queryByLabelText('密码')).toBeNull()
})
it('restores session and retains workspace if logout fails, clearing hash only after revocation', async () => {
  const fetchMock = vi.fn(async (url: string) => url.endsWith('/me') ? Response.json(session) : url.endsWith('/logout') ? new Response('', { status: 503 }) : empty(url))
  vi.stubGlobal('fetch', fetchMock)
  window.location.hash = '#project-old'
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: '账号' }))
  await waitFor(() => expect(screen.getByText('还没有项目。新建一个项目，开始数据分析或论文写作。')).toBeTruthy())
  window.location.hash = '#project-old'
  fireEvent.click(screen.getByRole('button', { name: '退出登录' }))
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(screen.getByText(session.user.email)).toBeTruthy()
  expect(window.location.hash).toBe('#project-old')
  fetchMock.mockImplementation(async (url: string) => url.endsWith('/logout') ? new Response(null, { status: 204 }) : empty(url))
  fireEvent.click(screen.getByRole('button', { name: '退出登录' }))
  await waitFor(() => expect(screen.getByLabelText('邮箱')).toBeTruthy())
  expect(window.location.hash).toBe('')
})
it('blocks workspace during restore and retries a 503', async () => {
  let finish!: (response: Response) => void
  const mock = vi.fn((url: string) => Promise.resolve(url.endsWith('/me') ? Response.json(session) : empty(url)))
    .mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve }))
  vi.stubGlobal('fetch', mock)
  render(<App />)
  expect(screen.getByRole('status').textContent).toContain('正在恢复')
  expect(screen.queryByRole('heading', { name: '我的项目' })).toBeNull()
  finish(new Response(null, { status: 503 }))
  fireEvent.click(await screen.findByRole('button', { name: '重试' }))
  expect(await screen.findByRole('button', { name: '账号' })).toBeTruthy()
})
it('shows busy login, generic credentials error and Retry-After without storing credentials', async () => {
  let finish!: (response: Response) => void
  const mock = vi.fn(async (url: string) => url.endsWith('/me') ? new Response(null, { status: 401 }) : new Promise<Response>(resolve => { finish = resolve }))
  vi.stubGlobal('fetch', mock)
  render(<App />)
  fireEvent.change(await screen.findByLabelText('邮箱'), { target: { value: 'admin@paperassist.local' } })
  fireEvent.click(screen.getByRole('button', { name: '密码登录' }))
  fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'valid-password-123' } })
  fireEvent.submit(screen.getByLabelText('密码').closest('form')!)
  expect((screen.getByRole('button', { name: '正在登录……' }) as HTMLButtonElement).disabled).toBe(true)
  finish(new Response(null, { status: 401 }))
  expect((await screen.findByRole('alert')).textContent).toBe('账号或密码错误。')
  fireEvent.submit(screen.getByLabelText('密码').closest('form')!)
  finish(new Response(null, { status: 429, headers: { 'Retry-After': '60' } }))
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('60 秒后'))
  expect(localStorage.length).toBe(0)
  expect(sessionStorage.length).toBe(0)
})
it('unmounts private workspace on expiry and mounts fresh state after a new login', async () => {
  let expire!: (response: Response) => void
  let lists = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/me') || url.endsWith('/login')) return Response.json(session)
    if (url.startsWith('/api/v1/projects?') && lists++ === 0) return new Promise<Response>(resolve => { expire = resolve })
    return empty(url)
  }))
  render(<App />)
  await screen.findByText(session.user.email)
  await waitFor(() => expect(expire).toBeTypeOf('function'))
  window.location.hash = '#old-private-project'
  expire(new Response(null, { status: 401 }))
  expect(await screen.findByLabelText('邮箱')).toBeTruthy()
  expect(screen.queryByRole('heading', { name: '我的项目' })).toBeNull()
  expect(window.location.hash).toBe('')
  fireEvent.change(screen.getByLabelText('邮箱'), { target: { value: session.user.email } })
  fireEvent.click(screen.getByRole('button', { name: '密码登录' }))
  fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'valid-password-123' } })
  fireEvent.submit(screen.getByLabelText('密码').closest('form')!)
  expect(await screen.findByText('还没有项目。新建一个项目，开始数据分析或论文写作。')).toBeTruthy()
  expect(screen.queryByLabelText('密码')).toBeNull()
})
it('does not report expiration to a first anonymous visitor', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 401 })))
  render(<App />)
  await screen.findByLabelText('邮箱')
  expect(screen.queryByRole('alert')).toBeNull()
})
it('removes private workspace before restoring after another tab changes the cookie session', async () => {
  let receive!: (event: MessageEvent) => void
  class Channel {
    set onmessage(value: (event: MessageEvent) => void) { receive = value }
    postMessage() {}
    close() {}
  }
  vi.stubGlobal('BroadcastChannel', Channel)
  let restores = 0
  let restore!: (response: Response) => void
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/me')) {
      if (restores++ === 0) return Response.json(session)
      return new Promise<Response>(resolve => { restore = resolve })
    }
    return empty(url)
  }))
  render(<App />)
  await screen.findByText('还没有项目。新建一个项目，开始数据分析或论文写作。')
  act(() => receive(new MessageEvent('message', { data: 'session_changed' })))
  await waitFor(() => expect(screen.queryByRole('heading', { name: '我的项目' })).toBeNull())
  expect(screen.queryByText(session.user.email)).toBeNull()
  await waitFor(() => expect(restore).toBeTypeOf('function'))
  restore(new Response(null, { status: 401 }))
  expect(await screen.findByLabelText('邮箱')).toBeTruthy()
})
it('broadcasts only a non-secret session change after login and confirmed logout', async () => {
  const send = vi.fn()
  class Channel { onmessage = null; postMessage = send; close() {} }
  vi.stubGlobal('BroadcastChannel', Channel)
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/me')) return new Response(null, { status: 401 })
    if (url.endsWith('/login')) return Response.json(session)
    if (url.endsWith('/logout')) return new Response(null, { status: 204 })
    return empty(url)
  }))
  render(<App />)
  fireEvent.change(await screen.findByLabelText('邮箱'), { target: { value: session.user.email } })
  fireEvent.click(screen.getByRole('button', { name: '密码登录' }))
  fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'valid-password-123' } })
  fireEvent.submit(screen.getByLabelText('密码').closest('form')!)
  fireEvent.click(await screen.findByRole('button', { name: '账号' }))
  fireEvent.click(screen.getByRole('button', { name: '退出登录' }))
  await screen.findByLabelText('验证码')
  expect(send.mock.calls).toEqual([['session_changed'], ['session_changed']])
})

it('dismisses account actions when pressing non-focusable content outside the menu', async () => {
  const user = userEvent.setup()
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/me') ? Response.json(session) : empty(url)))
  render(<App />)
  const account = await screen.findByRole('button', { name: '账号' })
  await user.click(account)
  expect(account.getAttribute('aria-expanded')).toBe('true')
  fireEvent.pointerDown(screen.getByRole('heading', { name: '我的项目' }))
  expect(screen.queryByRole('button', { name: '退出登录' })).toBeNull()
  expect(account.getAttribute('aria-expanded')).toBe('false')
  await user.click(account)
  expect(screen.getByRole('button', { name: '个人设置' })).toBeTruthy()
  await user.click(account)
  expect(account.getAttribute('aria-expanded')).toBe('false')
})

it('dismisses account actions only after keyboard focus leaves the account controls', async () => {
  const actions = ['项目工作区', '本人用量', '个人设置', '退出登录']
  const user = userEvent.setup()
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/me')
    ? Response.json({ ...session, user: { ...session.user, role: 'analyst' } }) : empty(url)))
  render(<App />)
  // The analyst workspace mounts its account actions into the header asynchronously
  // and gives the assigned-project list initial focus before keyboard navigation starts.
  await screen.findByRole('heading', { name: '分配给我的项目' })
  const account = screen.getByRole('button', { name: '账号' })
  await user.click(account)
  for (const name of actions) {
    await user.tab()
    expect(account.getAttribute('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(screen.getByRole('button', { name }))
  }
  await user.tab()
  expect(screen.queryByRole('button', { name: '退出登录' })).toBeNull()
  expect(account.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).not.toBe(account)
  expect(document.activeElement?.closest('.auth-account')).toBeNull()
  await user.click(account)
  await user.tab()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: actions[0] }))
  await user.keyboard('{Escape}')
  expect(account.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(account)
})

it.each(['我的项目', '收起侧边栏'])('dismisses account actions when using the %s sidebar control', async name => {
  const user = userEvent.setup()
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/me') ? Response.json(session) : empty(url)))
  render(<App />)
  const account = await screen.findByRole('button', { name: '账号' })
  await user.click(account)
  await user.click(screen.getByRole('button', { name }))
  expect(screen.queryByRole('button', { name: '退出登录' })).toBeNull()
  expect(account.getAttribute('aria-expanded')).toBe('false')
  if (name === '我的项目') expect(screen.getByRole('button', { name }).getAttribute('aria-current')).toBe('page')
  else expect(screen.getByRole('button', { name: '展开侧边栏' })).toBeTruthy()
})

it('dismisses account actions while switching a project section', async () => {
  const user = userEvent.setup()
  const project = { id: 'account-project', name: '菜单交互项目', research_topic: '菜单交互', project_type: 'research' as const,
    file_count: 0, created_at: '2026-10-07T00:00:00Z', updated_at: '2026-10-07T00:00:00Z' }
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/me')) return Response.json(session)
    if (url.startsWith('/api/v1/projects?')) {
      const parameters = new URL(url, 'http://localhost').searchParams
      return Response.json({ items: [project], total: 1, page: Number(parameters.get('page')), page_size: Number(parameters.get('page_size')) })
    }
    if (url === `/api/v1/projects/${project.id}`) return Response.json(project)
    if (url === `/api/v1/projects/${project.id}/customer-workspace/summary`) {
      return Response.json({ project_id: project.id, step: 'details', target: {} })
    }
    if (url.includes('/files?') || url.includes('/file-batches?')) {
      return Response.json({ items: [], total: 0, page: 1, page_size: 5 })
    }
    if (url.endsWith('/health')) return Response.json({ status: 'ok', service: 'paperassist-system' })
    if (url.endsWith('/config')) return Response.json({ max_upload_bytes: 10485760, preview_row_limit: 20 })
    return empty(url)
  }))
  render(<App />)
  await user.click(await screen.findByRole('button', { name: '打开项目 菜单交互项目' }))
  const files = await screen.findByRole('button', { name: '第 2 步：上传资料' })
  const account = screen.getByRole('button', { name: '账号' })
  await user.click(account)
  await user.click(files)
  expect(screen.queryByRole('button', { name: '退出登录' })).toBeNull()
  expect(account.getAttribute('aria-expanded')).toBe('false')
  expect(files.getAttribute('aria-current')).toBe('step')
  expect(await screen.findByRole('heading', { name: '上传资料' })).toBeTruthy()
})
