import DelayedStatus from '../../shared/components/DelayedStatus'
import {useState} from 'react'
import {useI18n} from '../../shared/i18n'
import {groupIdentity, type ComparisonGroup} from './analysisSelection'
import {asCode,kindLabels,type GroupOptions} from './comparisonGroupOptions'
import {type ColumnSource, useGroupOptions} from './useGroupOptions'

type Code = ComparisonGroup | null

export function IdentityInput({label, value, onChange}: {
  label:string; value:Code; onChange:(code:Code)=>void
}) {
  const {t} = useI18n()
  const [pendingKind, setPendingKind] = useState<ComparisonGroup['kind']>('text')
  const kind = value?.kind ?? pendingKind
  return <div className="analysis-field-grid">
    <label>{label}<input value={value?.value ?? ''} maxLength={500} onChange={event =>
      onChange(event.target.value ? {kind,value:event.target.value} : null)}/></label>
    <label>{t('编码类型')}<select value={kind} onChange={event => {
      const next = event.target.value as ComparisonGroup['kind']
      setPendingKind(next)
      if (value) onChange({...value,kind:next})
    }}>
      {Object.entries(kindLabels).map(([key,text]) => <option key={key} value={key}>{t(text)}</option>)}
    </select></label>
  </div>
}

export function CodeOptions({options}: {options: GroupOptions['options']}) {
  const {t} = useI18n()
  return <><option value="">{t('请选择')}</option>
    {options.map(item => <option key={groupIdentity(item)} value={groupIdentity(item)}>
      {item.label} · {t(kindLabels[item.kind])} · {t('{count} 行',{count:item.count})}
    </option>)}
  </>
}

export function CodeStatus({error,retry}: {error?:string;retry:()=>void}) {
  const {t} = useI18n()
  return error
    ? <><p role="alert">{t(error)}</p><button type="button" onClick={retry}>{t('重新读取分组选项')}</button></>
    : <DelayedStatus>{t('正在读取完整表的分组选项……')}</DelayedStatus>
}


export function BinaryCodes({binding,column,first,second,survival=false,onChange}: {
  binding?:ColumnSource; column:string|null; first:Code; second:Code; survival?:boolean
  onChange:(first:Code,second:Code)=>void
}) {
  const {t} = useI18n()
  const {options,error,retry} = useGroupOptions(binding, column)
  const primary = t(survival ? '事件编码' : '阳性编码')
  const complement = t(survival ? '删失编码' : '阴性编码')
  if (!binding) return <>
    <IdentityInput label={primary} value={first} onChange={code=>onChange(code,second)}/>
    <IdentityInput label={complement} value={second} onChange={code=>onChange(first,code)}/>
  </>
  if (!column) return null
  if (!options) return <CodeStatus error={error} retry={retry}/>
  if (options.length !== 2) return <p role="alert" className="warning-panel">
    {t('检测到 {count} 种非缺失编码，请选择恰好包含两种编码的字段。',{count:options.length})}
  </p>
  const selected = first && options.find(item=>groupIdentity(item) === groupIdentity(first))
  const other = selected && options.find(item=>item !== selected)
  const paired = other && second && groupIdentity(second) === groupIdentity(other)
  return <div className="analysis-field-grid">
    <label>{primary}<select value={selected && paired ? groupIdentity(selected) : ''} onChange={event => {
      const item = options.find(option => groupIdentity(option) === event.target.value)
      const opposite = options.find(option => option !== item)
      if (item && opposite) onChange(asCode(item), asCode(opposite))
      else onChange(null,null)
    }}><CodeOptions options={options}/></select></label>
    <p aria-live="polite">{complement} · {paired
      ? <>{other.label} · {t(kindLabels[other.kind])} · {t('{count} 行',{count:other.count})}</>
      : t('选择上方编码后，另一种编码将自动配对。')}</p>
  </div>
}
