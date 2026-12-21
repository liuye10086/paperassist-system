import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '../../shared/i18n'

export default function ProjectCreateDialog({ busy, onClose, children, title = '新建项目' }: { busy: boolean; onClose: () => void; children: ReactNode; title?: string }) {
  const { t } = useI18n()
  const dialog = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const trigger = document.activeElement as HTMLElement | null
    return () => { if (trigger?.isConnected) trigger.focus() }
  }, [])
  useLayoutEffect(() => {
    if (busy) dialog.current?.focus()
    else dialog.current?.querySelector<HTMLInputElement>('input')?.focus()
  }, [busy])
  return createPortal(<div className="project-dialog-backdrop">
    <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="create-project-title" className="project-dialog" onKeyDown={event => {
      if (event.key === 'Escape') {
        if (event.target instanceof HTMLSelectElement && globalThis.CSS?.supports?.('selector(select:open)') && event.target.matches(':open')) return
        event.preventDefault()
        if (!busy) onClose()
      }
      if (event.key !== 'Tab') return
      const controls = dialog.current?.querySelectorAll<HTMLElement>('input:not(:disabled),select:not(:disabled),textarea:not(:disabled),button:not(:disabled)')
      if (!controls?.length) { event.preventDefault(); return }
      const first = controls[0], last = controls[controls.length - 1]
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }}>
      <header><h2 id="create-project-title">{t(title)}</h2></header>
      {children}
    </div>
  </div>, document.body)
}
