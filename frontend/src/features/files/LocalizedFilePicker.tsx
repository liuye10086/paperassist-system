import { useId, useRef } from 'react'
import { useI18n } from '../../shared/i18n'

type Props = {
  label: string
  buttonLabel?: string
  descriptionId?: string
  accept?: string
  multiple?: boolean
  disabled?: boolean
  selectedCount?: number
  onSelect: (files: File[]) => void
}

export default function LocalizedFilePicker({ label, buttonLabel, descriptionId, accept, multiple, disabled, selectedCount, onSelect }: Props) {
  const { t } = useI18n()
  const inputRef = useRef<HTMLInputElement>(null)
  const statusId = useId()
  const hasStatus = selectedCount !== undefined
  const describedBy = [descriptionId, hasStatus ? statusId : undefined].filter(Boolean).join(' ') || undefined

  return <div className="localized-upload-file-control">
    <input ref={inputRef} type="file" aria-label={label} accept={accept} multiple={multiple} disabled={disabled} hidden
      onChange={event => {
        const input = event.currentTarget
        const files = Array.from(input.files ?? [])
        input.value = ''
        onSelect(files)
      }} />
    <button type="button" disabled={disabled} aria-describedby={describedBy}
      onClick={() => inputRef.current?.click()}>{buttonLabel ?? t('选取文件')}</button>
    {hasStatus && <span id={statusId} role="status">{selectedCount
      ? t('已选 {count} 个文件', { count: selectedCount }) : t('未选择文件')}</span>}
  </div>
}
