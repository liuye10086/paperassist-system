import {STANDARD_REQUEST_TIMEOUT_MS} from '../../shared/api/requestTimeouts'
import { apiFetch } from '../../shared/api/client'
import { apiError, safeError } from '../../shared/i18n'

export class TaskRequestError extends Error {
  status: number
  code?: string
  constructor(message: string, status: number, code?: string) { super(message); this.status = status; this.code = code }
}

export const reconnectMessage = '暂时连不上服务，正在自动重连。'
const interval = 5000
const idleInterval = 15_000

// Only GET readers use this loop. Submissions retain their original request key.
export function pollTaskRead<T>(
  read: (controller: AbortController) => Promise<T>,
  receive: (data: T) => boolean | 'idle',
  failed: (cause: unknown, reconnecting: boolean, unavailable: boolean) => void,
  settled?: () => void,
) {
  let stopped = false
  let controller: AbortController
  let timer = 0
  let delay = interval
  async function load() {
    controller = new AbortController()
    try {
      const value = await read(controller)
      if (stopped) return
      delay = interval
      const next = receive(value)
      if (next) timer = window.setTimeout(load, next === 'idle' ? idleInterval : interval)
    } catch (cause) {
      if (stopped) return
      const status = cause instanceof Error && 'status' in cause && typeof cause.status === 'number' ? cause.status : 0
      const temporary = controller.signal.aborted || cause instanceof TypeError || status === 408 || status === 429 || status >= 500
      failed(cause, temporary, [401, 403, 404].includes(status))
      if (temporary) {
        timer = window.setTimeout(load, delay)
        delay = Math.min(delay * 2, 30000)
      }
    } finally {
      if (!stopped) settled?.()
    }
  }
  void load()
  return () => { stopped = true; controller.abort(); window.clearTimeout(timer) }
}

export function taskErrorMessage(issue: unknown, fallback: string, customerView: boolean, conflictMessage?: string) {
  const code = issue instanceof TaskRequestError ? issue.code : issue
  if (customerView && (code === 'source_conflict' || code === 'task_source_conflict')) {
    return '本次任务使用的资料或版本与记录不一致。请重新读取任务，核对所选资料和版本。如果仍有问题，请联系客服。'
  }
  if (issue instanceof TaskRequestError && issue.status === 409 && conflictMessage) return conflictMessage
  return typeof issue === 'string' ? apiError({ code: issue }, fallback) : safeError(issue, fallback)
}

function responseCode(value: unknown) {
  if (!value || typeof value !== 'object') return
  const detail = 'detail' in value ? value.detail : value
  if (detail && typeof detail === 'object' && 'code' in detail && typeof detail.code === 'string') return detail.code
}
export async function taskRequest<T>(url: string, controller: AbortController, valid: (value: unknown) => value is T,
  fallback: string, init?: RequestInit, timeoutMs = STANDARD_REQUEST_TIMEOUT_MS): Promise<T> {
  // The caller's signal means cancellation (navigation, replacement or logout).
  // A deadline belongs to one fetch, so the page can still report it and retry.
  const deadline = new AbortController()
  const signal = AbortSignal.any([controller.signal, deadline.signal])
  let timer = 0
  try {
    return await Promise.race([
      apiFetch(url, { ...init, signal }).then(async response => {
        const value: unknown = await response.json().catch(() => null)
        if (!response.ok) throw new TaskRequestError(apiError(value, fallback), response.status, responseCode(value))
        if (!valid(value)) throw new Error(fallback)
        return value
      }),
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => { reject(new TaskRequestError(fallback, 408)); deadline.abort() }, timeoutMs)
      }),
    ])
  } finally { window.clearTimeout(timer) }
}
