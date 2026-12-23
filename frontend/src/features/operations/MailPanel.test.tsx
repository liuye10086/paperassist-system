import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearApiSession, setApiSession } from '../../shared/api/client'
import { setLocale } from '../../shared/i18n'
import AdminWorkspace from './AdminWorkspace'

const base = '/api/v1/admin/mail'
const template = { subject: 'Test title', body: 'Code {code}' }
const stats = { accepted: 0, failed: 0, unknown: 0, pending: 0, acceptance_rate: null }
const dashboard = {
  revision: 2, otp_configured: true, smtp: { configured: true, sender_mask: 's***@e***', latest: null },
  stats: { business: stats, test: { ...stats, accepted: 2, unknown: 1, acceptance_rate: 1 } },
  settings: { sender_name: 'PaperAssist', policy: { ttl: 300 }, templates: { login: { en: template, 'zh-CN': template } } },
  bounds: { ttl: [60, 900] }, versions: [], page_size: 20, total: 1,
  records: [{ request_id: 'sample-id', actor_user_id: 'internal-operator-id', recipient_mask: 'p***@d***', revision: 1, purpose: 'login',
    language: 'en', is_test: true, created_at: '2026-12-17T00:00:00Z', status: 'unknown', duration_ms: 10, error_code: 'timeout' }],
}
let fetch: ReturnType<typeof vi.fn>
const original = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value(this: HTMLDialogElement) { this.open = true } })
  setApiSession('csrf', 'admin')
  fetch = vi.fn(async (url: string) => {
    if (url === base) return Response.json(dashboard)
    if (url === base + '/preview') return Response.json({ subject: 'Test title', body: 'Code SAMPLE' })
    if (url === base + '/save' || url === base + '/rollback') return Response.json({ revision: 3 })
    if (url === base + '/test') return Response.json({ status: 'accepted' })
    if (url.startsWith('/api/v1/admin/users?')) {
      const account = { id: 'a', email: 'person@example.test', email_verified: true, role: 'analyst', active: true,
        review_status: 'approved', allowed_actions: ['email_change'], admin_revision: 5 }
      return Response.json({ items: [account, { ...account, id: 'admin', email: 'admin@example.test' },
        { ...account, id: 'disabled', email: 'other@example.test', active: false }], page: 1, total: 3, page_size: 10 })
    }
    return Response.json({}, { status: 404 })
  })
  vi.stubGlobal('fetch', fetch)
})
afterEach(() => {
  cleanup()
  if (original) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', original)
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  clearApiSession()
  vi.unstubAllGlobals()
  setLocale('zh-CN')
  window.history.replaceState(null, '', window.location.pathname)
})
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const payload = (path: string) => JSON.parse(fetch.mock.calls.find(([url]) => url === path)![1].body)
const mount = () => render(<AdminWorkspace active registerLeaveGuard={() => () => {}} onForbidden={vi.fn()} userId="admin" />)

it('keeps the mail toolbar in place during the first read and honors the chosen tab', async () => {
  mount()
  click('运营工具')
  click('邮件服务')
  const toolbar = screen.getByRole('navigation', { name: '邮件服务导航' })
  expect(screen.queryByText('正在读取运营信息……')).toBeNull()
  click('模板与限制')
  await screen.findByLabelText('发件人名称')
  expect(screen.getByRole('navigation', { name: '邮件服务导航' })).toBe(toolbar)
})

it('follows the interface language until a template is selected, edited or previewed', async () => {
  window.history.replaceState(null, '', '#admin=mail')
  fetch.mockResolvedValueOnce(Response.json({
    ...dashboard,
    settings: { ...dashboard.settings, templates: { login: { en: template, 'zh-CN': { subject: '中文模板', body: '验证码 {code}' } } } },
  }))
  mount()
  await screen.findByText('s***@e***')
  click('模板与限制')
  const subject = screen.getByLabelText('邮件主题')
  expect(subject).toHaveProperty('value', '中文模板')
  act(() => setLocale('en'))
  expect(screen.getByLabelText('Subject')).toBe(subject)
  expect(subject).toHaveProperty('value', 'Test title')
  fill('Subject', 'A new subject')
  act(() => setLocale('zh-CN'))
  expect(subject).toHaveProperty('value', 'A new subject')
  fireEvent.change(screen.getByRole('combobox', { name: '模板语言' }), { target: { value: 'zh-CN' } })
  act(() => setLocale('en'))
  expect(subject).toHaveProperty('value', '中文模板')
  click('Preview email')
  await screen.findByText('Code SAMPLE')
  expect(payload(base + '/preview')).toMatchObject({ language: 'zh-CN' })
  expect(screen.getByText(/· Simplified Chinese/)).toBeTruthy()
})

it('updates compact mail records, open delivery details and history labels in place', async () => {
  window.history.replaceState(null, '', '#admin=mail')
  fetch.mockResolvedValueOnce(Response.json({ ...dashboard, versions: [
    { operation: 'rollback', revision: 2, actor_mask: 'p***@m***', created_at: '2026-12-17T00:00:00Z' },
  ] }))
  mount()
  const recipient = await screen.findByText('p***@d***')
  click('查看详情')
  const dialog = screen.getByRole('dialog')
  act(() => setLocale('en'))
  expect(recipient.dataset.label).toBe('Recipient')
  expect(screen.getByRole('dialog', { name: 'Email details' })).toBe(dialog)
  expect(dialog.textContent).not.toMatch(/\p{Script=Han}/u)
  expect(within(dialog).getByRole('button', { name: 'Copy Request ID' })).toBeTruthy()
  click('Close details')
  click('Configuration history')
  const changeTime = screen.getByRole('table').querySelector('time')!.closest('td')!
  expect(changeTime.dataset.label).toBe('Changed at')
  act(() => setLocale('zh-CN'))
  expect(changeTime.dataset.label).toBe('变更时间')
  expect(fetch).toHaveBeenCalledTimes(1)
})
it('requires preview before saving a revision and separates business and test evidence', async () => {
  mount()
  click('运营工具')
  click('邮件服务')
  await screen.findByText('s***@e***')
  expect(screen.getByText('p***@d***')).toBeTruthy()
  expect(screen.getByText('100.00%')).toBeTruthy()
  expect(screen.getByText('暂无数据')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '发送测试邮件' })).toBeNull()
  expect(screen.queryByRole('button', { name: '恢复上一版' })).toBeNull()
  expect(screen.queryByText('sample-id')).toBeNull()
  const details = within(screen.getByText('p***@d***').closest('tr')!).getByRole('button', { name: '查看详情' })
  fireEvent.click(details)
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.queryByText('sample-id')).toBeNull()
  expect(dialog.queryByText('internal-operator-id')).toBeNull()
  expect(dialog.getByRole('button', { name: '复制请求编号' })).toBeTruthy()
  expect(dialog.getByText(/登录或注册.*英语/)).toBeTruthy()
  fireEvent.click(dialog.getByRole('button', { name: '关闭详情' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(details)

  click('模板与限制')
  fill('发件人名称', 'PaperAssist Lab')
  fill('验证码有效期（秒）', '360')
  expect(screen.getByRole('button', { name: '保存邮件配置' })).toHaveProperty('disabled', true)
  click('预览邮件')
  await screen.findByText('Code SAMPLE')
  const calls = fetch.mock.calls.length
  click('服务概览')
  click('模板与限制')
  expect(fetch).toHaveBeenCalledTimes(calls)
  expect(screen.getByLabelText('发件人名称')).toHaveProperty('value', 'PaperAssist Lab')
  expect(screen.getByText('Code SAMPLE')).toBeTruthy()
  fill('邮件主题', 'Title changed')
  expect(screen.queryByText('Code SAMPLE')).toBeNull()
  click('预览邮件')
  await screen.findByText('Code SAMPLE')
  click('保存邮件配置')
  await waitFor(() => expect(payload(base + '/save')).toMatchObject({
    expected_revision: 2, settings: { sender_name: 'PaperAssist Lab', policy: { ttl: 360 },
      templates: { login: { 'zh-CN': { subject: 'Title changed' } } } },
  }))
})

it('blocks stale mail details during paging and recovers when the last record expires', async () => {
  window.history.replaceState(null, '', '#admin=mail')
  let total = 21
  fetch.mockImplementation(async (url: string) => {
    const last = url.endsWith('?page=2')
    const records = !last ? dashboard.records : total === 21 ? [{ ...dashboard.records[0], recipient_mask:'last***' }] : []
    return Response.json({ ...dashboard, records, total })
  })
  mount()
  const row = await screen.findByText('p***@d***')
  click('下一页')
  expect(row.closest('[inert]')).toBeTruthy()
  await screen.findByText('last***')
  total = 20
  click('刷新')
  expect(await screen.findByText('p***@d***')).toBeTruthy()
  expect(screen.queryByRole('button', {name:'上一页'})).toBeNull()
})

it('hides pagination when the overview has no delivery records', async () => {
  window.history.replaceState(null, '', '#admin=mail')
  fetch.mockResolvedValueOnce(Response.json({ ...dashboard, records: [], total: 0 }))
  mount()
  await screen.findByText('s***@e***')
  expect(screen.queryByRole('button', { name: /上一页|下一页|查看详情/ })).toBeNull()
})

it('uses the active template to send only to the administrator and supports rollback in English', async () => {
  setLocale('en')
  window.history.replaceState(null, '', '#admin=mail')
  mount()
  await screen.findByText('s***@e***')
  expect(screen.getByRole('button', { name: 'Overview' })).toBeTruthy()
  expect(screen.getByText('SMTP timeout')).toBeTruthy()
  click('Templates and limits')
  expect(screen.getByRole('option', { name: 'Simplified Chinese' })).toHaveProperty('value', 'zh-CN')
  click('Send test email')
  await waitFor(() => expect(payload(base + '/test')).toEqual({ expected_revision: 2, purpose: 'login', language: 'en' }))
  await screen.findByText('SMTP accepted the test email. Check your inbox or spam folder.')
  expect(screen.queryByRole('button', { name: 'Restore previous version' })).toBeNull()
  click('Configuration history')
  click('Restore previous version')
  click('Confirm restore')
  await waitFor(() => expect(payload(base + '/rollback')).toEqual({ expected_revision: 2 }))
})

it('retains a stale draft until discarded, hides raw SMTP errors and respects a retry delay', async () => {
  window.history.replaceState(null, '', '#admin=mail')
  mount()
  await screen.findByText('s***@e***')
  click('模板与限制')
  fill('发件人名称', 'Draft name')
  fetch.mockResolvedValueOnce(Response.json({ detail: { code: 'configuration_revision_conflict', message: 'SENSITIVE' } }, { status: 409 }))
  click('预览邮件')
  await screen.findByText('邮件配置已更新，请刷新后核对。')
  expect(screen.getByLabelText('发件人名称')).toHaveProperty('value', 'Draft name')
  expect(screen.queryByText('SENSITIVE')).toBeNull()
  act(() => setLocale('en'))
  expect(screen.getByText('The email settings have changed. Refresh to review them.')).toBeTruthy()
  expect(screen.getByLabelText('Sender name')).toHaveProperty('value', 'Draft name')
  act(() => setLocale('zh-CN'))
  click('放弃邮件修改')
  fetch.mockResolvedValueOnce(Response.json({ detail: { code: 'mail_test_rate_limited', message: 'SENSITIVE' } },
    { status: 429, headers: { 'Retry-After': '42' } }))
  click('发送测试邮件')
  expect(await screen.findByRole('button', { name: '42 秒后可重试' })).toHaveProperty('disabled', true)
  act(() => setLocale('en'))
  expect(screen.getByRole('button', { name: /Retry in \d+ seconds/ })).toHaveProperty('disabled', true)
  expect(screen.getByText('Too many attempts. Try again in 42 seconds.')).toBeTruthy()
  expect(screen.queryByText('SENSITIVE')).toBeNull()
})

it('only initiates assisted changes for a different active account, with the correct captcha binding', async () => {
  mount()
  await screen.findByText('person@example.test')
  expect(screen.getAllByText('邮箱已验证')).toHaveLength(3)
  click('协助换绑')
  fill('新邮箱', 'next@example.test')
  fill('核验说明', '已通过线下身份核验')
  fetch.mockResolvedValueOnce(Response.json({ detail: { code: 'captcha_required' } }, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ captcha_id: 'cap', image: 'data:image/png;base64,AAAA' }))
    .mockResolvedValueOnce(Response.json({ request_id: 'assisted-ref', retry_after: 60 }, { status: 202 }))
  click('向新邮箱发送确认邮件')
  await screen.findByLabelText('图形验证码')
  expect(payload('/api/v1/auth/captcha')).toEqual({ email: 'next@example.test', purpose: 'assisted' })
  fill('图形验证码', '00345')
  click('向新邮箱发送确认邮件')
  await screen.findByText('assisted-ref')
  expect(fetch.mock.calls.at(-1)![0]).toBe('/api/v1/admin/users/a/email-change')
  expect(JSON.parse(fetch.mock.calls.at(-1)![1].body)).toEqual({ expected_revision: 5, reason: '已通过线下身份核验',
    new_email: 'next@example.test', language: 'zh-CN', captcha_id: 'cap', captcha_answer: '00345' })
  expect(screen.queryByLabelText('验证码')).toBeNull()
})
