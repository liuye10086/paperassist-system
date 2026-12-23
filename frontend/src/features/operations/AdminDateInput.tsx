import { useEffect, useRef, useState, type ComponentPropsWithoutRef } from 'react'
import './adminDateInput.css'

// Chromium can render Chinese date segments even when the document language is English.
// Keep the native editor, picker, submitted value and validation intact.
export default function AdminDateInput({ value, defaultValue, onInput, ...props }: ComponentPropsWithoutRef<'input'>) {
  const input = useRef<HTMLInputElement>(null)
  const [empty, setEmpty] = useState(!defaultValue)

  useEffect(() => {
    const form = input.current?.form
    if (!form || value !== undefined) return
    const reset = () => setEmpty(!defaultValue)
    form.addEventListener('reset', reset)
    return () => form.removeEventListener('reset', reset)
  }, [value, defaultValue])

  return <input {...props} ref={input} value={value} defaultValue={defaultValue}
    data-empty-date={(value === undefined ? empty : !value) || undefined}
    onInput={event => {
      if (value === undefined) setEmpty(!event.currentTarget.value)
      onInput?.(event)
    }} />
}
