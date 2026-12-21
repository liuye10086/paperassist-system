import type { Locale } from '../../shared/i18n'
import type { Project } from '../projects/projectTypes'
import type { SciSettings } from '../customer/sciProjectSettings'
import type { prepareThesisBasics } from '../customer/thesisProjectRequirements'

export type Page<T> = { items: T[]; page: number; page_size: number; total: number }
export type ProjectType = Project['project_type']
export type DraftSummary = { id: string; created_at: string; project_name: string; project_type: ProjectType }
export type BillingDraft = {
  id: string
  created_at: string
  order_id?: string | null
  project: {
    name: string
    research_topic: string
    project_type: ProjectType
    default_output_language: Locale
    sci_settings?: SciSettings
    thesis_requirements?: Extract<ReturnType<typeof prepareThesisBasics>, { language: Locale }>['basics']
  }
}
export type Balance = {
  project_id: string
  kind: 'legacy' | 'exempt' | 'paid'
  plan: 'basic' | 'pro' | null
  remaining_percent: number | null
  frozen: boolean
  pending: boolean
}
export type ProductCode = 'basic' | 'pro' | 'topup'
export type ChannelCode = 'alipay' | 'stripe'
export type Mode = 'manual' | 'automatic'
export type Currency = 'CNY' | 'USD'
export type Product = { code: ProductCode; usd_cents: number; cny_fen: number }
export type Channel = {
  code: ChannelCode; enabled: boolean; mode: Mode; test: boolean; available: ProductCode[]
  placeholder_products?: ProductCode[]
}
export type Catalog = { pending_count: number; limit: number; exempt: boolean; products: Product[]; channels: Channel[] }
export type Order = {
  id: string
  number: string
  project_name: string
  project_type: ProjectType
  project_id: string | null
  project_frozen: boolean
  draft_id: string | null
  product: ProductCode
  channel: ChannelCode
  mode: Mode
  currency: Currency
  amount_minor: number
  payment_status: keyof typeof paymentNames
  grant_status: 'waiting' | 'granted' | 'failed' | 'frozen'
  created_at: string
  verified_at: string | null
  transaction_id: string | null
  payment_url: string | null
  qr_image: string | null
  test: boolean
  placeholder?: boolean
  can_pay: boolean
  verification_pending?: boolean
}

export const productNames = { basic: 'Basic', pro: 'Pro', topup: '追加额度' }
export const channelNames = { alipay: '支付宝', stripe: 'Stripe' }
export const modeNames = { manual: '人工核销', automatic: '自动支付' }
export const paymentNames = {
  unpaid: '待付款', processing: '支付处理中', pending: '待核销', verified: '已核实到账', cancelled: '已取消',
  expired: '已过期', rejected: '已确认未付款', review: '人工核查中',
}
export const grantNames = { waiting: '待开通', granted: '已开通', failed: '开通失败', frozen: '已冻结' }

export function money(amount: number, currency: Currency) {
  if (!Number.isSafeInteger(amount) || !['CNY', 'USD'].includes(currency)) return '—'
  const digits = amount % 100 === 0 ? 0 : 2
  return (currency === 'CNY' ? '¥' : '$') + (amount / 100).toFixed(digits)
}

export function orderFrozen(order: Order) {
  if (order.project_frozen && order.project_id) return true
  return order.payment_status === 'rejected' ? !!order.project_id : order.grant_status === 'frozen'
}

export function grantName(order: Order) {
  if (orderFrozen(order) && (order.payment_status === 'rejected' || order.grant_status === 'granted')) return grantNames.frozen
  if (order.payment_status === 'rejected') return '未开通'
  return grantNames[order.grant_status] ?? '未知'
}

export function verificationPending(order: Order) {
  return order.mode === 'automatic' && order.payment_status === 'unpaid' && order.verification_pending === true
}

export function paymentName(order: Order) {
  if (order.placeholder) {
    if (order.payment_status === 'unpaid') return '待确认'
    if (order.payment_status === 'verified') return '已核销'
    if (order.payment_status === 'rejected') return '核销未通过'
  }
  return verificationPending(order) ? '支付结果待查' : paymentNames[order.payment_status] ?? '未知'
}

export function customerPaymentName(order: Order) {
  if (order.payment_status === 'pending') return order.placeholder ? '待确认' : '付款核对中'
  return paymentName(order)
}

export function orderStatus(order: Order) {
  if (order.payment_status === 'processing') return paymentNames.processing
  if (order.project_frozen) return customerPaymentName(order)
  if (orderFrozen(order)) return grantNames.frozen
  if (order.payment_status === 'rejected') return paymentName(order)
  if (order.grant_status === 'failed') return order.placeholder ? '开通失败' : '开通失败，无需再次付款'
  if (order.payment_status === 'pending' && order.grant_status === 'granted') return order.placeholder ? '项目已可用，无需付款' : '项目已可用，付款核对中'
  if (order.payment_status === 'verified' && order.grant_status === 'waiting') return order.placeholder ? '已核销，正在开通' : '已到账，正在开通'
  return customerPaymentName(order)
}
