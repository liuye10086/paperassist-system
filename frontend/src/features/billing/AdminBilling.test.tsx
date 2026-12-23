import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { webcrypto } from 'node:crypto'
import { clearApiSession, setApiSession } from '../../shared/api/client'
import { setLocale } from '../../shared/i18n'
import { AuthIdentityContext } from '../auth/AuthIdentityContext'
import OperationsWorkspace from '../operations/OperationsWorkspace'
import { AuditList } from './AdminOrders'

const base = '/api/v1/admin/billing'
const created = '2026-12-15T00:00:00Z'
const order = { id: 'o1', number: 'PTEST', project_name: '原项目', project_type: 'research', project_id: 'p1', draft_id: 'd1',
  product: 'pro', channel: 'alipay', mode: 'manual', currency: 'CNY', amount_minor: 24900, payment_status: 'pending',
  grant_status: 'granted', created_at: created, verified_at: null, transaction_id: null, payment_url: null, qr_image: null,
  test: true, can_pay: false, username: 'test-user', user_id: 'u1', grant_micro_usd: 15000000, granted_at: created,
  reason: null, environment: 'test', archived: false, project_frozen: false }
const project = { user_id: 'u1', username: 'test-user', project_id: 'p1', project_name: '原项目',
  kind: 'paid', plan: 'pro', frozen: false, granted_micro_usd: 15000000, balance_micro_usd: 12500000 }
const products = ['basic', 'pro', 'topup'].map((code, i) => ({ code, usd_cents: [1900, 2900, 1000][i],
  cny_fen: [14900, 24900, 7900][i], grant_micro_usd: [8000000, 15000000, 5000000][i],
  qr_image: i ? null : 'data:image/png;base64,dGVzdA==', stripe_qr_image: i ? null : 'data:image/jpeg;base64,c3RyaXBl' }))
const channels = ['alipay', 'stripe'].map(code => ({ code, enabled: true, mode: 'manual', test: true,
  live_configured: false, test_configured: true }))
const usage = { cost_micro_usd: 1100000, charged_micro_usd: 1000000, platform_micro_usd: 100000,
  pending_count: 1, estimated_count: 1, actual_count: 0, call_count: 2 }
const call = { call_id: 'c1', user_id: 'u1', project_id: 'p1', task_id: 't1', task_type: 'manuscript_writing', actor_id: 'a1',
  user_email: 'buyer@example.test', actor_email: 'analyst@example.test', project_name: '原项目',
  model: 'test-model', status: 'completed', task_status: 'succeeded', created_at: created, provider_object_id: 'test-receipt',
  tool_object_id: null, expected_revision: 3, input_tokens: 208, cached_input_tokens: 12, output_tokens: 32,
  price_snapshot: { version: 'test-v1' }, tool_micro_usd: null, estimated_cost_micro_usd: 1100000,
  actual_token_micro_usd: null, actual_tool_micro_usd: null, ...usage, cost_status: 'estimated', reason: 'overrun',
  provider_provenance: 'synthetic_fixture' }

function mount(reply?: (path: string, init?: RequestInit) => Response | Promise<Response> | undefined, role = 'admin') {
  window.history.replaceState(null, '', '/#admin=billing')
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const path = url.replace(base, '')
    if (url.startsWith('/api/v1/admin/registrations?')) return Response.json({ items: [], total: 0, page: 1, page_size: 10 })
    const custom = reply?.(path, init)
    if (custom) return custom
    if (path.startsWith('/orders?') || path.startsWith('/orders/search?')) return Response.json({ items: [order], page: 1, page_size: 10, total: 1 })
    if (path === '/orders/o1/audit') return Response.json({ items: [{ actor_id: 'staff', action: 'unmatched', reason: '等待流水', created_at: created }] })
    if (path === '/settings') return Response.json({ products, channels, revision: 0 })
    if (path === '/prices') return Response.json({ items: [] })
    if (path.startsWith('/audit?')) return Response.json({ items: [], page: 1, page_size: 10, total: 0 })
    if (path.startsWith('/users?')) return Response.json({ items: [{ user_id: 'u1', username: 'test-user', exempt: false }] })
    if (path.startsWith('/projects?') || path.startsWith('/projects/search?')) return Response.json({ items: [project], total: 1, page: 1, page_size: 10 })
    if (path.startsWith('/projects/p1/ledger?')) return Response.json({ page: 1, total: 1, page_size: 10,
      items: [{ order_id: 'o1', actor_id: null, reason: '开通记录', delta_micro_usd: 15000000, created_at: created }] })
    if (path.startsWith('/usage?')) return Response.json({ items: [call], usage, total: 1, page: 1, page_size: 10 })
    if (path.startsWith('/stats?')) return Response.json({ sales: [
      { currency: 'USD', channel: 'stripe', verified_minor: 2900, pending_minor: 1000, review_minor: 1900, basic_count: 0, pro_count: 1, topup_count: 0, topup_minor: 0 },
      { currency: 'CNY', channel: 'alipay', verified_minor: 22800, pending_minor: 24900, review_minor: 14900, basic_count: 1, pro_count: 0, topup_count: 1, topup_minor: 7900 },
    ], usage, gross_micro_usd: null })
    return Response.json({ ok: true })
  })
  vi.stubGlobal('fetch', fetch)
  render(<AuthIdentityContext.Provider value={{ id: 'admin-user', role, email: 'staff@example.test' }}>
    <OperationsWorkspace />
  </AuthIdentityContext.Provider>)
  return fetch
}
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
function checkToastLocale() {
  vi.useFakeTimers()
  try {
    act(() => setLocale('en'))
    expect(screen.getByRole('alert').textContent).not.toMatch(/\p{Script=Han}/u)
    act(() => { vi.advanceTimersByTime(5000) })
    expect(screen.queryByRole('alert')).toBeNull()
    act(() => setLocale('zh-CN'))
    expect(screen.queryByRole('alert')).toBeNull()
  } finally {
    vi.useRealTimers()
  }
}
const change = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } })
const uploadQr = (name: string, data: BlobPart, type = 'image/png') => fireEvent.change(screen.getByLabelText(name),
  { target: { files: [new File([data], 'qr', { type })] } })
const sent = (fetch: ReturnType<typeof mount>, path: string) => {
  const hit = fetch.mock.calls.find(([url, init]) => url === base + path && ['POST', 'PUT'].includes(init?.method || ''))
  return hit ? JSON.parse(String(hit[1]?.body)) : null
}
function checkSearch(fetch: ReturnType<typeof mount>, path: string, q: string) {
  const calls = fetch.mock.calls.filter(([url]) => url.startsWith(base + path + '/search?'))
  expect(calls.length).toBeGreaterThan(0)
  for (const [url, init] of fetch.mock.calls.filter(([url]) => url.startsWith(base))) {
    expect(new URLSearchParams(url.split('?')[1]).has('q')).toBe(false)
    expect(decodeURIComponent(url)).not.toContain(q)
    if (!url.startsWith(base + path + '/search?')) continue
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({ q })
    const headers = new Headers(init?.headers)
    expect(headers.get('Content-Type')).toBe('application/json')
    expect(headers.get('X-CSRF-Token')).toBe('csrf')
  }
  return calls.map(([url]) => new URLSearchParams(url.split('?')[1]))
}
beforeEach(() => {
  setApiSession('csrf', 'admin-user')
  vi.stubGlobal('crypto', webcrypto)
})
afterEach(() => {
  cleanup()
  clearApiSession()
  setLocale('zh-CN')
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

it.each(['zh-CN', 'en'] as const)('labels all payment audit actions and linked records in %s', locale => {
  setLocale(locale)
  const codes = ['created','verified','granted','grant_failed','channel_cancelled','channel_expired','channel_error','channel_processing','additional_receipt',
    'review','revoke','settings','exempt','freeze','unfreeze','declare','unmatched','reject','restore','adjust','reference','cancel']
  const { container } = render(<AuditList items={[...codes, 'future-event'].map(action => ({
    actor_email: 'actor@example.test', user_email: 'buyer@example.test', project_name: 'Original study',
    created_at: created, action, actor_id: 'operator', order_id: 'order-77', project_id: 'project-88', user_id: 'buyer-66',
    reason: action === 'cancel' ? 'draft_paid' : action === 'future-event' ? 'future-reason' : null,
  }))} />)
  const labels = Array.from(container.querySelectorAll('strong'), item => item.textContent)
  expect(labels).not.toContain('future-event')
  expect(container.textContent).toContain('future-reason')
  expect(container.textContent).not.toContain('draft_paid')
  expect(container.textContent).toContain(locale === 'en' ? 'The original plan is unchanged' : '原套餐不变')
  expect(container.textContent).toContain(locale === 'en' ? 'Another order for this draft was paid' : '同一草稿已有付款')
  for (const code of codes) expect(labels).not.toContain(code)
  for (const label of ['order-77', 'actor@example.test', 'buyer@example.test', 'Original study']) expect(container.textContent).toContain(label)
  expect(container.textContent).not.toMatch(/project-88|buyer-66/)
  if (locale === 'en') expect(container.textContent).not.toMatch(/[\u4e00-\u9fff]/)
})

it.each(['zh-CN', 'en'] as const)('explains a draft review on a cancelled order without translating user notes in %s', locale => {
  setLocale(locale)
  render(<AuditList items={['cancel', 'adjust'].map(action => ({
    created_at: created, action, actor_id: null, reason: 'draft_review',
  }))} />)
  expect(screen.getByText(locale === 'en'
    ? 'Another payment for this draft is under review. This unpaid order was closed.'
    : '同一草稿的另一笔付款待核查，已关闭此未付订单。')).toBeTruthy()
  expect(screen.getAllByText('draft_review')).toHaveLength(1)
})

it.each([
  ['manual', 'cancelled', 'waiting'],
  ['manual', 'rejected', 'frozen'],
  ['automatic', 'verified', 'failed'],
])('keeps %s %s archived orders read-only with their audit history intact', async (mode, payment_status, grant_status) => {
  const archived = { ...order, archived: true, username: null, user_id: 'deleted-account', project_name: '—',
    project_id: null, granted_at: null, mode, payment_status, grant_status }
  const fetch = mount(path => {
    if (path.startsWith('/orders?')) return Response.json({ items: [archived], page: 1, page_size: 10, total: 1 })
    if (path === '/orders/o1/audit') return Response.json({ items: [
      { action: 'reference', actor_id: 'staff', created_at: created, reason: '历史核查', transaction_id: 'archived-reference' },
    ] })
  })
  await screen.findByText('PTEST')
  expect(screen.getByText('已删除账号')).toBeTruthy()
  expect(screen.getByText('只读归档')).toBeTruthy()
  expect(screen.queryByText('待建项')).toBeNull()
  click('查看归档订单 PTEST')
  await screen.findByText('历史核查')
  const record = within(screen.getByText('PTEST').closest('article')!)
  expect(record.getByText('账号已删除，订单及操作记录仅供查阅。')).toBeTruthy()
  expect(record.getByText('archived-reference', { selector: 'code' })).toBeTruthy()
  expect(record.queryByRole('textbox')).toBeNull()
  expect(record.getAllByRole('button').map(item => item.getAttribute('aria-label'))).toEqual([
    '查看归档订单 PTEST', '复制渠道交易号',
  ])
  act(() => setLocale('en'))
  expect(record.getByText('Deleted account')).toBeTruthy()
  expect(record.getByText('Read-only archive')).toBeTruthy()
  expect(record.getByText('The account was deleted. This order and its activity log are read-only.')).toBeTruthy()
  expect(record.getByRole('button', { name: 'View archived order PTEST' })).toBeTruthy()
  expect(fetch.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false)
})

it('withdraws open review actions when a background read marks the order archived', async () => {
  let archived = false
  const fetch = mount(path => path.startsWith('/orders?') ? Response.json({ page: 1, page_size: 10, total: 1,
    items: [{ ...order, archived, payment_status: 'rejected', grant_status: 'frozen', username: null }] }) : undefined)
  fireEvent.click(await screen.findByRole('button', { name: '核对订单 PTEST' }))
  change('操作原因', '复核')
  expect(screen.getByRole('button', { name: '纠正误判并恢复待核销' })).toHaveProperty('disabled', false)
  click('经营统计')
  archived = true
  click('订单与核销')
  await screen.findByText('账号已删除，订单及操作记录仅供查阅。')
  expect(screen.queryByRole('button', { name: /纠正误判|核实到账|补记交易号/ })).toBeNull()
  expect(screen.queryByLabelText('操作原因')).toBeNull()
  expect(await screen.findByText('等待流水')).toBeTruthy()
  expect(fetch.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false)
})

it('filters submitted payments and offers provider checks without manual verification', async () => {
  const processing = { ...order, mode: 'automatic', channel: 'stripe', payment_status: 'processing', grant_status: 'waiting', project_id: null }
  const fetch = mount(path => {
    if (path.startsWith('/orders?')) return Response.json({ items: [processing], total: 1, page: 1, page_size: 10 })
    if (path === '/orders/o1/query') return Response.json(processing)
  })
  expect(await screen.findByRole('option', { name: '支付处理中' })).toHaveProperty('value', 'processing')
  expect(screen.getByRole('option', { name: '待付款、确认或查单' })).toHaveProperty('value', 'unpaid')
  expect(screen.getByRole('option', { name: '已到账或已核销' })).toHaveProperty('value', 'verified')
  expect(screen.getByRole('option', { name: '未付款或核销未通过' })).toHaveProperty('value', 'rejected')
  change('收款状态', 'processing')
  click('搜索')
  await waitFor(() => expect(fetch.mock.calls.some(([url]) => url.includes('payment_status=processing'))).toBe(true))
  fireEvent.click(await screen.findByRole('button', { name: '核对订单 PTEST' }))
  await screen.findByText('等待流水')
  expect(screen.getByText('支付处理中', { selector: 'strong' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: /核实到账|确认未付款|暂未匹配|补发缺失权益|补记交易号/ })).toBeNull()
  expect(screen.queryByLabelText('渠道交易号')).toBeNull()
  act(() => setLocale('en'))
  expect(screen.getByText('Payment processing', { selector: 'strong' })).toBeTruthy()
  expect(screen.getByRole('option', { name: 'Awaiting payment, confirmation or a status check' })).toHaveProperty('value', 'unpaid')
  expect(screen.getByRole('option', { name: 'Payment received or order verified' })).toHaveProperty('value', 'verified')
  expect(screen.getByRole('option', { name: 'Unpaid or verification declined' })).toHaveProperty('value', 'rejected')
  click('Check with provider')
  await waitFor(() => expect(sent(fetch, '/orders/o1/query')).toEqual({}))
})

it('flags an uncertain automatic payment in admin results and lets staff recheck the original order', async () => {
  const unknown = { ...order, payment_status: 'unpaid', verification_pending: true, mode: 'automatic',
    project_id: null, granted_at: null, grant_status: 'waiting', reason: 'payment_gateway_unavailable' }
  const fetch = mount(path => {
    if (path.startsWith('/orders?')) return Response.json({ items: [unknown], total: 1, page: 1, page_size: 10 })
    if (path === '/orders/o1/query') return Response.json(unknown)
  })
  fireEvent.click(await screen.findByRole('button', { name: '核对订单 PTEST' }))
  expect(screen.getByText('支付结果待查', { selector: 'strong' })).toBeTruthy()
  expect(screen.queryByText('待付款', { selector: 'strong' })).toBeNull()
  expect(screen.getByText('暂时无法核实支付结果，请查询原订单。请勿重复付款。')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /核实到账|确认未付款|暂未匹配|补发缺失权益|补记交易号/ })).toBeNull()
  act(() => setLocale('en'))
  expect(screen.getByText('Payment check pending', { selector: 'strong' })).toBeTruthy()
  click('Check with provider')
  await waitFor(() => expect(sent(fetch, '/orders/o1/query')).toEqual({}))
})

it('finds conflicting payments in the processing filter and checks only the original order', async () => {
  const transaction = 'pi_ABC+7/XYZ-' + 'x'.repeat(115)
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const conflict = { ...order, mode: 'automatic', channel: 'stripe', payment_status: 'processing',
    project_id: null, granted_at: null, grant_status: 'waiting', reason: 'payment_transaction_conflict' }
  const fetch = mount((path, init) => {
    if (path.startsWith('/orders/search?')) {
      const filters = new URLSearchParams(path.split('?')[1])
      const matching = filters.get('payment_status') === 'processing' && JSON.parse(String(init?.body)).q === transaction
      return Response.json({ items: matching ? [conflict] : [], total: matching ? 1 : 0, page: 1, page_size: 10 })
    }
    if (path === '/orders/o1/audit') return Response.json({ items: [
      { action: 'channel_error', actor_id: null, created_at: created, reason: conflict.reason, transaction_id: transaction },
    ] })
    if (path === '/orders/o1/query') return Response.json(conflict)
  })
  change('核对编号或用户', transaction)
  change('收款状态', 'processing')
  click('搜索')
  await screen.findByText('交易号冲突，须人工核查')
  click('核对订单 PTEST')
  const activity = within((await screen.findByText('支付渠道异常')).closest('.billing-row') as HTMLElement)
  expect(activity.getByText(transaction, { selector: 'code' }).getAttribute('translate')).toBe('no')
  expect(screen.getByPlaceholderText('也可输入完整交易号')).toHaveProperty('value', transaction)
  expect(writeText).not.toHaveBeenCalled()
  fireEvent.click(activity.getByRole('button', { name: '复制渠道交易号' }))
  await activity.findByText('已复制')
  expect(writeText.mock.calls).toEqual([[transaction]])
  expect(screen.getAllByText('同一渠道交易号关联了两笔订单，请勿重复付款。请先在支付平台核实交易归属，再对原订单主动查单。')).toHaveLength(2)
  expect(screen.queryByText('支付渠道已受理，等待到账')).toBeNull()
  expect(screen.queryByRole('button', { name: /核实到账|确认未付款|补发缺失权益|补记交易号/ })).toBeNull()
  expect(screen.queryByLabelText('渠道交易号')).toBeNull()
  expect(document.body.textContent).not.toContain(conflict.reason)
  act(() => setLocale('en'))
  expect(screen.getByText('Transaction ID conflict. Manual review required.')).toBeTruthy()
  expect(screen.getByPlaceholderText('Or full transaction ID')).toHaveProperty('value', transaction)
  expect(activity.getByRole('button', { name: 'Copy Provider transaction ID' })).toBeTruthy()
  expect(activity.getByText(transaction, { selector: 'code' })).toBeTruthy()
  expect(screen.getAllByText(/Two orders share the same provider transaction ID\. Do not pay again\. Check the transaction with the provider, then recheck the original order\./)).toHaveLength(2)
  expect(screen.queryByText(/Awaiting settlement/)).toBeNull()
  click('Check with provider')
  await waitFor(() => expect(sent(fetch, '/orders/o1/query')).toEqual({}))
  await waitFor(() => expect(fetch.mock.calls.filter(([url]) => url.startsWith(base + '/orders/search?'))).toHaveLength(2))
  const searches = checkSearch(fetch, '/orders', transaction)
  expect(searches.map(params => params.get('payment_status'))).toEqual(['processing', 'processing'])
  expect(fetch.mock.calls.filter(([url,init]) => init?.method === 'POST' && !url.includes('/search?')).map(([url]) => url)).toEqual([base + '/orders/o1/query'])
})

it('shows the exact manual reference in the global audit even when clipboard access fails', async () => {
  const transaction = 'manual-Test_0042'
  const writeText = vi.fn().mockRejectedValue(new Error('clipboard unavailable'))
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  mount(path => path.startsWith('/audit?') ? Response.json({ page: 1, page_size: 10, total: 3, items: [
    { action: 'reference', actor_id: 'staff', order_id: 'o1', created_at: created, reason: null, transaction_id: transaction },
    { action: 'unmatched', actor_id: 'staff', order_id: 'o1', created_at: created, reason: null, transaction_id: null },
    { action: 'created', actor_id: 'staff', order_id: 'o1', created_at: created, reason: null },
  ] }) : undefined)
  click('套餐与收款设置')
  const activity = within((await screen.findByText('补记交易号')).closest('.billing-row') as HTMLElement)
  expect(activity.getByText('关联订单 · o1')).toBeTruthy()
  expect(activity.getByText(transaction, { selector: 'code' })).toBeTruthy()
  expect(screen.getAllByRole('button', { name: '复制渠道交易号' })).toHaveLength(1)
  act(() => setLocale('en'))
  expect(activity.getByText('Save transaction ID')).toBeTruthy()
  expect(activity.getByText('Linked order · o1')).toBeTruthy()
  fireEvent.click(activity.getByRole('button', { name: 'Copy Provider transaction ID' }))
  await activity.findByText('Could not copy. Check clipboard permissions.')
  expect(writeText.mock.calls).toEqual([[transaction]])
  expect(activity.getByText(transaction, { selector: 'code' }).getAttribute('translate')).toBe('no')
})

it.each(['zh-CN', 'en'] as const)('translates known system reasons and preserves manually entered or unknown text in %s', async locale => {
  setLocale(locale)
  const codes = ['payment_environment_mismatch', 'payment_not_configured', 'invalid_payment_link', 'invalid_payment_order',
    'payment_order_mismatch', 'payment_gateway_unavailable', 'payment_gateway_rejected', 'invalid_payment_response',
    'payment_merchant_mismatch', 'invalid_payment_signature', 'payment_checkout_unavailable', 'failed', 'cancelled', 'expired']
  const reasons = codes.map(reason => ({ action: 'channel_error', reason }))
  const { container } = render(<AuditList items={[...reasons,
    { action: 'grant_failed', reason: 'billing_not_found' },
    { action: 'channel_error', reason: 'new_provider_reason_v2' },
    { action: 'channel_error', reason: 'constructor' },
    { action: 'adjust', reason: 'payment_gateway_rejected' },
    { action: 'unmatched', reason: '待查 Example memo' },
  ].map(row => ({ ...row, created_at: created, actor_id: null }))} />)
  const lines = Array.from(container.querySelectorAll('.billing-row'), row => row.lastElementChild?.textContent)
  for (const [index, code] of codes.entries()) {
    const message = lines[index]
    expect(message).not.toBe(code)
    expect(message).toMatch(locale === 'en' ? /^[A-Z].+\.$/ : /[\u3400-\u9fff].+。$/)
  }
  expect(lines[codes.length]).toBe(locale === 'en' ? 'The order, draft or project could not be found.' : '找不到关联的订单、草稿或项目。')
  expect(lines.slice(-4)).toEqual(['new_provider_reason_v2', 'constructor', 'payment_gateway_rejected', '待查 Example memo'])
  cleanup()
  mount(path => path.startsWith('/orders?') ? Response.json({ items: [
    { ...order, payment_status: 'rejected', reason: 'payment_transaction_conflict' },
  ], total: 1, page: 1, page_size: 10 }) : undefined)
  fireEvent.click(await screen.findByRole('button', { name: locale === 'en' ? 'Review order PTEST' : '核对订单 PTEST' }))
  expect(screen.getByText('payment_transaction_conflict')).toBeTruthy()
})

it('avoids rejecting an unpaid order that the buyer has not declared', async () => {
  mount(path => path.startsWith('/orders?') ? Response.json({ items: [{ ...order, payment_status: 'unpaid' }], page: 1, page_size: 10, total: 1 }) : undefined)
  fireEvent.click(await screen.findByRole('button', { name: '核对订单 PTEST' }))
  await screen.findByText('等待流水')
  expect(screen.queryByRole('button', { name: '暂未匹配' })).toBeNull()
  expect(screen.queryByRole('button', { name: '确认未付款并冻结项目' })).toBeNull()
})

it('does not promise to freeze a project when rejecting an ungranted purchase', async () => {
  const ungranted = { ...order, payment_status: 'review', grant_status: 'waiting', project_id: null, granted_at: null }
  mount(path => path.startsWith('/orders?') ? Response.json({ items: [ungranted], total: 1, page: 1, page_size: 10 }) : undefined)
  fireEvent.click(await screen.findByRole('button', { name: '核对订单 PTEST' }))
  await screen.findByText('等待流水')
  expect(screen.getByRole('button', { name: '确认未付款' })).toBeTruthy()
  expect(screen.queryByText(/冻结/)).toBeNull()
})

it.each(['zh-CN', 'en'] as const)('lets admins directly verify receipts when manual restoration is at capacity in %s', async locale => {
  const rejected = { ...order, payment_status: 'rejected', grant_status: 'frozen' }
  const fetch = mount(path => {
    if (path.startsWith('/orders?')) return Response.json({ items: [rejected], total: 1, page: 1, page_size: 10 })
    if (path.endsWith('/restore')) return Response.json({ detail: { code: 'billing_restore_limit', message: 'untrusted response' } }, { status: 409 })
    if (path.endsWith('/verify')) return Response.json({ ...order, payment_status: 'verified' })
  })
  fireEvent.click(await screen.findByRole('button', { name: '核对订单 PTEST' }))
  await screen.findByText('等待流水')
  change('操作原因', '原判有误')
  act(() => setLocale(locale))
  const en = locale === 'en'
  click(en ? 'Reverse decision and reopen verification' : '纠正误判并恢复待核销')
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toContain(en ? 'Two active orders are awaiting verification' : '已有两笔已开通待核销订单')
  expect(alert.textContent).not.toContain('untrusted response')
  change(en ? 'Provider transaction ID' : '渠道交易号', 'test-transaction')
  click(en ? 'Verify payment' : '核实到账')
  await waitFor(() => expect(sent(fetch, '/orders/o1/verify')).toEqual({ transaction_id: 'test-transaction',
    expected_transaction_id: null, expected_payment_status: 'rejected', reason: '原判有误' }))
})

it('pages through project grants while preserving the selected project', async () => {
  mount(path => {
    if (!path.startsWith('/projects/p1/ledger?')) return
    const page = Number(new URLSearchParams(path.split('?')[1]).get('page'))
    return Response.json({ page, total: 11, page_size: 10,
      items: [{ order_id: 'o' + page, actor_id: null, reason: '开通记录 ' + page, delta_micro_usd: 15000000, created_at: created }] })
  })
  click('用户与项目')
  fireEvent.click(await screen.findByRole('button', { name: '管理项目 原项目' }))
  await screen.findByText('开通记录 1')
  const pages = screen.getByRole('navigation', { name: '项目额度记录分页' })
  fireEvent.click(within(pages).getByRole('button', { name: '下一页' }))
  expect(await screen.findByText('开通记录 2')).toBeTruthy()
})

it('requires a unique placeholder reference without treating verification or audit as a receipt', async () => {
  const record = { ...order, environment: 'placeholder', test: false, placeholder: true }
  const fetch = mount(path => {
    if (path.startsWith('/orders?')) return Response.json({ items: [record], page: 1, page_size: 10, total: 1 })
    if (path.endsWith('/verify')) return Response.json({ ...record, payment_status: 'verified' })
    if (path.endsWith('/audit')) return Response.json({ items: [
      { actor_id: 'staff', action: 'reference', created_at: created, placeholder: true, transaction_id: 'placeholder-123' },
    ] })
  })
  fireEvent.click(await screen.findByRole('button', { name: '核对订单 ' + order.number }))
  await screen.findByText('placeholder-123')
  expect(screen.getByText('占位订单')).toBeTruthy()
  expect(screen.getByText(/不收款.*不计入收入/)).toBeTruthy()
  const verify = screen.getByRole('button', { name: '核销占位订单' })
  expect(verify.closest('article')?.textContent).not.toMatch(/核实到账|渠道交易号|请对照收款记录|正式订单|补记交易号/)
  expect(verify).toHaveProperty('disabled', true)
  change('占位核销编号', '  placeholder-456  ')
  act(() => setLocale('en'))
  expect(screen.getByLabelText('Placeholder reference')).toBeTruthy()
  expect(screen.getByText(/no payment.*revenue/i)).toBeTruthy()
  expect(verify.closest('article')?.textContent?.replaceAll(order.project_name, '')).not.toMatch(/[\u3400-\u9fff]/)
  fireEvent.click(verify)
  await waitFor(() => expect(sent(fetch, '/orders/o1/verify')).toEqual({ transaction_id: 'placeholder-456',
    expected_transaction_id: null, expected_payment_status: 'pending' }))
})

it.each(['unpaid', 'cancelled', 'expired', 'pending', 'review', 'rejected', 'verified'])(
  'only allows placeholder verification after declaration and before verification (%s)', async payment_status => {
    const record = { ...order, environment: 'placeholder', test: false, placeholder: true, payment_status }
    mount(path => path.startsWith('/orders?') ? Response.json({ items: [record], page: 1, page_size: 10, total: 1 }) : undefined)
    fireEvent.click(await screen.findByRole('button', { name: '核对订单 ' + order.number }))
    const eligible = ['pending', 'review', 'rejected'].includes(payment_status)
    expect(!!screen.queryByLabelText('占位核销编号')).toBe(eligible)
    expect(!!screen.queryByRole('button', { name: '核销占位订单' })).toBe(eligible)
    expect(!!screen.queryByRole('button', { name: '保存占位核销编号' })).toBe(eligible)
    expect(!!screen.queryByText(/请填写唯一的占位核销编号/)).toBe(eligible)
  })

it('localizes the system reason for a placeholder that expired after a settings change', () => {
  setLocale('en')
  render(<AuditList items={[{ created_at: created, action: 'cancel', placeholder: true, actor_id: null, reason: 'placeholder_closed' }]} />)
  expect(screen.getByText(/Placeholder checkout is no longer available/)).toBeTruthy()
})

it('distinguishes placeholder actions from receipts in mixed audit logs', () => {
  const { container } = render(<AuditList items={['verify', 'verified', 'declare', 'reference'].map(action => ({
    created_at: created, action, placeholder: true, actor_id: null, reason: null,
  }))} />)
  expect(container.textContent).not.toMatch(/到账|客户申报付款|补记交易号/)
  expect(container.textContent).toMatch(/占位/)
  act(() => setLocale('en'))
  expect(container.textContent).not.toMatch(/[\u4e00-\u9fff]/)
})

it('explains duplicate placeholder references without referring to a payment provider', async () => {
  mount(path => {
    if (path.startsWith('/orders?')) return Response.json({ items: [{ ...order, placeholder: true, environment: 'placeholder', test: false }],
      page: 1, page_size: 10, total: 1 })
    if (path.endsWith('/verify')) return Response.json({ detail: { code: 'billing_transaction_claimed' } }, { status: 409 })
  })
  fireEvent.click(await screen.findByRole('button', { name: '核对订单 ' + order.number }))
  change('占位核销编号', 'duplicate')
  click('核销占位订单')
  expect((await screen.findByRole('alert')).textContent).toMatch(/占位核销编号已被使用/)
})

it('opens the independent admin module, filters immutable minor-unit amounts and verifies one payment', async () => {
  const record = { ...order, number: 'WWWWVVVVNNNN8888' }
  const fetch = mount(path => {
    if (path.startsWith('/orders?') || path.startsWith('/orders/search?')) return Response.json({ items: [record], page: 1, page_size: 10, total: 1 })
    if (path.endsWith('/verify')) return Response.json({ ...record, payment_status: 'verified', verified_at: created })
  })
  const reference = await screen.findByText(record.number, { selector: 'strong' })
  expect(reference.getAttribute('translate')).toBe('no')
  expect(reference.closest('.admin-order-identity')).toBeTruthy()
  click('更多筛选')
  change('金额', '249.00')
  change('核对编号或用户', 'test-user')
  click('搜索')
  await waitFor(() => expect(fetch.mock.calls.some(([url]) => url.includes('amount_minor=24900'))).toBe(true))
  expect(checkSearch(fetch, '/orders', 'test-user')[0].get('amount_minor')).toBe('24900')
  fireEvent.click(await screen.findByRole('button', { name: '核对订单 ' + record.number }))
  await screen.findByText('等待流水')
  expect(screen.getByRole('button', { name: '核实到账' })).toHaveProperty('disabled', true)
  change('渠道交易号', 'testReference')
  click('核实到账')
  await waitFor(() => expect(sent(fetch, '/orders/o1/verify')).toEqual({ transaction_id: 'testReference',
    expected_transaction_id: null, expected_payment_status: 'pending' }))
  expect(fetch.mock.calls.some(([url]) => url.endsWith('/retry'))).toBe(false)
  await screen.findByText(`订单 ${record.number} 已更新，操作为“核实到账”。`)
  act(() => setLocale('en'))
  expect(screen.getByText(`Order ${record.number} updated with “Verify payment”.`)).toBeTruthy()
  expect(fetch.mock.calls.filter(([url]) => url.endsWith('/verify'))).toHaveLength(1)
})

it('requires a reason before rejecting a payment and supports correcting that decision', async () => {
  let rejected = false
  const fetch = mount(path => {
    if (path === '/orders/o1/reject') rejected = true
    if (path === '/orders/o1/restore') rejected = false
    const record = rejected ? { ...order, payment_status: 'rejected', grant_status: 'frozen' } : order
    if (path.startsWith('/orders?')) return Response.json({ items: [record], page: 1, page_size: 10, total: 1 })
    if (path.startsWith('/orders/o1/') && !path.endsWith('audit')) return Response.json(record)
  })
  fireEvent.click(await screen.findByRole('button', { name: '核对订单 PTEST' }))
  expect(screen.getByRole('button', { name: '确认未付款并冻结项目' })).toHaveProperty('disabled', true)
  change('操作原因', '确认未收到')
  click('确认未付款并冻结项目')
  await waitFor(() => expect(sent(fetch, '/orders/o1/reject')).toEqual({ reason: '确认未收到',
    expected_transaction_id: null, expected_payment_status: 'pending' }))
  await screen.findByRole('button', { name: '纠正误判并恢复待核销' })
  change('操作原因', '查到延迟到账')
  click('纠正误判并恢复待核销')
  await waitFor(() => expect(sent(fetch, '/orders/o1/restore')).toEqual({ reason: '查到延迟到账',
    expected_transaction_id: null, expected_payment_status: 'rejected' }))
})

it.each(['reference', 'unmatched'])('sends the original receipt and payment status for %s', async action => {
  const entry = { ...order, transaction_id: 'original-A', payment_status: 'review' }
  const fetch = mount(path => {
    if (path.startsWith('/orders?')) return Response.json({ items: [entry], page: 1, page_size: 10, total: 1 })
    if (path.endsWith('/' + action)) return Response.json(entry)
  })
  fireEvent.click(await screen.findByRole('button', { name: '核对订单 PTEST' }))
  change('渠道交易号', 'edited-B')
  change('操作原因', '核对记录')
  click(action === 'reference' ? '补记交易号' : '暂未匹配')
  await waitFor(() => expect(sent(fetch, '/orders/o1/' + action)).toEqual({
    expected_transaction_id: 'original-A', expected_payment_status: 'review', reason: '核对记录',
    ...(action === 'reference' ? { transaction_id: 'edited-B' } : {}),
  }))
})

it('keeps retrying missing grants independent of manual payment edits', async () => {
  const failed = { ...order, payment_status: 'verified', transaction_id: 'received-A', grant_status: 'failed', granted_at: null }
  const fetch = mount(path => {
    if (path.startsWith('/orders?')) return Response.json({ items: [failed], page: 1, page_size: 10, total: 1 })
    if (path.endsWith('/retry')) return Response.json({ ...failed, grant_status: 'granted' })
  })
  fireEvent.click(await screen.findByRole('button', { name: '核对订单 PTEST' }))
  click('补发缺失权益')
  await waitFor(() => expect(sent(fetch, '/orders/o1/retry')).toEqual({}))
})

it('retains the review after a failed refresh but locks actions until the receipt is checked again', async () => {
  let fail = false
  mount(path => {
    if (fail && path.startsWith('/orders?')) return Response.json({}, { status: 503 })
  })
  fireEvent.click(await screen.findByRole('button', {name:'核对订单 PTEST'}))
  change('渠道交易号', 'typed-C')
  change('操作原因', '待审核')
  const refresh = within(screen.getByRole('form', { name: '筛选订单' })).getByRole('button', { name: '刷新' })
  fail = true
  fireEvent.click(refresh)
  expect((await screen.findByRole('alert')).classList.contains('action-toast')).toBe(true)
  checkToastLocale()
  expect(screen.getByLabelText('渠道交易号').closest('[inert]')).toBeTruthy()
  expect(screen.getByRole('button', {name:'核实到账'})).toHaveProperty('disabled', true)
  fail = false
  fireEvent.click(refresh)
  await waitFor(() => expect(screen.getByRole('button', {name:'核实到账'})).toHaveProperty('disabled', false))
  expect(screen.getByLabelText('渠道交易号')).toHaveProperty('value', 'typed-C')
  expect(screen.getByLabelText('操作原因')).toHaveProperty('value', '待审核')
})

it('preserves a review when switching tabs interrupts a refresh of the same order', async () => {
  let slow = false
  mount((path, init) => {
    if (slow && path.startsWith('/orders?')) return new Promise<Response>(resolve => {
      init?.signal?.addEventListener('abort', () => resolve(Response.json({})))
    })
  })
  fireEvent.click(await screen.findByRole('button', {name: '核对订单 PTEST'}))
  change('操作原因', '原始核对理由')
  slow = true
  fireEvent.click(within(screen.getByRole('form', {name: '筛选订单'})).getByRole('button', {name: '刷新'}))
  click('经营统计')
  slow = false
  click('订单与核销')
  await waitFor(() => expect(screen.getByLabelText('操作原因').closest('[inert]')).toBeNull())
  expect(screen.getByLabelText('操作原因')).toHaveProperty('value', '原始核对理由')
})

it('never presents an old receipt after a different order search fails', async () => {
  mount(path => {
    if (path.startsWith('/orders/search?')) return Response.json({}, {status: 503})
  })
  fireEvent.click(await screen.findByRole('button', {name: '核对订单 PTEST'}))
  change('核对编号或用户', 'other-order')
  click('搜索')
  await screen.findByRole('button', {name:'重试'})
  expect(screen.queryByText('PTEST')).toBeNull()
  expect(screen.queryByLabelText('渠道交易号')).toBeNull()
})

it('keeps order review inputs when refreshing an unchanged receipt', async () => {
  mount()
  fireEvent.click(await screen.findByRole('button',{name:'核对订单 PTEST'}))
  change('渠道交易号', 'typed-C')
  change('操作原因', '待审核')
  const refresh=within(screen.getByRole('form',{name:'筛选订单'})).getByRole('button',{name:'刷新'})
  fireEvent.click(refresh)
  expect(screen.getByLabelText('操作原因').closest('[inert]')).toBeTruthy()
  await waitFor(() => expect(refresh).toHaveProperty('disabled',false))
  expect(screen.getByLabelText('渠道交易号')).toHaveProperty('value','typed-C')
  expect(screen.getByLabelText('操作原因')).toHaveProperty('value','待审核')
})

it.each(['transaction', 'status'])('requires a fresh review when a background read changes the %s', async field => {
  let current = { ...order, transaction_id: 'previous-A' }
  const fetch = mount(path => {
    if (path.startsWith('/orders?')) return Response.json({ items: [current], page: 1, page_size: 10, total: 1 })
    if (path.endsWith('/verify')) return Response.json({ ...current, payment_status: 'verified' })
  })
  fireEvent.click(await screen.findByRole('button', { name: '核对订单 PTEST' }))
  change('渠道交易号', 'typed-C')
  change('操作原因', '原核对备注')
  click('经营统计')
  current = field === 'transaction' ? { ...current, transaction_id: 'new-B' }
    : { ...current, payment_status: 'rejected', grant_status: 'frozen' }
  click('订单与核销')
  await screen.findByText('交易号或收款状态已更新，请重新加载订单后再核对。')
  expect(screen.getByLabelText('渠道交易号')).toHaveProperty('value', 'typed-C')
  expect(screen.getByLabelText('操作原因')).toHaveProperty('value', '原核对备注')
  expect(screen.getByRole('button', { name: '核实到账' })).toHaveProperty('disabled', true)
  click('核实到账')
  expect(sent(fetch, '/orders/o1/verify')).toBeNull()
  click('重新加载订单')
  await waitFor(() => expect(screen.getByLabelText('渠道交易号')).toHaveProperty('value', current.transaction_id))
  expect(screen.getByLabelText('操作原因')).toHaveProperty('value', '')
  click('核实到账')
  await waitFor(() => expect(sent(fetch, '/orders/o1/verify')).toEqual({ transaction_id: current.transaction_id,
    expected_transaction_id: current.transaction_id, expected_payment_status: current.payment_status }))
})

it('allows correcting a claimed transaction on the same order without a reload', async () => {
  const requests: unknown[] = []
  const verified = { ...order, transaction_id: 'correct-B', payment_status: 'verified', verified_at: created }
  const fetch = mount((path, init) => {
    if (path.startsWith('/orders?')) return Response.json({ items: [requests.length === 2 ? verified : order],
      page: 1, page_size: 10, total: 1 })
    if (path === '/orders/o1/verify') {
      requests.push(JSON.parse(String(init?.body)))
      return requests.length === 1
        ? Response.json({ detail: { code: 'billing_transaction_claimed', message: 'untrusted response' } }, { status: 409 })
        : Response.json(verified)
    }
  })
  fireEvent.click(await screen.findByRole('button', { name: '核对订单 PTEST' }))
  change('渠道交易号', 'claimed-A')
  click('核实到账')
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toBe('该交易号已核销其他订单。请核对原单和渠道收款记录。')
  expect(screen.queryByRole('button', { name: '重新加载订单' })).toBeNull()
  expect(screen.getByLabelText('渠道交易号')).toHaveProperty('readOnly', false)
  act(() => setLocale('en'))
  expect(alert.textContent).toBe('This transaction ID was used to verify another order. Check the original order and the provider’s payment records.')
  expect(screen.getByLabelText('Provider transaction ID')).toHaveProperty('value', 'claimed-A')
  change('Provider transaction ID', 'correct-B')
  expect(fetch.mock.calls.filter(([url]) => url.startsWith(base + '/orders?'))).toHaveLength(1)
  click('Verify payment')
  expect(await screen.findByText('Order PTEST updated with “Verify payment”.')).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(requests).toEqual(['claimed-A', 'correct-B'].map(transaction_id => ({
    transaction_id, expected_transaction_id: null, expected_payment_status: 'pending',
  })))
})

it('keeps a rejected concurrent verification read-only until the operator reloads', async () => {
  let current = { ...order, transaction_id: 'before-A' }
  const fetch = mount(path => {
    if (path.startsWith('/orders?')) return Response.json({ items: [current], page: 1, page_size: 10, total: 1 })
    if (path.endsWith('/verify')) {
      current = { ...current, transaction_id: 'after-B' }
      return Response.json({ detail: { code: 'billing_order_conflict', message: 'untrusted response' } }, { status: 409 })
    }
  })
  fireEvent.click(await screen.findByRole('button', { name: '核对订单 PTEST' }))
  change('渠道交易号', 'entered-C')
  click('核实到账')
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).not.toContain('untrusted response')
  expect(within(alert).getByText('交易号或收款状态已更新，请重新加载订单后再核对。')).toBeTruthy()
  expect(alert.textContent).not.toContain('重复支付')
  expect(sent(fetch, '/orders/o1/verify')).toEqual({ transaction_id: 'entered-C',
    expected_transaction_id: 'before-A', expected_payment_status: 'pending' })
  expect(screen.getByRole('button', { name: '补记交易号' })).toHaveProperty('disabled', true)
  expect(screen.getByRole('button', { name: '核实到账' })).toHaveProperty('disabled', true)
  act(() => setLocale('en'))
  expect(within(alert).getByText('The transaction ID or payment status changed. Reload the order before checking it again.')).toBeTruthy()
  expect(alert.textContent).not.toContain('duplicate payments')
  click('Reload order')
  await waitFor(() => expect(screen.getByLabelText('Provider transaction ID')).toHaveProperty('value', 'after-B'))
  expect(screen.getByRole('button', { name: 'Verify payment' })).toHaveProperty('disabled', false)
  expect(fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
})

it('shows current placeholder products without sending derived flags back to settings', async () => {
  const fetch = mount(path => path === '/settings' ? Response.json({ products, revision: 1,
    channels: channels.map(channel => ({ ...channel, test: false, placeholder_products: ['pro', 'topup'] })) }) : undefined)
  click('套餐与收款设置')
  await screen.findByLabelText('Basic 支付宝价格（元）')
  expect(screen.getAllByText(/当前占位商品.*Pro.*追加额度/)).toHaveLength(2)
  expect(screen.getByText(/支付宝和 Stripe 收款图片.*自动支付.*占位/)).toBeTruthy()
  expect(screen.getByText(/未确认的占位订单.*过期.*已开通/)).toBeTruthy()
  expect(screen.queryByText(/设置只对新订单生效/)).toBeNull()
  change('Pro 项目额度（美元）', '15.1')
  click('保存收款设置')
  await waitFor(() => expect(sent(fetch, '/settings')?.channels).toEqual(channels.map(({ code, enabled, mode }) => ({ code, enabled, mode, test: false }))))
})

it('allows both prices to change while keeping the original manual payment images', async () => {
  const fetch = mount()
  click('套餐与收款设置')
  await screen.findByLabelText('Basic 支付宝价格（元）')
  change('Basic 支付宝价格（元）', '150.01')
  change('Basic Stripe 价格（美元）', '20.50')
  change('Pro 项目额度（美元）', '15.000001')
  expect(screen.getByRole('button', { name: '保存收款设置' })).toHaveProperty('disabled', false)
  expect(screen.queryByText(/固定金额|固定码|同步更换|更换对应渠道/)).toBeNull()
  expect(screen.getByText(/人工.*核对.*金额/)).toBeTruthy()
  click('保存收款设置')
  await waitFor(() => expect(sent(fetch, '/settings')).toBeTruthy())
  const data = sent(fetch, '/settings')
  expect(data.revision).toBe(0)
  expect(data.products[0]).toEqual({ ...products[0], cny_fen: 15001, usd_cents: 2050 })
  expect(data.products[1].grant_micro_usd).toBe(15000001)
})

it('still validates positive prices and allows clearing just one image and switching the other channel to automatic', async () => {
  const fetch = mount()
  click('套餐与收款设置')
  await screen.findByLabelText('Basic 支付宝价格（元）')
  change('Basic 支付宝价格（元）', '0')
  expect(screen.getByRole('button', { name: '保存收款设置' })).toHaveProperty('disabled', true)
  change('Basic 支付宝价格（元）', '150.01')
  click('清除 Basic 支付宝收款图片')
  change('Stripe 核对方式', 'automatic')
  click('保存收款设置')
  await waitFor(() => expect(sent(fetch, '/settings')).toBeTruthy())
  const data = sent(fetch, '/settings')
  expect(data.products[0]).toMatchObject({ cny_fen: 15001, qr_image: null, stripe_qr_image: products[0].stripe_qr_image })
  expect(data.channels.map((item: {mode: string}) => item.mode)).toEqual(['manual', 'automatic'])
})

it('accepts one manual image for different prices and shows only the preview and image actions', async () => {
  const fetch = mount()
  click('套餐与收款设置')
  await screen.findByLabelText('Basic Stripe 收款图片')
  expect(screen.queryByLabelText(/收款链接/)).toBeNull()
  for (const plan of ['Basic', 'Pro', '追加额度']) {
    for (const channel of ['Stripe ', '支付宝']) {
      const input = screen.getByLabelText(plan + ' ' + channel + '收款图片')
      expect(input).toHaveProperty('type', 'file')
      expect(input).toHaveProperty('accept', 'image/png,image/jpeg')
      expect(input).toHaveProperty('hidden', true)
    }
  }
  expect(screen.getByAltText('Basic Stripe 收款图片预览').getAttribute('src')).toBe(products[0].stripe_qr_image)
  change('Basic Stripe 价格（美元）', '20.5')
  const save = screen.getByRole('button', { name: '保存收款设置' })
  click('清除 Basic Stripe 收款图片')
  expect(save).toHaveProperty('disabled', false)
  expect(screen.queryByAltText('Basic Stripe 收款图片预览')).toBeNull()
  expect(screen.getByAltText('Basic 支付宝收款图片预览').getAttribute('src')).toBe(products[0].qr_image)
  for (const plan of ['Basic', 'Pro', '追加额度']) uploadQr(plan + ' Stripe 收款图片', 'shared', 'image/jpeg')
  await waitFor(() => expect(save).toHaveProperty('disabled', false))
  expect(screen.queryByText(/未选择文件/)).toBeNull()
  expect(screen.getAllByRole('button', { name: /更换.*Stripe/ })).toHaveLength(3)
  act(() => setLocale('en'))
  expect(screen.getByAltText('Pro Stripe payment image preview').getAttribute('src')).toBe('data:image/jpeg;base64,' + btoa('shared'))
  expect(screen.getByRole('button', { name: 'Remove Basic Alipay payment image' })).toBeTruthy()
  expect(screen.queryByText(/fixed.price|No files selected/i)).toBeNull()
  fireEvent.click(save)
  await waitFor(() => expect(sent(fetch, '/settings')).toBeTruthy())
  expect(sent(fetch, '/settings').products).toEqual(products.map((product, i) => ({
    ...product, usd_cents: i ? product.usd_cents : 2050,
    stripe_qr_image: 'data:image/jpeg;base64,' + btoa('shared'),
  })))
})

it('waits for both QR readers and merges their results with price edits regardless of completion order', async () => {
  const readers: Array<(data: string) => void> = []
  vi.stubGlobal('FileReader', class {
    result = ''
    onload!: () => void
    onloadend!: () => void
    readAsDataURL() {
      readers.push(data => { this.result = data; this.onload(); this.onloadend() })
    }
  })
  const fetch = mount()
  click('套餐与收款设置')
  await screen.findByLabelText('Pro Stripe 收款图片')
  uploadQr('Pro Stripe 收款图片', 'stripe')
  uploadQr('Pro 支付宝收款图片', 'alipay')
  const save = screen.getByRole('button', { name: '保存收款设置' })
  expect(save).toHaveProperty('disabled', true)
  expect(screen.getByRole('button', { name: '放弃修改' })).toHaveProperty('disabled', true)
  const alipay = 'data:image/png;base64,YWxpcGF5'
  const stripe = 'data:image/png;base64,c3RyaXBl'
  act(() => readers[1](alipay))
  change('Pro Stripe 价格（美元）', '29.01')
  fireEvent.submit(save.closest('form')!)
  expect(sent(fetch, '/settings')).toBeNull()
  expect(save).toHaveProperty('disabled', true)
  act(() => readers[0](stripe))
  fireEvent.click(save)
  await waitFor(() => expect(sent(fetch, '/settings')?.products[1]).toMatchObject({
    code: 'pro', usd_cents: 2901, stripe_qr_image: stripe, qr_image: alipay,
  }))
})

it.each(['Basic Stripe 收款图片', 'Basic 支付宝收款图片'])('rejects invalid uploads without removing the saved %s', async name => {
  const fetch = mount()
  click('套餐与收款设置')
  await screen.findByLabelText(name)
  for (const [data, type] of [['', 'image/png'], ['bad', 'image/svg+xml'], [new Uint8Array(512 * 1024 + 1), 'image/jpeg']] as const) {
    uploadQr(name, data, type)
    expect(screen.getByText(/请选择不超过 512 KB/)).toBeTruthy()
    expect(screen.getByRole('button', { name: '保存收款设置' })).toHaveProperty('disabled', true)
  }
  expect(screen.getByAltText('Basic Stripe 收款图片预览').getAttribute('src')).toBe(products[0].stripe_qr_image)
  expect(screen.getByAltText('Basic 支付宝收款图片预览').getAttribute('src')).toBe(products[0].qr_image)
  expect(sent(fetch, '/settings')).toBeNull()
})

it.each([
  ['billing_image_invalid', '请上传有效的 PNG 或 JPEG 图片，大小不超过 512 KB，像素总数不超过 900 万。', 'Upload a valid PNG or JPEG up to 512 KB and 9 million pixels.'],
  ['billing_config_invalid', '请核对收款设置后重试。', 'Check your payment settings and try again.'],
])('shows a relevant bilingual error for %s without losing the draft', async (code, zh, en) => {
  const fetch = mount((path, init) => path === '/settings' && init?.method === 'PUT'
    ? Response.json({ detail: { code, message: 'untrusted response' } }, { status: 422 }) : undefined)
  click('套餐与收款设置')
  await screen.findByLabelText('Basic Stripe 价格（美元）')
  change('Pro 项目额度（美元）', '18')
  click('保存收款设置')
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toBe(zh)
  expect(screen.queryByText('收款设置已保存。')).toBeNull()
  expect(screen.getByLabelText('Pro 项目额度（美元）')).toHaveProperty('value', '18')
  act(() => setLocale('en'))
  expect(alert.textContent).toBe(en)
  expect(fetch.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1)
})

it('retains the draft and requires an explicit settings reload after a revision conflict', async () => {
  let revision = 13
  const fetch = mount((path, init) => {
    if (path !== '/settings') return
    if (init?.method === 'PUT') {
      revision = 14
      return Response.json({ detail: { code: 'billing_settings_changed', message: 'untrusted response' } }, { status: 409 })
    }
    return Response.json({ revision, products, channels: channels.map(channel =>
      channel.code === 'stripe' ? { ...channel, enabled: revision === 13 } : channel) })
  })
  click('套餐与收款设置')
  await screen.findByLabelText('Pro 项目额度（美元）')
  change('Pro 项目额度（美元）', '21.02')
  click('保存收款设置')
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toContain('保存失败。收款设置已更新，请重新加载后再编辑。')
  expect(alert.textContent).not.toContain('untrusted response')
  expect(sent(fetch, '/settings').revision).toBe(13)
  expect(screen.getByLabelText('Pro 项目额度（美元）')).toHaveProperty('value', '21.02')
  expect(screen.getByRole('button', { name: '保存收款设置' })).toHaveProperty('disabled', true)
  expect(screen.queryByText('收款设置已保存。')).toBeNull()
  act(() => setLocale('en'))
  expect(alert.textContent).toContain('Save failed. Payment settings changed. Reload them before editing again.')
  expect(screen.getByRole('button', { name: 'Discard edits and reload' })).toBeTruthy()
  act(() => setLocale('zh-CN'))
  click('放弃修改并重新加载')
  await waitFor(() => expect(screen.getByLabelText('启用 Stripe')).toHaveProperty('checked', false))
  expect(screen.getByLabelText('Pro 项目额度（美元）')).toHaveProperty('value', '15')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(fetch.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1)
})

it('never rebases old payment settings silently after the admin switches tabs', async () => {
  let revision = 21
  const fetch = mount((path, init) => {
    if (path !== '/settings') return
    if (init?.method === 'PUT') revision += 1
    return Response.json({ revision, products, channels: channels.map(channel =>
      channel.code === 'stripe' ? { ...channel, enabled: revision === 21 } : channel) })
  })
  click('套餐与收款设置')
  await screen.findByLabelText('Pro 项目额度（美元）')
  change('Pro 项目额度（美元）', '19')
  click('订单与核销')
  revision = 22
  click('套餐与收款设置')
  await screen.findByText('收款设置已更新。本页修改尚未保存，请重新加载后再编辑。')
  expect(screen.getByLabelText('Pro 项目额度（美元）')).toHaveProperty('value', '19')
  const save = screen.getByRole('button', { name: '保存收款设置' })
  expect(save).toHaveProperty('disabled', true)
  fireEvent.submit(save.closest('form')!)
  expect(sent(fetch, '/settings')).toBeNull()
  click('放弃修改并重新加载')
  await waitFor(() => expect(screen.getByLabelText('启用 Stripe')).toHaveProperty('checked', false))
  change('Pro 项目额度（美元）', '18')
  click('保存收款设置')
  await screen.findByText('收款设置已保存。')
  expect(sent(fetch, '/settings')).toMatchObject({ revision: 22, channels: [
    { code: 'alipay', enabled: true }, { code: 'stripe', enabled: false },
  ] })
})

it('preserves unsaved settings during a failed refresh without allowing writes until a fresh read', async () => {
  let reads = 0
  const fetch = mount((path, init) => {
    if (path !== '/settings') return
    if (init?.method !== 'PUT' && ++reads === 2) throw new TypeError('offline')
    return Response.json({ revision: 35, products, channels })
  })
  click('套餐与收款设置')
  await screen.findByLabelText('Pro 项目额度（美元）')
  change('Pro 项目额度（美元）', '17.5')
  click('订单与核销')
  click('套餐与收款设置')
  await screen.findByRole('button', { name: '重试' })
  expect(screen.getByLabelText('Pro 项目额度（美元）')).toHaveProperty('value', '17.5')
  expect(screen.getByRole('button', { name: '保存收款设置' })).toHaveProperty('disabled', true)
  click('重试')
  await waitFor(() => expect(screen.getByRole('button', { name: '保存收款设置' })).toHaveProperty('disabled', false))
  click('保存收款设置')
  await waitFor(() => expect(sent(fetch, '/settings')).toMatchObject({ revision: 35 }))
  expect(sent(fetch, '/settings').products[1].grant_micro_usd).toBe(17500000)
})

it('will not edit unversioned settings and accepts version zero after a retry', async () => {
  let reads = 0
  const fetch = mount(path => path === '/settings' ? Response.json({ products, channels,
    ...(++reads > 1 && { revision: 0 }) }) : undefined)
  click('套餐与收款设置')
  await screen.findByText('无法核实收款设置版本，请重新加载。')
  expect(screen.queryByRole('button', { name: '保存收款设置' })).toBeNull()
  click('重试')
  await screen.findByLabelText('Pro 项目额度（美元）')
  change('Pro 项目额度（美元）', '16')
  click('保存收款设置')
  await waitFor(() => expect(sent(fetch, '/settings')).toMatchObject({ revision: 0 }))
})

it('stores a new version of model and tool prices, keeping unspecified optional prices null', async () => {
  const fetch = mount(path => {
    if (path === '/prices') return Response.json({ items: [{ model: 'test-model', version: 'private-version-123' }] })
  })
  click('套餐与收款设置')
  await screen.findByLabelText('模型名称')
  await screen.findByText('test-model')
  expect(screen.queryByText(/private-version/)).toBeNull()
  change('模型名称', 'test-model')
  change('输入单价', '2000000')
  change('缓存输入单价', '1000000')
  change('输出单价', '5000000')
  change('工具单价', '7000')
  click('保存新版单价')
  await waitFor(() => expect(sent(fetch, '/prices')).toEqual({ model: 'test-model', input_micro_usd_per_million: 2000000,
    cached_input_micro_usd_per_million: 1000000, output_micro_usd_per_million: 5000000, cache_write_micro_usd_per_million: null, tool_micro_usd: 7000 }))
})

it('keeps buyer and project searches out of URLs across pagination, active-tab refresh and clearing', async () => {
  const account = 'user+second@example.test'
  const term = '项目 A/B + 研究资料'
  const fetch = mount(path => {
    const page = Number(new URLSearchParams(path.split('?')[1]).get('page'))
    const result = (row: unknown) => Response.json({ items: [row], page, page_size: 10, total: 11 })
    if (path.startsWith('/users/search?')) return result({ user_id: 'buyer-' + page, username: 'found-' + page, exempt: false })
    if (path.startsWith('/projects/search?')) return result({ ...project, project_name: 'matched-' + page })
  })
  click('用户与项目')
  await screen.findByRole('button', { name: '管理用户 test-user' })
  const users = within(screen.getByRole('form', { name: '查询用户' }))
  const projects = within(screen.getByRole('form', { name: '查询项目' }))
  change('用户账号', '  ' + account + '  ')
  fireEvent.click(users.getByRole('button', { name: '搜索' }))
  await screen.findByRole('button', { name: '管理用户 found-1' })
  fireEvent.click(within(screen.getByRole('navigation', { name: '用户分页' })).getByRole('button', { name: '下一页' }))
  fireEvent.click(await screen.findByRole('button', { name: '管理用户 found-2' }))
  fireEvent.change(projects.getByLabelText('项目名称或邮箱'), { target: { value: term } })
  fireEvent.click(projects.getByRole('button', { name: '搜索' }))
  await screen.findByRole('button', { name: '管理项目 matched-1' })
  fireEvent.click(within(screen.getByRole('navigation', { name: '项目分页' })).getByRole('button', { name: '下一页' }))
  await screen.findByRole('button', { name: '管理项目 matched-2' })
  fireEvent.click(users.getByRole('button', { name: '刷新' }))
  await screen.findByRole('button', { name: '管理用户 found-2' })
  fireEvent.click(projects.getByRole('button', { name: '刷新' }))
  await screen.findByRole('button', { name: '管理项目 matched-2' })
  click('经营统计')
  click('用户与项目')
  await act(async () => {})
  for (const [path, q] of [['/users', account], ['/projects', term]]) {
    const searches = checkSearch(fetch, path, q)
    expect(searches.map(query => query.get('page'))).toEqual(['1', '2', '2', '2'])
    expect(searches.every(query => query.get('page_size') === '10')).toBe(true)
    if (path === '/projects') expect(searches.every(query => query.get('user_id') === 'buyer-2')).toBe(true)
  }
  fireEvent.change(projects.getByLabelText('项目名称或邮箱'), { target: { value: ' ' } })
  fireEvent.click(projects.getByRole('button', { name: '搜索' }))
  await screen.findByRole('button', { name: '管理项目 原项目' })
  change('用户账号', '')
  fireEvent.click(users.getByRole('button', { name: '搜索' }))
  await screen.findByRole('button', { name: '管理用户 test-user' })
  for (const path of ['/users', '/projects']) {
    const request = fetch.mock.calls.filter(([url]) => url.startsWith(base + path)).at(-1)
    expect(request?.[0]).toBe(base + path + '?page=1&page_size=10')
    expect(request?.[1]?.method ?? 'GET').toBe('GET')
    expect(request?.[1]?.body).toBeUndefined()
  }
})

it('does not reuse project rows from a different buyer while their projects load', async () => {
  let finish!: (response: Response) => void
  mount(path => {
    if (path.startsWith('/projects?') && path.includes('user_id=u1')) {
      return new Promise<Response>(resolve => { finish = resolve })
    }
  })
  click('用户与项目')
  await screen.findByRole('button', { name: '管理项目 原项目' })
  click('管理用户 test-user')
  expect(screen.queryByRole('button', { name: '管理项目 原项目' })).toBeNull()
  await act(async () => finish(Response.json({ items: [], total: 0, page: 1, page_size: 10 })))
  expect(screen.getByText('没有匹配的项目。')).toBeTruthy()
})

it('keeps buyer payment history read-only and scoped to the selected user on refresh', async () => {
  const fetch = mount()
  click('用户与项目')
  fireEvent.click(await screen.findByRole('button', { name: '管理用户 test-user' }))
  const heading = await screen.findByRole('heading', { name: '用户付款记录' })
  const history = within(heading.parentElement!)
  await history.findByText('PTEST')
  expect(history.queryByRole('form', { name: '筛选订单' })).toBeNull()
  expect(history.queryByRole('button', { name: '核对订单 PTEST' })).toBeNull()
  fireEvent.click(history.getByRole('button', { name: '刷新订单' }))
  await history.findByText('PTEST')
  const orders = fetch.mock.calls.filter(([url]) => url.startsWith(base + '/orders?'))
  expect(orders.slice(-2).map(([url]) => new URL(url, 'http://test').searchParams.get('user_id'))).toEqual(['u1', 'u1'])
})

it('reveals invalid order dates after collapsing more filters and clears the error on reset', async () => {
  const fetch = mount()
  await screen.findByText('PTEST')
  const more = screen.getByRole('button', { name: '更多筛选', expanded: false })
  expect(screen.queryByRole('button', { name: '清除筛选' })).toBeNull()
  fireEvent.click(more)
  expect(screen.getByRole('button', { name: '清除筛选' })).toBeTruthy()
  change('起始日期（UTC）', '2026-12-16')
  change('结束日期（UTC）', '2026-12-15')
  fireEvent.click(more)
  click('搜索')
  expect(screen.getByRole('alert').textContent).toContain('结束日期不能早于起始日期。')
  expect(more.getAttribute('aria-expanded')).toBe('true')
  expect(fetch.mock.calls.filter(([url]) => url.startsWith(base + '/orders'))).toHaveLength(1)
  click('清除筛选')
  expect(screen.queryByRole('alert')).toBeNull()
  if (more.getAttribute('aria-expanded') === 'false') fireEvent.click(more)
  expect(screen.getByLabelText('起始日期（UTC）')).toHaveProperty('value', '')
  expect(screen.getByLabelText('结束日期（UTC）')).toHaveProperty('value', '')
})

it('keeps order rows visible but unavailable for review until the newest search completes', async () => {
  const pending: ((response: Response) => void)[] = []
  mount(path => {
    if (path.startsWith('/orders/search?')) return new Promise<Response>(resolve => pending.push(resolve))
  })
  const row = await screen.findByText('PTEST')
  for (const term of ['first', 'latest']) {
    change('核对编号或用户', term)
    click('搜索')
    expect(screen.getByText('PTEST')).toBe(row)
    expect(row.closest('[inert]')).toBeTruthy()
    expect(screen.queryByText('正在读取……')).toBeNull()
  }
  const data = (number: string) => Response.json({ items: [{ ...order, number }], page: 1, page_size: 10, total: 1 })
  await act(async () => pending[1](data('LATEST')))
  await act(async () => pending[0](data('FIRST')))
  expect(screen.getByRole('button', { name: '核对订单 LATEST' }).closest('[inert]')).toBeNull()
  expect(screen.queryByText('FIRST')).toBeNull()
})

it('uses JSON for order searches on every page and returns to GET after clearing the filter', async () => {
  const query = 'TX+987/77'
  const fetch = mount(path => {
    if (!path.startsWith('/orders/search?')) return
    const page = Number(new URLSearchParams(path.split('?')[1]).get('page'))
    return Response.json({ items: [{ ...order, number: 'P-' + page, project_frozen: true }], page, page_size: 10, total: 11 })
  })
  await screen.findByText('PTEST')
  change('核对编号或用户', query)
  change('支付渠道', 'alipay')
  click('搜索')
  await screen.findByText('P-1')
  expect(screen.getByText('已冻结')).toBeTruthy()
  fireEvent.click(within(screen.getByRole('navigation', { name: '订单分页' })).getByRole('button', { name: '下一页' }))
  await screen.findByText('P-2')
  click('刷新')
  await screen.findByText('P-2')
  const searches = checkSearch(fetch, '/orders', query)
  expect(searches.map(params => Object.fromEntries(params))).toEqual(['1', '2', '2'].map(page => ({ page, page_size: '10', channel: 'alipay' })))
  click('清除筛选')
  await screen.findByText('PTEST')
  expect(screen.getByLabelText('核对编号或用户')).toHaveProperty('value', '')
  expect(screen.getByLabelText('支付渠道')).toHaveProperty('value', '')
  const last = fetch.mock.calls.filter(([url]) => url.startsWith(base + '/orders')).at(-1)
  expect(last?.[0]).toBe(base + '/orders?page=1&page_size=10')
  expect(last?.[1]?.method ?? 'GET').toBe('GET')
  expect(last?.[1]?.body).toBeUndefined()
})

const stateChanges = [
  { buyer: true, initial: false, open: '管理用户 test-user', label: '免付费变更原因', before: '启用免付费', after: '取消免付费' },
  { buyer: true, initial: true, open: '管理用户 test-user', label: '免付费变更原因', before: '取消免付费', after: '启用免付费' },
  { buyer: false, initial: false, open: '管理项目 原项目', label: '项目操作原因', before: '冻结项目', after: '解冻项目' },
  { buyer: false, initial: true, open: '管理项目 原项目', label: '项目操作原因', before: '解冻项目', after: '冻结项目' },
]
it.each(stateChanges.filter(row => !row.initial))('translates the $label error once and preserves the reason', async ({open,label,before}) => {
  mount(path => {
    if (path === '/users/u1' || path === '/projects/p1/freeze') {
      return Response.json({ detail: { code: 'billing_unavailable' } }, { status: 503 })
    }
  })
  click('用户与项目')
  fireEvent.click(await screen.findByRole('button', { name: open }))
  change(label, '待复核')
  click(before)
  await screen.findByRole('alert')
  checkToastLocale()
  expect(screen.getByLabelText(label)).toHaveProperty('value', '待复核')
})

it('translates unknown amounts in order, project and ledger details', async () => {
  setLocale('en')
  mount(path => {
    const page = (item: unknown) => Response.json({ items: [item], page: 1, page_size: 10, total: 1 })
    if (path.startsWith('/orders?')) return page({ ...order, grant_micro_usd: null })
    if (path.startsWith('/projects?')) return page({ ...project, granted_micro_usd: null, balance_micro_usd: null })
    if (path.startsWith('/projects/p1/ledger?')) return page({ created_at: created, delta_micro_usd: null })
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Review order PTEST' }))
  expect(await screen.findByText('Unknown', { selector: 'dd' })).toBeTruthy()
  click('Users and projects')
  fireEvent.click(await screen.findByRole('button', { name: 'Manage project 原项目' }))
  await screen.findByText('Unknown', { selector: 'strong' })
  expect(screen.getByText('Available credits · Unknown')).toBeTruthy()
  expect(screen.queryByText(/未知/)).toBeNull()
})
it.each(stateChanges.filter(row => !row.initial))('keeps a draft $label across a refresh of the same record', async ({buyer,open,label,before}) => {
  mount()
  click('用户与项目')
  fireEvent.click(await screen.findByRole('button',{name:open}))
  change(label,'待核对的原因')
  const refresh=within(screen.getByRole('form',{name:buyer ? '查询用户' : '查询项目'})).getByRole('button',{name:'刷新'})
  fireEvent.click(refresh)
  expect(screen.getByLabelText(label).closest('[inert]')).toBeTruthy()
  await waitFor(() => expect(refresh).toHaveProperty('disabled',false))
  expect(screen.getByLabelText(label)).toHaveProperty('value','待核对的原因')
  expect(screen.getByRole('button',{name:before}).closest('[inert]')).toBeNull()
})

it.each(stateChanges.flatMap(row => ['background', 'conflict', 'refresh'].map(trigger => ({ ...row, trigger }))))(
  'retains the intended $before action and blocks stale reasons on $trigger', async ({ buyer, initial, open, label, before, after, trigger }) => {
    let value = initial
    const writes: unknown[] = []
    const fetch = mount((path, init) => {
      const page = (item: unknown) => Response.json({ items: [item], page: 1, page_size: 10, total: 1 })
      if (path.startsWith('/users?')) return page({ user_id: 'u1', username: 'test-user', exempt: value })
      if (path.startsWith('/projects?')) return page({ ...project, frozen: value })
      if (path !== '/users/u1' && !/^\/projects\/p1\/(freeze|unfreeze)$/.test(path)) return
      writes.push({ path, method: init?.method, body: JSON.parse(String(init?.body)) })
      if (trigger === 'conflict' && writes.length === 1) {
        value = !initial
        return Response.json({ detail: { code: 'billing_state_changed', message: 'untrusted response' } }, { status: 409 })
      }
      return Response.json({ ok: true })
    })
    const expected = (current: boolean, reason: string) => buyer
      ? { path: '/users/u1', method: 'PUT', body: { exempt: !current, expected_exempt: current, reason } }
      : { path: '/projects/p1/' + (current ? 'unfreeze' : 'freeze'), method: 'POST', body: { expected_frozen: current, reason } }
    click('用户与项目')
    fireEvent.click(await screen.findByRole('button', { name: open }))
    change(label, '请核对原因 A')
    if (trigger === 'refresh') {
      value = !initial
      fireEvent.click(within(screen.getByRole('form',{name:buyer ? '查询用户' : '查询项目'})).getByRole('button',{name:'刷新'}))
    } else if (trigger === 'background') {
      click('经营统计')
      value = !initial
      click('用户与项目')
    } else {
      click(before)
    }
    await screen.findByText('免付费资格或项目冻结状态已变化，请重新加载后再核对。')
    expect(screen.queryByText('untrusted response')).toBeNull()
    expect(screen.getByRole('button', { name: before })).toHaveProperty('disabled', true)
    expect(screen.queryByRole('button', { name: after })).toBeNull()
    expect(screen.getByLabelText(label)).toHaveProperty('readOnly', true)
    expect(screen.getByLabelText(label)).toHaveProperty('value', '请核对原因 A')
    click(before)
    const first = trigger === 'conflict' ? [expected(initial, '请核对原因 A')] : []
    expect(writes).toEqual(first)
    act(() => setLocale('en'))
    expect(screen.getByText('The exemption or project freeze status changed. Reload and check it before continuing.')).toBeTruthy()
    click('Discard edits and reload')
    act(() => setLocale('zh-CN'))
    expect(await screen.findByRole('button', { name: after })).toHaveProperty('disabled', true)
    expect(screen.getByLabelText(label)).toHaveProperty('value', '')
    change(label, '核实原因 B')
    click(after)
    await waitFor(() => expect(writes).toEqual([...first, expected(!initial, '核实原因 B')]))
    expect(fetch.mock.calls.some(([url]) => url.endsWith('/adjust'))).toBe(false)
  })

it('supports reasoned exemptions and signed adjustments on only the selected project', async () => {
  const fetch = mount()
  click('用户与项目')
  fireEvent.click(await screen.findByRole('button', { name: '管理用户 test-user' }))
  change('免付费变更原因', '测试授权')
  click('启用免付费')
  await waitFor(() => expect(sent(fetch, '/users/u1')).toEqual({ exempt: true, expected_exempt: false, reason: '测试授权' }))
  fireEvent.click(await screen.findByRole('button', { name: '管理项目 原项目' }))
  await screen.findByText('开通记录')
  change('调整额度（美元）', '-0.000001')
  change('项目操作原因', '更正')
  click('调整项目额度')
  await waitFor(() => expect(sent(fetch, '/projects/p1/adjust')).toEqual({ delta_micro_usd: -1, reason: '更正' }))
})

it('reuses uncertain adjustments across a reload and renews keys after change or confirmation', async () => {
  const keys: (string | null)[] = []
  function respond(path: string, init?: RequestInit) {
    if (path !== '/projects/p1/adjust') return
    keys.push(new Headers(init?.headers).get('Idempotency-Key'))
    if (keys.length < 4) return Response.json({}, { status: 503 })
    return Response.json({ project_id: 'p1' })
  }
  async function openAccount() {
    mount(respond)
    click('用户与项目')
    fireEvent.click(await screen.findByRole('button', { name: '管理项目 原项目' }))
    await screen.findByText('开通记录')
  }
  async function adjust(amount: string, reason: string) {
    const count = keys.length
    change('调整额度（美元）', amount)
    change('项目操作原因', reason)
    click('调整项目额度')
    await waitFor(() => expect(keys).toHaveLength(count + 1))
    await waitFor(() => expect(screen.getByLabelText('项目操作原因')).toHaveProperty('disabled', false))
  }
  await openAccount()
  await adjust('1', 'synthetic reference')
  expect(keys[0]).toBeTruthy()
  expect(JSON.stringify(sessionStorage)).not.toContain('synthetic reference')
  cleanup()
  await openAccount()
  await adjust('1.00', 'synthetic reference')
  expect(keys[1]).toBe(keys[0])
  await adjust('1.00', 'correction')
  expect(keys[2]).not.toBe(keys[1])
  await adjust('1.01', 'correction')
  expect(keys[3]).not.toBe(keys[2])
  await adjust('1.01', 'correction')
  expect(keys[4]).not.toBe(keys[3])
})

it('reads per-call evidence and reconciles a bill using the saved revision and token receipt', async () => {
  const fetch = mount()
  click('用户与项目')
  fireEvent.click(await screen.findByRole('button', { name: '管理项目 原项目' }))
  const details = (await screen.findByText('test-model')).closest('article')!
  expect(details.textContent).toContain('完整稿件写作 · 已完成')
  expect(details.textContent).toContain('analyst@example.test')
  expect(details.textContent).toContain('原项目')
  expect(details.textContent).not.toMatch(/manuscript_writing|synthetic_fixture|test-v1|\b(c1|p1|a1|t1)\b/)
  click('核对费用')
  change('实际费用（美元）', '0.100001')
  change('凭证引用', 'local-test')
  change('凭证 SHA-256', 'a'.repeat(64))
  click('保存实际费用')
  await waitFor(() => expect(sent(fetch, '/usage/c1/reconcile')).toMatchObject({
    event_key: expect.stringMatching(/^[\w-]{20,}$/), expected_revision: 3, provider_object_id: 'test-receipt', component: 'token', amount_micro_usd: 100001,
    evidence_reference: 'local-test', evidence_sha256: 'a'.repeat(64), evidence_kind: 'provider_statement',
  }))
})

it('distinguishes pending cost from a verified zero and sends the saved tool receipt', async () => {
  const pending = { ...call, provider_object_id: null, tool_object_id: 'test-tool', cost_status: 'pending', reason: 'pending',
    charged_micro_usd: 0, cost_micro_usd: 0, platform_micro_usd: 0, estimated_cost_micro_usd: null }
  const fetch = mount(path => path.startsWith('/usage?')
    ? Response.json({ items: [pending], usage, total: 1, page: 1, page_size: 10 }) : undefined)
  click('用户与项目')
  fireEvent.click(await screen.findByRole('button', { name: '管理项目 原项目' }))
  const row = within((await screen.findByText('test-model')).closest('article')!)
  expect(row.getByText('待核实，以下仅列已知费用。')).toBeTruthy()
  expect(row.getByText('模型成本').nextElementSibling?.textContent).toBe('待核实')
  click('核对费用')
  change('实际费用（美元）', '0')
  change('凭证引用', 'test-reference')
  change('凭证 SHA-256', 'A'.repeat(64))
  click('保存实际费用')
  await waitFor(() => expect(sent(fetch, '/usage/c1/reconcile')).toMatchObject({
    component: 'tool', amount_micro_usd: 0, provider_object_id: 'test-tool', evidence_sha256: 'a'.repeat(64),
  }))
})

it('prevents reconciling an active call and displays a future reason safely', async () => {
  mount(path => path.startsWith('/usage?')
    ? Response.json({ items: [{ ...call, status: 'submitted', reason: 'future-status' }], usage, total: 1, page: 1, page_size: 10 }) : undefined)
  click('用户与项目')
  fireEvent.click(await screen.findByRole('button', { name: '管理项目 原项目' }))
  await screen.findByText('test-model')
  expect(screen.queryByText('future-status')).toBeNull()
  expect(screen.queryByRole('button', { name: '核对费用' })).toBeNull()
})

it('keeps sales by currency and explains the limits of gross estimates in both languages', async () => {
  const fetch = mount()
  click('经营统计')
  await screen.findByText('¥228')
  expect(screen.getByText('$29')).toBeTruthy()
  expect(screen.getByText(/未扣除线下退款/)).toBeTruthy()
  expect(screen.getByText(/占位订单.*不计入收入/)).toBeTruthy()
  expect(screen.getByText(/收款按核实时间，待核销和待人工核查按申报时间/)).toBeTruthy()
  expect(screen.getByText(/成本按原调用时间统计，后续对账会更新历史估算/)).toBeTruthy()
  expect(screen.getByText(/待核实费用的已知分项已计入，未知部分未计入/)).toBeTruthy()
  expect(screen.getByText(/不跨币种/)).toBeTruthy()
  const period = within(screen.getByRole('group', { name: '统计周期' }))
  expect(period.getByRole('button', { name: '累计', pressed: true })).toBeTruthy()
  expect(screen.queryByLabelText('统计日期（UTC）')).toBeNull()
  fireEvent.click(period.getByRole('button', { name: '按月' }))
  expect(screen.queryByText('¥228')).toBeNull()
  expect(screen.getAllByText('已确认收款').every(node => node.nextElementSibling?.textContent === '—')).toBe(true)
  expect(screen.getByText('模型成本').nextElementSibling?.textContent).toBe('—')
  const stats = within(screen.getByRole('form', { name: '查询统计' }).parentElement!)
  expect(stats.queryByText('正在读取……')).toBeNull()
  expect(await screen.findByText('¥228')).toBeTruthy()
  await waitFor(() => expect(fetch.mock.calls.some(([url]) => url.includes('period=month'))).toBe(true))
  change('统计日期（UTC）', '2026-12-15')
  fireEvent.click(period.getByRole('button', { name: '按日' }))
  change('项目名称或邮箱', '原项目')
  fireEvent.submit(screen.getByLabelText('项目名称或邮箱').closest('form')!)
  await waitFor(() => {
    const url = fetch.mock.calls.filter(([url]) => url.startsWith(base + '/stats?')).at(-1)![0]
    expect(Object.fromEntries(new URLSearchParams(url.split('?')[1]))).toMatchObject({ period: 'day', date: '2026-12-15', project_id: 'p1' })
  })
  act(() => setLocale('en'))
  expect(await screen.findByText(/Revenue includes verified live payments before offline refunds/i)).toBeTruthy()
  expect(screen.getByText(/verification time for receipts and declaration time for payments awaiting verification or manual review/i)).toBeTruthy()
  expect(screen.getByText(/original call time.*reconciliation updates historical estimates/i)).toBeTruthy()
  expect(screen.getByText(/known components of pending costs are included.*unknown amounts are excluded/i)).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'Billing management' })).toBeTruthy()
})

it('keeps manual review amounts out of verified and pending receipts for each currency', async () => {
  mount()
  click('经营统计')
  await screen.findByText('¥228')
  const amounts = (label: string) => screen.getAllByText(label).map(term => term.nextElementSibling?.textContent)
  expect(amounts('已确认收款')).toEqual(['$29', '¥228'])
  expect(amounts('待核销金额')).toEqual(['$10', '¥249'])
  expect(amounts('待人工核查金额')).toEqual(['$19', '¥149'])
  act(() => setLocale('en'))
  expect(amounts('Pending verification')).toEqual(['$10', '¥249'])
  expect(amounts('Awaiting manual review')).toEqual(['$19', '¥149'])
})

it('keeps the management tabs, filters and cost reconciliation fully translated', async () => {
  setLocale('en')
  mount()
  const panel = screen.getByRole('region', { name: 'Billing management' })
  const translated = () => {
    const labels = [...panel.querySelectorAll('[aria-label], [title], [placeholder], [alt]')].flatMap(element =>
      ['aria-label', 'title', 'placeholder', 'alt'].map(name => element.getAttribute(name)))
    // Preserve the project name, ledger notes and the operator's reason verbatim.
    const copy = [panel.textContent, ...labels].join(' ').replaceAll('原项目', '').replaceAll('开通记录', '').replaceAll('等待流水', '')
    expect(copy).not.toMatch(/\p{Script=Han}/u)
  }
  fireEvent.click(await screen.findByRole('button', { name: 'Review order PTEST' }))
  await screen.findByText('等待流水')
  click('More filters')
  change('Payment status', 'unpaid')
  change('Order reference or user', 'PTEST')
  act(() => setLocale('zh-CN'))
  expect(screen.getByLabelText('收款状态')).toHaveProperty('value', 'unpaid')
  expect(screen.getByLabelText('核对编号或用户')).toHaveProperty('value', 'PTEST')
  act(() => setLocale('en'))
  translated()
  click('Plans and payment settings')
  await screen.findByLabelText('Model name')
  change('Basic Stripe price (USD)', '19.5')
  act(() => setLocale('zh-CN'))
  expect(screen.getByLabelText('Basic Stripe 价格（美元）')).toHaveProperty('value', '19.5')
  act(() => setLocale('en'))
  click('Discard changes')
  translated()
  click('Users and projects')
  fireEvent.click(await screen.findByRole('button', { name: 'Manage project 原项目' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Reconcile cost' }))
  translated()
  click('Business metrics')
  await screen.findByText('¥228')
  translated()
})

it('clears administrative data on session change and keeps other roles out', async () => {
  mount()
  await screen.findByText('PTEST')
  act(() => clearApiSession())
  expect(screen.queryByText('PTEST')).toBeNull()
  cleanup()
  const fetch = mount(undefined, 'analyst')
  expect(screen.queryByRole('button', { name: '付费管理' })).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
})

it('requires a particular project before showing metrics when a name matches several projects', async () => {
  const fetch = mount(path => path.startsWith('/projects/search?') ? Response.json({
    items: [{...project, username:'one@test.local'}, {...project, project_id:'p2', username:'two@test.local'}],
    total: 2, page: 1, page_size: 10,
  }) : undefined)
  click('经营统计')
  await screen.findByText('¥228')
  change('项目名称或邮箱', '原项目')
  click('搜索')
  fireEvent.click(await screen.findByRole('button', {name:'原项目 · two@test.local'}))
  await screen.findByText('¥228')
  const urls = fetch.mock.calls.map(([url]) => url)
  expect(urls.some(url => url.includes('/stats?') && url.includes('project_id=p2'))).toBe(true)
  expect(urls.join(' ')).not.toContain('原项目')
})
