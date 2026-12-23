import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { clearApiSession } from '../../shared/api/client'
import { setLocale } from '../../shared/i18n/auth'
import AuthBoundary from './AuthBoundary'

const profile = {
  email: 'self@example.test', nickname: 'self', full_name: 'One', organization: 'Lab',
  has_password: false, email_verified: true, requires_binding: false,
}
const nextEmail = 'other@example.test'
afterEach(() => { cleanup(); clearApiSession(); vi.unstubAllGlobals() })

async function open(role = 'customer', initial = profile, challenge = false) {
  const requests: { path: string; method?: string; body: Record<string, string> }[] = []
  let current = initial
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace('/api/v1/auth/', '')
    const body = JSON.parse(String(init.body || '{}'))
    if (path === 'me') return Response.json({ user: { id: 'a', email: current.email, role, ui_language: 'zh-CN' }, csrf_token: 'csrf' })
    requests.push({ path, method: init.method, body })
    if (path === 'profile') {
      if (init.method === 'PATCH') current = { ...current, ...body }
      return Response.json(current)
    }
    if (path === 'email-code/private') return Response.json({ request_id: 'ticket', retry_after: 60 }, { status: 202 })
    if (path === 'email/verify') current = { ...current, requires_binding: false, email_verified: true }
    if (path === 'email/change/request') {
      if (challenge && !body.captcha_answer) return Response.json({ detail: { code: 'captcha_required' } }, { status: 403 })
      return Response.json({ request_id: 'new-ticket', retry_after: 60 }, { status: 202 })
    }
    if (path === 'captcha') return Response.json({ captcha_id: 'image', image: 'data:image/png;base64,AAAA' })
    return new Response(null, { status: 204 })
  }))
  render(<AuthBoundary><p>Private</p></AuthBoundary>)
  fireEvent.click(await screen.findByRole('button', { name: '账号' }))
  click('个人设置')
  await screen.findByLabelText('昵称')
  return requests
}
function click(name: string) { fireEvent.click(screen.getByRole('button', { name })) }
function fill(label: string, value: string) { fireEvent.change(screen.getByLabelText(label), { target: { value } }) }

it.each(['customer', 'analyst', 'admin'])('edits only the current %s profile fields and translates the settings', async role => {
  const requests = await open(role)
  expect(screen.getByLabelText('姓名')).toHaveProperty('value', 'One')
  fill('昵称', 'Two')
  fill('所属机构', 'University')
  click('保存资料')
  await screen.findByText('个人资料已保存。')
  expect(requests.at(-1)).toEqual({ method: 'PATCH', path: 'profile', body: { nickname: 'Two', full_name: 'One', organization: 'University' } })
  act(() => setLocale('en'))
  expect(screen.getByLabelText('Nickname')).toHaveProperty('value', 'Two')
  expect(screen.getByRole('button', { name: 'Set password' })).toBeTruthy()
})

it.each([false, true])('sets or changes a password with a dedicated ticket (has password = %s)', async hasPassword => {
  const requests = await open('customer', { ...profile, has_password: hasPassword })
  click(hasPassword ? '验证码修改密码' : '设置密码')
  await act(async () => click('获取验证码'))
  expect(requests.at(-1)?.body).toEqual({
    email: profile.email, purpose: hasPassword ? 'change_password' : 'set_password', language: 'zh-CN',
  })
  fill('验证码', '001234')
  fill('新密码', 'new-password-123')
  fill('确认新密码', 'new-password-123')
  click(hasPassword ? '确认修改密码' : '确认设置密码')
  await screen.findByText('密码已更新，请重新登录。')
  expect(requests.at(-1)).toEqual({
    method: 'POST', path: 'password/by-email', body: { request_id: 'ticket', code: '001234', new_password: 'new-password-123' },
  })
  expect(screen.queryByText('Private')).toBeNull()
})

it('binds an internal email with the original password and reloads eligibility before allowing email actions', async () => {
  const requests = await open('analyst', { ...profile, has_password: true, email_verified: false, requires_binding: true })
  expect(screen.queryByRole('button', { name: '验证码修改密码' })).toBeNull()
  expect(screen.queryByRole('button', { name: '更换邮箱' })).toBeNull()
  click('验证邮箱')
  fill('原密码（如需要）', 'secret-original')
  await act(async () => click('获取验证码'))
  expect(requests.at(-1)?.body).toEqual({ email: profile.email, purpose: 'bind', language: 'zh-CN', current_password: 'secret-original' })
  fill('验证码', '000123')
  click('确认验证')
  await screen.findByRole('button', { name: '验证码修改密码' })
  expect(requests.at(-2)).toEqual({ path: 'email/verify', method: 'POST', body: { request_id: 'ticket', code: '000123' } })
  expect(requests.at(-1)?.path).toBe('profile')
  expect(screen.getByText('Private')).toBeTruthy()
})

it('verifies old then new email, including a new-address image challenge, and signs out', async () => {
  const requests = await open('customer', profile, true)
  click('更换邮箱')
  fill('新邮箱', nextEmail.toUpperCase())
  await act(async () => click('获取验证码'))
  expect(requests.at(-1)?.body).toEqual({ email: profile.email, new_email: nextEmail, purpose: 'change_old', language: 'zh-CN' })
  fill('原邮箱验证码', '011223')
  await act(async () => click('验证并发送至新邮箱'))
  expect(requests.at(-1)).toEqual({ path: 'captcha', method: 'POST', body: { purpose: 'change_new', email: nextEmail } })
  fill('图形验证码', '01234')
  await act(async () => click('验证并发送至新邮箱'))
  expect(requests.at(-1)?.body).toEqual({
    request_id: 'ticket', code: '011223', language: 'zh-CN', new_email: nextEmail, captcha_id: 'image', captcha_answer: '01234',
  })
  expect(screen.getByLabelText('新邮箱验证码')).toHaveProperty('value', '')
  fill('新邮箱验证码', '022334')
  click('确认换绑')
  await screen.findByText('邮箱已更换，请使用新邮箱登录。')
  expect(requests.at(-1)).toEqual({ path: 'email/change/confirm', method: 'POST', body: { request_id: 'new-ticket', code: '022334', new_email: nextEmail } })
  expect(screen.queryByText('Private')).toBeNull()
})

it('discards both the old proof and an in-flight request when the new email changes', async () => {
  await open()
  click('更换邮箱')
  fill('新邮箱', nextEmail)
  await act(async () => click('获取验证码'))
  fill('原邮箱验证码', '012345')
  let finish!: (response: Response) => void
  let signal!: AbortSignal
  vi.stubGlobal('fetch', vi.fn((_url, init: RequestInit) => {
    signal = init.signal!
    return new Promise<Response>(resolve => { finish = resolve })
  }))
  click('验证并发送至新邮箱')
  fill('新邮箱', 'third@example.test')
  expect(signal.aborted).toBe(true)
  await act(async () => finish(Response.json({ request_id: 'old-ticket', retry_after: 60 }, { status: 202 })))
  expect(screen.getByLabelText('原邮箱验证码')).toHaveProperty('value', '')
  expect(screen.queryByLabelText('新邮箱验证码')).toBeNull()
  fill('原邮箱验证码', '012345')
  expect(screen.getByRole('button', { name: '验证并发送至新邮箱' })).toHaveProperty('disabled', true)
})
