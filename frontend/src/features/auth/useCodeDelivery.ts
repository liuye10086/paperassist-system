import { useEffect, useState } from 'react'
import { useI18n } from '../../shared/i18n/auth'
import { authFailure, authRequest, retrySeconds } from './authRequests'

type Challenge = {
  captcha_id: string
  image: string
  audio?: string
}
type Destination = { email: string; purpose: string }
type Ticket = { request_id: string; retry_after: number }

export function useCountdown() {
  const [until, setUntil] = useState(0)
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    if (!until) return
    const timer = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((until - Date.now()) / 1000))
      setSeconds(left)
      if (!left) setUntil(0)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [until])
  function start(delay: number) {
    setSeconds(delay)
    setUntil(delay ? Date.now() + delay * 1000 : 0)
  }
  return { seconds, start }
}

export function useCodeDelivery(setError: (text: string) => void) {
  const { locale } = useI18n()
  const [challenge, setChallenge] = useState<Challenge | null>(null)
  const [answer, setAnswer] = useState('')
  const cooldown = useCountdown()

  function clearChallenge() {
    setChallenge(null)
    setAnswer('')
  }
  function reset() {
    clearChallenge()
    cooldown.start(0)
  }

  async function refresh(signal: AbortSignal, destination: Destination) {
    clearChallenge()
    const { response, data } = await authRequest('captcha', signal, destination)
    if (!response.ok || typeof data?.captcha_id !== 'string' || !data.captcha_id
      || typeof data?.image !== 'string' || !data.image.startsWith('data:image/png;base64,')) {
      const failure = authFailure(response, data, '图形验证码加载失败，请重新获取。')
      setError(failure.text)
      cooldown.start(failure.retry)
      return
    }
    setChallenge(data)
  }

  async function send(signal: AbortSignal, destination: Destination, payload: object): Promise<Ticket | undefined> {
    const { purpose } = destination
    const path = purpose === 'change_new' ? 'email/change/request'
      : purpose === 'login' || purpose === 'reset' ? 'email-code/request' : 'email-code/private'
    const proof = challenge ? { captcha_id: challenge.captcha_id, captcha_answer: answer } : {}
    clearChallenge()
    const { response, data } = await authRequest(path, signal, { ...payload, language: locale, ...proof })
    if (response.status === 403 && data?.detail?.code === 'captcha_required') {
      if (challenge) setError('图形验证码有误或已过期，请输入新图片中的数字。')
      await refresh(signal, destination)
      return
    }
    if (response.status !== 202 || typeof data?.request_id !== 'string' || !data.request_id) {
      const failure = authFailure(response, data, '暂时无法获取验证码，请稍后重试。')
      setError(failure.text)
      cooldown.start(failure.retry)
      return
    }
    cooldown.start(retrySeconds(data.retry_after))
    return data
  }

  return { challenge, answer, setAnswer, cooldown, reset, refresh, send }
}
