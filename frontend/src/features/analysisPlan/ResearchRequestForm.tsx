import {useRef} from 'react'
import {researchOutputDefault} from './researchOutputDefault'
import type {AnalysisSelection} from '../analysis/analysisSelection'
import { useI18n } from '../../shared/i18n'
import './researchRequest.css'
import { observationLabels, researchFieldLabels, type ObservationStructure, type ResearchRequest } from './researchRequest'

export type StudySuggestion = {version:number; value:ResearchRequest}

type Props = {
  independentField?: boolean
  selection?: AnalysisSelection
  value: ResearchRequest
  onChange: (value: ResearchRequest) => void
  disabled: boolean
  suggestion?: StudySuggestion
}

export default function ResearchRequestForm({value, onChange, disabled, selection, independentField=false, suggestion}:Props) {
  const { t } = useI18n()
  const question = useRef<HTMLTextAreaElement>(null)
  return <div className="research-request-form">
    {suggestion && <div className="analysis-actions">
      <button type="button" disabled={disabled} onClick={()=>{
        onChange(suggestion.value)
        question.current?.focus()
      }}>{t('沿用 v{version} 的研究信息',{version:suggestion.version})}</button>
      <span className="muted">{t('只填写空白的研究问题、人群、设计和观察单位。请按当前数据核对，重新选择观察结构与分析参数。')}</span>
    </div>}
    <div className="analysis-field-grid"><label>{t('研究问题')}<textarea ref={question} aria-required value={value.question} rows={3} maxLength={4000} disabled={disabled} onChange={event => onChange({ ...value, question: event.target.value })} /></label>
      <label>{t('输出语言')}<select value={value.output_language} disabled={disabled} onChange={event => onChange({ ...value, output_language: event.target.value as ResearchRequest['output_language'] })}><option value="zh-CN">{t('中文')}</option><option value="en">{t('英文')}</option></select></label>
      {(['population', 'study_design', 'observation_unit'] as const).map(field => <label key={field}>{t(researchFieldLabels[field])}<textarea aria-required rows={2} value={value[field]} maxLength={2000} disabled={disabled} onChange={event => onChange({ ...value, [field]: event.target.value })} /></label>)}
      {!independentField && <label>{t('观察结构')}<select aria-required value={value.observation_structure} disabled={disabled} onChange={event => onChange({ ...value, observation_structure: event.target.value as ObservationStructure })}>{Object.entries(observationLabels).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}</select></label>}
      {(value.observation_structure === 'paired' || value.observation_structure === 'repeated' || value.relationship_description) && <label>{t('配对或重复测量关系')}<textarea aria-required={value.observation_structure === 'paired' || value.observation_structure === 'repeated'} rows={2} value={value.relationship_description} maxLength={2000} disabled={disabled} onChange={event => onChange({ ...value, relationship_description: event.target.value })} /></label>}
      <label>{t('输出要求（可选）')}<textarea rows={2} value={value.output_requirements} maxLength={2000} disabled={disabled} onChange={event => onChange({ ...value, output_requirements: event.target.value })} /></label>
    </div>
    <p className="muted">{t('研究问题保留原文；未填写的输出要求默认：{requirements}。',{requirements:t(researchOutputDefault(selection))})}</p>
    <p className="muted">{t('研究声明保留在本地。请按实际研究设计填写，模型不会代选统计前提。')}</p>
    <p className="muted">{t('新成果沿用已确认的任务语言；已保存历史成果保留原语言。')}</p>
  </div>
}
