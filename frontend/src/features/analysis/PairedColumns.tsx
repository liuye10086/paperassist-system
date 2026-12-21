import DelayedStatus from '../../shared/components/DelayedStatus'
import {useI18n} from '../../shared/i18n'
import AnalysisColumnField, {type AnalysisField} from './AnalysisColumnField'
import type {ComparisonSelection} from './analysisSelection'
import {emptyStatisticsRoles} from './statisticsRoles'
import {useGroupOptions, type ColumnSource} from './useGroupOptions'

type Props = ColumnSource & {
  value: ComparisonSelection
  fields: AnalysisField[]
  disabled: boolean
  onChange: (value: ComparisonSelection) => void
}

function TimeOrder({binding,column,order,disabled,onChange}:{
  binding:ColumnSource; column:string; order:string[]; disabled:boolean; onChange:(order:string[])=>void
}) {
  const {t}=useI18n()
  const {options,missingCount,error,retry}=useGroupOptions(binding,column,true)
  if (error) return <p role="alert">{t(error)} <button type="button" onClick={retry}>{t('重试')}</button></p>
  if (!options) return <DelayedStatus>{t('正在读取配对时点……')}</DelayedStatus>
  if (missingCount || options.length !== 2 || options[0].label === options[1].label) {
    return <p role="alert" className="warning-panel">{t('长表配对需要两个非空时点。请核对时间字段，或先在数据整理中选择要比较的时点。')}</p>
  }
  const [a,b]=options.map(option=>option.label)
  const direction=order[0]===a && order[1]===b ? 'forward' : order[0]===b && order[1]===a ? 'reverse' : ''
  return <label>{t('配对差值方向')}
    <select disabled={disabled} value={direction} onChange={event=>onChange(
      event.target.value==='reverse' ? [b,a] : event.target.value==='forward' ? [a,b] : [])}>
      <option value="">{t('请选择差值方向')}</option>
      <option value="forward">{a} − {b}</option>
      <option value="reverse">{b} − {a}</option>
    </select>
  </label>
}

export default function PairedColumns({projectId, source, value, fields, disabled, onChange}:Props) {
  const {t}=useI18n()
  const roles=value.data_roles
  const long=roles?.structure==='paired_long'
  const assigned=[value.pair_id_column,value.numeric_column,roles?.time].filter(Boolean)
  const columnName=(column:string|null)=>fields.find(f=>f.column===column)?.name ?? column ?? t('未填写')
  function change(patch:Partial<ComparisonSelection>, resetIndependence=false) {
    const next: ComparisonSelection = {...value, ...patch, assumptions:{
      independent_units:!resetIndependence && value.assumptions.independent_units,
      distribution:'unknown', inference_confirmed:false,
    }}
    if (next.data_roles?.structure === 'paired_long') delete next.paired_direction
    onChange(next)
  }
  function switchFormat(useLong:boolean) {
    const metadata={...(roles ?? emptyStatisticsRoles()),individual_id:value.pair_id_column,
      endpoint:null,time:null,time_order:[]}
    change({numeric_column:null, before_column:null, after_column:null, unit:'',
      data_roles:{...metadata,structure:useLong ? 'paired_long' : 'paired_wide'}}, true)
  }
  return <>
    <label>{t('配对数据格式')}
      <select disabled={disabled} value={long ? 'paired_long' : 'paired_wide'}
        onChange={event=>switchFormat(event.target.value==='paired_long')}>
        <option value="paired_wide">{t('宽表，每行一个个体，两列测量值')}</option>
        <option value="paired_long">{t('长表，每行一个时点，一列测量值')}</option>
      </select>
    </label>
    <AnalysisColumnField label="配对 ID 列" fields={fields} value={value.pair_id_column} disabled={disabled}
      onChange={id=>change({pair_id_column:id,...(roles ? {data_roles:{...roles,individual_id:id}} : {})},true)}/>
    {long ? <>
      <AnalysisColumnField label="终点字段" numeric disabled={disabled} fields={fields}
        value={roles.endpoint} onChange={(endpoint,unit)=>change({numeric_column:endpoint,unit,data_roles:{...roles,endpoint}})}/>
      <AnalysisColumnField label="时间字段" fields={fields} value={roles.time} disabled={disabled}
        onChange={time=>change({data_roles:{...roles,time,time_order:[]}})}/>
      {roles.time && <TimeOrder binding={{projectId,source}} column={roles.time} order={roles.time_order}
        disabled={disabled} onChange={time_order=>onChange({...value,data_roles:{...roles,time_order}})}/>}
      {new Set(assigned).size !== assigned.length &&
        <p role="alert">{t('配对 ID、终点和时间必须选择不同的列。')}</p>}
      <p className="muted">{t('同一个体在每个时点只能有一行。测量不完整时排除整对，不自动取均值。')}</p>
    </> : <>
      <AnalysisColumnField label="前测量列" fields={fields} value={value.before_column} numeric disabled={disabled}
        onChange={(before_column,unit)=>change({before_column,unit})}/>
      <AnalysisColumnField label="后测量列" fields={fields} value={value.after_column} numeric disabled={disabled}
        onChange={after_column=>change({after_column})}/>
      {value.before_column && value.after_column && value.before_column !== value.after_column &&
        <label>{t('配对差值方向')}
          <select disabled={disabled} value={value.paired_direction ?? 'before_minus_after'}
            onChange={event=>{
              const next = {...value}
              if (event.target.value === 'after_minus_before') next.paired_direction = 'after_minus_before'
              else delete next.paired_direction
              onChange(next)
            }}>
            <option value="before_minus_after">{columnName(value.before_column)} − {columnName(value.after_column)}</option>
            <option value="after_minus_before">{columnName(value.after_column)} − {columnName(value.before_column)}</option>
          </select>
        </label>}
      <p className="muted">{t('每个来源行的 ID 必须存在且唯一；任一测量缺失时排除整对。')}</p>
    </>}
    <p className="muted">{t('配对 ID 保留在本地，不进入模型资料。')}</p>
  </>
}
