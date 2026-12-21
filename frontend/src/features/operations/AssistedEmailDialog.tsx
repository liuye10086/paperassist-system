import ActionToast from '../../shared/components/ActionToast'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { apiFetch } from '../../shared/api/client'
import { useI18n } from '../../shared/i18n'
import { authFailure, useAccountRequest } from '../auth/authRequests'
import { ChallengeField } from '../auth/ChallengeField'
import { useCodeDelivery } from '../auth/useCodeDelivery'
import useDraftLeaveGuard, { type RegisterLeaveGuard } from '../projects/useDraftLeaveGuard'
import type { Account } from './operationsApi'

export default function AssistedEmailDialog({ account, onClose, onForbidden, registerLeaveGuard }: {
  account: Account
  onClose: () => void
  onForbidden: () => void
  registerLeaveGuard?: RegisterLeaveGuard
}) {
  const { t, locale } = useI18n()
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const [email, setEmail] = useState('')
  const [reason, setReason] = useState('')
  const [reference, setReference] = useState('')
  const { busy, run, error, setError } = useAccountRequest()
  const delivery = useCodeDelivery(setError)
  const destination = { email: email.trim(), purpose: 'assisted' }
  const ready = !busy && !reference && !delivery.cooldown.seconds && !!destination.email &&
    [...reason.trim()].length >= 5 && (!delivery.challenge || delivery.answer.length === 5)

  useDraftLeaveGuard(registerLeaveGuard, !reference && !!(email || reason), busy)
  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => { if (node.open) node.close?.() }
  }, [])

  function submit() {
    if (!ready) return
    void run(async signal => {
      const response = await apiFetch(`/api/v1/admin/users/${encodeURIComponent(account.id)}/email-change`, {
        method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          new_email: destination.email, reason: reason.trim(), expected_revision: account.admin_revision, language: locale,
          ...(delivery.challenge && { captcha_id: delivery.challenge.captcha_id, captcha_answer: delivery.answer }),
        }),
      })
      const data = await response.json().catch(() => null)
      signal.throwIfAborted()
      if (response.status === 403 && data?.detail?.code === 'captcha_required') {
        if (delivery.challenge) setError('图形验证码有误或已过期，请输入新图片中的数字。')
        await delivery.refresh(signal, destination)
        return
      }
      if (response.status === 403) return onForbidden()
      if (response.status !== 202 || typeof data?.request_id !== 'string' || !data.request_id) {
        const failure = authFailure(response, data, '未能确认换绑申请，请刷新账号列表后核对。')
        setError(failure.text)
        delivery.reset()
        delivery.cooldown.start(failure.retry)
        return
      }
      setReference(data.request_id)
    })
  }

  return <dialog ref={dialog} className="assignment-dialog" aria-labelledby={id}
    onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
    <h2 id={id}>{t('协助换绑')}</h2>
    <p><strong>{account.email}</strong></p>
    {reference ? <>
      <div role="status" className="operations-note">
        <p>{t('请将申请编号交给账号本人。本人需在登录页使用新邮箱和验证码完成换绑。')}</p>
        <code>{reference}</code>
      </div>
      <button type="button" onClick={onClose}>{t('关闭')}</button>
    </> : <form onSubmit={event => { event.preventDefault(); submit() }}>
      <p>{t('请先核验账号本人身份。核验说明会记入审计，请勿填写密码或验证码。')}</p>
      <label>{t('新邮箱')}<input type="email" autoComplete="off" disabled={busy} maxLength={254} required value={email}
        onChange={event => { setEmail(event.target.value); delivery.reset(); setError('') }} /></label>
      <label>{t('核验说明')}<textarea rows={3} required minLength={5} maxLength={500} disabled={busy} value={reason}
        aria-describedby={id + '-hint'} onChange={event => setReason(event.target.value)} /></label>
      <small id={id + '-hint'}>{t('请填写 5 至 500 字的核验说明。')}</small>
      <ChallengeField delivery={delivery} busy={busy} onRefresh={() => void run(signal => delivery.refresh(signal, destination))} onSend={submit} />
      {error && <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}
      <div className="assignment-dialog-actions">
        <button type="button" disabled={busy} onClick={onClose}>{t('取消')}</button>
        <button className="button-primary" type="submit" disabled={!ready}>
          {delivery.cooldown.seconds ? t('{seconds} 秒后可重试', { seconds: delivery.cooldown.seconds }) : t('向新邮箱发送确认邮件')}
        </button>
      </div>
    </form>}
  </dialog>
}
