import { useState } from 'react'
import { useI18n } from '../../shared/i18n'
import DetailDialog from '../../shared/components/DetailDialog'
import CopyReference from './CopyReference'
import { DateValue, Table } from './OperationsCommon'
import { groupNames, callStatusNames, reconciliationNames, usageGroupName } from './usageLabels'
import { ProvenanceView, SummaryView, UsageViewTabs } from './UsageSummaryView'
import { provenanceNames, usd, type Usage, type Call } from './operationsApi'

const unconfirmed = '外部提交结果尚未确认，请先核对已有回执，不能据此重新发送请求。'
type Group = Usage['groups'][number]
type TableProps = { data: Usage; admin: boolean; refreshing: boolean }

function GroupDetails({ group }: { group: Group }) {
  const [view, setView] = useState('summary')
  return <>
    <UsageViewTabs label="用量工作视图" items={[['summary', '综合汇总'], ['provenance', '来源口径']]}
      selected={view} onChange={setView} />
    {view === 'summary' ? <SummaryView admin summary={group.summary} /> : <ProvenanceView admin value={group.by_provenance} />}
  </>
}

export function UsageGroups({ data, admin, refreshing }: TableProps) {
  const { t, locale } = useI18n()
  const dimension = groupNames[data.group_by] ?? '模型'
  if (!admin) return <>
    <h3>{t('聚合明细')} · {t(dimension)}</h3>
    {!data.groups.length && <p>{t('没有符合筛选条件的记录。')}</p>}
    {data.groups.map(group => <details key={group.key}>
      <summary>{group.key ?? t('未知')} · {t('调用次数')} {group.summary.call_count}</summary>
      <SummaryView summary={group.summary} /><ProvenanceView value={group.by_provenance} />
    </details>)}
  </>
  const headers = [dimension, '调用次数', '总 Token', '估算费用（已知部分）', '已核对实际费用', '操作']
  return <Table headers={headers} refreshing={refreshing}>
    {data.groups.map(group => {
      const { summary } = group
      const tokens = summary.total_tokens
      const key = usageGroupName(data.group_by, group.key, data.group_labels, t, locale)
      return <tr key={group.key}>
        <td data-label={t(headers[0])}><strong>{key}</strong>
          {['user', 'project', 'task'].includes(data.group_by) && <CopyReference label={dimension + '标识'} iconOnly value={group.key} />}
        </td>
        <td data-label={t(headers[1])}>{summary.call_count.toLocaleString(locale)}</td>
        <td data-label={t(headers[2])}>{tokens ? tokens.known.toLocaleString(locale) : t('未知')}
          {!!tokens?.unknown_count && <small>{t('未知 {count} 次', { count: tokens.unknown_count })}</small>}</td>
        <td data-label={t(headers[3])}>{t(usd(summary.estimated_micro_usd))}
          {!!summary.estimated_unknown_count && <small>{t('未知 {count} 次', { count: summary.estimated_unknown_count })}</small>}</td>
        <td data-label={t(headers[4])}>{t(usd(summary.actual_micro_usd))}</td>
        <td className="usage-action"><DetailDialog className="usage-group-dialog" title={t('聚合明细') + ' · ' + key} trigger={t('查看详情')}>
          <GroupDetails group={group} />
        </DetailDialog></td>
      </tr>
    })}
    {!data.groups.length && <tr><td className="usage-empty" colSpan={headers.length}>{t('没有符合筛选条件的记录。')}</td></tr>}
  </Table>
}

function CallDetails({ item }: { item: Call }) {
  const { t } = useI18n()
  return <DetailDialog className="usage-call-dialog" trigger={t('查看详情')} title={t('调用详情')}
    description={item.model + ' · ' + t(provenanceNames[item.provider_provenance] ?? provenanceNames.unknown)}>
    {item.status === 'submission_unknown' && <p className="warning-panel">{t(unconfirmed)}</p>}
    <dl>
      <div><dt>{t('建立时间')}</dt><dd><DateValue value={item.created_at} /></dd></div>
      <div><dt>{t('用户')}</dt><dd>{item.user_email} <CopyReference label="用户标识" iconOnly value={item.user_id} /></dd></div>
      <div><dt>{t('调用状态 / 核对状态')}</dt><dd>{t(callStatusNames[item.status] ?? '未知')} / {t(reconciliationNames[item.reconciliation.status] ?? '未知')}</dd></div>
      <div><dt>{t('输入 Token')}</dt><dd>{item.input_tokens ?? t('未知')}</dd></div>
      <div><dt>{t('输出 Token')}</dt><dd>{item.output_tokens ?? t('未知')}</dd></div>
      <div><dt>{t('总 Token')}</dt><dd>{item.total_tokens ?? t('未知')}</dd></div>
      <div><dt>{t('估算费用')}</dt><dd>{t(usd(item.estimated_cost_micro_usd))}</dd></div>
      <div><dt>{t('实际费用')}</dt><dd>{t(usd(item.reconciliation.actual_micro_usd))}</dd></div>
    </dl>
    <div className="usage-references">
      <CopyReference label="调用记录" value={item.id} />
      <CopyReference label="项目标识" value={item.project_id} />
      <CopyReference label="任务标识" value={item.task_id} />
    </div>
  </DetailDialog>
}

export function UsageCalls({ data, admin, refreshing }: TableProps) {
  const { t, locale } = useI18n()
  const headers = admin
    ? ['建立时间', '用户', '模型 / 来源', '调用状态 / 核对状态', '总 Token', '估算费用', '实际费用', '操作']
    : ['调用标识 / 时间', '用户 / 项目 / 任务', '模型 / 来源', '调用状态 / 核对状态', '输入 / 输出 / 总 Token', '估算费用', '实际费用']
  return <>
    {!admin && <h3>{t('逐次调用')}</h3>}
    <Table headers={headers} refreshing={refreshing}>
      {data.items.map(item => <tr key={item.id}>
        <td data-label={t(headers[0])}><DateValue value={item.created_at} />
          {!admin && <small><CopyReference label="调用记录" value={item.id} /></small>}</td>
        <td data-label={t(headers[1])}>{item.user_email ?? <CopyReference label="用户标识" value={item.user_id} />}
          {!admin && <small><CopyReference label="项目标识" value={item.project_id} /><CopyReference label="任务标识" value={item.task_id} /></small>}</td>
        <td data-label={t(headers[2])}>{item.model}<small>{t(provenanceNames[item.provider_provenance] ?? provenanceNames.unknown)}</small></td>
        <td data-label={t(headers[3])}><span className={admin ? 'status-badge usage-call-status' : undefined} data-state={item.status}>
          {t(callStatusNames[item.status] ?? '未知')}</span>
          <small>{t(reconciliationNames[item.reconciliation.status] ?? '未知')}</small>
          {item.status === 'submission_unknown' && <small className="warning-panel">{t(unconfirmed)}</small>}</td>
        <td data-label={t(headers[4])}>{admin ? item.total_tokens?.toLocaleString(locale) ?? t('未知')
          : [item.input_tokens, item.output_tokens, item.total_tokens].map(n => n ?? t('未知')).join(' / ')}</td>
        <td data-label={t(headers[5])}>{t(usd(item.estimated_cost_micro_usd))}</td>
        <td data-label={t(headers[6])}>{t(usd(item.reconciliation.actual_micro_usd))}</td>
        {admin && <td className="usage-action"><CallDetails item={item} /></td>}
      </tr>)}
      {!data.items.length && <tr><td className="usage-empty" colSpan={headers.length}>{t('没有符合筛选条件的记录。')}</td></tr>}
    </Table>
  </>
}
