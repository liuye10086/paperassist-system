import ActionToast from '../../shared/components/ActionToast'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { useI18n } from '../../shared/i18n/auth'
import PasswordForm from './PasswordForm'
import VerificationForm, { type LoginCredentials } from './VerificationForm'

type Mode = 'login' | 'password' | 'reset' | 'recovery' | 'assisted'
type Props = {
  busy: boolean
  error: string
  notice: string
  onClear: () => void
  onLogin: (data: LoginCredentials) => Promise<number | undefined>
  onUpdated: (action: 'password' | 'email') => void
}

export default function AnonymousAccess({ busy, error, notice, onClear, onLogin, onUpdated }: Props) {
  const { t } = useI18n()
  const [mode, setMode] = useState<Mode>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const forgot = useRef<HTMLButtonElement>(null)
  const emailInput = useRef<HTMLInputElement>(null)
  const backToForgot = useRef(false)

  useLayoutEffect(() => {
    if (mode !== 'password') return
    if (backToForgot.current) forgot.current?.focus()
    else emailInput.current?.focus()
    backToForgot.current = false
  }, [mode])

  function switchMode(next: Mode) {
    if (busy || next === mode) return
    backToForgot.current = next === 'password' && (mode === 'reset' || mode === 'recovery')
    setPassword('')
    onClear()
    setMode(next)
  }
  function updateAddress(value: string) {
    setEmail(value)
    setPassword('')
    onClear()
  }
  if (mode === 'recovery') return <PasswordForm mode="reset" onCancel={() => switchMode('password')} onSuccess={() => onUpdated('password')} />
  if (mode === 'assisted' || mode === 'reset') return <section className="login-panel">
    <h2>{t(mode === 'reset' ? '重置密码' : '确认管理员协助换绑')}</h2>
    <VerificationForm key={mode} purpose={mode} email={email} onEmail={updateAddress} onUpdated={onUpdated} />
    <div className="auth-secondary-actions">
      <button type="button" className="button-quiet" onClick={() => switchMode(mode === 'reset' ? 'password' : 'login')}>{t('返回登录')}</button>
      {mode === 'reset' && <button type="button" className="button-quiet" onClick={() => switchMode('recovery')}>{t('使用恢复码')}</button>}
    </div>
  </section>

  return <section className="login-panel">
    <h2>{t('登录')}</h2>
    <div className="auth-options" role="group" aria-label={t('登录方式')}>
      <button type="button" aria-pressed={mode === 'login'} disabled={busy} onClick={() => switchMode('login')}>{t('验证码登录')}</button>
      <button type="button" aria-pressed={mode === 'password'} disabled={busy} onClick={() => switchMode('password')}>{t('密码登录')}</button>
    </div>
    {notice && <ActionToast>{t(notice)}</ActionToast>}
    {mode === 'login'
      ? <VerificationForm purpose="login" email={email} onEmail={updateAddress} onLogin={onLogin}
          loginBusy={busy} loginError={error} onClear={onClear} onUpdated={onUpdated} />
      : <form onSubmit={event => { event.preventDefault(); void onLogin({ email: email.trim(), password }) }} aria-busy={busy}>
        <label>{t('邮箱')}<input ref={emailInput} name="email" type="email" autoComplete="username" required maxLength={254}
          value={email} disabled={busy} onChange={event => updateAddress(event.target.value)} /></label>
        <LoginPasswordField value={password} disabled={busy} onChange={setPassword} />
        {error && <p role="alert">{t(error)}</p>}
        <button className="button-primary auth-login-submit" disabled={busy} type="submit">{t(busy ? '正在登录……' : '登录')}</button>
      </form>}
    <div className="auth-secondary-actions">
      {mode === 'password' && <button className="button-quiet" ref={forgot} disabled={busy} type="button"
        onClick={() => switchMode('reset')}>{t('忘记密码')}</button>}
      <button className="button-quiet" disabled={busy} type="button" onClick={() => switchMode('assisted')}>{t('确认管理员协助换绑')}</button>
    </div>
  </section>
}

function LoginPasswordField({ value, disabled, onChange }: {
  value: string
  disabled: boolean
  onChange: (value: string) => void
}) {
  const { t } = useI18n()
  const id = useId()
  const [visible, setVisible] = useState(false)
  const action = t(visible ? '隐藏密码' : '显示密码')

  return <div className="auth-password-field">
    <label htmlFor={id}>{t('密码')}</label>
    <div className="auth-password-input">
      <input id={id} name="password" type={visible ? 'text' : 'password'} autoComplete="current-password"
        required maxLength={256} value={value} disabled={disabled} onChange={event => onChange(event.target.value)} />
      <button className="auth-password-toggle button-quiet" type="button" aria-label={action} title={action}
        aria-controls={id} disabled={disabled} onClick={() => setVisible(value => !value)}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" />
          <circle cx="12" cy="12" r="2.5" />
          {visible && <path d="M4 4l16 16" />}
        </svg>
      </button>
    </div>
  </div>
}
