import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { clearApiSession, setApiSession } from '../../shared/api/client'
import { setLocale } from '../../shared/i18n'
import RegistrationQueuePanel from './RegistrationQueuePanel'

const pending = { user_id: 'pending', email: 'pending@example.test', display_name: '待审申请人',
  organization: '示例单位', submitted_at: 1792700000, review_status: 'pending', role: null, admin_revision: 3 }
const approved = { ...pending, user_id: 'done', email: 'done@example.test', review_status: 'approved', role: 'analyst' }

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  clearApiSession()
  setLocale('zh-CN')
})

it('keeps visible applications while filtering and ignores a late response from a previous filter', async () => {
  setApiSession('csrf', 'admin')
  const page = (items: typeof pending[] | typeof approved[]) => Response.json({ items, total: items.length, page: 1, page_size: 10 })
  let earlier!: (value: Response) => void
  let latest!: (value: Response) => void
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('review_status=rejected')) return new Promise<Response>(resolve => { earlier = resolve })
    if (url.includes('review_status=approved')) return new Promise<Response>(resolve => { latest = resolve })
    return page([pending])
  }))
  render(<RegistrationQueuePanel active onForbidden={vi.fn()} />)
  const row = await screen.findByText(pending.email)
  for (const name of ['审核驳回', '审核通过']) {
    fireEvent.click(screen.getByRole('button', { name }))
    expect(screen.getByText(pending.email)).toBe(row)
    expect(row.closest('tbody')?.hasAttribute('inert')).toBe(true)
    expect(screen.queryByText('正在读取运营信息……')).toBeNull()
    expect(screen.getByText('第 1 页，共 1 条')).toBeTruthy()
  }
  await act(async () => latest(page([approved])))
  await act(async () => earlier(page([])))
  expect(screen.getByText(approved.email).closest('tbody')?.hasAttribute('inert')).toBe(false)
  expect(screen.queryByText(pending.email)).toBeNull()
})

it.each(['zh-CN', 'en'] as const)('opens read-only application details without expanding the table in %s', async locale => {
  setLocale(locale)
  setApiSession('csrf', 'admin')
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    expect(init?.method ?? 'GET').toBe('GET')
    if (url.endsWith('/done/registration')) return Response.json({ ...approved, note: 'Past application',
      decision: { status: 'approved', role: 'analyst', reason: 'Past decision', reviewer_email: 'staff@example.test', reviewed_at: 1792700001 } })
    if (url.endsWith('/pending/registration')) return Response.json({ ...pending, note: 'Pending application', decision: null })
    return Response.json({ items: [pending, approved], total: 2, page: 1, page_size: 10 })
  })
  vi.stubGlobal('fetch', fetch)
  const { rerender } = render(<RegistrationQueuePanel active onForbidden={vi.fn()} />)
  const row = within((await screen.findByText(pending.email)).closest('tr')!)
  expect(screen.queryByText(/历史申请仅供查阅|Past applications are read-only/)).toBeNull()
  expect(fetch.mock.calls[0][0]).toContain('review_status=all')
  expect(fetch.mock.calls.some(([url]) => url.endsWith('/registration'))).toBe(false)
  expect(row.queryByRole('combobox')).toBeNull()
  expect(row.getAllByRole('button')).toHaveLength(1)
  const done = within(screen.getByText(approved.email).closest('tr')!)
  const view = locale === 'en' ? 'View application' : '查看申请'
  const trigger = done.getByRole('button', { name: view })
  expect(trigger.getAttribute('aria-haspopup')).toBe('dialog')
  fireEvent.click(trigger)
  const dialog = within(screen.getByRole('dialog', { name: locale === 'en' ? 'Application details' : '申请详情' }))
  expect(dialog.getByText(approved.email, { exact: false })).toBeTruthy()
  expect(dialog.getAllByRole('term')).toHaveLength(5)
  expect(dialog.queryByText(/未填写|Not provided/)).toBeNull()
  expect(await dialog.findByText('Past application')).toBeTruthy()
  expect(dialog.getByText('Past decision')).toBeTruthy()
  expect(dialog.getByText('staff@example.test')).toBeTruthy()
  expect(screen.getByRole('table').querySelectorAll('tbody tr')).toHaveLength(2)
  fireEvent.click(dialog.getByRole('button', { name: locale === 'en' ? 'Close details' : '关闭详情' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(trigger)

  const pendingTrigger = row.getByRole('button', { name: view })
  fireEvent.click(pendingTrigger)
  const pendingDialog = screen.getByRole('dialog')
  expect(within(pendingDialog).getAllByRole('term')).toHaveLength(2)
  expect(await within(pendingDialog).findByText('Pending application')).toBeTruthy()
  expect(within(pendingDialog).queryByText(locale === 'en' ? 'Review note' : '审核意见')).toBeNull()
  fireEvent(pendingDialog, new Event('cancel', { cancelable: true }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(pendingTrigger)

  fireEvent.click(screen.getByRole('button', { name: locale === 'en' ? 'Approved' : '审核通过' }))
  expect(screen.queryByText('Past decision')).toBeNull()
  expect(fetch.mock.calls.at(-1)![0]).toContain('review_status=approved')
  expect(fetch.mock.calls.every(([, init]) => (init?.method ?? 'GET') === 'GET')).toBe(true)
  fireEvent.click(within((await screen.findByText(approved.email)).closest('tr')!).getByRole('button', { name: view }))
  expect(await screen.findByText('Past decision')).toBeTruthy()
  rerender(<RegistrationQueuePanel active={false} onForbidden={vi.fn()} />)
  expect(screen.queryByRole('dialog')).toBeNull()
})
