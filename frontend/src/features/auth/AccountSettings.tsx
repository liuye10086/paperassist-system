import DelayedStatus from '../../shared/components/DelayedStatus'
import ActionToast from '../../shared/components/ActionToast'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useI18n } from '../../shared/i18n/auth'
import { authRequest, authFailure, useAccountRequest } from './authRequests'
import PasswordForm from './PasswordForm'
import VerificationForm, { type AccountPurpose } from './VerificationForm'

type Profile = {
  email: string
  nickname: string
  full_name: string
  organization: string
  email_verified: boolean
  requires_binding: boolean
  has_password: boolean
}

type Props = {
  email: string
  onClose: () => void
  onUpdated: (action: 'password' | 'email') => void
}

const headings = {
  bind: '验证邮箱', set_password: '设置密码', change_password: '验证码修改密码', change_old: '更换邮箱',
}

export default function AccountSettings({ email, onClose, onUpdated }: Props) {
  const { t } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [saved, setSaved] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [action, setAction] = useState<AccountPurpose | 'change' | null>(null)
  const { busy, run, error, setError } = useAccountRequest()

  useLayoutEffect(() => {
    const panel = dialog.current!
    if (panel.showModal) panel.showModal()
    else panel.open = true
    return () => panel.close?.()
  }, [])

  useEffect(() => {
    void run(async signal => {
      const { response, data } = await authRequest('profile', signal)
      if (!response.ok || data?.email !== email || typeof data.nickname !== 'string'
        || typeof data.has_password !== 'boolean' || typeof data.requires_binding !== 'boolean'
        || typeof data.email_verified !== 'boolean') {
        setError(authFailure(response, data, '个人资料加载失败，请重试。').text)
        return
      }
      setProfile(data)
    })
  }, [email, attempt, run, setError])

  function save() {
    if (!profile) return
    const updated = { nickname: profile.nickname.trim(), full_name: profile.full_name?.trim() || '', organization: profile.organization?.trim() || '' }
    if (!updated.nickname) { setError('请输入昵称。'); return }
    void run(async signal => {
      const { response, data } = await authRequest('profile', signal, updated, 'PATCH')
      if (!response.ok || data?.email !== email || typeof data.nickname !== 'string') {
        setError(authFailure(response, data, '个人资料保存失败，请重试。').text)
        return
      }
      setProfile(data)
      setSaved(true)
    })
  }

  function field(name: 'nickname' | 'full_name' | 'organization', label: string, maxLength: number) {
    if (!profile) return null
    return <label>{t(label)}<input autoComplete="off" required={name === 'nickname'} disabled={busy} maxLength={maxLength}
      value={profile[name] || ''} onChange={event => {
        setSaved(false)
        setProfile({ ...profile, [name]: event.target.value })
      }} /></label>
  }
  function open(value: AccountPurpose | 'change') {
    setSaved(false)
    setError('')
    setAction(value)
  }
  function verified() {
    setAction(null)
    setProfile(null)
    setAttempt(value => value + 1)
  }

  return <dialog ref={dialog} aria-label={t('个人设置')} className="auth-settings" aria-busy={!profile && !error} onCancel={event => { event.preventDefault(); onClose() }}>
    {action === 'change' ? <PasswordForm mode="change" onCancel={onClose} onSuccess={() => onUpdated('password')} />
      : <section className={action || (!profile && error) ? 'login-panel' : 'login-panel auth-profile'}>
        <div className="auth-settings-title">
          <h2>{t(action ? headings[action] : '个人设置')}</h2>
          <button type="button" className="button-quiet" onClick={onClose}>{t('关闭')}</button>
        </div>
        {error && (profile ? <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>
          : <p role="alert">{t(error)}</p>)}
        {!profile && (error ? <button type="button" onClick={() => setAttempt(value => value + 1)}>{t('重试')}</button>
          : <DelayedStatus>{t('正在加载个人资料……')}</DelayedStatus>)}
        {profile && (action
          ? <>
            <VerificationForm key={action} purpose={action} email={email} onUpdated={onUpdated} onVerified={verified} />
            <button className="button-quiet auth-settings-back" type="button" onClick={() => setAction(null)}>{t('返回个人设置')}</button>
          </>
          : <>
            <form onSubmit={event => { event.preventDefault(); save() }}>
              <h3>{t('个人资料')}</h3>
              {field('nickname', '昵称', 80)}
              {field('full_name', '姓名', 80)}
              {field('organization', '所属机构', 160)}
              {saved && <ActionToast onDismiss={() => setSaved(false)}>{t('个人资料已保存。')}</ActionToast>}
              <button className="button-primary" type="submit" disabled={busy}>{t('保存资料')}</button>
            </form>
            <section className="auth-security">
              <h3>{t('登录与安全')}</h3>
              <p className="auth-destination"><strong>{email}</strong> · {t(profile.email_verified ? '已验证' : '未验证')}</p>
              <p>{t(profile.has_password ? '已设置密码' : '未设置密码')}</p>
              {profile.requires_binding && <p className="auth-help">{t('验证邮箱后可以使用验证码登录、修改密码或更换邮箱。')}</p>}
              <div className="auth-security-actions">
                {profile.requires_binding && <button disabled={busy} onClick={() => open('bind')}>{t('验证邮箱')}</button>}
                {profile.has_password && <button disabled={busy} onClick={() => open('change')}>{t('修改密码')}</button>}
                {!profile.requires_binding && <>
                  <button disabled={busy} onClick={() => open(profile.has_password ? 'change_password' : 'set_password')}>
                    {t(profile.has_password ? '验证码修改密码' : '设置密码')}
                  </button>
                  <button disabled={busy} onClick={() => open('change_old')}>{t('更换邮箱')}</button>
                </>}
              </div>
              <p className="auth-help">{t('原邮箱无法使用时，请联系管理员核验身份并发起换绑，再到登录页确认。')}</p>
            </section>
          </>)}
      </section>}
  </dialog>
}
