import {useId, useLayoutEffect, useRef, useState, type ReactNode} from 'react'
import {createPortal} from 'react-dom'
import {useI18n} from '../i18n'
import './detailLayers.css'

type Props = {
  title: string
  trigger: ReactNode
  description?: string
  disabled?: boolean
  className?: string
  children: ReactNode
}

export default function DetailDialog({title, trigger, description, children, disabled, className = ''}: Props) {
  const {t} = useI18n()
  const [open, setOpen] = useState(false)
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const button = useRef<HTMLButtonElement>(null)

  useLayoutEffect(() => {
    const el = dialog.current
    if (!open || !el) return
    if (el.showModal) el.showModal()
    else el.setAttribute('open', '')
    return () => el.close?.()
  }, [open])

  function close() {
    dialog.current?.close?.()
    button.current?.focus({preventScroll:true})
    setOpen(false)
  }

  return <>
    <button ref={button} type="button" className="detail-trigger" disabled={disabled} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      {trigger}
      <svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="m6 3 5 5-5 5"/></svg>
    </button>
    {open && createPortal(
      <dialog ref={dialog} className={`detail-layer ${className}`} aria-labelledby={id} aria-describedby={description ? id+'-note' : undefined}
        onCancel={event => {event.preventDefault(); close()}}
        onClick={event => {if (event.target === event.currentTarget) close()}}>
        <div className="detail-heading">
          <div>
            <h2 id={id}>{title}</h2>
            {description && <p id={id+'-note'}>{description}</p>}
          </div>
          <button type="button" className="detail-close" aria-label={t('关闭详情')} onClick={close}>
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="m4 4 12 12m0-12L4 16"/></svg>
          </button>
        </div>
        <div className="detail-body">{children}</div>
      </dialog>, document.body
    )}
  </>
}
