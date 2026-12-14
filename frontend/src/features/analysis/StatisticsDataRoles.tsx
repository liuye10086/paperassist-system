import {useState} from 'react'
import {useI18n} from '../../shared/i18n'
import {emptyStatisticsRoles,type StatisticsRoles,type RoleField} from './statisticsRoles'
import type {AnalysisField} from './AnalysisColumnField'

type Props={
  value?:StatisticsRoles
  onChange:(value:StatisticsRoles|undefined)=>void
  fields:AnalysisField[]
  disabled?:boolean
  paired?:boolean
}

const structures = {
  unknown:'未知', independent:'独立个体', paired_wide:'宽表两次配对',
  paired_long:'长表两次配对', repeated_long:'长表多时点（仅描述）',
}

function FieldDictionary({fields, entries, onChange}:{
  fields:AnalysisField[]; entries:RoleField[]; onChange:(entries:RoleField[])=>void
}) {
  const {t}=useI18n()
  const [active,setActive]=useState(entries[0]?.column ?? '')
  const field=fields.find(item=>item.column===active) ?? fields[0]
  if (!field) return null
  const column=field.column
  const recorded=new Set(entries.map(entry=>entry.column))
  const entry:RoleField=entries.find(item=>item.column===column) ?? {
    column,name:field.name,unit:'',unit_status:'unknown',
    missing_definition:'blank only; no automatic recoding',
    inclusion:'frozen prepared rows; selected complete records',exclusion:'',
  }
  function patch(change:Partial<RoleField>) {
    const next={...entry,...change}
    onChange(recorded.has(column) ? entries.map(item=>item.column===column ? next : item) : [...entries,next])
  }
  return <details className="analysis-detail">
    <summary>{t('字段字典、单位、缺失与纳入排除')} · {entries.length}</summary>
    <p className="muted">{t('字典保留来源说明；缺失重编码、过滤和单位换算仍须在数据整理中明确执行。')}</p>
    <div className="analysis-field-grid">
      <label>{t('编辑字段说明')}<select value={column} onChange={e=>setActive(e.target.value)}>
        {fields.map(f=><option value={f.column} key={f.column}>{recorded.has(f.column) ? '✓ ' : ''}{f.column} · {f.name}</option>)}
      </select></label>
      <label>{t('字段说明')}<input value={entry.name} maxLength={200} onChange={e=>patch({name:e.target.value})}/></label>
      <label>{t('单位标签')}<input value={entry.unit} maxLength={80}
        onChange={e=>patch({unit:e.target.value,unit_status:e.target.value ? 'declared':'unknown'})}/></label>
      <label>{t('单位状态')}<select value={entry.unit_status}
        onChange={e=>patch({unit_status:e.target.value as RoleField['unit_status']})}>
        <option value="unknown">{t('未知')}</option><option value="declared">{t('仅声明标签')}</option>
        <option value="confirmed">{t('与冻结字段一致')}</option>
      </select></label>
      <label>{t('缺失值定义')}<input value={entry.missing_definition} maxLength={500}
        onChange={e=>patch({missing_definition:e.target.value})}/></label>
      <label>{t('纳入规则')}<input value={entry.inclusion} maxLength={500}
        onChange={e=>patch({inclusion:e.target.value})}/></label>
      <label>{t('排除说明')}<input value={entry.exclusion} maxLength={500}
        onChange={e=>patch({exclusion:e.target.value})}/></label>
    </div>
    {recorded.has(column) && <button type="button" onClick={()=>onChange(entries.filter(item=>item.column!==column))}>
      {t('移除本列说明')}
    </button>}
  </details>
}

export default function StatisticsDataRoles({value,onChange,fields,disabled=false,paired=false}:Props) {
  const {t}=useI18n()
  const roles=value ?? emptyStatisticsRoles()
  const patch=(change:Partial<StatisticsRoles>)=>onChange({...roles,...change})
  const longPair=paired && roles.structure==='paired_long'
  function field(role:'individual_id'|'endpoint'|'group'|'pair'|'time'|'dose',label:string) {
    return <label>{t(label)}<select value={roles[role] ?? ''} onChange={e=>patch({[role]:e.target.value || null})}>
      <option value="">{t('未知或未指定')}</option>
      {fields.map(f=><option value={f.column} key={f.column}>{f.column} · {f.name}</option>)}
    </select></label>
  }
  const editor=<>
    <div className="analysis-field-grid">
      {!paired && field('individual_id','个体 ID')}
      {!longPair && field('endpoint','终点字段')}
      {!longPair && field('time','时间字段')}
      {field('group','组别字段')}{field('pair','配对字段')}{field('dose','剂量字段')}
      {!paired && <>
        <label>{t('重复结构')}<select value={roles.structure}
          onChange={e=>patch({structure:e.target.value as StatisticsRoles['structure']})}>
          {Object.entries(structures).map(([key,label])=><option key={key} value={key}>{t(label)}</option>)}
        </select></label>
        <label>{t('预设时点顺序（每行一个原值）')}<textarea value={roles.time_order.join('\n')}
          onChange={e=>patch({time_order:e.target.value ? e.target.value.split('\n') : []})}/></label>
      </>}
      <label>{t('预设检验族与终点')}<textarea value={roles.test_family} maxLength={500}
        onChange={e=>patch({test_family:e.target.value})}/></label>
    </div>
    {!paired && <p>{t('个体×时点×终点必须唯一；不平均重复行。多时点仅描述，不能转换为独立组推断。')}</p>}
    <FieldDictionary fields={fields} entries={roles.dictionary} onChange={dictionary=>patch({dictionary})}/>
  </>
  return <fieldset disabled={disabled} className="statistics-roles">
    <legend>{t('数据角色与重复结构')}</legend>
    {longPair ? <details><summary>{t('其他数据角色和字典（可选）')}</summary>{editor}</details> : <>
      <label><input type="checkbox" checked={!!value}
        onChange={e=>onChange(e.target.checked ? emptyStatisticsRoles() : undefined)}/>{t('记录数据角色与字典')}</label>
      {value && editor}
    </>}
  </fieldset>
}
