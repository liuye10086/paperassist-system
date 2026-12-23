import { useI18n } from '../../shared/i18n'
import type { AnalysisSelection } from '../analysis/analysisSelection'
import ComparisonSelectionSummary from '../analysis/ComparisonSelectionSummary'
import ModelSelectionSummary from '../analysis/ModelSelectionSummary'
import type { PlanCheck } from './analysisPlanApi'

export default function AnalysisSelectionSummary({selection, check}: {
  selection: AnalysisSelection
  check?: PlanCheck | null
}) {
  const {t} = useI18n()
  switch (selection.task_type) {
    case 'descriptive_boxplot':
      return <p>{t('数值列 {numeric}；分组列 {group}；声明单位 {unit}。', {
        numeric: selection.numeric_column, group: selection.group_column ?? t('不分组'), unit: selection.unit || t('未知'),
      })}</p>
    case 'group_comparison':
      return <ComparisonSelectionSummary value={selection}
        fields={check?.selected_fields.map(f => ({column:f.letter, name:f.name}))} groups={check?.selection_check?.groups}/>
    case 'correlation':
      return <p><strong>{selection.method === 'pearson' ? 'Pearson' : 'Spearman'}</strong> · {
        t(selection.mode === 'pair' ? '单对相关 / 散点图' : '探索矩阵 / 热力图')} · {selection.columns.join(t('、'))}</p>
    default:
      return <ModelSelectionSummary value={selection}/>
  }
}
