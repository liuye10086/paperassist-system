import ActionToast from '../../shared/components/ActionToast'
import { useLayoutEffect, useRef, useState } from 'react'
import { useI18n } from '../../shared/i18n/auth'
import { authFailure, authRequest, useAccountRequest, validatePassword } from './authRequests'
import { ChallengeField } from './ChallengeField'
import { useCodeDelivery, useCountdown } from './useCodeDelivery'

export type LoginCredentials = { email: string; password: string } | { email: string; request_id: string; code: string }
export type AccountPurpose = 'bind' | 'set_password' | 'change_password' | 'change_old'
type Props = {
  purpose: 'login' | 'reset' | 'assisted' | AccountPurpose
  email: string
  onEmail?: (email: string) => void
  onUpdated: (action: 'password' | 'email') => void
  onVerified?: () => void
  loginBusy?: boolean
  loginError?: string
  onLogin?: (credentials: LoginCredentials) => Promise<number | undefined>
  onClear?: () => void
}

const submitLabels = {
  login: '登录／注册', reset: '重置密码', assisted: '确认换绑', bind: '确认验证',
  set_password: '确认设置密码', change_password: '确认修改密码', change_old: '验证并发送至新邮箱', change_new: '确认换绑',
}

export default function VerificationForm({
  purpose, email, onEmail, onUpdated, onVerified, loginBusy, loginError, onLogin, onClear,
}: Props) {
  const { t } = useI18n()
  const { busy, run, cancel, error, setError } = useAccountRequest()
  const delivery = useCodeDelivery(setError)
  const nextDelivery = useCodeDelivery(setError)
  const submitDelay = useCountdown()
  const [ticket, setTicket] = useState('')
  const [code, setCode] = useState('')
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [newEmail, setNewEmail] = useState('')
  const [sentToNew, setSentToNew] = useState(false)
  const emailInput = useRef<HTMLInputElement>(null)
  const currentInput = useRef<HTMLInputElement>(null)
  const codeInput = useRef<HTMLInputElement>(null)
  const requestingFocus = useRef(false)

  const anonymous = purpose === 'login' || purpose === 'reset'
  const assisted = purpose === 'assisted'
  const changingEmail = purpose === 'change_old'
  const changingPassword = purpose === 'reset' || purpose === 'set_password' || purpose === 'change_password'
  const step = sentToNew ? 'change_new' : purpose
  const disabled = !!loginBusy || busy
  const destination = { email: email.trim().toLowerCase(), purpose }
  const next = { email: newEmail.trim().toLowerCase(), purpose: 'change_new' }
  const cooldown = delivery.cooldown.seconds
  const retry = nextDelivery.cooldown.seconds || submitDelay.seconds
  const canVerify = !!ticket.trim() && /^\d{6}$/.test(code) && !disabled && !retry

  useLayoutEffect(() => {
    (emailInput.current ?? currentInput.current ?? codeInput.current)?.focus()
  }, [])
  useLayoutEffect(() => {
    if (requestingFocus.current && !busy) {
      requestingFocus.current = false
      codeInput.current?.focus()
    }
  }, [busy, ticket])

  function clearPasswords() {
    setCurrent('')
    setPassword('')
    setConfirmation('')
  }
  function restart() {
    cancel()
    clearPasswords()
    setTicket('')
    setCode('')
    setSentToNew(false)
    delivery.reset()
    nextDelivery.reset()
    submitDelay.start(0)
    onClear?.()
  }
  function checkAddress() {
    if (emailInput.current && !emailInput.current.reportValidity()) return false
    if (changingEmail && next.email === destination.email) {
      setError('新邮箱须与原邮箱不同。')
      return false
    }
    return true
  }
  function acceptTicket(id: string) {
    setTicket(id)
    setCode('')
    setCurrent('')
    requestingFocus.current = true
  }

  function send() {
    if (disabled || assisted || sentToNew || cooldown || !checkAddress()) return
    if (delivery.challenge && delivery.answer.length !== 5) { setError('请输入五位图形验证码。'); return }
    onClear?.()
    void run(async signal => {
      const extra = changingEmail ? { new_email: next.email } : purpose === 'bind' && current ? { current_password: current } : {}
      const accepted = await delivery.send(signal, destination, { ...destination, ...extra })
      if (signal.aborted) return
      if (accepted) {
        nextDelivery.reset()
        submitDelay.start(0)
        acceptTicket(accepted.request_id)
      }
    }, clearPasswords)
  }

  function submit() {
    if (!canVerify || !checkAddress()) return
    const proof = { request_id: ticket.trim(), code }
    if (purpose === 'login') {
      setError('')
      void onLogin?.({ email: destination.email, ...proof }).then(seconds => {
        if (seconds) submitDelay.start(seconds)
      })
      return
    }
    if (changingPassword) {
      const invalid = validatePassword(password, confirmation)
      if (invalid) { setError(invalid); return }
    }
    if (step === 'change_old') {
      if (nextDelivery.challenge && nextDelivery.answer.length !== 5) { setError('请输入五位图形验证码。'); return }
      void run(async signal => {
        const accepted = await nextDelivery.send(signal, next, { ...proof, new_email: next.email })
        if (!accepted || signal.aborted) return
        nextDelivery.reset()
        delivery.reset()
        setSentToNew(true)
        acceptTicket(accepted.request_id)
      })
      return
    }
    void run(async signal => {
      const path = assisted ? 'email/assisted' : sentToNew ? 'email/change/confirm' : purpose === 'bind' ? 'email/verify'
        : purpose === 'reset' ? 'password/reset-by-email' : 'password/by-email'
      const payload = {
        ...proof, ...(assisted || sentToNew ? { new_email: next.email } : {}),
        ...(assisted && current ? { current_password: current } : {}),
        ...(changingPassword ? { new_password: password } : {}),
        ...(purpose === 'reset' ? { email: destination.email } : {}),
      }
      const { response, data } = await authRequest(path, signal, payload)
      clearPasswords()
      if (response.status !== 204) {
        const failure = authFailure(response, data, '验证失败，请检查输入后重试。')
        submitDelay.start(failure.retry)
        setError(failure.text)
        setCode('')
        return
      }
      if (purpose === 'bind') onVerified?.()
      else onUpdated(changingPassword ? 'password' : 'email')
    }, clearPasswords)
  }

  const codeLabel = sentToNew ? '新邮箱验证码' : changingEmail ? '原邮箱验证码' : '验证码'
  const sendLabel = cooldown ? t('{seconds} 秒后重发', { seconds: cooldown }) : t(ticket ? '重新获取' : '获取验证码')
  return <form aria-busy={disabled} onSubmit={event => { event.preventDefault(); submit() }}>
    {anonymous && <label>{t('邮箱')}<input ref={emailInput} name="email" type="email" required maxLength={254}
      autoComplete="username" value={email} disabled={loginBusy} onChange={event => { restart(); onEmail?.(event.target.value) }} /></label>}
    {!anonymous && !assisted && <p className="auth-destination">{t(changingEmail ? '原邮箱' : '邮箱')} <strong>{email}</strong></p>}
    {assisted && <p className="auth-help">{t('请填写管理员提供的申请编号和新邮箱收到的验证码。尚未验证邮箱的管理员和分析员还需填写原密码。')}</p>}
    {(assisted || changingEmail) && <label>{t('新邮箱')}<input ref={emailInput} type="email" required maxLength={254}
      autoComplete="email" value={newEmail} onChange={event => { restart(); setNewEmail(event.target.value) }} /></label>}
    {assisted && <label>{t('申请编号')}<input required maxLength={128} autoComplete="off" value={ticket} disabled={busy}
      onChange={event => { setTicket(event.target.value); setCode(''); setCurrent('') }} /></label>}
    {purpose === 'bind' && <p className="auth-help">{t('使用原密码登录已超过 10 分钟时，请先填写原密码再获取验证码。')}</p>}
    {(assisted || purpose === 'bind') && <label>{t('原密码（如需要）')}<input ref={currentInput} type="password"
      autoComplete="current-password" maxLength={256} value={current} disabled={busy} onChange={event => setCurrent(event.target.value)} /></label>}
    <ChallengeField delivery={delivery} busy={disabled} onRefresh={() => void run(signal => delivery.refresh(signal, destination))} onSend={send} />
    <div className="auth-code-row">
      <label>{t(codeLabel)}<input ref={codeInput} name="code" type="text" inputMode="numeric" autoComplete="one-time-code"
        pattern="[0-9]{6}" required maxLength={6} value={code} disabled={disabled}
        onChange={event => { setCode(event.target.value.replace(/\D/g, '')); onClear?.() }} /></label>
      {!assisted && !sentToNew && <button type="button" disabled={disabled || !!cooldown} onClick={send}>{sendLabel}</button>}
    </div>
    {!assisted && ticket && (anonymous
      ? <p className="auth-help" role="status">{t('请求已受理，请查收邮件并输入六位验证码。')}</p>
      : <ActionToast key={ticket}>{t('请求已受理，请查收邮件并输入六位验证码。')}</ActionToast>)}
    {!assisted && !sentToNew && <span className="auth-countdown" aria-live="polite">
      {(cooldown || ticket) && (cooldown % 10 === 0 || cooldown <= 3) ? sendLabel : ''}
    </span>}
    {sentToNew && <button type="button" className="button-quiet" onClick={restart}>{t('重新验证原邮箱')}</button>}
    <ChallengeField delivery={nextDelivery} busy={disabled} onRefresh={() => void run(signal => nextDelivery.refresh(signal, next))} onSend={submit} />
    {changingPassword && <>
      <p className="auth-help">{t('新密码须为12–128个字符。更新成功后全部旧会话失效，请重新登录。')}</p>
      <label>{t('新密码')}<input type="password" autoComplete="new-password" required value={password} disabled={busy}
        onChange={event => setPassword(event.target.value)} /></label>
      <label>{t('确认新密码')}<input type="password" autoComplete="new-password" required value={confirmation} disabled={busy}
        onChange={event => setConfirmation(event.target.value)} /></label>
    </>}
    {purpose === 'login' && <p className="auth-help">{t('未注册的邮箱验证通过后将自动注册。')}</p>}
    {anonymous && ticket && <p className="auth-help">{t('尚未验证邮箱的管理员和分析员，请先用密码登录，在个人设置中验证邮箱。')}</p>}
    {(error || loginError) && (anonymous || assisted
      ? <p role="alert">{t(error || loginError || '')}</p>
      : <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>)}
    <button className="button-primary auth-login-submit" type="submit" disabled={!canVerify}>
      {retry ? t('{seconds} 秒后重试', { seconds: retry }) : t(loginBusy ? '正在登录……' : submitLabels[step])}
    </button>
  </form>
}
