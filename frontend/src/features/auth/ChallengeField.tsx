import { useLayoutEffect, useRef } from 'react'
import { useI18n } from '../../shared/i18n/auth'
import type { useCodeDelivery } from './useCodeDelivery'

export function ChallengeField({ delivery, busy, onRefresh, onSend }: {
  delivery: ReturnType<typeof useCodeDelivery>
  busy: boolean
  onRefresh: () => void
  onSend: () => void
}) {
  const { t } = useI18n()
  const { challenge, answer, setAnswer } = delivery
  const input = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    if (challenge && !busy) input.current?.focus()
  }, [challenge, busy])
  if (!challenge) return null
  return <div className="auth-challenge">
    <div className="auth-challenge-image">
      <img src={challenge.image} alt={t('图片中的五位数字')} />
      <button className="button-quiet" type="button" disabled={busy} onClick={onRefresh}>{t('刷新图形验证码')}</button>
    </div>
    {typeof challenge.audio === 'string' && challenge.audio.startsWith('data:audio/wav;base64,') &&
      <details>
        <summary>{t('听音验证')}</summary>
        <p>{t('数一数每组提示音响了几次，依次输入五组对应的数字。')}</p>
        <audio controls preload="none" src={challenge.audio} aria-label={t('播放提示音')} />
      </details>}
    <label>{t('图形验证码')}<input ref={input} type="text" inputMode="numeric" autoComplete="off" maxLength={5}
      value={answer} disabled={busy} onChange={event => setAnswer(event.target.value.replace(/\D/g, ''))}
      onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); onSend() } }} /></label>
  </div>
}
