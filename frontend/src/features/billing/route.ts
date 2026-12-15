import { validCustomerRouteId } from '../customer/customerReviewNavigation'

export type BillingRoute = { kind: 'orders' } | { kind: 'order'; id: string; followGrant?: boolean }
  | { kind: 'draft' | 'topup'; id: string }

export function billingRoute(params: URLSearchParams): BillingRoute | null {
  const kind = params.get('billing')
  if (kind === 'orders' && params.size === 1) return { kind }
  const id = params.get('id')
  if (params.size === 2 && validCustomerRouteId(id) && (kind === 'order' || kind === 'draft' || kind === 'topup')) {
    return { kind, id }
  }
  return null
}

export function billingAddress(route: BillingRoute) {
  const params = new URLSearchParams({ billing: route.kind })
  if (route.kind !== 'orders') params.set('id', route.id)
  return '#' + params.toString()
}

// A hosted payment return identifies an order only. Its status always comes from the API.
export function paymentReturn() {
  const ids = new URLSearchParams(window.location.search).getAll('billing_order')
  return ids.length === 1 && validCustomerRouteId(ids[0]) ? ids[0] : null
}
