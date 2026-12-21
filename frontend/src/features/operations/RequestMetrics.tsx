import { useState } from 'react'
import { useI18n } from '../../shared/i18n'
import { CoverageNote, ReadState } from './OperationsCommon'
import { provenanceNames, useOperationsList, type Metrics } from './operationsApi'
import ToolUsageCounts from './ToolUsageCounts'
import UsageFilters from './UsageFilters'

const fields = [
  ['requests', '请求数'], ['errors', '错误数'], ['rate_limited', '限流次数'], ['model_calls', '模型调用'],
  ['retry_requests', '重试请求'], ['resume_requests', '继续请求'],
  ['recovery_operation_unknown_requests', '恢复操作未知的请求'], ['tool_calls', '工具调用'],
] as const

type Props = { onForbidden: () => void; active?: boolean }

export default function RequestMetrics({ onForbidden, active = true }: Props) {
  const { t } = useI18n()
  const [filters, setFilters] = useState<Record<string, string>>({})
  const read = useOperationsList<Metrics>('/api/v1/admin/metrics?' + new URLSearchParams(filters), onForbidden, active)
  const data = read.data
  const basis = data && <>
    <p>{t('HTTP 请求包含被拒绝请求和幂等重放；重试、继续按已验证操作统计，不代表任务失败数或执行尝试数。')}</p>
    <p>{t('历史未记录或未通过校验的恢复操作保留未知，缺失不按零。')}</p>
    <p>{t('允许工具不代表实际执行；缺少证据不按零。')}</p>
  </>
  return <section className="usage-metrics" hidden={!active} aria-label={t('请求指标')}>
    <UsageFilters metrics filters={filters} apply={next => { setFilters(next); read.reload() }}
      loading={read.loading} reload={read.reload} />
    <ReadState {...read} />
    {data && <>
      <dl className="operations-facts">
        {fields.map(([key, label]) => <div key={key}>
          <dt>{t(label)}</dt>
          <dd>{key === 'tool_calls'
            ? t('已知执行 {known} 次；{count} 次调用的执行次数未知', {
              known: data.tool_calls, count: data.tool_calls_unknown_count ?? t('未知'),
            }) : data[key] ?? t('未知')}</dd>
        </div>)}
        <ToolUsageCounts value={data} />
        {Object.entries(data.model_calls_by_provenance ?? {}).map(([key, value]) => <div key={key}>
          <dt>{t(provenanceNames[key as keyof typeof provenanceNames] ?? '来源未知')}</dt><dd>{value}</dd>
        </div>)}
      </dl>
      <details className="usage-metrics-scope">
        <summary>{t('统计口径与范围')}</summary>
        {basis}<CoverageNote coverage={data.coverage} />
      </details>
    </>}
  </section>
}
