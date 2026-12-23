import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearApiSession, setApiSession } from '../../shared/api/client'
import { setLocale } from '../../shared/i18n'
import CustomerWorkspace from '../customer/CustomerWorkspace'

const billing = '/api/v1/billing'
const created = '2026-12-15T00:01:02Z'
const project = { id: 'p1', name: '目标项目', research_topic: '研究问题', project_type: 'research',
  file_count: 0, created_at: created, updated_at: created, default_output_language: 'zh-CN' }
const draft = { id: 'd1', project: { name: project.name, research_topic: project.research_topic,
  project_type: project.project_type, default_output_language: 'zh-CN', delivery_kinds: ['analysis'] }, created_at: created }
const order = { id: 'o1', number: 'P8ABCD', project_name: project.name, project_type: 'research',
  project_id: null, draft_id: draft.id, product: 'pro', channel: 'alipay', mode: 'manual', currency: 'CNY',
  amount_minor: 24900, payment_status: 'unpaid', grant_status: 'waiting', created_at: created, verified_at: null,
  transaction_id: null, payment_url: null, qr_image: null, test: true, can_pay: true, project_frozen: false }
const balance = { project_id: project.id, kind: 'paid', plan: 'pro', remaining_percent: 72, frozen: false }
const products = [{ code: 'basic', usd_cents: 1900, cny_fen: 14900 }, { code: 'pro', usd_cents: 2900, cny_fen: 24900 },
  { code: 'topup', usd_cents: 1000, cny_fen: 7900 }]
const channels = ['alipay', 'stripe'].map(code => ({ code, enabled: true, mode: 'manual', available: products.map(p => p.code), test: true }))
const catalog = { pending_count: 0, limit: 2, exempt: false, products, channels }
function page(items: unknown[]) { return { items, total: items.length, page: 1, page_size: 10 } }

function mount(path: string, reply?: (url: string, init?: RequestInit) => Response | Promise<Response> | undefined) {
  window.history.replaceState(null, '', '/' + path)
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const custom = reply?.(url.replace(billing, ''), init)
    if (custom) return custom
    if (url === '/api/v1/projects') return Response.json({ draft_id: draft.id }, { status: 202 })
    if (url.startsWith('/api/v1/projects?')) return Response.json(page([]))
    if (url === '/api/v1/projects/p1') return Response.json(project)
    if (url === billing + '/catalog') return Response.json(catalog)
    if (url === billing + '/drafts/d1') return Response.json(draft)
    if (url === billing + '/projects/p1') return Response.json(balance)
    if (url.startsWith(billing + '/projects?')) return Response.json({ items: [balance] })
    if (url === billing + '/orders' || url === billing + '/orders/o1') return Response.json(order)
    if (url.startsWith(billing + '/orders?')) return Response.json(page([order]))
    if (url.startsWith(billing + '/drafts?')) return Response.json(page([]))
    return Response.json(page([]))
  })
  vi.stubGlobal('fetch', fetch)
  render(<CustomerWorkspace />)
  return fetch
}

const button = (name: string) => screen.getByRole('button', { name })
const click = (name: string) => fireEvent.click(button(name))
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

beforeEach(() => { setApiSession('csrf', 'buyer'); sessionStorage.clear() })
afterEach(() => {
  cleanup()
  clearApiSession()
  setLocale('zh-CN')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

it('validates before checkout, reopens the draft and updates it with a new idempotency key', async () => {
  const fetch = mount('')
  fireEvent.click(screen.getAllByRole('button', { name: '新建项目' })[0])
  click('创建项目')
  expect(screen.getByRole('alert').textContent).toMatch(/请填写/)
  expect(fetch.mock.calls.some(([url]) => url.startsWith(billing))).toBe(false)
  fireEvent.change(screen.getByRole('textbox', { name: '项目名称' }), { target: { value: project.name } })
  change('研究目标', project.research_topic)
  click('创建项目')
  await screen.findByRole('heading', { name: '选择项目套餐' })
  expect(window.location.hash).toBe('#billing=draft&id=d1')
  expect(screen.getByRole('radio', { name: 'Pro' })).toHaveProperty('checked', true)
  click('返回修改')
  expect(screen.getByLabelText('研究目标')).toHaveProperty('value', project.research_topic)
  change('研究目标', '新问题')
  click('创建项目')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  const posts = fetch.mock.calls.filter(([url]) => url === '/api/v1/projects')
  expect(posts).toHaveLength(2)
  const first = new Headers(posts[0][1]?.headers), update = new Headers(posts[1][1]?.headers)
  expect(update.get('Billing-Draft-Id')).toBe('d1')
  expect(update.get('Idempotency-Key')).not.toBe(first.get('Idempotency-Key'))
  expect(JSON.parse(String(posts[1][1]?.body)).research_topic).toBe('新问题')
})

it.each(['sci', 'thesis', 'research'])('recommends a plan for %s, permits the other plan and keeps currency across locale and reload', async type => {
  const get = (url: string) => url === '/drafts/d1' ? Response.json({ ...draft, project: { ...draft.project, project_type: type } }) : undefined
  mount('#billing=draft&id=d1', get)
  const recommended = type === 'research' ? 'Pro' : 'Basic'
  const other = type === 'research' ? 'Basic' : 'Pro'
  expect(await screen.findByRole('radio', { name: recommended })).toHaveProperty('checked', true)
  fireEvent.click(screen.getByRole('radio', { name: other }))
  const total = () => screen.getByTestId('billing-total').textContent
  expect(total()).toBe(other === 'Basic' ? '¥149' : '¥249')
  fireEvent.click(screen.getByRole('radio', { name: 'Stripe' }))
  expect(total()).toBe(other === 'Basic' ? '$19' : '$29')
  act(() => setLocale('en'))
  expect(total()).toBe(other === 'Basic' ? '$19' : '$29')
  expect(screen.getByRole('heading', { name: 'Order summary' })).toBeTruthy()
  cleanup()
  const fetch = mount('#billing=draft&id=d1', get)
  expect(await screen.findByRole('radio', { name: other })).toHaveProperty('checked', true)
  expect(screen.getByRole('radio', { name: 'Stripe' })).toHaveProperty('checked', true)
  click('Continue to payment')
  await waitFor(() => expect(window.location.hash).toBe('#billing=order&id=o1'))
  const post = fetch.mock.calls.find(([url]) => url === billing + '/orders')![1]!
  expect(new Headers(post.headers).get('Idempotency-Key')).toBeTruthy()
  expect(JSON.parse(String(post.body))).toEqual({ draft_id: 'd1', channel: 'stripe', product: other.toLowerCase() })
})

it('resumes an uncertain top-up with the same key after a reload and binds it to the displayed project', async () => {
  const first = mount('#billing=topup&id=p1', path => path === '/orders' ? Promise.reject(new TypeError('offline')) : undefined)
  fireEvent.click(await screen.findByRole('button', { name: '继续支付' }))
  await screen.findByRole('button', { name: '重试原订单' })
  const original = first.mock.calls.find(([url]) => url === billing + '/orders')![1]!
  cleanup()
  const key = 'paperassist.research-draft.v1:buyer:p1:topup'
  const cached = JSON.parse(sessionStorage.getItem(key)!)
  cached.submission.body = JSON.stringify({ project_id: 'other', product: 'pro', channel: 'stripe' })
  sessionStorage.setItem(key, JSON.stringify(cached))
  const second = mount('#billing=topup&id=p1')
  fireEvent.click(await screen.findByRole('button', { name: '重试原订单' }))
  const replay = second.mock.calls.find(([url]) => url === billing + '/orders')![1]!
  expect(new Headers(replay.headers).get('Idempotency-Key')).toBe(new Headers(original.headers).get('Idempotency-Key'))
  expect(replay.body).toBe(original.body)
})

it.each([false, true])('recovers the active order after concurrent checkout without resubmitting, temporary read failure: %s', async failOnce => {
  let reads = 0
  const fetch = mount('#billing=draft&id=d1', url => {
    if (url === '/orders') return Response.json({ detail: { code: 'billing_order_conflict' } }, { status: 409 })
    if (url === '/drafts/d1' && ++reads > 1) {
      if (reads === 2 && failOnce) return Promise.reject(new TypeError('offline'))
      return Response.json({ ...draft, order_id: 'o1' })
    }
    if (url === '/orders/o1' || url === '/orders/o1/query') return Response.json(processing)
  })
  fireEvent.click(await screen.findByRole('button', { name: '继续支付' }))
  if (failOnce) {
    await screen.findByRole('button', { name: '重试' })
    expect(screen.queryByRole('button', { name: '继续支付' })).toBeNull()
    expect(screen.queryByRole('button', { name: '返回修改' })).toBeNull()
    click('重试')
  }
  await screen.findByText(order.number)
  expect(window.location.hash).toBe('#billing=order&id=o1')
  expect(screen.getByTestId('billing-total').textContent).toBe('$29')
  expect(screen.queryByRole('radio')).toBeNull()
  expect(fetch.mock.calls.filter(([url]) => url === billing + '/orders')).toHaveLength(1)
})

const summaryUrl = '/orders/o1?summary=true'
const qr = 'data:image/png;base64,dGVzdA=='
const stripeQr = { ...order, channel: 'stripe', currency: 'USD', amount_minor: 2900, qr_image: 'data:image/jpeg;base64,c3RyaXBl' }

const placeholderChannels = channels.map(item => ({ ...item, test: false, placeholder_products: ['pro', 'topup'] }))
const placeholderOrder = { ...order, test: false, placeholder: true }

it('uses per-product placeholder flags without changing the order request or the manual limit', async () => {
  const options = { ...catalog, channels: placeholderChannels, pending_count: 1 }
  mount('#billing=draft&id=d1', url => url === '/catalog' ? Response.json(options) : undefined)
  await screen.findByRole('radio', { name: 'Pro' })
  expect(screen.getByText(/无需转账.*不会扣款/)).toBeTruthy()
  expect(screen.queryByText(/1\/2|待核销名额/)).toBeNull()
  expect(screen.queryByText(/应付金额|人工付款后/)).toBeNull()
  fireEvent.click(screen.getByRole('radio', { name: 'Basic' }))
  expect(screen.getByText('应付金额')).toBeTruthy()
  expect(screen.queryByText(/无需转账/)).toBeNull()
  fireEvent.click(screen.getByRole('radio', { name: 'Stripe' }))
  expect(screen.queryByText(/无需转账/)).toBeNull()
  fireEvent.click(screen.getByRole('radio', { name: 'Pro' }))
  expect(screen.getByText(/无需转账.*不会扣款/)).toBeTruthy()
  cleanup()
  mount('#billing=draft&id=d1', url => url === '/catalog' ? Response.json({ ...options, pending_count: 2 }) : undefined)
  await screen.findByText(/人工支付暂不可用/)
  for (const name of ['支付宝', 'Stripe']) expect(screen.getByRole('radio', { name })).toHaveProperty('disabled', true)
  expect(button('继续支付')).toHaveProperty('disabled', true)
})

it.each(['alipay', 'stripe'])('opens a placeholder %s order and grants access with a single declaration', async channel => {
  const topup = channel === 'stripe'
  const record = topup ? { ...placeholderOrder, channel, currency: 'USD', product: 'topup', amount_minor: 1000,
    draft_id: null, project_id: 'p1', payment_url: 'https://buy.stripe.com/test', qr_image: stripeQr.qr_image } : { ...placeholderOrder, qr_image: qr }
  const fetch = mount(topup ? '#billing=topup&id=p1' : '#billing=draft&id=d1', url => {
    if (url === '/catalog') return Response.json({ ...catalog, channels: placeholderChannels })
    if (url === '/orders' || url === '/orders/o1') return Response.json(record)
    if (url === '/orders/o1/declare') return Response.json({ ...record, payment_status: 'pending', grant_status: 'granted', project_id: 'p1', can_pay: false })
  })
  await screen.findByRole('radio', { name: 'Stripe' })
  if (topup) fireEvent.click(screen.getByRole('radio', { name: 'Stripe' }))
  click('继续支付')
  const reference = await screen.findByText(order.number)
  expect(screen.getByText(topup ? /Stripe 占位图.*不可扫码/ : /支付宝占位图.*不可扫码/)).toBeTruthy()
  expect(screen.getByText(/无需转账.*不会扣款/)).toBeTruthy()
  expect(screen.getByText(topup ? /点击“我已付款”即可追加额度/ : /点击“我已付款”即可开通项目/)).toBeTruthy()
  expect(reference.closest('.billing-page')?.querySelector('a[href], img')).toBeNull()
  expect(screen.queryByText(/测试环境|暂未配置|尚未配置|暂时无法获取|付款备注|交易号/)).toBeNull()
  expect(JSON.parse(String(fetch.mock.calls.find(([url]) => url === billing + '/orders')![1]?.body))).toEqual(
    topup ? { product: 'topup', channel, project_id: 'p1' } : { product: 'pro', channel, draft_id: 'd1' })
  act(() => setLocale('en'))
  expect(reference.closest('.billing-page')?.textContent?.replaceAll(project.name, '')).not.toMatch(/[\u3400-\u9fff]/)
  expect(screen.getByText(/no transfer.*no charge/i)).toBeTruthy()
  const submit = button('I’ve paid')
  fireEvent.click(submit)
  fireEvent.click(submit)
  await waitFor(() => expect(window.location.hash).toBe('#customer-project=p1&step=' + (topup ? 'details' : 'upload')))
  expect(fetch.mock.calls.filter(([url]) => url.endsWith('/declare'))).toHaveLength(1)
})

it('returns from a receipt to the same order page and keeps its rows visible during refresh', async () => {
  let secondReads = 0
  let finish!: (value:Response) => void
  const secondPage = () => Response.json({ items: [order], page: 2, page_size: 10, total: 11 })
  mount('#billing=orders', url => {
    if (url.startsWith('/orders?page=1')) return Response.json({ ...page([]), total: 11 })
    if (url.startsWith('/orders?page=2')) return ++secondReads === 1 ? secondPage()
      : new Promise<Response>(resolve => { finish = resolve })
  })
  fireEvent.click(await screen.findByRole('button', { name: '下一页' }))
  fireEvent.click(await screen.findByRole('button', { name: '查看订单 ' + order.number }))
  click('返回我的订单')
  expect(screen.getByText('2 / 2')).toBeTruthy()
  expect(screen.queryByText('正在读取……')).toBeNull()
  expect(button('查看订单 ' + order.number).closest('[inert]')).toBeTruthy()
  await act(async () => finish(secondPage()))
  expect(button('查看订单 ' + order.number).closest('[inert]')).toBeNull()
})

it.each([['orders', '订单分页'], ['drafts', '草稿分页']])('retains the current %s page while fetching another one', async (path, label) => {
  const result = (page: number) => Response.json({
    items: [{ ...order, id: path + page, project_name: '记录 ' + page }], page, total: 11, page_size: 10,
  })
  let finish!: (response: Response) => void
  mount('#billing=orders', url => {
    if (url.startsWith('/' + path + '?page=1')) return result(1)
    if (url.startsWith('/' + path + '?page=2')) return new Promise<Response>(resolve => { finish = resolve })
  })
  const pager = within(await screen.findByRole('navigation', { name: label }))
  const first = screen.getByText('记录 1')
  fireEvent.click(pager.getByRole('button', { name: '下一页' }))
  expect(screen.getByText('记录 1')).toBe(first)
  expect(first.closest('[inert]')).toBeTruthy()
  expect(pager.getByText('1 / 2')).toBeTruthy()
  expect(screen.queryByText('正在读取……')).toBeNull()
  await act(async () => finish(result(2)))
  expect(pager.getByText('2 / 2')).toBeTruthy()
  expect(screen.getByText('记录 2').closest('[inert]')).toBeNull()
})

it('shows the usable project and payment status in orders without exposing internal slots', async () => {
  const record = { ...order, payment_status: 'pending', grant_status: 'granted', project_id: 'p1', test: false, can_pay: false }
  const fetch = mount('#billing=orders', url => {
    if (url.startsWith('/orders?')) return Response.json(page([record]))
    if (url === '/orders/o1') return Response.json(record)
  })
  const open = await screen.findByRole('button', { name: '查看订单 P8ABCD' })
  expect(open.closest('article')?.textContent).toContain('项目已可用，付款核对中')
  expect(open.closest('article')?.textContent).toContain('¥249')
  expect(screen.queryByText(/待核销名额/)).toBeNull()
  expect(fetch.mock.calls.some(([url]) => url === billing + '/catalog')).toBe(false)
  fireEvent.click(open)
  await screen.findByText(order.number)
  expect(screen.getByText('项目已可用，付款核对中')).toBeTruthy()
  expect(screen.getByRole('button', { name: '进入项目' })).toBeTruthy()
  expect(screen.queryByText(/待核销名额/)).toBeNull()
})

it.each(['pending', 'verified', 'review', 'rejected', 'cancelled'])('keeps a %s placeholder identified in history and never requests proof of payment', async status => {
  const active = status === 'pending' || status === 'verified'
  const record = { ...placeholderOrder, payment_status: status, can_pay: false, transaction_id: 'internal-reference',
    ...(active && { project_id: 'p1', grant_status: 'granted' }) }
  mount('#billing=orders', url => {
    if (url.startsWith('/orders?')) return Response.json(page([record]))
    if (url === '/orders/o1') return Response.json(record)
  })
  const open = await screen.findByRole('button', { name: /查看订单 P8ABCD/ })
  expect(open.closest('article')?.textContent).toContain('占位订单')
  expect(open.closest('article')?.textContent).not.toMatch(/已核实到账|测试订单/)
  fireEvent.click(open)
  const reference = await screen.findByText(order.number)
  expect(reference.closest('.billing-page')?.textContent).not.toMatch(/核对款项|已核实到账|交易号|若已付款|已经付款|internal-reference/)
  expect(screen.getByText(/无需转账.*不会扣款/)).toBeTruthy()
  if (status === 'pending') {
    expect(screen.getByText('项目已可用，无需付款')).toBeTruthy()
    expect(screen.queryByText(/待核销名额|付款核对中/)).toBeNull()
  }
  if (status === 'verified') expect(screen.getAllByText('已核销').length).toBeGreaterThan(0)
  act(() => setLocale('en'))
  expect(reference.closest('.billing-page')?.textContent?.replaceAll(project.name, '')).not.toMatch(/[\u3400-\u9fff]/)
})

it.each(['alipay', 'stripe'])('never uses a link or infers a placeholder for a missing live manual %s QR code', async channel => {
  const payment_url = channel === 'stripe' ? 'https://buy.stripe.com/test' : 'https://qr.alipay.com/test'
  mount('#billing=order&id=o1', url => url === '/orders/o1' ? Response.json({ ...order, channel, payment_url, test: false }) : undefined)
  await screen.findByText(/暂时无法获取支付信息/)
  expect(screen.queryByText(/占位|无需转账/)).toBeNull()
  expect(screen.queryByRole('link')).toBeNull()
})

it.each(['alipay', 'stripe'])('shows only the %s QR code on a manual order even when a URL is present', async channel => {
  const record = channel === 'stripe' ? { ...stripeQr, payment_url: 'https://buy.stripe.com/test' }
    : { ...order, qr_image: qr, payment_url: 'https://qr.alipay.com/test' }
  mount('#billing=order&id=o1', url => url === '/orders/o1' ? Response.json({ ...record, test: false }) : undefined)
  const image = await screen.findByAltText(channel === 'stripe' ? 'Stripe 付款二维码' : '支付宝付款二维码')
  expect(image.getAttribute('src')).toBe(record.qr_image)
  expect(screen.queryByRole('link')).toBeNull()
  expect(button('我已付款')).toBeTruthy()
  act(() => setLocale('en'))
  expect(image.getAttribute('alt')).toBe(channel === 'stripe' ? 'Stripe payment QR code' : 'Alipay payment QR code')
})

it('keeps placeholder polling lightweight and withdraws activation on a suspended order', async () => {
  let full = 0
  let light = 0
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    mount('#billing=order&id=o1', url => {
      if (url === '/orders/o1') { full++; return Response.json(placeholderOrder) }
      if (url === summaryUrl) return Response.json({ ...placeholderOrder, can_pay: ++light === 1 })
    })
    await act(async () => {})
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect(button('我已付款')).toBeTruthy()
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect([light, full]).toEqual([2, 1])
    expect(screen.queryByRole('button', { name: /付款/ })).toBeNull()
    expect(screen.queryByText(/不可扫码/)).toBeNull()
  } finally { vi.useRealTimers() }
})

it.each(['stripe', 'alipay'])('refreshes a manual %s order with light reads, keeping only an unchanged checkout', async channel => {
  const original = channel === 'stripe' ? stripeQr : { ...order, qr_image: qr }
  const newQr = 'data:image/png;base64,YWJj'
  const lookup = () => screen.queryByAltText(channel === 'stripe' ? 'Stripe 付款二维码' : '支付宝付款二维码')
  let full = 0
  let light = 0
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const fetch = mount('#billing=order&id=o1', url => {
      if (url === '/orders/o1') return Response.json(++full === 1 ? original : { ...original, qr_image: newQr })
      if (url === summaryUrl) return Response.json({ ...original, payment_url: null, qr_image: null, can_pay: ++light !== 2 })
    })
    await act(async () => {})
    const first = lookup()
    expect(first).toBeTruthy()
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect([light, full]).toEqual([1, 1])
    expect(lookup()).toBe(first)
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect(lookup()).toBeNull()
    expect(button('已经付款，提交核查')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '我已付款' })).toBeNull()
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect([light, full]).toEqual([3, 2])
    expect(lookup()?.getAttribute('src')).toBe(newQr)
    expect(button('我已付款')).toBeTruthy()
    expect(fetch.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false)
  } finally { vi.useRealTimers() }
})

it.each(['alipay', 'stripe'])('backfills a missing manual %s QR code without repeatedly loading a test placeholder', async channel => {
  const original = channel === 'stripe' ? { ...stripeQr, qr_image: null, payment_url: 'https://buy.stripe.com/test' } : order
  let full = 0
  let light = 0
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    mount('#billing=order&id=o1', url => {
      if (url === '/orders/o1') return Response.json(++full < 3 ? original : { ...original, qr_image: qr })
      if (url === summaryUrl) { light++; return Response.json({ ...original, payment_url: null }) }
    })
    await act(async () => {})
    await act(async () => { await vi.advanceTimersByTimeAsync(24000) })
    expect([light, full]).toEqual([4, 2])
    expect(screen.getByText('测试占位图，不可扫码')).toBeTruthy()
    expect(screen.queryByRole('link')).toBeNull()
    await act(async () => { fireEvent.focus(window) })
    expect([light, full]).toEqual([5, 3])
    expect(screen.getByAltText(channel === 'stripe' ? 'Stripe 付款二维码' : '支付宝付款二维码')).toBeTruthy()
  } finally { vi.useRealTimers() }
})

it('suspends manual reads when hidden and blocks the old QR until a visible read confirms the order', async () => {
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  let finish!: (value: Response) => void
  let reads = 0
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    mount('#billing=order&id=o1', url => {
      if (url === '/orders/o1') return Response.json({ ...order, qr_image: qr })
      if (url === summaryUrl) { reads++; return new Promise<Response>(resolve => { finish = resolve }) }
    })
    await act(async () => {})
    expect(screen.getByAltText('支付宝付款二维码')).toBeTruthy()
    visibility.mockReturnValue('hidden')
    fireEvent(document, new Event('visibilitychange'))
    await act(async () => { await vi.advanceTimersByTimeAsync(18000) })
    expect(reads).toBe(0)
    visibility.mockReturnValue('visible')
    fireEvent(document, new Event('visibilitychange'))
    fireEvent.focus(window)
    expect(reads).toBe(1)
    expect(screen.queryByAltText('支付宝付款二维码')).toBeNull()
    expect(screen.queryByRole('button', { name: /取消订单|我已付款/ })).toBeNull()
    await act(async () => { finish(Response.json({ ...order, can_pay: false, payment_status: 'cancelled' })) })
    expect(button('已经付款，提交核查')).toBeTruthy()
    expect(screen.queryByAltText('支付宝付款二维码')).toBeNull()
    await act(async () => { await vi.advanceTimersByTimeAsync(12000) })
    expect(reads).toBe(1)
  } finally { vi.useRealTimers() }
})

it('withdraws a stale Stripe QR code on refocus and keeps it unavailable on a failed or mismatched read', async () => {
  let finish!: (value: Response) => void
  let checks = 0
  const fetch = mount('#billing=order&id=o1', url => {
    if (url === '/orders/o1') return Response.json(stripeQr)
    if (url === summaryUrl) {
      if (++checks === 1) return new Promise<Response>(resolve => { finish = resolve })
      if (checks === 2) throw new TypeError('offline')
      return Response.json({ ...stripeQr, qr_image: null, can_pay: false })
    }
  })
  await screen.findByAltText('Stripe 付款二维码')
  fireEvent.focus(window)
  expect(checks).toBe(1)
  expect(screen.queryByAltText('Stripe 付款二维码')).toBeNull()
  expect(screen.queryByRole('button', { name: /取消订单|我已付款/ })).toBeNull()
  await act(async () => { finish(Response.json({ ...stripeQr, id: 'another-order' })) })
  expect(button('重试')).toBeTruthy()
  expect(screen.queryByAltText('Stripe 付款二维码')).toBeNull()
  await act(async () => { fireEvent.focus(window) })
  expect(screen.getByText('收款状态').nextElementSibling?.textContent).toBe('支付结果待查')
  expect(screen.queryByAltText('Stripe 付款二维码')).toBeNull()
  expect(screen.queryByRole('button', { name: /取消订单|我已付款/ })).toBeNull()
  await act(async () => { fireEvent.focus(window) })
  expect(button('已经付款，提交核查')).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(fetch.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false)
})

it('discards an older summary while a single manual declaration is in flight and preserves a typed reference', async () => {
  let resolveRead!: (value: Response) => void
  let resolveWrite!: (value: Response) => void
  let signal: AbortSignal | null | undefined
  const review = { ...order, payment_status: 'review', can_pay: false }
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const fetch = mount('#billing=order&id=o1', (url, init) => {
      if (url === '/orders/o1') return Response.json({ ...order, qr_image: qr })
      if (url === summaryUrl && !signal) {
        signal = init?.signal
        return new Promise<Response>(resolve => { resolveRead = resolve })
      }
      if (url === summaryUrl) return Response.json({ ...review, transaction_id: 'earlier-reference' })
      if (url === '/orders/o1/declare') return new Promise<Response>(resolve => { resolveWrite = resolve })
    })
    await act(async () => {})
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect(signal?.aborted).toBe(false)
    const declare = button('我已付款')
    fireEvent.click(declare)
    fireEvent.click(declare)
    fireEvent.focus(window)
    expect(signal?.aborted).toBe(true)
    expect(screen.queryByAltText('支付宝付款二维码')).toBeNull()
    await act(async () => { await vi.advanceTimersByTimeAsync(12000) })
    expect(fetch.mock.calls.filter(([url]) => url.endsWith(summaryUrl))).toHaveLength(1)
    expect(fetch.mock.calls.filter(([url]) => url.endsWith('/declare'))).toHaveLength(1)
    await act(async () => { resolveWrite(Response.json(review)) })
    change('渠道交易号', 'draft-T')
    await act(async () => { resolveRead(Response.json(order)) })
    await act(async () => { fireEvent.focus(window) })
    expect(screen.getByText('earlier-reference')).toBeTruthy()
    expect(screen.getByLabelText('渠道交易号')).toHaveProperty('value', 'draft-T')
    expect(screen.queryByRole('button', { name: /已付款|取消订单/ })).toBeNull()
  } finally { vi.useRealTimers() }
})

it('keeps the cancellation response without replaying an older order read', async () => {
  const fetch = mount('#billing=order&id=o1', path => path === '/orders/o1/cancel'
    ? Response.json({ ...order, payment_status: 'cancelled', can_pay: false }) : undefined)
  fireEvent.click(await screen.findByRole('button', { name: '尚未付款，取消订单' }))
  await screen.findByRole('button', { name: '返回原草稿' })
  await act(async () => {})
  expect(fetch.mock.calls.filter(([url]) => url.endsWith('/orders/o1'))).toHaveLength(1)
  expect(screen.queryByRole('button', { name: '我已付款' })).toBeNull()
})

it.each(['declare', 'cancel'])('hides manual payment and cancel controls after a lost %s response until the order is checked', async action => {
  const original = { ...order, qr_image: 'data:image/png;base64,dGVzdA==' }
  let reads = 0
  const fetch = mount('#billing=order&id=o1', url => {
    if (url === '/orders/o1/' + action) throw new TypeError('offline')
    if (url === '/orders/o1') {
      if (++reads === 2) throw new TypeError('offline')
      if (reads === 1) return Response.json(original)
      return Response.json({ ...original, can_pay: false, payment_status: action === 'declare' ? 'review' : 'cancelled' })
    }
  })
  await screen.findByAltText('支付宝付款二维码')
  click(action === 'declare' ? '我已付款' : '尚未付款，取消订单')
  await screen.findByRole('button', { name: '重试' })
  expect(screen.queryByAltText('支付宝付款二维码')).toBeNull()
  expect(screen.queryByRole('button', { name: /已付款|取消订单|返回原草稿|重新选择/ })).toBeNull()
  expect(screen.queryByText('待付款')).toBeNull()
  expect(screen.getByText('操作结果待确认，请重查原订单。请勿重复付款。')).toBeTruthy()
  act(() => setLocale('en'))
  expect(screen.getByText('The result is unconfirmed. Check the original order. Do not pay again.')).toBeTruthy()
  act(() => setLocale('zh-CN'))
  click('重试')
  await screen.findByRole('button', { name: action === 'declare' ? '补充交易号' : '返回原草稿' })
  expect(screen.queryByAltText('支付宝付款二维码')).toBeNull()
  expect(screen.queryByText(/操作结果待确认/)).toBeNull()
  expect(fetch.mock.calls.filter(([, init]) => init?.method === 'POST').map(([url]) => url)).toEqual([billing + '/orders/o1/' + action])
})

it('keeps an uncertain manual declaration separate from payment after an unpaid read and a reload', async () => {
  const stripe = stripeQr
  const fetch = mount('#billing=order&id=o1', url => {
    if (url === '/orders/o1') return Response.json(stripe)
    if (url === '/orders/o1/declare') throw new TypeError('offline')
  })
  await screen.findByAltText('Stripe 付款二维码')
  click('我已付款')
  await waitFor(() => expect(fetch.mock.calls.filter(([url]) => url === billing + '/orders/o1')).toHaveLength(2))
  await screen.findByRole('button', { name: '重新申报已付款' })
  expect(screen.queryByAltText('Stripe 付款二维码')).toBeNull()
  expect(screen.queryByRole('button', { name: /取消订单/ })).toBeNull()
  cleanup()
  const retry = mount('#billing=order&id=o1', url => {
    if (url === '/orders/o1') return Response.json(stripe)
    if (url === '/orders/o1/declare') return Response.json({ ...stripe, payment_status: 'pending', grant_status: 'granted', project_id: 'p1', can_pay: false })
  })
  const resubmit = await screen.findByRole('button', { name: '重新申报已付款' })
  expect(screen.getByText(/未查到付款申报.*请勿重复付款/)).toBeTruthy()
  expect(screen.queryByAltText('Stripe 付款二维码')).toBeNull()
  expect(screen.queryByRole('button', { name: /取消订单/ })).toBeNull()
  fireEvent.click(resubmit)
  await waitFor(() => expect(window.location.hash).toBe('#customer-project=p1&step=upload'))
  expect(retry.mock.calls.filter(([, init]) => init?.method === 'POST').map(([url]) => url)).toEqual([billing + '/orders/o1/declare'])
})

it('rechecks before restoring checkout after a mistaken declaration in case the first request settled late', async () => {
  let reads = 0
  const fetch = mount('#billing=order&id=o1', url => {
    if (url === '/orders/o1') return Response.json(++reads < 3 ? order : { ...order, payment_status: 'review', can_pay: false })
    if (url === '/orders/o1/declare') throw new TypeError('offline')
  })
  fireEvent.click(await screen.findByRole('button', { name: '我已付款' }))
  await screen.findByRole('button', { name: '重新申报已付款' })
  act(() => setLocale('en'))
  expect(button('Resubmit payment declaration')).toBeTruthy()
  click('I have not paid. Restore order options')
  await screen.findByRole('button', { name: 'Save transaction ID' })
  expect(screen.queryByRole('button', { name: /Cancel unpaid order|I’ve paid/ })).toBeNull()
  expect(reads).toBe(3)
  expect(fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
})

it('offers an older draft for direct creation after an exemption without offering payment', async () => {
  const fetch = mount('#billing=draft&id=d1', path => {
    if (path === '/catalog') return Response.json({ ...catalog, exempt: true })
    if (path === '/api/v1/projects') return Response.json(project)
  })
  fireEvent.click(await screen.findByRole('button', { name: '核对项目资料' }))
  expect(screen.getByLabelText('研究目标')).toHaveProperty('value', project.research_topic)
  click('创建项目')
  await waitFor(() => expect(window.location.hash).toBe('#customer-project=p1&step=upload'))
  expect(fetch.mock.calls.some(([url]) => url.endsWith('/orders'))).toBe(false)
})

it.each(['frozen', 'legacy'])('prevents paying from a stale top-up link when the project is %s', async kind => {
  mount('#billing=topup&id=p1', path => path === '/projects/p1'
    ? Response.json({ ...balance, frozen: kind === 'frozen', kind: kind === 'legacy' ? kind : 'paid' }) : undefined)
  await screen.findByText(kind === 'frozen' ? /仅可查看和下载已有资料/ : /免付费项目无需追加额度/)
  expect(screen.queryByRole('button', { name: '继续支付' })).toBeNull()
  expect(button('返回项目')).toBeTruthy()
})

it('restores thesis requirements from the server after signing back in', async () => {
  mount('#billing=draft&id=d1', url => url === '/drafts/d1' ? Response.json({ ...draft, project: { ...draft.project,
    project_type: 'thesis', default_output_language: 'en', thesis_requirements: { education_level: '博士',
      school: '测试学校', title: '论文原始标题', keywords: ['甲', '乙', '丙', '丁'], thesis_type: 'review', length_override: { minimum: 21000, maximum: 23000 } } } }) : undefined)
  fireEvent.click(await screen.findByRole('button', { name: '返回修改' }))
  expect(screen.getByDisplayValue('测试学校')).toBeTruthy()
  expect(screen.getByDisplayValue('论文原始标题')).toBeTruthy()
  expect(screen.getByDisplayValue('英文')).toBeTruthy()
  expect(screen.getByDisplayValue('博士')).toBeTruthy()
})

it('shows the immutable order price and a non-scannable placeholder then opens the provisioned project once', async () => {
  const fetch = mount('#billing=order&id=o1', url => {
    if (url === '/orders/o1') return Response.json({ ...order, amount_minor: 24488 })
    if (url === '/projects/p1') return Response.json({ ...balance, pending: true })
    if (url === '/orders/o1/declare') return Response.json({ ...order, payment_status: 'pending', grant_status: 'granted', project_id: 'p1', can_pay: false })
  })
  expect((await screen.findByTestId('billing-total')).textContent).toBe('¥244.88')
  expect(screen.getByText(/不可扫码/)).toBeTruthy()
  expect(screen.getByText(order.number)).toBeTruthy()
  const action = button('我已付款')
  fireEvent.click(action)
  fireEvent.click(action)
  await waitFor(() => expect(window.location.hash).toBe('#customer-project=p1&step=upload'))
  expect(await screen.findByText(/项目已可用，付款核对中/)).toBeTruthy()
  expect(fetch.mock.calls.filter(([url]) => url.endsWith('/declare'))).toHaveLength(1)
})

it('never treats a redirect as payment or displays a manual declaration for automatic orders', async () => {
  const automatic = { ...order, channel: 'stripe', mode: 'automatic', currency: 'USD', amount_minor: 2900, payment_url: 'javascript:alert(1)' }
  const fetch = mount('?billing_order=o1&success=1&sign=demo%2Bsignature&trade_no=synthetic-42',
    url => url === '/orders/o1' || url === '/orders/o1/query' ? Response.json(automatic) : undefined)
  await screen.findByText(order.number)
  await waitFor(() => expect(fetch.mock.calls.some(([url]) => url.endsWith('/query'))).toBe(true))
  expect(window.location.hash).toBe('#billing=order&id=o1')
  expect(window.location.search).toBe('')
  expect(screen.queryByRole('button', { name: '我已付款' })).toBeNull()
  expect(screen.queryByRole('link')).toBeNull()
  expect(fetch.mock.calls.some(([url]) => url === '/api/v1/projects/p1')).toBe(false)
})

it.each([
  ['?billing_order=other&billing_order=ambiguous&trade_no=synthetic-42', ''],
  ['?source=home&lang=en&tab=a%2Bb', '?source=home&lang=en&tab=a%2Bb'],
])('clears only payment-return queries and preserves a valid order hash for %s', async (search, expected) => {
  const fetch = mount(search + '#billing=order&id=o1')
  await screen.findByText(order.number)
  expect(window.location.search).toBe(expected)
  expect(window.location.hash).toBe('#billing=order&id=o1')
  expect(fetch.mock.calls.filter(([url]) => url.startsWith(billing + '/orders/')).map(([url]) => url)).toEqual([billing + '/orders/o1'])
})

const automatic = { ...order, mode: 'automatic' }
const opened = { ...automatic, payment_status: 'verified', grant_status: 'granted', project_id: 'p1', can_pay: false }
const processing = { ...automatic, payment_status: 'processing', channel: 'stripe', currency: 'USD',
  amount_minor: 2900, can_pay: false, test: false }

it('keeps the original automatic session on hold during a provider outage and rechecks that order only', async () => {
  const unknown = { ...processing, payment_status: 'unpaid', verification_pending: true }
  const stale = { ...unknown, can_pay: true, payment_url: 'https://checkout.stripe.com/test', qr_image: 'data:image/png;base64,dGVzdA==' }
  let checks = 0
  const fetch = mount('#billing=orders', url => {
    if (url.startsWith('/orders?')) return Response.json(page([unknown]))
    if (url === '/orders/o1') return Response.json(unknown)
    if (url === '/orders/o1/query') return Response.json(++checks === 1 ? stale : opened)
  })
  await screen.findByText('支付结果待查')
  expect(screen.queryByText('待付款')).toBeNull()
  click('查看订单 P8ABCD')
  await waitFor(() => expect(checks).toBe(1))
  await waitFor(() => expect(button('查询支付结果')).toHaveProperty('disabled', false))
  expect(screen.getByText('收款状态').nextElementSibling?.textContent).toBe('支付结果待查')
  expect(screen.getByText('暂时无法核实支付结果，请查询原订单。请勿重复付款。')).toBeTruthy()
  expect(screen.queryByText('应付金额')).toBeNull()
  expect(screen.queryByRole('link')).toBeNull()
  expect(screen.queryByAltText(/付款二维码/)).toBeNull()
  expect(screen.queryByRole('button', { name: /取消订单|已付款|返回原草稿|重新选择|继续开通|进入项目/ })).toBeNull()
  act(() => setLocale('en'))
  expect(screen.getByText('Payment status').nextElementSibling?.textContent).toBe('Payment check pending')
  expect(screen.getByText('Payment could not be confirmed. Check the original order. Do not pay again.')).toBeTruthy()
  click('Check payment')
  await waitFor(() => expect(window.location.hash).toBe('#customer-project=p1&step=upload'))
  expect(fetch.mock.calls.filter(([, init]) => init?.method === 'POST').map(([url]) => url)).toEqual(Array(2).fill(billing + '/orders/o1/query'))
})

it('restores the original checkout only after the provider confirms the order is unpaid', async () => {
  const unknown = { ...processing, payment_status: 'unpaid', verification_pending: true }
  let checks = 0
  mount('?billing_order=o1', url => {
    if (url === '/orders/o1') return Response.json(unknown)
    if (url === '/orders/o1/query') return Response.json(++checks === 1 ? unknown
      : { ...unknown, verification_pending: false, can_pay: true, payment_url: 'https://checkout.stripe.com/test' })
  })
  await waitFor(() => expect(button('查询支付结果')).toHaveProperty('disabled', false))
  expect(screen.queryByRole('button', { name: /取消订单/ })).toBeNull()
  expect(screen.queryByRole('link')).toBeNull()
  click('查询支付结果')
  await screen.findByRole('link', { name: /Stripe/ })
  expect(button('尚未付款，取消订单')).toBeTruthy()
  expect(screen.queryByText('支付结果待查')).toBeNull()
})

it.each(['#billing=order&id=o1', '?billing_order=o1'])('actively rechecks provider processing on entry via %s and opens a settled project', async path => {
  const fetch = mount(path, url => {
    if (url === '/orders/o1') return Response.json(processing)
    if (url === '/orders/o1/query') return Response.json({ ...processing, payment_status: 'verified', grant_status: 'granted', project_id: 'p1' })
  })
  await waitFor(() => expect(window.location.hash).toBe('#customer-project=p1&step=upload'))
  const checks = fetch.mock.calls.filter(([url]) => url.endsWith('/orders/o1/query'))
  expect(checks).toHaveLength(1)
  expect(checks[0][1]?.method).toBe('POST')
  expect(fetch.mock.calls.filter(([url]) => url.endsWith('/orders/o1'))).toHaveLength(1)
})

it('keeps a processing order safe during the first provider check and lets the buyer retry a failed read', async () => {
  let fail!: (error: Error) => void
  let checks = 0
  const fetch = mount('#billing=order&id=o1', url => {
    if (url === '/orders/o1') return Response.json(processing)
    if (url === '/orders/o1/query') {
      if (++checks === 1) return new Promise<Response>((_, reject) => { fail = reject })
      return Response.json(processing)
    }
  })
  await waitFor(() => expect(checks).toBe(1))
  expect(screen.getByText(/付款已提交/)).toBeTruthy()
  expect(button('查询支付结果')).toHaveProperty('disabled', true)
  expect(screen.queryByRole('link')).toBeNull()
  expect(screen.queryByRole('button', { name: /取消订单|已付款/ })).toBeNull()
  await act(async () => { fail(new TypeError('offline')) })
  fireEvent.click(await screen.findByRole('button', { name: '重试' }))
  await waitFor(() => expect(checks).toBe(2))
  await waitFor(() => expect(button('查询支付结果')).toHaveProperty('disabled', false))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(fetch.mock.calls.some(([url]) => /\/(cancel|declare|retry)$/.test(url))).toBe(false)
})

it('awaits the automatic status check before offering stale unpaid controls on a payment return', async () => {
  let complete!: (value: Response) => void
  const pending = new Promise<Response>(resolve => { complete = resolve })
  const fetch = mount('?billing_order=o1', url => {
    if (url === '/orders/o1') return Response.json({ ...processing, payment_status: 'unpaid', can_pay: true,
      payment_url: 'https://checkout.stripe.com/test' })
    if (url === '/orders/o1/query') return pending
  })
  await waitFor(() => expect(fetch.mock.calls.some(([url]) => url.endsWith('/query'))).toBe(true))
  expect(screen.queryByRole('link', { name: /Stripe/ })).toBeNull()
  expect(screen.queryByRole('button', { name: /取消订单/ })).toBeNull()
  await act(async () => { complete(Response.json(processing)) })
  expect(screen.getByText(/付款已提交/)).toBeTruthy()
  expect(button('查询支付结果')).toBeTruthy()
})

it('only offers status checks for a submitted payment in both languages, even with stale checkout details', async () => {
  const stale = { ...processing, can_pay: true, payment_url: 'https://checkout.stripe.com/test', qr_image: 'data:image/png;base64,dGVzdA==' }
  const fetch = mount('#billing=orders', url => {
    if (url.startsWith('/orders?')) return Response.json(page([processing]))
    if (url === '/orders/o1' || url === '/orders/o1/query') return Response.json(stale)
  })
  await screen.findByText('支付处理中')
  click('查看订单 P8ABCD')
  await screen.findByText(/付款已提交，正在等待支付平台确认。请勿重复付款/)
  expect(screen.getByText('收款状态').nextElementSibling?.textContent).toBe('支付处理中')
  expect(screen.queryByRole('link')).toBeNull()
  expect(screen.queryByAltText(/付款二维码/)).toBeNull()
  expect(screen.queryByRole('button', { name: /取消订单|我已付款|提交核查|返回原草稿|重新选择|继续开通|进入项目/ })).toBeNull()
  act(() => setLocale('en'))
  expect(screen.getByText('Payment status').nextElementSibling?.textContent).toBe('Payment processing')
  expect(screen.getByText(/Payment submitted.*provider.*Do not pay again/)).toBeTruthy()
  const checks = () => fetch.mock.calls.filter(([url]) => url.endsWith('/query')).length
  await waitFor(() => expect(button('Check payment')).toHaveProperty('disabled', false))
  const before = checks()
  expect(before).toBe(1)
  click('Check payment')
  await waitFor(() => expect(checks()).toBe(before + 1))
  expect(fetch.mock.calls.some(([url]) => /\/(cancel|declare|retry)$/.test(url))).toBe(false)
})

it.each(['processing', 'unpaid'])('polls from %s through provider processing until access is granted', async initial => {
  let reads = 0
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const fetch = mount('?billing_order=o1', url => {
      if (url === '/orders/o1') return Response.json(initial === 'unpaid' ? automatic : processing)
      if (url === summaryUrl) { reads++; return Response.json(opened) }
      if (url === '/orders/o1/query') return Response.json(processing)
    })
    await act(async () => {})
    expect(screen.getByText('收款状态').nextElementSibling?.textContent).toBe('支付处理中')
    expect(screen.queryByRole('button', { name: /取消订单/ })).toBeNull()
    expect(window.location.hash).toBe('#billing=order&id=o1')
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect(reads).toBe(1)
    expect(window.location.hash).toBe('#customer-project=p1&step=upload')
    expect(fetch.mock.calls.filter(([url]) => url === '/api/v1/projects/p1')).toHaveLength(1)
  } finally { vi.useRealTimers() }
})

it.each(['return', 'channel query', 'poll'])('opens a newly granted project once on %s', async source => {
  if (source === 'poll') vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const fetch = mount(source === 'return' ? '?billing_order=o1' : '#billing=order&id=o1', url => {
      if (url === '/orders/o1') return Response.json(source === 'return' ? opened : automatic)
      if (url === summaryUrl) return Response.json(opened)
      if (url === '/orders/o1/query') return Response.json(source === 'channel query' ? opened : automatic)
    })
    await act(async () => {})
    if (source === 'poll') await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect(window.location.hash).toBe('#customer-project=p1&step=upload')
    expect(fetch.mock.calls.filter(([url]) => url === '/api/v1/projects/p1')).toHaveLength(1)
  } finally { vi.useRealTimers() }
})

it('stays in the historical order detail for a payment already granted before the visit', async () => {
  mount('#billing=order&id=o1', url => url === '/orders/o1' ? Response.json(opened) : undefined)
  expect(await screen.findByRole('button', { name: '进入项目' })).toBeTruthy()
  expect(window.location.hash).toBe('#billing=order&id=o1')
  click('进入项目')
  await screen.findByRole('button', { name: '第 1 步：项目资料', current: 'step' })
  expect(window.location.hash).toBe('#customer-project=p1&step=details')
})

it.each(['pending', 'verified', 'unpaid'])('shows the separately frozen project on a %s receipt and opens it only on request', async status => {
  const pending = status === 'pending'
  const record = { ...order, project_id: project.id, project_frozen: true, payment_status: status,
    product: status === 'unpaid' ? 'topup' : 'pro', grant_status: status === 'unpaid' ? 'waiting' : 'granted',
    can_pay: false, qr_image: qr }
  const fetch = mount('#billing=orders', (url, init) => {
    if (url.startsWith('/orders?')) return Response.json(page([record]))
    if (url === '/orders/o1') return Response.json(record)
    if (url === '/projects/p1') return Response.json({ ...balance, frozen: true })
    if (url === '/orders/o1/reference') return Response.json({ ...record, transaction_id: JSON.parse(String(init?.body)).transaction_id })
  })
  await screen.findByText('项目已冻结')
  expect(screen.getByText(pending ? '付款核对中' : status === 'unpaid' ? '待付款' : '已核实到账')).toBeTruthy()
  expect(screen.queryByText('项目已可用，付款核对中')).toBeNull()
  click('查看订单 P8ABCD')
  await screen.findByText(/仅可查看和下载已有资料/)
  expect(screen.getByText('开通状态').nextElementSibling?.textContent).toBe(status === 'unpaid' ? '待开通' : '已冻结')
  expect(screen.queryByText(/项目已可使用/)).toBeNull()
  expect(screen.queryByAltText('支付宝付款二维码')).toBeNull()
  expect(screen.queryByRole('button', { name: '进入项目' })).toBeNull()
  expect(fetch.mock.calls.some(([url]) => url === '/api/v1/projects/p1')).toBe(false)
  if (pending) {
    change('渠道交易号', 'receipt-X')
    click('补充交易号')
    await screen.findByText('receipt-X')
    expect(window.location.hash).toBe('#billing=order&id=o1')
  }
  if (status === 'unpaid') expect(button('已经付款，提交核查')).toBeTruthy()
  act(() => setLocale('en'))
  expect(screen.queryByText(/You can use your project now/)).toBeNull()
  click('Open read-only project')
  await waitFor(() => expect(window.location.hash).toBe('#customer-project=p1&step=details'))
  expect(await screen.findByText(/This project is frozen/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Top up' })).toBeNull()
})

it('does not automatically enter a newly granted but separately frozen project', async () => {
  const fetch = mount('?billing_order=o1', url => url === '/orders/o1' || url === '/orders/o1/query'
    ? Response.json({ ...opened, project_frozen: true }) : undefined)
  await screen.findByRole('button', { name: '只读查看项目' })
  expect(window.location.hash).toBe('#billing=order&id=o1')
  expect(fetch.mock.calls.some(([url]) => url === '/api/v1/projects/p1')).toBe(false)
})

it('keeps a review path for a cancelled manual order without offering to pay twice', async () => {
  mount('#billing=order&id=o1', url => url === '/orders/o1' ? Response.json({ ...order, payment_status: 'cancelled', can_pay: false }) : undefined)
  await screen.findByText(order.number)
  expect(button('已经付款，提交核查')).toBeTruthy()
  expect(screen.queryByText('我已付款')).toBeNull()
})

it('returns from a rejected new purchase to its draft without claiming an unopened project is frozen', async () => {
  mount('#billing=order&id=o1', url => url === '/orders/o1' ? Response.json({
    ...order, payment_status: 'rejected', grant_status: 'waiting', can_pay: false,
  }) : undefined)
  await screen.findByText(order.number)
  expect(screen.getByText('开通状态').nextElementSibling?.textContent).toBe('未开通')
  expect(screen.queryByText(/冻结/)).toBeNull()
  expect(screen.getByText(/若已付款，请先补充交易号/)).toBeTruthy()
  expect(button('补充交易号')).toBeTruthy()
  act(() => setLocale('en'))
  expect(screen.getByText(/If you paid, add the transaction ID/)).toBeTruthy()
  click('Return to draft')
  expect(await screen.findByRole('radio', { name: 'Pro' })).toBeTruthy()
  expect(window.location.hash).toBe('#billing=draft&id=d1')
})

it('keeps a rejected top-up linked to the frozen project even before credits were granted', async () => {
  mount('#billing=order&id=o1', url => url === '/orders/o1' ? Response.json({
    ...order, product: 'topup', project_id: 'p1', draft_id: null, payment_status: 'rejected', grant_status: 'waiting', can_pay: false,
  }) : undefined)
  await screen.findByText(order.number)
  expect(screen.getByText('开通状态').nextElementSibling?.textContent).toBe('已冻结')
  expect(screen.getByText(/仅可查看和下载已有资料/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: /返回原草稿|重新选择支付方式|我已付款/ })).toBeNull()
})

it('retains the paid order and retries provisioning without collecting another payment', async () => {
  const failed = { ...order, payment_status: 'verified', grant_status: 'failed', can_pay: false, verified_at: created }
  const fetch = mount('#billing=order&id=o1', url => {
    if (url === '/orders/o1') return Response.json(failed)
    if (url === '/orders/o1/retry') return Response.json({ ...failed, project_id: 'p1', grant_status: 'granted' })
  })
  fireEvent.click(await screen.findByRole('button', { name: '继续开通' }))
  await waitFor(() => expect(window.location.hash).toBe('#customer-project=p1&step=upload'))
  expect(fetch.mock.calls.some(([url]) => url === billing + '/orders' || url.endsWith('/declare'))).toBe(false)
})

it('lists drafts and orders, retains a review-only order and lets the buyer supply a reference', async () => {
  let reference: string | null = null
  const review = { ...order, payment_status: 'review', can_pay: false }
  mount('', (url, init) => {
    if (url.startsWith('/drafts?')) return Response.json(page([{ id: 'd1', project_name: '待购买', project_type: 'sci', created_at: created }]))
    if (url === '/orders/o1') return Response.json(review)
    if (url === '/orders/o1/reference') {
      reference = JSON.parse(String(init?.body)).transaction_id
      return Response.json({ ...review, transaction_id: reference })
    }
  })
  click('我的订单')
  await screen.findByText('待购买')
  fireEvent.click(await screen.findByRole('button', { name: /查看订单 P8ABCD/ }))
  await screen.findByText(/请勿重复付款/)
  expect(screen.queryByRole('button', { name: '我已付款' })).toBeNull()
  change('渠道交易号', 'testReference')
  click('补充交易号')
  await waitFor(() => expect(reference).toBe('testReference'))
  expect(await screen.findByText('testReference')).toBeTruthy()
})

it('keeps the project balance in the sidebar across steps and restores the controls from compact mode', async () => {
  const fetch = mount('#customer-project=p1&step=details', url => url === '/projects/p1'
    ? Response.json({ ...balance, pending: true }) : undefined)
  const sidebar = within(screen.getByRole('complementary', { name: '主要导航' }))
  const panel = await sidebar.findByRole('region', { name: '项目额度' })
  expect(within(panel).getByText('剩余额度 72%')).toBeTruthy()
  expect(within(panel).getByText('Pro')).toBeTruthy()
  expect(within(screen.getByRole('main')).queryByText('剩余额度 72%')).toBeNull()
  click('第 2 步：上传资料')
  await screen.findByRole('heading', { name: '上传资料', level: 1 })
  expect(sidebar.getByRole('region', { name: '项目额度' })).toBe(panel)
  click('收起侧边栏')
  fireEvent.click(sidebar.getByRole('button', { name: /项目额度.*72%.*展开侧边栏/ }))
  expect(sidebar.getByRole('button', { name: '追加额度' })).toBeTruthy()
  expect(fetch.mock.calls.filter(([url]) => url === billing + '/projects/p1')).toHaveLength(1)
  fireEvent.click(sidebar.getByRole('button', { name: '查看订单' }))
  await screen.findByRole('heading', { name: '我的订单' })
  expect(sidebar.queryByRole('region', { name: '项目额度' })).toBeNull()
})

it('shows the free status only in the project sidebar and removes it when returning to the list', async () => {
  mount('#customer-project=p1&step=details', url => url === '/projects/p1'
    ? Response.json({ ...balance, kind: 'exempt', plan: null, remaining_percent: null }) : undefined)
  const sidebar = within(screen.getByRole('complementary', { name: '主要导航' }))
  await sidebar.findByText('免付费')
  expect(within(screen.getByRole('main')).queryByText('免付费')).toBeNull()
  expect(sidebar.queryByRole('button', { name: '追加额度' })).toBeNull()
  click('我的项目')
  expect(sidebar.queryByText('免付费')).toBeNull()
})

it('only blocks manual orders at the limit, allows automatic payment and preserves the top-up target', async () => {
  const fetch = mount('#customer-project=p1&step=details', url => {
    if (url === '/projects/p1') return Response.json({ ...balance, remaining_percent: 0 })
    if (url === '/catalog') return Response.json({ ...catalog, pending_count: 2, channels: [channels[0], { ...channels[1], mode: 'automatic' }] })
  })
  await screen.findByText(/剩余额度 0%/)
  click('追加额度')
  expect(await screen.findByText(/人工支付暂不可用/)).toBeTruthy()
  expect(screen.getByRole('radio', { name: '支付宝' })).toHaveProperty('disabled', true)
  expect(screen.getByRole('radio', { name: 'Stripe' })).toHaveProperty('checked', true)
  expect(screen.getByTestId('billing-total').textContent).toBe('$10')
  click('继续支付')
  const post = fetch.mock.calls.find(([url]) => url === billing + '/orders')![1]!
  expect(JSON.parse(String(post.body))).toEqual({ project_id: 'p1', channel: 'stripe', product: 'topup' })
})

it.each(['draft', 'topup', 'orders', 'order'])('localizes the entire customer %s page without changing the project name', async kind => {
  setLocale('en')
  const route = kind === 'orders' ? 'orders' : kind + '&id=' + (kind === 'draft' ? 'd1' : kind === 'order' ? 'o1' : 'p1')
  mount('#billing=' + route)
  const label = kind === 'orders' ? 'My orders' : 'Order summary'
  const heading = await screen.findByRole('heading', { name: label })
  await screen.findAllByText(project.name)
  expect(heading.closest('.billing-page')?.textContent?.replaceAll(project.name, '')).not.toMatch(/[\u3400-\u9fff]/)
})

it('offers no payment action when both manual channels are at capacity', async () => {
  const fetch = mount('#billing=draft&id=d1', path => path === '/catalog' ? Response.json({ ...catalog, pending_count: 2 }) : undefined)
  await screen.findByText(/人工支付暂不可用/)
  for (const name of ['支付宝', 'Stripe']) expect(screen.getByRole('radio', { name })).toHaveProperty('disabled', true)
  expect(button('继续支付')).toHaveProperty('disabled', true)
  expect(fetch.mock.calls.some(([url]) => url === billing + '/orders')).toBe(false)
})

it('shows read-only access on a frozen project without inviting another payment', async () => {
  mount('#customer-project=p1&step=details', path => path === '/projects/p1'
    ? Response.json({ ...balance, pending: true, frozen: true }) : undefined)
  expect(await screen.findByText(/仅可查看和下载已有资料/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: '追加额度' })).toBeNull()
  expect(screen.queryByText(/项目已可用，付款核对中/)).toBeNull()
})

it('shows only percentages for paid project cards and free status for legacy projects', async () => {
  mount('', url => {
    if (url.startsWith('/api/v1/projects?')) return Response.json(page([project, { ...project, id: 'p2', name: '免付费样例' }]))
    if (url.startsWith('/projects?')) return Response.json({ items: [{ ...balance, remaining_percent: 0.01, grant_micro_usd: 15000000 },
      { ...balance, project_id: 'p2', kind: 'legacy', remaining_percent: null }] })
  })
  const card = (name: string) => within(screen.getByRole('heading', { name }).closest('article')!)
  await screen.findByText(/剩余额度 0\.01%/)
  expect(card(project.name).queryByText(/15000000|Token|USD/)).toBeNull()
  expect(card('免付费样例').getByText('免付费')).toBeTruthy()
})
