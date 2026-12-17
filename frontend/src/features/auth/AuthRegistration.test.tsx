import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { clearApiSession, setApiSession } from '../../shared/api/client'
import AuthBoundary from './AuthBoundary'
import { setLocale, translateForLocale } from '../../shared/i18n'

afterEach(() => {
  cleanup()
  clearApiSession()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('offers email verification by default without the retired registration form', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 401 })))
  render(<AuthBoundary><p>Private workspace</p></AuthBoundary>)
  await screen.findByLabelText('邮箱')
  expect(screen.getByRole('button', { name: '获取验证码' }).hidden).toBe(false)
  expect(screen.getByText('未注册的邮箱验证通过后将自动注册。')).toBeTruthy()
  expect(screen.queryByLabelText('密码')).toBeNull()
  expect(screen.queryByRole('button', { name: '注册账号' })).toBeNull()
})

it('keeps the shared name label for read-only registration history', () => {
  expect(translateForLocale('称呼', 'en')).toBe('Name')
})

it('reveals and hides the login password without submitting, and masks it again after returning to login', async () => {
  const fetch = vi.fn(async (_url: string) => new Response(null, { status: 401 }))
  vi.stubGlobal('fetch', fetch)
  render(<AuthBoundary><p>Private workspace</p></AuthBoundary>)

  fireEvent.click(await screen.findByRole('button', { name: '密码登录' }))
  const password = await screen.findByLabelText('密码', { exact: true })
  expect(password).toHaveProperty('type', 'password')
  fireEvent.change(password, { target: { value: 'synthetic-password' } })
  fireEvent.click(screen.getByRole('button', { name: '显示密码' }))
  expect(password).toHaveProperty('type', 'text')
  expect(password).toHaveProperty('value', 'synthetic-password')
  fireEvent.click(screen.getByRole('button', { name: '隐藏密码' }))
  expect(password).toHaveProperty('type', 'password')
  expect(password).toHaveProperty('value', 'synthetic-password')

  fireEvent.click(screen.getByRole('button', { name: '显示密码' }))
  fireEvent.click(screen.getByRole('button', { name: '验证码登录' }))
  fireEvent.click(screen.getByRole('button', { name: '密码登录' }))
  expect(screen.getByLabelText('密码', { exact: true })).toHaveProperty('type', 'password')
  expect(screen.getByLabelText('密码', { exact: true })).toHaveProperty('value', '')
  expect(fetch.mock.calls.some(([url]) => url.endsWith('/login'))).toBe(false)
})


const email = 'new@example.test'
const accepted = () => Response.json({ request_id: 'ticket', retry_after: 60 }, { status: 202 })
const refused = () => Response.json({ detail: { code: 'captcha_required' } }, { status: 403 })
const restored = (role: string) => Response.json({ user: { id: 'u', email, role, ui_language: 'en' }, csrf_token: 'token' })

async function open(reply: (path: string, body: Record<string, string>) => Response | Promise<Response>) {
  const post = vi.fn(reply)
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => url.endsWith('/me')
    ? new Response(null, { status: 401 })
    : post(url.replace('/api/v1/auth/', ''), JSON.parse(String(init.body)))))
  render(<AuthBoundary><p>Private workspace</p></AuthBoundary>)
  fireEvent.change(await screen.findByLabelText('邮箱'), { target: { value: email } })
  return post
}
function click(name: string) { fireEvent.click(screen.getByRole('button', { name })) }
function fill(label: string, value: string) { fireEvent.change(screen.getByLabelText(label), { target: { value } }) }

it('requires all six digits and allows sign-in during the resend cooldown', async () => {
  const post = await open(path => path === 'email-code/request' ? accepted() : restored('customer'))
  await act(async () => click('获取验证码'))
  const submit = screen.getByRole('button', { name: '登录／注册' })
  fill('验证码', '01234')
  expect(submit).toHaveProperty('disabled', true)
  fireEvent.click(submit)
  expect(post).toHaveBeenCalledTimes(1)
  fill('验证码', '012345')
  expect(screen.getByRole('button', { name: /秒后重发/ })).toHaveProperty('disabled', true)
  expect(submit).toHaveProperty('disabled', false)
  await act(async () => fireEvent.click(submit))
  expect(post).toHaveBeenCalledWith('email-code/login', { email, language: 'zh-CN', code: '012345', request_id: 'ticket' })
  expect(await screen.findByText('Private workspace')).toBeTruthy()
})

it.each(['admin', 'analyst', 'customer'])('accepts a pasted six-digit login code for %s and keeps a leading zero', async role => {
  const user = userEvent.setup()
  const post = await open(path => path === 'email-code/request' ? accepted() : restored(role))
  act(() => setLocale('en'))
  click('Get code')
  expect(post).toHaveBeenCalledWith('email-code/request', { email, purpose: 'login', language: 'en' })
  const input = screen.getByLabelText('Verification code')
  expect(input.getAttribute('autocomplete')).toBe('one-time-code')
  expect(input.getAttribute('inputmode')).toBe('numeric')
  await user.click(input)
  await user.paste('001234')
  await user.keyboard('{Enter}')
  const workspace = await screen.findByText('Private workspace')
  expect(workspace.closest('[data-role]')?.getAttribute('data-role')).toBe(role)
  expect(post).toHaveBeenCalledWith('email-code/login', { email, language: 'en', request_id: 'ticket', code: '001234' })
})

it('refreshes one-use image challenges without automatically resending, and discards them on email change', async () => {
  let n = 0
  const post = await open((path, body) => path === 'captcha'
    ? Response.json({ captcha_id: 'challenge-' + ++n, image: 'data:image/png;base64,AAAA', audio: 'data:audio/wav;base64,AAAA' })
    : body.captcha_answer === '01234' ? accepted() : refused())
  click('获取验证码')
  await screen.findByLabelText('图形验证码')
  expect(screen.getByLabelText('播放提示音').getAttribute('src')).toBe('data:audio/wav;base64,AAAA')
  expect(post).toHaveBeenCalledWith('captcha', { email, purpose: 'login' })
  expect(post).toHaveBeenCalledTimes(2)
  fill('图形验证码', '00000')
  await act(async () => click('刷新图形验证码'))
  expect(screen.getByLabelText('图形验证码')).toHaveProperty('value', '')
  fill('图形验证码', '22222')
  await act(async () => click('获取验证码'))
  expect(post).toHaveBeenCalledTimes(5)
  fill('图形验证码', '01234')
  await act(async () => click('获取验证码'))
  expect(post).toHaveBeenLastCalledWith('email-code/request', {
    email, purpose: 'login', language: 'zh-CN', captcha_id: 'challenge-3', captcha_answer: '01234',
  })
  expect(screen.queryByLabelText('图形验证码')).toBeNull()
  fill('验证码', '000123')
  fill('邮箱', 'other@example.test')
  expect(screen.getByLabelText('验证码')).toHaveProperty('value', '')
  expect(screen.getByRole('button', { name: '登录／注册' })).toHaveProperty('disabled', true)
})

it('keeps a prior ticket on a throttled resend and respects the real Retry-After', async () => {
  let n = 0
  const post = await open(() => ++n === 1 ? accepted() : Response.json({ detail: { code: 'otp_rate_limited', message: 'PRIVATE' } },
    { status: 429, headers: { 'Retry-After': '17' } }))
  vi.useFakeTimers()
  await act(async () => click('获取验证码'))
  expect(screen.getByRole('button', { name: /60 秒后/ })).toHaveProperty('disabled', true)
  act(() => vi.advanceTimersByTime(60_000))
  fill('验证码', '000123')
  await act(async () => click('重新获取'))
  expect(screen.getByRole('button', { name: /17 秒后/ })).toHaveProperty('disabled', true)
  expect(document.body.textContent).not.toContain('PRIVATE')
  await act(async () => click('登录／注册'))
  expect(post).toHaveBeenCalledWith('email-code/login', { email, language: 'zh-CN', code: '000123', request_id: 'ticket' })
})

it('ignores a delayed code request when switching purposes, even when the same address is reused', async () => {
  let finish!: (r: Response) => void
  await open(() => new Promise(resolve => { finish = resolve }))
  click('获取验证码')
  click('密码登录')
  click('忘记密码')
  await act(async () => finish(accepted()))
  expect(screen.getByRole('button', { name: '获取验证码' })).toHaveProperty('disabled', false)
  fill('验证码', '123456')
  expect(screen.getByRole('button', { name: '重置密码' })).toHaveProperty('disabled', true)
})

it('bounds a stalled code request and never resends automatically', async () => {
  const post = await open(() => new Promise(() => {}))
  vi.useFakeTimers()
  click('获取验证码')
  await act(async () => vi.advanceTimersByTime(15_000))
  expect(screen.getByRole('alert').textContent).toContain('超时')
  expect(post).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button', { name: '获取验证码' })).toHaveProperty('disabled', false)
})

it('checks the shared cookie when the login result is unknown, without resubmitting credentials', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(accepted()).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(restored('analyst'))
  vi.stubGlobal('fetch', fetch)
  render(<AuthBoundary><p>Private workspace</p></AuthBoundary>)
  fireEvent.change(await screen.findByLabelText('邮箱'), { target: { value: email } })
  await act(async () => click('获取验证码'))
  fill('验证码', '009012')
  click('登录／注册')
  await screen.findByText('Private workspace')
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/v1/auth/me', '/api/v1/auth/email-code/request',
    '/api/v1/auth/email-code/login', '/api/v1/auth/me'])
})

it('resets a password only with a reset code and matching passwords', async () => {
  const post = await open(path => path === 'email-code/request' ? accepted() : new Response(null, { status: 204 }))
  click('密码登录')
  click('忘记密码')
  await act(async () => click('获取验证码'))
  expect(post).toHaveBeenCalledWith('email-code/request', { email, purpose: 'reset', language: 'zh-CN' })
  fill('验证码', '001122')
  fill('新密码', 'new-password-abc')
  fill('确认新密码', 'new-password-def')
  click('重置密码')
  expect(screen.getByRole('alert').textContent).toContain('两次输入的新密码不一致')
  fill('确认新密码', 'new-password-abc')
  click('重置密码')
  await screen.findByText('密码已更新，请重新登录。')
  expect(post).toHaveBeenCalledWith('password/reset-by-email', {
    email, request_id: 'ticket', code: '001122', new_password: 'new-password-abc',
  })
})

it('confirms an assisted change anonymously with an optional original password', async () => {
  const post = await open(() => new Response(null, { status: 204 }))
  click('确认管理员协助换绑')
  fill('新邮箱', email)
  fill('申请编号', 'ticket')
  fill('验证码', '001234')
  fill('原密码（如需要）', 'original-password')
  click('确认换绑')
  await screen.findByText('邮箱已更换，请使用新邮箱登录。')
  expect(post.mock.calls).toEqual([['email/assisted', {
    new_email: email, request_id: 'ticket', code: '001234', current_password: 'original-password',
  }]])
})

it('limits verification attempts independently from resending and hides untrusted error text', async () => {
  const post = await open(path => path === 'email-code/request' ? accepted()
    : Response.json({ detail: { code: 'otp_rate_limited', params: { retry_after: 12 }, message: 'SECRET' } }, { status: 429 }))
  vi.useFakeTimers()
  await act(async () => click('获取验证码'))
  fill('验证码', '123456')
  await act(async () => click('登录／注册'))
  expect(screen.getByRole('button', { name: '12 秒后重试' })).toHaveProperty('disabled', true)
  expect(screen.getByRole('button', { name: '60 秒后重发' })).toHaveProperty('disabled', true)
  expect(document.body.textContent).not.toContain('SECRET')
  act(() => vi.advanceTimersByTime(12_000))
  expect(screen.getByRole('button', { name: '登录／注册' })).toHaveProperty('disabled', false)
  expect(post).toHaveBeenCalledTimes(2)
})

it('reconciles a stalled code login with /me and informs other tabs after restoring a valid cookie', async () => {
  const send = vi.fn()
  class Channel { onmessage = null; postMessage = send; close() {} }
  vi.stubGlobal('BroadcastChannel', Channel)
  const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(accepted()).mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce(restored('customer'))
  vi.stubGlobal('fetch', fetch)
  render(<AuthBoundary><p>Private workspace</p></AuthBoundary>)
  fireEvent.change(await screen.findByLabelText('邮箱'), { target: { value: email } })
  vi.useFakeTimers()
  await act(async () => click('获取验证码'))
  fill('验证码', '000001')
  click('登录／注册')
  await act(async () => vi.advanceTimersByTime(15_000))
  expect(fetch.mock.calls[2][1].signal.aborted).toBe(true)
  expect(screen.getByText('Private workspace')).toBeTruthy()
  expect(send.mock.calls).toEqual([['session_changed']])
})

it('preserves the assisted request ID on password error and displays the result in the chosen language', async () => {
  let calls = 0
  await open(() => ++calls === 1 ? Response.json({ detail: { code: 'invalid_current_password' } }, { status: 400 })
    : new Response(null, { status: 204 }))
  click('确认管理员协助换绑')
  fill('新邮箱', email)
  fill('申请编号', 'ticket')
  fill('验证码', '001234')
  await act(async () => click('确认换绑'))
  expect(screen.getByLabelText('申请编号')).toHaveProperty('value', 'ticket')
  expect(screen.getByRole('alert').textContent).not.toContain('10 分钟')
  fill('验证码', '001234')
  fill('原密码（如需要）', 'secret')
  act(() => setLocale('en'))
  await act(async () => click('Confirm email change'))
  expect(screen.getByText('Email changed. Sign in with your new address.')).toBeTruthy()
})

it('discards a captcha response after editing the email mid-request', async () => {
  let finish!: (response: Response) => void
  await open(path => path === 'captcha' ? new Promise(resolve => { finish = resolve }) : refused())
  await act(async () => click('获取验证码'))
  fill('邮箱', 'other@example.test')
  await act(async () => finish(Response.json({ captcha_id: 'late', image: 'data:image/png;base64,AAAA' })))
  expect(screen.queryByLabelText('图形验证码')).toBeNull()
  expect(screen.getByRole('button', { name: '获取验证码' })).toHaveProperty('disabled', false)
})

it('clears entered codes and the ticket after a change of API session', async () => {
  await open(() => accepted())
  await act(async () => click('获取验证码'))
  fill('验证码', '023456')
  act(() => setApiSession('other-token', 'other-account'))
  expect(screen.getByLabelText('验证码')).toHaveProperty('value', '')
  expect(screen.getByLabelText('邮箱')).toHaveProperty('value', '')
  expect(screen.getByRole('button', { name: '获取验证码' })).toBeTruthy()
})

it.each(['login', 'reset'])('gives unverified staff a password-login route after a %s request without identifying any account', async purpose => {
  await open(() => accepted())
  if (purpose === 'reset') { click('密码登录'); click('忘记密码') }
  await act(async () => click('获取验证码'))
  expect(screen.getByText(/管理员和分析员.*密码登录.*个人设置/)).toBeTruthy()
  act(() => setLocale('en'))
  expect(screen.getByText(/Administrators and analysts.*password.*Account settings/)).toBeTruthy()
})
