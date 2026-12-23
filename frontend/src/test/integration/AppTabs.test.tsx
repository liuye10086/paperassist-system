import '../preloadWorkspaces'
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.location.hash = '' })
const session = { user: { id: 'a', email: 'customer@paperassist.local', role: 'customer', ui_language: 'zh-CN' }, csrf_token: 'csrf' }
function empty(url: string) {
  const { pathname, searchParams: parameters } = new URL(url, 'http://localhost')
  return Response.json(['/api/v1/projects', '/api/v1/assigned-projects', '/api/v1/admin/registrations'].includes(pathname)
    ? { items: [], total: 0, page: Number(parameters.get('page')), page_size: Number(parameters.get('page_size')) } : [])
}
// resetModules simulates independent browser tabs. Bind the real workspaces
// to each tab's module graph before the next reset, so late imports cannot use
// the other tab's API client, identity context or cookie listener.
async function openTab() {
  vi.resetModules()
  const views = await import('../preloadWorkspaces')
  vi.doMock('../../app/workspaces', () => views)
  try {
    const { default: App } = await import('../../app/App')
    const api = await import('../../shared/api/client')
    const { setLocale } = await import('../../shared/i18n/core')
    setLocale('zh-CN')
    return { App, api }
  } finally {
    vi.doUnmock('../../app/workspaces')
  }
}

it.each([
  ['change-password', false], ['reset-password', false],
  ['change-password', true], ['reset-password', true],
  ['password/reset-by-email', false], ['password/reset-by-email', true],
] as const)('removes both tab workspaces after %s cookie clearing (late=%s)', async (endpoint, late) => {
  const { App: FirstApp, api: firstApi } = await openTab()
  const { App: SecondApp, api: secondApi } = await openTab()
  const nextSession = { user: { id: 'b', email: 'b@example.com', role: 'customer', ui_language: 'zh-CN' }, csrf_token: 'b-csrf' }
  let cookie: typeof session | null = endpoint === 'change-password' ? session : null
  let finish!: () => void
  let passwordSignal: AbortSignal | null | undefined
  const tokens: (string | null)[] = []
  const channels: Channel[] = []
  class Channel {
    onmessage: ((event: MessageEvent) => void) | null = null
    constructor() { channels.push(this) }
    postMessage(data: string) { for (const peer of channels) if (peer !== this) peer.onmessage?.(new MessageEvent('message', { data })) }
    close() { channels.splice(channels.indexOf(this), 1) }
  }
  vi.stubGlobal('BroadcastChannel', Channel)
  const fetchMock = vi.fn(async (url: string, init?: RequestInit): Promise<Response> => {
    if (url.endsWith('/me')) return cookie ? Response.json(cookie) : new Response(null, { status: 401 })
    if (url.endsWith('/email-code/request')) return Response.json({ request_id: 'ticket', retry_after: 60 }, { status: 202 })
    if (url.endsWith('/profile')) return Response.json({ email: session.user.email, nickname: 'a', full_name: '', organization: '',
      has_password: true, email_verified: true, requires_binding: false })
    if (url.endsWith(`/${endpoint}`)) {
      passwordSignal = init?.signal
      return new Promise(resolve => { finish = () => { cookie = null; resolve(new Response(null, { status: 204 })) } })
    }
    if (url === '/cookie-probe') { tokens.push(new Headers(init?.headers).get('X-CSRF-Token')); return new Response(null, { status: 204 }) }
    if (url.startsWith('/api/v1/projects?')) {
      const parameters = new URL(url, 'http://localhost').searchParams
      const projects = cookie ? [{ id: cookie.user.id, name: `${cookie.user.id}-private`, research_topic: 'topic', project_type: 'sci',
        file_count: 0, created_at: '2026-09-30T10:00:00Z', updated_at: '2026-09-30T10:00:00Z' }] : []
      return Response.json({ items: projects, total: projects.length, page: Number(parameters.get('page')), page_size: Number(parameters.get('page_size')) })
    }
    return empty(url)
  })
  vi.stubGlobal('fetch', fetchMock)
  const first = within(render(<FirstApp />).container)
  const second = within(render(<SecondApp />).container)
  const changing = endpoint === 'change-password'
  if (changing) { await first.findByRole('button', { name: '打开项目 a-private' }); await second.findByRole('button', { name: '打开项目 a-private' }) }
  if (changing) fireEvent.click(await first.findByRole('button', { name: '账号' }))
  fireEvent.click(await first.findByRole('button', { name: changing ? '个人设置' : '密码登录' }))
  if (!changing) fireEvent.click(first.getByRole('button', { name: '忘记密码' }))
  if (endpoint === 'password/reset-by-email') {
    fireEvent.change(first.getByLabelText('邮箱'), { target: { value: session.user.email } })
    await act(async () => fireEvent.click(first.getByRole('button', { name: '获取验证码' })))
    fireEvent.change(first.getByLabelText('验证码'), { target: { value: '001234' } })
  } else {
    fireEvent.click(await first.findByRole('button', { name: changing ? '修改密码' : '使用恢复码' }))
    fireEvent.change(first.getByLabelText(changing ? '当前密码' : '恢复码'), { target: { value: 'one-use-secret-123' } })
  }
  for (const label of ['新密码', '确认新密码']) fireEvent.change(first.getByLabelText(label), { target: { value: 'updated-password-123' } })
  fireEvent.submit(first.getByLabelText('新密码').closest('form')!)
  await waitFor(() => expect(finish).toBeTypeOf('function'))
  if (late) {
    act(() => {
      // A third tab logged in; both mounted tabs receive the shared-cookie change.
      cookie = nextSession
      const source = new Channel(); source.postMessage('session_changed'); source.close()
    })
    await first.findByRole('button', { name: '打开项目 b-private' })
    await second.findByRole('button', { name: '打开项目 b-private' })
    expect(passwordSignal?.aborted).toBe(true)
    expect(first.queryByLabelText('新密码')).toBeNull()
  }
  window.location.hash = '#private-project'
  await act(async () => { finish() })
  for (const tab of [first, second]) {
    await tab.findByLabelText(tab === first && !late ? '邮箱' : 'Email')
    expect(tab.queryByRole('heading', { name: '我的项目' })).toBeNull()
    expect(tab.queryAllByText(/a-private|b-private/)).toHaveLength(0)
    expect(tab.queryByText(nextSession.user.email)).toBeNull()
  }
  expect(window.location.hash).toBe('')
  expect(first.queryByText('密码已更新，请重新登录。') !== null).toBe(!late)
  if (late) expect(fetchMock.mock.calls.filter(([url]) => url.endsWith('/me')).length).toBeGreaterThanOrEqual(5)
  await firstApi.apiFetch('/cookie-probe', { method: 'POST' })
  await secondApi.apiFetch('/cookie-probe', { method: 'POST' })
  expect(tokens).toEqual([null, null])
})
for (const late of ['login', 'logout'] as const) {
  it(`rebinds both tab workspaces to shared cookie after late ${late}`, async () => {
    const { App: FirstApp, api: firstApi } = await openTab()
    const { App: SecondApp, api: secondApi } = await openTab()
    const b = { user: { id: 'b', email: 'b@example.com', role: 'customer', ui_language: 'zh-CN' }, csrf_token: 'b-csrf' }
    let cookie: typeof session | null = late === 'logout' ? session : null
    let finish!: () => void
    const mutationTokens: (string | null)[] = []
    const channels: Channel[] = []
    class Channel {
      onmessage: ((event: MessageEvent) => void) | null = null
      constructor() { channels.push(this) }
      postMessage(data: string) {
        for (const peer of channels) if (peer !== this) peer.onmessage?.(new MessageEvent('message', { data }))
      }
      close() { channels.splice(channels.indexOf(this), 1) }
    }
    vi.stubGlobal('BroadcastChannel', Channel)
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/cookie-probe') {
        mutationTokens.push(new Headers(init?.headers).get('X-CSRF-Token'))
        return new Response(null, { status: 204 })
      }
      if (url.endsWith('/me')) return cookie ? Response.json(cookie) : new Response(null, { status: 401 })
      if (late === 'login' && url.endsWith('/login') && JSON.parse(String(init?.body)).email === session.user.email) {
        cookie = session
        return Response.json(session)
      }
      if (url.endsWith(`/${late}`)) return new Promise<Response>(resolve => {
        finish = () => {
          // Set-Cookie is applied before fetch resolves; never adopt this stale body.
          cookie = late === 'login' ? b : null
          resolve(late === 'login' ? Response.json(session) : new Response(null, { status: 204 }))
        }
      })
      if (url.startsWith('/api/v1/projects?')) {
        const parameters = new URL(url, 'http://localhost').searchParams
        const projects = cookie ? [{ id: cookie.user.id, name: `${cookie.user.id}-private`, research_topic: 'topic', project_type: 'sci',
          file_count: 0, created_at: '2026-09-30T10:00:00Z', updated_at: '2026-09-30T10:00:00Z' }] : []
        return Response.json({ items: projects, total: projects.length, page: Number(parameters.get('page')), page_size: Number(parameters.get('page_size')) })
      }
      return empty(url)
    }))
    const firstTab = within(render(<FirstApp />).container)
    const secondTab = within(render(<SecondApp />).container)
    if (late === 'login') {
      fireEvent.change(await firstTab.findByLabelText('邮箱'), { target: { value: b.user.email } })
      fireEvent.click(firstTab.getByRole('button', { name: '密码登录' }))
      fireEvent.change(firstTab.getByLabelText('密码'), { target: { value: 'valid-password' } })
      fireEvent.submit(firstTab.getByLabelText('密码').closest('form')!)
    } else {
      await firstTab.findByRole('button', { name: '打开项目 a-private' })
      fireEvent.click(firstTab.getByRole('button', { name: '账号' }))
      fireEvent.click(firstTab.getByRole('button', { name: '退出登录' }))
    }
    await waitFor(() => expect(finish).toBeTypeOf('function'))
    // Peer login completed first; both tabs restore its shared cookie.
    if (late === 'login') {
      fireEvent.change(await secondTab.findByLabelText('邮箱'), { target: { value: session.user.email } })
      fireEvent.click(secondTab.getByRole('button', { name: '密码登录' }))
      fireEvent.change(secondTab.getByLabelText('密码'), { target: { value: 'valid-password' } })
      fireEvent.submit(secondTab.getByLabelText('密码').closest('form')!)
    } else {
      act(() => { cookie = session; channels[1].postMessage('session_changed') })
    }
    await firstTab.findByRole('button', { name: '打开项目 a-private' })
    await secondTab.findByRole('button', { name: '打开项目 a-private' })
    await act(async () => { finish() })
    for (const tab of [firstTab, secondTab]) {
      if (late === 'login') {
        await tab.findByText(b.user.email)
        await tab.findByRole('button', { name: '打开项目 b-private' })
      } else {
        await tab.findByLabelText('Email')
        expect(tab.queryByRole('heading', { name: '我的项目' })).toBeNull()
      }
      expect(tab.queryAllByText(/a-private/)).toHaveLength(0)
      expect(tab.queryByText(session.user.email)).toBeNull()
    }
    expect(cookie).toEqual(late === 'login' ? b : null)
    await firstApi.apiFetch('/cookie-probe', { method: 'POST' })
    await secondApi.apiFetch('/cookie-probe', { method: 'POST' })
    expect(mutationTokens).toEqual(late === 'login' ? [b.csrf_token, b.csrf_token] : [null, null])
  })
}
