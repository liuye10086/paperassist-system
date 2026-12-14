import {useI18n} from '../../shared/i18n'

export type AnalysisField = {column: string; name: string; numeric?: boolean; unit?: string}

type Props = {
  label: string
  value: string | null
  fields: AnalysisField[]
  numeric?: boolean
  disabled?: boolean
  onChange: (column: string | null, unit: string) => void
}

export default function AnalysisColumnField({label, value, fields, numeric, disabled, onChange}: Props) {
  const {t} = useI18n()
  return <label>{t(label)}
    {fields.length ? <select value={value ?? ''} disabled={disabled} onChange={event => {
      const column = event.target.value
      onChange(column || null, fields.find(field => field.column === column)?.unit ?? '')
    }}>
      <option value="">{t('请选择字段')}</option>
      {fields.map(field => <option key={field.column} value={field.column} disabled={numeric && field.numeric === false}>
        {field.column} · {field.name}
      </option>)}
    </select> : <input value={value ?? ''} disabled={disabled} maxLength={3}
      onChange={event => onChange(event.target.value.toUpperCase() || null, '')}/>}
  </label>
}
