import {useLayoutEffect} from 'react'
import useDraftLeaveGuard, {type RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'

// The upload page shows a live status. Block navigation without opening a second, unrelated save dialog.
export default function useUploadLeaveGuard(register: RegisterLeaveGuard | undefined, dirty: boolean, busy: boolean,
  onBusyChange?: (busy: boolean) => void, unknown = false) {
  useDraftLeaveGuard(busy ? undefined : register, dirty, unknown)
  useLayoutEffect(() => {
    if (!busy) return
    const unregister = register?.(() => false, () => true)
    onBusyChange?.(true)
    return () => { unregister?.(); onBusyChange?.(false) }
  }, [busy, register, onBusyChange])
}
