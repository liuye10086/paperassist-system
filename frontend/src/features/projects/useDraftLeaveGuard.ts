import { createContext, useContext, useLayoutEffect } from 'react'
import { useI18n } from '../../shared/i18n'

type Check = boolean | (() => boolean)
export const DraftNoticeContext = createContext<(message: string) => void>(() => {})
type Confirmation = { message?: string }
export type LeaveGuard = (preserveDraft?: boolean, confirmation?: Confirmation) => boolean
export type RegisterLeaveGuard = (guard:LeaveGuard, isDirty?: () => boolean) => () => void

// Ask about all discarded drafts once, only after every pending write has been checked.
export function canLeaveDrafts(guards: Iterable<LeaveGuard>, preserveDraft = false) {
  const confirmation: Confirmation = {}
  for (const guard of guards) if (!guard(preserveDraft, confirmation)) return false
  return !confirmation.message || window.confirm(confirmation.message)
}

const check = (value: Check) => typeof value === 'function' ? value() : value

// The project remains mounted during view changes. Guard only navigation that
// would replace it; beforeunload uses the same dirty/pending state without a dialog.
export default function useDraftLeaveGuard(register: RegisterLeaveGuard | undefined, dirty: Check, pending: Check, restorable = true) {
  const { t } = useI18n()
  const notify = useContext(DraftNoticeContext)
  useLayoutEffect(() => register?.((preserveDraft, confirmation) => {
    if (check(pending)) { notify(t('当前保存请求尚未完成或结果待确认，请先核对保存结果。')); return false }
    if ((preserveDraft && restorable) || !check(dirty)) return true
    const message = t('当前项目有未保存的修改。离开并放弃这些修改？')
    if (!confirmation) return window.confirm(message)
    confirmation.message = message
    return true
  }, () => check(dirty) || check(pending)), [register, dirty, pending, restorable, t, notify])
}
