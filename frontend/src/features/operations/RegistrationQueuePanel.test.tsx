import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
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

it.each(['zh-CN', 'en'] as const)('only reads historical applications and decisions in %s', async locale => {
  setLocale(locale)
  setApiSession('csrf', 'admin')
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    expect(init?.method ?? 'GET').toBe('GET')
    if (url.endsWith('/done/registration')) return Response.json({ ...approved, note: 'Past application',
      decision: { status: 'approved', role: 'analyst', reason: 'Past decision', reviewer_email: 'staff@example.test', reviewed_at: 1792700001 } })
    return Response.json({ items: [pending, approved], total: 2, page: 1, page_size: 10 })
  })
  vi.stubGlobal('fetch', fetch)
  render(<RegistrationQueuePanel active onForbidden={vi.fn()} />)
  const row = within((await screen.findByText(pending.email)).closest('tr')!)
  expect(fetch.mock.calls[0][0]).toContain('review_status=all')
  expect(row.queryByRole('combobox')).toBeNull()
  expect(row.getAllByRole('button')).toHaveLength(1)
  const done = within(screen.getByText(approved.email).closest('tr')!)
  fireEvent.click(done.getByRole('button', { name: locale === 'en' ? 'View application' : '查看申请' }))
  expect(await screen.findByText('Past application')).toBeTruthy()
  expect(screen.getByText('Past decision')).toBeTruthy()
  expect(screen.getByText('staff@example.test')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: locale === 'en' ? 'Approved' : '审核通过' }))
  expect(screen.queryByText('Past decision')).toBeNull()
  expect(fetch.mock.calls.at(-1)![0]).toContain('review_status=approved')
  expect(fetch.mock.calls.every(([, init]) => (init?.method ?? 'GET') === 'GET')).toBe(true)
})
