import { useI18n } from '../../shared/i18n'
import type { TaskView } from './taskTypes'

type Labels = Record<string, readonly [string, string]>
const sections: Labels = {
  purpose: ['分析目的', 'Purpose'], data: ['使用数据', 'Data used'], methods: ['分析方法', 'Methods'],
  results: ['主要结果', 'Main findings'], interpretation: ['结果解释', 'Interpretation'], paper_text: ['论文描述文字', 'Manuscript text'],
}
const categories: Labels = {
  figure_context: ['图表与变量', 'figure and variable'], records: ['记录口径', 'record population'],
  method: ['分析方法', 'analysis method'], limitations: ['解释限制', 'limitation'],
  correlation: ['相关分析', 'correlation'], model: ['统计模型', 'statistical model'],
  projection: ['绘图投影', 'figure projection'], summary: ['统计汇总', 'summary statistic'],
  comparison: ['组间或配对比较', 'group or paired comparison'],
}
const rules: Labels = {
  missing_reference: ['缺少必需的事实引用。', 'A required fact reference is missing.'],
  unknown_reference: ['引用超出本次确认的事实范围。', 'A reference is outside the confirmed set of facts.'],
  unbound_number: ['发现没有引用固定事实的数值。', 'A number was written without a reference to a fixed fact.'],
  unsupported_claim: ['存在无法由已确认事实支持的表述。', 'A statement is unsupported by the confirmed facts.'],
  fact_binding: ['表述与所引用事实的口径不一致。', 'A statement does not match the scope of the fact it references.'],
  incomplete_sentence: ['存在不完整的句子。', 'A sentence is incomplete.'],
  language_mismatch: ['表述与所选语言不一致。', 'The text does not match the selected language.'],
  invalid_sections: ['六节内容缺失或格式不符合要求。', 'The six sections are incomplete or incorrectly formatted.'],
}

export default function ExplanationVerificationNotice({ task }: { task: TaskView }) {
  const { locale } = useI18n()
  if (task.task_type !== 'figure_explanation' || task.status !== 'failed' || task.error_code !== 'explanation_invalid') return null
  const receipt = task.execution_receipt
  if (receipt?.schema_version !== 1 || receipt.status !== 'failed' || receipt.error_code !== task.error_code) return null
  const value = receipt.explanation_verification
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const notice = value as Record<string, unknown>
  const en = locale === 'en'
  const label = (labels: Labels, key: unknown) =>
    typeof key === 'string' && Object.hasOwn(labels, key) ? labels[key][en ? 1 : 0] : undefined
  const rule = label(rules, notice.rule)
  if (!rule) return null
  const section = label(sections, notice.section)
  const factLabels = Array.isArray(notice.fact_categories) && notice.fact_categories.length <= Object.keys(categories).length
    ? [...new Set(notice.fact_categories.map(key => label(categories, key)).filter(Boolean))] : []
  const facts = factLabels.join(en ? ', ' : '、')
  const subject = en
    ? `${facts ? `the ${facts} facts` : ''}${section ? `${facts ? ' in ' : ''}${section}` : ''}`
    : `${section ? `“${section}”` : ''}${facts ? `${section ? '中的' : ''}${facts}事实` : ''}`
  const details = subject ? (en ? `Review ${subject}. ` : `需要核对${subject}。`) : ''
  return <p className="warning-panel">{details}{rule}</p>
}
