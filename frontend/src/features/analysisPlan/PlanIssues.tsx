import DetailDialog from '../../shared/components/DetailDialog'
import PagedList from '../../shared/components/PagedList'
import { useI18n } from '../../shared/i18n'
import type { AnalysisSelection } from '../analysis/analysisSelection'
import type { PlanCheck, PlanIssue } from './analysisPlanApi'
import { longPairs, issueDescription, resolutionDescription, numericIssues } from './diagnostics'

const issueLabels: Record<string, string> = { comparison_sample_size:'比较样本量不足',comparison_input_limit:'比较输入超过规模限制',comparison_constant:'比较输入为常量',comparison_near_constant:'比较输入近常量',comparison_invalid_input:'比较输入无效',pair_id_missing:'配对 ID 缺失',pair_id_duplicate:'配对 ID 重复',pair_id_type:'配对 ID 类型无效',groups_missing:'参与组缺失',group_not_selected:'部分组未纳入', correlation_sample_size:'相关有效记录不足',correlation_input_limit:'相关输入超过规模限制',correlation_constant:'相关字段为常量',correlation_near_constant:'相关字段近常量',correlation_invalid_input:'相关输入无效', unit_conflict: '单位冲突', unit_unconfirmed: '单位未确认', numeric_precision: '数值精度不安全', outlier: '观察到异常值', partial_metrics: '部分指标不可计算', numeric_type: '数值列类型无效', group_type: '分组列类型无效', no_complete_records: '没有完整记录', too_many_groups: '分组过多', small_sample: '样本量较小', selected_missing: '所选字段存在缺失值', invalid_column: '字段无效', sheet_not_found: '工作表不存在', invalid_analysis_selection: '分析字段选择无效' }

type Props = {
  issues: PlanIssue[]
  fields: Pick<PlanCheck['selected_fields'][number], 'letter' | 'name' | 'declared_unit'>[]
  selection?: AnalysisSelection
  listed?: Record<string, string>
  resolutions: Record<string, string>
  onChange: (next: Record<string, string>) => void
  editable?: boolean
  disabled?: boolean
}

export default function PlanIssues({ issues, fields, selection, resolutions, listed, onChange, editable, disabled }: Props) {
  const { t } = useI18n()
  const byLetter = new Map(fields.map(field => [field.letter, field]))
  function unitGroup(item: PlanIssue) {
    if (item.code !== 'unit_unconfirmed' || item.severity !== 'warning' || !item.field
      || item.allowed_resolutions.length !== 1) return
    const unit = byLetter.get(item.field)?.declared_unit
    if (item.allowed_resolutions[0] === 'unknown' && unit?.status === 'unknown') return 'unknown'
    // Preserve exact labels: even a change in case can change the unit.
    if (item.allowed_resolutions[0] === 'declare_label' && unit?.status === 'label' && unit.value?.trim()) {
      return 'label:' + unit.value
    }
  }
  return issues.map(issue => {
    const key = unitGroup(issue)
    const group = key ? issues.filter(item => unitGroup(item) === key) : [issue]
    if (group[0] !== issue) return null
    const incompletePair = issue.code === 'selected_missing' && longPairs(selection)
    const title = t(incompletePair ? '配对不完整' : issueLabels[issue.code] ?? numericIssues[issue.code] ?? '字段检查未通过')
    const letters = group.map(item => item.field ?? t('数据区域')).join(t('、'))
    const fieldNames = group.map(item => {
      if (!item.field) return t('数据区域')
      const field = byLetter.get(item.field)
      const unit = issue.code === 'unit_unconfirmed' && field?.declared_unit.status === 'label'
        ? field.declared_unit.value : null
      return [item.field, field?.name, unit].filter(Boolean).join(' · ')
    }).join(t('、'))
    const treatment = listed?.[issue.id]
    const chosen = group.every(item => resolutions[item.id] === resolutions[issue.id]) ? resolutions[issue.id] : ''
    const label = t('处理：{issue}（{field}）', { issue: title, field: group.length > 1 ? fieldNames : letters })
    return <div key={issue.id} className={issue.severity === 'blocking' ? 'error-panel' : 'warning-panel'}>
      <p><strong>{title}</strong> · {fieldNames} · {group.reduce((sum,item) => sum + item.count, 0)}</p>
      {treatment !== 'unknown' && <p>{t(issueDescription(issue.code, issue.message, selection))}</p>}
      {issue.coordinates.length > 20
        ? <DetailDialog title={t('涉及的来源位置')} trigger={t('查看来源位置（{count}）', {count: issue.coordinates.length})} description={title}>
            <PagedList items={issue.coordinates}>{coordinates => <p>{coordinates.join(t('、'))}</p>}</PagedList>
          </DetailDialog>
        : issue.coordinates.length > 0 && <p>{incompletePair && t('涉及的来源位置')} {issue.coordinates.join(t('、'))}</p>}
      {issue.severity === 'warning' && (treatment ? <p>{t(resolutionDescription(issue.code, treatment, selection))}</p> : editable ? <label>{label}
        <select value={chosen ?? ''} disabled={disabled} onChange={e => {
          const next = { ...resolutions }
          for (const item of group) next[item.id] = e.target.value
          onChange(next)
        }}>
          <option value="">{t('请选择处理方式')}</option>
          {issue.allowed_resolutions.map(item => <option key={item} value={item}>{t(resolutionDescription(issue.code, item, selection))}</option>)}
        </select>
      </label> : chosen && <p>{t(resolutionDescription(issue.code, chosen, selection))}</p>)}
    </div>
  })
}
