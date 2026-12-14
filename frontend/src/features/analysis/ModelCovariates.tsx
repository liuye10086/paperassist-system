import {useI18n} from '../../shared/i18n'
import AnalysisColumnField, {type AnalysisField} from './AnalysisColumnField'
import {groupIdentity, type ComparisonGroup} from './analysisSelection'
import {CodeOptions, CodeStatus, IdentityInput} from './ModelCodes'
import {asCode,kindLabels} from './comparisonGroupOptions'
import type {Covariate} from './modelSelection'
import {type ColumnSource, useGroupOptions} from './useGroupOptions'

type LevelsProps = {value:Covariate; onChange:(value:Covariate)=>void; binding?:ColumnSource}

function Levels({value, onChange, binding}: LevelsProps) {
  const {t} = useI18n()
  const {levels, reference} = value
  const selected = reference ? groupIdentity(reference) : ''
  const {options,error,retry} = useGroupOptions(binding, value.column || null)

  if (binding) {
    if (!value.column) return null
    if (!options) return <CodeStatus error={error} retry={retry}/>
    if (options.length < 2 || options.length > 6) {
      return <p className="warning-panel">{t('分类协变量须有 2 至 6 个非缺失水平，当前有 {count} 个。',{count:options.length})}</p>
    }
    // Preserve a saved design's order. A fresh design uses the sheet's first-appearance order.
    const sameLevels = levels.length === options.length && levels.every(level =>
      options.some(item => groupIdentity(item) === groupIdentity(level)))
    return <label>{t('参照水平')}<select value={sameLevels ? selected : ''} onChange={event => {
      const item = options.find(option => groupIdentity(option) === event.target.value)
      onChange({...value, levels:sameLevels ? levels : options.map(asCode), reference:item ? asCode(item) : null})
    }}><CodeOptions options={options}/></select></label>
  }

  function editLevel(index:number, code:ComparisonGroup|null) {
    const before = levels[index]
    onChange({...value, levels:code ? levels.map((item,i) => i === index ? code : item) : levels.filter((_,i)=>i !== index),
      reference:groupIdentity(before) === selected ? null : reference})
  }
  return <>
    <p>{t('明确声明 2 至 6 个类别及参照水平，按指定顺序编码。')}</p>
    {levels.map((item,i) => <IdentityInput key={i} label={t('类别 {number}',{number:i+1})}
      value={item} onChange={code=>editLevel(i,code)}/>)}
    <button type="button" disabled={levels.length >= 6}
      onClick={()=>onChange({...value,levels:[...levels,{kind:'text',value:''}]})}>{t('添加类别')}</button>
    <label>{t('参照水平')}<select value={selected} onChange={event=>onChange({...value,
      reference:levels.find(level=>groupIdentity(level)===event.target.value) ?? null})}>
      <option value="">{t('请选择')}</option>
      {levels.map((level,i)=><option key={i} value={groupIdentity(level)}>
        {level.value} ({t(kindLabels[level.kind])})
      </option>)}
    </select></label>
  </>
}

export default function ModelCovariates({fields, items, onChange, binding}: {
  fields:AnalysisField[]; items:Covariate[]; onChange:(next:Covariate[])=>void; binding?:ColumnSource
}) {
  const {t} = useI18n()
  function update(index:number, changes:Partial<Covariate>) {
    onChange(items.map((item,i) => i === index ? {...item,...changes} : item))
  }
  return <>
    <h5>{t('预先指定协变量（最多 8 个）')}</h5>
    {items.map((item,i) => <div key={i} className="preparation-panel">
      <div className="analysis-field-grid">
        <AnalysisColumnField label="协变量列" fields={fields} value={item.column}
          onChange={(column,unit) => update(i,{column:column ?? '',unit,levels:[],reference:null})}/>
        <label>{t('协变量类型')}<select value={item.type}
          onChange={event=>update(i,{type:event.target.value as Covariate['type'],levels:[],reference:null})}>
          <option value="continuous">{t('连续')}</option><option value="categorical">{t('分类')}</option>
        </select></label>
        {item.type === 'categorical'
          ? <Levels value={item} binding={binding} onChange={value=>update(i,value)}/>
          : <label>{t('单位')}<input value={item.unit} maxLength={80}
            onChange={event=>update(i,{unit:event.target.value})}/></label>}
      </div>
      <button type="button" onClick={()=>onChange(items.filter((_,j)=>j !== i))}>{t('移除协变量')}</button>
    </div>)}
    <button type="button" disabled={items.length >= 8}
      onClick={()=>onChange([...items,{column:'',type:'continuous',unit:'',levels:[],reference:null}])}>
      {t('添加协变量')}
    </button>
  </>
}
