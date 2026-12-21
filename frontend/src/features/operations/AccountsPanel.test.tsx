import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearApiSession, setApiSession } from '../../shared/api/client'
import { setLocale } from '../../shared/i18n'
import AccountsPanel from './AccountsPanel'

const account = { id: 'other', email: 'other@example.test', role: 'analyst', review_status: 'approved', active: true, admin_revision: 3, updated_at: 1792700000, allowed_actions: ['edit'] }
let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  setApiSession('csrf', 'self')
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') return Response.json({ ...account, role: 'customer', admin_revision: 4 })
    if (url.startsWith('/api/v1/admin/users?')) return Response.json({ items: [account], total: 1, page: 1, page_size: 10 })
    return Response.json({ detail: { code: 'invalid_request' } }, { status: 422 })
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); clearApiSession(); setLocale('zh-CN') })

function mount() { render(<AccountsPanel userId="self" onForbidden={vi.fn()} onAudit={vi.fn()} />) }
async function row() { return within((await screen.findByText(account.email)).closest('tr')!) }

it('returns to the last valid account page when an edit removes the last filtered row', async () => {
  let total = 11
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      total = 10
      return Response.json({ ...account, active: false, admin_revision: 4 })
    }
    const page = Number(new URL(url, 'http://testserver').searchParams.get('page'))
    const items = page === 1 ? [{...account, email:'first@example.test'}] : total === 11 ? [account] : []
    return Response.json({ items, total, page, page_size: 10 })
  })
  mount()
  fireEvent.change(screen.getByLabelText('账号状态'), {target:{value:'true'}})
  fireEvent.click(screen.getByRole('button', { name:'搜索' }))
  fireEvent.click(await screen.findByRole('button', { name:'下一页' }))
  const item = await row()
  fireEvent.change(item.getByLabelText('账号状态'), {target:{value:'false'}})
  fireEvent.click(item.getByRole('button', { name:'保存账号变更' }))
  await screen.findByText('第 1 页，共 10 条')
  expect(screen.getByText('first@example.test')).toBeTruthy()
})

it.each([{ id: 'another' }, { role: 'admin' }, { active: false }, { admin_revision: 3 }])('keeps the edit if the account receipt does not match %o', async mismatch => {
  mount()
  const item = await row()
  fetchMock.mockResolvedValueOnce(Response.json({ ...account, role: 'customer', admin_revision: 4, ...mismatch }))
  fireEvent.change(item.getByLabelText('账号角色'), { target: { value: 'customer' } })
  fireEvent.click(item.getByRole('button', { name: '保存账号变更' }))
  expect((await screen.findByRole('alert')).textContent).toContain('账号保存结果暂无法确认')
  expect(screen.queryByText('账号已保存，该账号需重新登录。')).toBeNull()
  expect((await row()).getByLabelText('账号角色')).toHaveProperty('value', 'customer')
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH')).toHaveLength(1)
})

it.each(['zh-CN', 'en'] as const)('announces a saved account in a separate toast and clears it on the next edit in %s', async locale => {
  setLocale(locale)
  const saved = locale === 'en' ? 'Account saved. This account must sign in again.' : '账号已保存，该账号需重新登录。'
  mount()
  const item = await row()
  fireEvent.change(item.getByLabelText(locale === 'en' ? 'Account role' : '账号角色'), { target: { value: 'customer' } })
  expect(screen.queryByText(saved)).toBeNull()
  fireEvent.click(item.getByRole('button', { name: locale === 'en' ? 'Save account change' : '保存账号变更' }))
  const status = await screen.findByText(saved)
  expect(status.closest('[role="status"]')?.getAttribute('popover')).toBe('manual')
  fireEvent.change((await row()).getByLabelText(locale === 'en' ? 'Account status' : '账号状态'), { target: { value: 'false' } })
  expect(screen.queryByText(saved)).toBeNull()
})
