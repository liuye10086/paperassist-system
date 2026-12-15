import { useEffect, useRef, useState } from 'react'
import { safeError } from '../../shared/i18n'
import { useOperationsRead } from '../operations/operationsApi'
import { IntakeError, intakeRequest, jsonRequest } from '../research-intake/api'
import { useResearchRead } from '../research-results/api'
import { adminPath } from './adminContracts'
import type { Page } from './contracts'

export const billingBase = '/api/v1/billing'
export const adminBase = '/api/v1/admin/billing'

export function useBillingSearch<T>(path: 'orders' | 'users' | 'projects', filters: Record<string, string>,
  page: number, onForbidden: () => void, active: boolean) {
  const { q, ...publicFilters } = filters
  const term = q?.trim()
  const url = adminPath(term ? path + '/search' : path, publicFilters, page)
  return useOperationsRead<Page<T>>(url, onForbidden, active, term ? JSON.stringify({ q: term }) : undefined)
}

export function useBillingRead<T>(path: string, active = true, poll?: (value: T) => boolean, refreshKey = 0) {
  const read = useResearchRead<T>(billingBase + path, active, poll, refreshKey, {
    notFoundMessage: '找不到该记录或没有访问权限。',
    maxDelayMs: 30_000,
  })
  const error = read.error === '研究成果读取失败，请刷新。' || read.error === '研究资料请求失败，请重试。'
    ? '无法读取付费信息，请重试。' : read.error
  return { ...read, error }
}

type Options = {
  method?: 'POST' | 'PUT'
  key?: string | ((signal: AbortSignal) => Promise<string>)
  onError?: (cause: unknown) => void
}
export function useBillingAction(onForbidden?: () => void) {
  const pending = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => () => pending.current?.abort(), [])

  async function run<T>(url: string, body: unknown, success: (value: T) => void, options: Options = {}) {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError('')
    try {
      const key = typeof options.key === 'function' ? await options.key(controller.signal) : options.key
      if (controller.signal.aborted) return
      const value = await intakeRequest<T>(url, { ...jsonRequest(body, key),
        method: options.method ?? 'POST', signal: controller.signal })
      if (!controller.signal.aborted) success(value)
    } catch (cause) {
      if (controller.signal.aborted) return
      if (cause instanceof IntakeError && cause.status === 403 && onForbidden) { onForbidden(); return }
      const message = safeError(cause, '')
      setError(!message || message === '研究资料请求失败，请重试。' ? '操作结果待确认，请刷新核对后再试。' : message)
      options.onError?.(cause)
    } finally {
      pending.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return { run, busy, error, setError }
}
