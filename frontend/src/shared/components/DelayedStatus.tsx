import { useEffect, useState } from 'react'

export const STATUS_DELAY_MS = 450

export default function DelayedStatus({ children, delayMs = STATUS_DELAY_MS }: { children: string; delayMs?: number }) {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (delayMs <= 0) return
    const timer = window.setTimeout(() => setVisible(true), delayMs)
    return () => window.clearTimeout(timer)
  }, [delayMs])
  return visible || delayMs <= 0 ? <p role="status">{children}</p> : null
}
