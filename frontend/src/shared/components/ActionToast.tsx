import { useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import './actionToast.css'

type Props = {
  children: string
  tone?: 'success' | 'error' | 'info'
  onDismiss?: () => void
  active?: boolean
}

let dismissVisible: (() => void) | undefined

export default function ActionToast({ children, tone = 'success', active = true, onDismiss }: Props) {
  const element = useRef<HTMLSpanElement>(null)
  const closeVisible = useRef<(() => void) | undefined>(undefined)
  const [dismissed, setDismissed] = useState<string>()
  const message = tone + ':' + children
  const expired = dismissed === message
  const duration = tone === 'error' ? 4500 : 3000
  const dismiss = useEffectEvent(() => {
    setDismissed(message)
    onDismiss?.()
  })
  // Time runs from the result, even while its tab is inactive.
  useLayoutEffect(() => {
    if (!children || expired) return
    const timer = window.setTimeout(() => dismiss(), duration)
    return () => {
      window.clearTimeout(timer)
      if (dismissVisible === closeVisible.current) dismissVisible = undefined
      closeVisible.current = undefined
    }
  }, [children, duration, expired, tone])

  // Wait for an explicitly inactive tab. Never replay a result already shown.
  useLayoutEffect(() => {
    if (!children || expired) return
    const node = element.current
    if (!node || node.closest('[hidden]')) {
      if (active || closeVisible.current) dismiss()
      return
    }
    if (closeVisible.current || !node.isConnected) return
    dismissVisible?.()
    closeVisible.current = () => dismiss()
    dismissVisible = closeVisible.current
    // Stay in the owning dialog's focus scope while floating above its backdrop.
    node.showPopover?.()
  })

  if (!active || !children || expired) return null
  return <span key={tone} ref={element} className="action-toast" popover="manual" data-tone={tone}
    role={tone === 'error' ? 'alert' : 'status'} style={{ animationDuration: `${duration}ms` }}>
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="11" fill="currentColor" />
      <path d={tone === 'success' ? 'm7 12 3.5 3.5L17 8.8' : tone === 'error' ? 'M12 7v6m0 4h.01' : 'M12 7h.01M12 11v6'}
        fill="none" stroke="var(--primary-foreground)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
    {children}
  </span>
}
