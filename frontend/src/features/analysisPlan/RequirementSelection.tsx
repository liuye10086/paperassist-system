import DelayedStatus from '../../shared/components/DelayedStatus'
import ResearchRequestForm, {type StudySuggestion} from './ResearchRequestForm'
import type {ExcelGoal} from '../analysis/excelGoals'
import type {ResearchRequest} from './researchRequest'
import {useEffect,useState,type ReactNode} from 'react'
import {fieldsFromProfile,readProfile} from '../analysis/analysisProfile'
import {fileBase} from '../datasetPreparation/preparationApi'
import type {PreparedDatasetAnalysisSource} from '../analysis/datasetSource'
import {useI18n} from '../../shared/i18n'
import type {AnalysisSelection} from '../analysis/analysisSelection'
import type {Selection} from '../analysis/AnalysisSetup'
import CorrelationSelectionForm from '../analysis/CorrelationSelectionForm'
import ComparisonSelectionForm from '../analysis/ComparisonSelectionForm'
import ModelSelectionForm from '../analysis/ModelSelectionForm'
import AnalysisColumnField, {type AnalysisField} from '../analysis/AnalysisColumnField'
import StatisticsDataRoles from '../analysis/StatisticsDataRoles'
import AnalysisMethodPicker from './AnalysisMethodPicker'

type Props = {
  projectId: string
  source: PreparedDatasetAnalysisSource
  value: AnalysisSelection|null
  onChange: (value: AnalysisSelection)=>void
  onClear?: ()=>void
  fields?: AnalysisField[]
  disabled?: boolean
  goal?: ExcelGoal
  descriptive?: Selection
  descriptiveFields?: ReactNode
  legacyMethod?: boolean
  editRoles?: boolean
}

// Independence of different pairs is distinct from independence of individual rows.
function independentRows(value:AnalysisSelection|null) {
  if (!value || value.task_type === 'descriptive_boxplot'
    || (value.task_type === 'group_comparison' && value.design === 'paired')) return null
  return value.task_type === 'correlation' ? value.assumptions.independent_observations : value.assumptions.independent_units
}

export function PlanFields({research,onResearch,suggestion,...props}:Props & {
  suggestion?:StudySuggestion
  research:ResearchRequest
  onResearch:(value:ResearchRequest)=>void
}) {
  const {t} = useI18n()
  const independent = independentRows(props.value)
  const structure = research.observation_structure
  const combined = independent !== null && (structure === 'unknown' || structure === 'independent')
  function update(next:AnalysisSelection) {
    const declared = independentRows(next)
    if (combined && declared !== null && declared !== independent && next.task_type === props.value?.task_type) {
      onResearch({...research,observation_structure:declared ? 'independent' : 'unknown'})
    }
    props.onChange(next)
  }
  return <>
    <RequirementSelection {...props} onChange={update}/>
    {independent !== null && !combined && <p className="warning-panel">{t('本方法要求独立观察。请核对观察结构，或改用符合研究设计的方法。')}</p>}
    <ResearchRequestForm suggestion={suggestion} selection={props.value ?? undefined} value={research} onChange={onResearch}
      independentField={combined && independent === (structure === 'independent')} disabled={!!props.disabled}/>
  </>
}

export default function RequirementSelection(props:Props) {
  if (!props.fields && props.editRoles) {
    return <TaskSelection key={props.source.dataset_id} {...props}/>
  }
  return <Editor {...props}/>
}

function TaskSelection(props:Props) {
  const {projectId,source:{file_id,sheet_name,dataset_id}} = props
  const {t} = useI18n()
  const [fields,setFields] = useState<AnalysisField[]>()
  const [failed,setFailed] = useState(false)
  const [attempt,retry] = useState(0)
  useEffect(()=>{
    let active = true
    const controller = new AbortController()
    readProfile(fileBase(projectId,file_id),sheet_name,dataset_id,controller)
      .then(profile=>{if (active) setFields(fieldsFromProfile(profile))})
      .catch(()=>{if (active) setFailed(true)})
    return ()=>{active=false;controller.abort()}
  },[projectId,file_id,sheet_name,dataset_id,attempt])
  if (failed) return <div role="alert">{t('字段信息不可用。')}{' '}
    <button type="button" onClick={()=>{setFailed(false);retry(n=>n+1)}}>{t('重试字段检查')}</button>
  </div>
  if (!fields) return <DelayedStatus>{t('正在检查整张工作表……')}</DelayedStatus>
  return <Editor {...props} fields={fields}/>
}

function Editor({projectId, source, value, onChange, onClear, fields=[],
  disabled=false, goal, descriptive, descriptiveFields, legacyMethod=false, editRoles=false}: Props) {
  const {t} = useI18n()
  return <>
    {!legacyMethod && <AnalysisMethodPicker goal={goal} value={value} sheet={source.sheet_name} descriptive={descriptive}
      onChange={onChange} onClear={onClear} disabled={disabled}/>}
    {value?.task_type === 'descriptive_boxplot' && (descriptiveFields ?? <div className="analysis-field-grid">
      <AnalysisColumnField label="数值列" numeric fields={fields} value={value.numeric_column} disabled={disabled}
        onChange={(column,unit)=>onChange({...value,numeric_column:column ?? '',unit})}/>
      <AnalysisColumnField label="分组列（可选）" fields={fields} value={value.group_column} disabled={disabled}
        onChange={column=>onChange({...value,group_column:column})}/>
      <label>{t('数值单位（可选）')}<input value={value.unit} disabled={disabled}
        onChange={e=>onChange({...value,unit:e.target.value})}/></label>
    </div>)}
    {value?.task_type === 'correlation' && <CorrelationSelectionForm showMethod={legacyMethod}
      value={value} fields={fields} onChange={onChange} disabled={disabled}/>}
    {value?.task_type === 'group_comparison' && <ComparisonSelectionForm projectId={projectId} source={source}
      value={value} fields={fields} onChange={onChange} disabled={disabled}/>}
    {value && (value.task_type === 'regression' || value.task_type === 'roc' || value.task_type === 'survival') &&
      <ModelSelectionForm projectId={projectId} source={source} value={value} fields={fields} onChange={onChange} disabled={disabled}/>}
    {editRoles && value && fields.length > 0 && <StatisticsDataRoles value={value.data_roles}
      paired={value.task_type === 'group_comparison' && value.design === 'paired'}
      fields={fields} disabled={disabled} onChange={roles=>{
        const next = {...value}
        if (roles) next.data_roles = roles
        else delete next.data_roles
        onChange(next)
      }}/>}
  </>
}
