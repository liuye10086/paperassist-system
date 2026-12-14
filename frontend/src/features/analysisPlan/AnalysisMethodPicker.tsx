import {useI18n} from '../../shared/i18n'
import {comparisonDesign, comparisonMethods, initialComparison, initialCorrelation,
  type AnalysisSelection, type ComparisonMethod} from '../analysis/analysisSelection'
import {initialModelSelection, modelMethods, type ModelMethod} from '../analysis/modelSelection'
import {selectionMethod,type ExcelGoal} from '../analysis/excelGoals'
import type {Selection} from '../analysis/AnalysisSetup'

const methods = {
  descriptive:'描述统计＋箱线图', pearson:'Pearson', spearman:'Spearman',
  ...comparisonMethods, ...modelMethods,
}
type Method = keyof typeof methods

function selectMethod(method:Method, sheet:string, current:AnalysisSelection|null, descriptive?:Selection):AnalysisSelection {
  if (method === 'descriptive') {
    if (descriptive) return descriptive
    const first = current?.task_type === 'correlation' ? current.columns[0] : undefined
    const measure = current?.task_type === 'group_comparison' ? current.numeric_column : null
    return {task_type:'descriptive_boxplot', sheet_name:sheet, numeric_column:first ?? measure ?? '',
      unit:first && current?.task_type === 'correlation' ? current.units[first] : measure && current?.task_type === 'group_comparison' ? current.unit : '',
      group_column:null, missing_policy:'exclude_selected_missing'}
  }
  if (method === 'pearson' || method === 'spearman') {
    if (current?.task_type !== 'correlation') return {...initialCorrelation(sheet),method}
    return {...current,method,assumptions:{...current.assumptions,relationship_form:'unknown',inference_assumptions_confirmed:false}}
  }
  if (Object.hasOwn(comparisonMethods, method)) {
    const next = method as ComparisonMethod
    if (current?.task_type !== 'group_comparison' || current.design !== comparisonDesign(next)) {
      return initialComparison(sheet,next)
    }
    return {...current,method:next,assumptions:{...current.assumptions,distribution:'unknown',inference_confirmed:false}}
  }
  if (current?.task_type === 'regression' && (method === 'ols' || method === 'logistic')) {
    // A binary convention or continuous unit cannot be transferred to the other type of outcome.
    return {...current,method,outcome_column:null,positive:null,negative:null,outcome_unit:'',
      assumptions:{...current.assumptions,inference_confirmed:false}}
  }
  return initialModelSelection(sheet,method as ModelMethod)
}

type Props = {
  goal?: ExcelGoal
  value: AnalysisSelection|null
  sheet: string
  descriptive?: Selection
  disabled: boolean
  onChange: (value:AnalysisSelection)=>void
  onClear?: ()=>void
}

export default function AnalysisMethodPicker({goal,value,sheet,descriptive,disabled,onChange,onClear}:Props) {
  const {t} = useI18n()
  const selected = value ? selectionMethod(value) : ''
  const options = Object.keys(methods) as Method[]
  const option = (key:Method)=><option value={key} key={key}>{t(methods[key])}</option>
  return <label>{t('计划方法')}<select disabled={disabled} value={selected} onChange={event=>{
    const method = event.target.value
    if (!method) onClear?.()
    else onChange(selectMethod(method as Method,sheet,value,descriptive))
  }}>
    {(onClear || !value) && <option value="" disabled={!onClear}>{t('尚未明确方法')}</option>}
    {goal ? <>
      <optgroup label={t('客户需求 · {goal}',{goal:t(goal.label)})}>{goal.methods.map(option)}</optgroup>
      <optgroup label={t('其他方法')}>{options.filter(key=>!goal.methods.includes(key)).map(option)}</optgroup>
    </> : options.map(option)}
  </select></label>
}
