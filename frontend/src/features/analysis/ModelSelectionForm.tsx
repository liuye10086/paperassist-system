import {useI18n} from '../../shared/i18n'
import type {ComparisonGroup} from './analysisSelection'
import {modelMethods, completeModelSelection, type ModelSelection} from './modelSelection'
import type {PreparedDatasetAnalysisSource} from './datasetSource'
import AnalysisColumnField, {type AnalysisField} from './AnalysisColumnField'
import {BinaryCodes,IdentityInput} from './ModelCodes'
import GroupChoices from './GroupChoices'
import type {ColumnSource} from './useGroupOptions'
import ModelCovariates from './ModelCovariates'

type Props = {
  value: ModelSelection
  onChange: (next:ModelSelection)=>void
  fields?: AnalysisField[]
  disabled?: boolean
  projectId?: string
  source?: PreparedDatasetAnalysisSource
}

function SurvivalGroups({binding,column,groups,onChange}: {
  binding?:ColumnSource; column:string; groups:ComparisonGroup[]; onChange:(groups:ComparisonGroup[])=>void
}) {
  const {t} = useI18n()
  return <fieldset>
    <legend>{t('参与分组（2 至 6 组）')}</legend>
    {binding ? <GroupChoices key={column} binding={binding} column={column} groups={groups} onChange={onChange} limit={6}/> : <>
      {groups.map((group,i)=><IdentityInput key={i} label={t('分组 {number}',{number:i+1})} value={group}
        onChange={code=>onChange(code ? groups.map((g,j)=>i === j ? code : g) : groups.filter((_,j)=>j !== i))}/>)}
      <button type="button" disabled={groups.length >= 6}
        onClick={()=>onChange([...groups,{kind:'text',value:''}])}>{t('添加分组')}</button>
    </>}
  </fieldset>
}

export default function ModelSelectionForm({value:v,onChange,fields=[],disabled=false,projectId,source}:Props) {
  const {t} = useI18n()
  const binding = fields.length && source && projectId ? {projectId,source} : undefined
  function text(label:string,value:string,change:(value:string)=>void,limit=2000) {
    return <label>{t(label)}<input maxLength={limit} value={value} onChange={event=>change(event.target.value)}/></label>
  }
  function choose<T extends string>(label:string,value:T|null,options:Record<T,string>,change:(value:T|null)=>void) {
    return <label>{t(label)}<select value={value ?? ''} onChange={event=>change(event.target.value as T || null)}>
      <option value="">{t('请选择')}</option>
      {(Object.keys(options) as T[]).map(key=><option key={key} value={key}>{t(options[key])}</option>)}
    </select></label>
  }
  return <fieldset disabled={disabled}>
    <legend>{t(modelMethods[v.method])}</legend>
    <div className="analysis-field-grid">
      {v.task_type === 'regression' && <>
        <AnalysisColumnField fields={fields} value={v.outcome_column} label="结局列" numeric={v.method === 'ols'}
          onChange={(outcome_column,unit)=>onChange({...v,outcome_column,positive:null,negative:null,
            outcome_unit:v.method === 'ols' ? unit : ''})}/>
        {v.method === 'ols' && text('结局单位',v.outcome_unit,outcome_unit=>onChange({...v,outcome_unit}),80)}
        <AnalysisColumnField fields={fields} value={v.id_column} label="观察 ID 列（可选）"
          onChange={id_column=>onChange({...v,id_column})}/>
      </>}
      {v.task_type === 'roc' && <>
        <AnalysisColumnField fields={fields} value={v.outcome_column} label="二元结局列"
          onChange={outcome_column=>onChange({...v,outcome_column,positive:null,negative:null})}/>
        <AnalysisColumnField fields={fields} value={v.score_column} label="冻结评分列" numeric
          onChange={score_column=>onChange({...v,score_column,direction:null,score_kind:null})}/>
        {choose('评分方向',v.direction,{higher_is_positive:'越高越阳性',lower_is_positive:'越低越阳性'},
          direction=>onChange({...v,direction}))}
        {choose('评分类型',v.score_kind,{probability:'概率（0 至 1）',general:'一般评分'},
          score_kind=>onChange({...v,score_kind}))}
        {text('评分来源',v.score_source,score_source=>onChange({...v,score_source}))}
        {text('评分版本',v.score_version,score_version=>onChange({...v,score_version}))}
        {text('评分形成方式',v.formation,formation=>onChange({...v,formation}))}
        {text('结局时间窗',v.outcome_time,outcome_time=>onChange({...v,outcome_time}))}
        {choose('评估数据角色',v.evaluation_role,{unknown:'尚不确定',external_validation:'外部验证',
          held_out_validation:'留出验证',apparent_exploratory:'表观 / 探索评估'},
          role=>onChange({...v,evaluation_role:role ?? 'unknown',independence_confirmed:false}))}
      </>}
      {v.task_type === 'survival' && <>
        <AnalysisColumnField fields={fields} label="个体 ID 列" value={v.id_column} onChange={id_column=>onChange({...v,id_column})}/>
        <AnalysisColumnField fields={fields} label="随访时间列" value={v.time_column} numeric
          onChange={(time_column,time_unit)=>onChange({...v,time_column,time_unit})}/>
        <AnalysisColumnField fields={fields} label="事件状态列" value={v.status_column}
          onChange={status_column=>onChange({...v,status_column,event:null,censored:null})}/>
        <AnalysisColumnField fields={fields} label="分组列（可选）" value={v.group_column}
          onChange={group_column=>onChange({...v,group_column,groups:[]})}/>
        {text('时间单位',v.time_unit,time_unit=>onChange({...v,time_unit}),80)}
        {text('时间起点',v.time_origin,time_origin=>onChange({...v,time_origin}))}
      </>}
    </div>
    {(v.task_type === 'roc' || v.task_type === 'regression' && v.method === 'logistic') &&
      <BinaryCodes binding={binding} column={v.outcome_column} first={v.positive} second={v.negative}
        onChange={(positive,negative)=>onChange({...v,positive,negative})}/>}
    {v.task_type === 'regression' && <ModelCovariates fields={fields} items={v.covariates} binding={binding}
      onChange={covariates=>onChange({...v,covariates})}/>}
    {v.task_type === 'survival' && <>
      <BinaryCodes survival binding={binding} column={v.status_column} first={v.event} second={v.censored}
        onChange={(event,censored)=>onChange({...v,event,censored})}/>
      {v.group_column && <SurvivalGroups column={v.group_column} binding={binding} groups={v.groups}
        onChange={groups=>onChange({...v,groups})}/>}
      <label><input type="checkbox" checked={v.noninformative_censoring}
        onChange={event=>onChange({...v,noninformative_censoring:event.target.checked})}/>
        {t('确认非信息性删失前提')}</label>
    </>}
    {v.task_type === 'roc' && <label><input type="checkbox" checked={v.independence_confirmed}
      onChange={event=>onChange({...v,independence_confirmed:event.target.checked})}/>
      {t('明确评分形成过程与评估样本关系；不自动训练或拆分数据')}</label>}
    <label><input type="checkbox" checked={v.assumptions.independent_units}
      onChange={event=>onChange({...v,assumptions:{...v.assumptions,independent_units:event.target.checked}})}/>
      {t('确认观察单位独立')}</label>
    <label><input type="checkbox" checked={v.assumptions.inference_confirmed}
      onChange={event=>onChange({...v,assumptions:{...v.assumptions,inference_confirmed:event.target.checked}})}/>
      {t('确认本方法推断前提')}</label>
    {!completeModelSelection(v) && <p className="warning-panel">{t('当前为待补充草稿，不能发布或执行统计。')}</p>}
  </fieldset>
}
