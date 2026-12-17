import { useEffect } from 'react'
import { apiFetch } from '../../shared/api/client'

export function useSessionActivity(userId?: string) {
  useEffect(() => {
    if (!userId) return
    let last = -Infinity
    let pending: AbortController | undefined
    const interact = (event: Event) => {
      if (!event.isTrusted || document.visibilityState !== 'visible' || performance.now() - last < 60_000) return
      last = performance.now()
      pending?.abort()
      pending = new AbortController()
      // A 401 is handled centrally. A transport failure must not start an idle retry loop.
      void apiFetch('/api/v1/auth/activity', {
        method: 'POST', signal: pending.signal, headers: { 'Content-Type': 'application/json' }, body: '{}',
      }).catch(() => {})
    }
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart']
    for (const event of events) document.addEventListener(event, interact, { capture: true, passive: true })
    return () => {
      pending?.abort()
      for (const event of events) document.removeEventListener(event, interact, true)
    }
  }, [userId])
}
