import type { RegisterLeaveGuard } from '../projects/useDraftLeaveGuard'
import type { Balance, Channel, ChannelCode, Currency, Order, Product } from './contracts'

export type AdminProps = { active: boolean; onForbidden: () => void; registerLeaveGuard: RegisterLeaveGuard }
export type AdminOrder = Order & {
  username: string | null; user_id: string; archived: boolean; grant_micro_usd: number; granted_at: string | null
  reason: string | null; environment: 'test' | 'live' | 'placeholder'
}
export type Audit = {
  actor_email?: string | null; user_email?: string | null; project_name?: string | null
  actor_id: string | null; action: string; reason: string | null; created_at: string
  order_id?: string | null; project_id?: string | null; user_id?: string | null
  transaction_id?: string | null
  placeholder?: boolean
}
export type Settings = {
  revision: number
  products: Array<Product & { grant_micro_usd: number; qr_image: string | null; stripe_qr_image: string | null }>
  channels: Array<Omit<Channel, 'available'> & { live_configured: boolean; test_configured: boolean }>
}
export type Price = {
  model: string; version: string
  input_micro_usd_per_million: number; cached_input_micro_usd_per_million: number; output_micro_usd_per_million: number
  cache_write_micro_usd_per_million: number | null; tool_micro_usd: number | null
}
export const priceLabels = {
  input_micro_usd_per_million: '输入单价', cached_input_micro_usd_per_million: '缓存输入单价',
  output_micro_usd_per_million: '输出单价', cache_write_micro_usd_per_million: '缓存写入单价',
  tool_micro_usd: '工具单价',
} as const
export type Buyer = { user_id: string; username: string; exempt: boolean }
export type AdminProject = Omit<Balance, 'remaining_percent' | 'pending'> & {
  user_id: string; username: string; project_name: string; granted_micro_usd: number; balance_micro_usd: number
}
export type LedgerEntry = { actor_email?: string | null; order_id: string | null; actor_id: string | null; reason: string | null; delta_micro_usd: number; created_at: string }
export type Totals = {
  cost_micro_usd: number; charged_micro_usd: number; platform_micro_usd: number
  pending_count: number; estimated_count: number; actual_count: number; call_count: number
}
export type Sales = {
  currency: Currency; channel: ChannelCode; verified_minor: number; pending_minor: number; review_minor: number
  basic_count: number; pro_count: number; topup_count: number; topup_minor: number
}
export type Stats = { sales: Sales[]; usage: Totals; gross_micro_usd: number | null }
export type Usage = {
  project_name: string | null; actor_email: string | null; user_email: string | null
  call_id: string; user_id: string; project_id: string; task_id: string; task_type: string; actor_id: string
  model: string; status: string; task_status: string; created_at: string; provider_provenance: string
  provider_object_id: string | null; tool_object_id: string | null; expected_revision: number
  input_tokens: number | null; cached_input_tokens: number | null; output_tokens: number | null
  price_snapshot: Price | null; tool_micro_usd: number | null; estimated_cost_micro_usd: number | null
  actual_token_micro_usd: number | null; actual_tool_micro_usd: number | null; cost_micro_usd: number | null
  charged_micro_usd: number; platform_micro_usd: number
  cost_status: 'actual' | 'estimated' | 'pending'
  reason: 'billed' | 'overrun' | 'failed' | 'correction' | 'free' | 'running' | 'pending' | 'invalid'
}

// Convert a decimal form value to integer minor units without multiplying floating point numbers.
export function minorUnits(value: string, precision: 2 | 6, signed = false): number | null {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim())
  if (!match || !signed && match[1] || match[3]?.length > precision) return null
  const units = Number(match[1] + match[2] + (match[3] ?? '').padEnd(precision, '0'))
  return Number.isSafeInteger(units) ? units : null
}

export function adminPath(path: string, values: Record<string, string | undefined>, page?: number) {
  const params = new URLSearchParams()
  for (const [name, value] of Object.entries(values)) if (value?.trim()) params.set(name, value.trim())
  if (page !== undefined) { params.set('page', String(page)); params.set('page_size', '10') }
  return '/api/v1/admin/billing/' + path + '?' + params
}
