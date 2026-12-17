import { useCallback, useEffect, useRef, useState } from 'react'
import { apiFetch, onApiSessionChanged } from '../../shared/api/client'
import { apiError, message } from '../../shared/i18n/auth'

export const passwordRule = '新密码须为12–128个字符。'

export function validatePassword(password: string, confirmation: string) {
  const length = Array.from(password).length
  if (length < 12 || length > 128) return passwordRule
  if (password !== confirmation) return '两次输入的新密码不一致。'
  return ''
}

const errors: Record<string, string> = {
  otp_invalid: '验证码无效或已过期，请核对后重试。',
  mail_unavailable: '暂时无法发送邮件，请稍后重试。',
  email_binding_required: '请先使用密码登录，再到个人设置中验证邮箱。',
  invalid_current_password: '请核对并重新输入原密码。',
  email_unavailable: '无法使用此邮箱，请检查后重试。',
  registration_unavailable: '暂时无法注册，请稍后重试。',
  invalid_request: '请检查输入内容后重试。',
}

export function retrySeconds(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 999999 ? value : 0
}

export function authFailure(response: Response, data: { detail?: { code?: string; params?: { retry_after?: number } } } | null, fallback: string) {
  const header = response.headers.get('Retry-After') ?? ''
  const retry = /^\d{1,6}$/.test(header) ? Number(header) : retrySeconds(data?.detail?.params?.retry_after)
  const code = data?.detail?.code ?? ''
  if (response.status === 429) {
    return { retry, code, text: retry ? message('操作过于频繁，请 {seconds} 秒后重试。', { seconds: retry }) : '操作过于频繁，请稍后重试。' }
  }
  return { retry: 0, code, text: Object.hasOwn(errors, code) ? errors[code] : apiError(data, fallback) }
}

export async function authRequest(path: string, signal: AbortSignal, body?: object, method = body ? 'POST' : 'GET') {
  const response = await apiFetch('/api/v1/auth/' + path, {
    method, signal, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: JSON.stringify(body),
  })
  const data = response.status === 204 ? null : await response.json().catch(() => null)
  signal.throwIfAborted()
  return { response, data }
}

// Allow one operation at a time, including reading the body. Navigation and
// changing the recipient cancel both the timeout and any late state updates.
export function useAccountRequest() {
  const current = useRef<{ controller: AbortController; timer: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cancel = useCallback(() => {
    if (current.current) {
      window.clearTimeout(current.current.timer)
      current.current.controller.abort()
      current.current = null
      setBusy(false)
    }
    setError('')
  }, [])
  useEffect(() => {
    const unsubscribe = onApiSessionChanged(cancel)
    return () => { unsubscribe(); cancel() }
  }, [cancel])

  const run = useCallback(async (work: (signal: AbortSignal) => Promise<void>, onFailure?: () => void) => {
    if (current.current) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      cancel()
      onFailure?.()
      setError('请求超时，结果尚未确认。请检查连接后重试。')
    }, 15_000)
    current.current = { controller, timer }
    setBusy(true)
    setError('')
    try {
      await work(controller.signal)
    } catch {
      if (!controller.signal.aborted) {
        onFailure?.()
        setError('请求结果尚未确认，请检查连接后重试。')
      }
    } finally {
      if (current.current?.controller === controller) {
        window.clearTimeout(timer)
        current.current = null
        setBusy(false)
      }
    }
  }, [cancel])
  return { busy, run, cancel, error, setError }
}
