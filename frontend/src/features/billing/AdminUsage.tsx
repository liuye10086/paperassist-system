import ActionToast from '../../shared/components/ActionToast'
import { useRef, useState } from 'react'
import { createArtifactSubmission, type ArtifactSubmission } from '../../shared/api/artifactSubmission'
import { useI18n } from '../../shared/i18n'
import { taskNames, statusNames } from '../tasks/taskTypes'
import { callStatusNames } from '../operations/usageLabels'
import { provenanceNames, useOperationsList, usd } from '../operations/operationsApi'
import { adminBase, useBillingAction } from './api'
import { adminPath, minorUnits, priceLabels, type AdminProps, type Totals, type Usage } from './adminContracts'
import type { Page } from './contracts'
import { UsageSummary } from './AdminStats'
import { BillingPager, ReadResult } from './OrderDetails'

const reasons = { billed: '项目扣减', overrun: '超额由平台承担', failed: '任务失败', correction: '自动纠错',
  free: '免付费', running: '任务进行中', pending: '待核实', invalid: '无效调用' }
const status = { actual: '实际费用', estimated: '估算费用', pending: '待核实' }

export default function AdminUsage({ active, onForbidden, userId, projectId, onChange }: Pick<AdminProps, 'active' | 'onForbidden'> & {
  userId?: string; projectId?: string; onChange: () => void
}) {
  const { t, locale } = useI18n()
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState('')
  const [saved, setSaved] = useState(false)
  const url = adminPath('usage', { user_id: userId, project_id: projectId }, page)
  const read = useOperationsList<Page<Usage> & { usage: Totals }>(url, onForbidden, active, undefined, JSON.stringify([userId, projectId]))
  return <section aria-busy={read.loading}>
    <h3>{t('消耗明细')}</h3>
    {saved && <ActionToast onDismiss={() => setSaved(false)}>{t('已保存费用核对记录。')}</ActionToast>}
    {!read.data ? <ReadResult error={read.error} retry={read.reload} /> : <>
      <UsageSummary totals={read.data.usage} />
      {!read.data.total && <p className="muted">{t('暂无调用记录。')}</p>}
      {read.data.items.map(call => <article className="admin-billing-item" key={call.call_id} inert={read.loading}>
        <div className="billing-row"><strong>{call.model}</strong>
          <span className="billing-chip">{Object.hasOwn(status, call.cost_status) ? t(status[call.cost_status]) : t('未知')}</span>
          {call.reason !== 'pending' && <span>{Object.hasOwn(reasons, call.reason) ? t(reasons[call.reason]) : t('未知')}</span>}
          <time>{new Date(call.created_at).toLocaleString(locale)}</time>
        </div>
        {call.cost_status === 'pending' && <p className="muted">{t('待核实，以下仅列已知费用。')}</p>}
        <dl className="operations-facts">
          <div><dt>{t('项目')}</dt><dd>{call.project_name ?? '—'}<small>{call.user_email}</small></dd></div>
          <div><dt>{t('操作者')}</dt><dd>{call.actor_email ?? (call.actor_id ? t('已删除账号') : '—')}</dd></div>
          <div><dt>{t('业务任务')}</dt><dd>{t(taskNames[call.task_type as keyof typeof taskNames] ?? '未知')} · {t(statusNames[call.task_status as keyof typeof statusNames] ?? '未知')}</dd></div>
          <div><dt>{t('输入 / 缓存输入 / 输出 Token')}</dt><dd>{call.input_tokens ?? '—'} / {call.cached_input_tokens ?? '—'} / {call.output_tokens ?? '—'}</dd></div>
          <div><dt>{t('模型成本')}</dt><dd>{t(call.cost_status === 'pending' && !call.cost_micro_usd ? '待核实' : usd(call.cost_micro_usd))}</dd></div>
          <div><dt>{t('项目实际扣减')}</dt><dd>{t(usd(call.charged_micro_usd))}</dd></div>
          <div><dt>{t('平台承担费用')}</dt><dd>{t(call.cost_status === 'pending' && !call.platform_micro_usd ? '待核实' : usd(call.platform_micro_usd))}</dd></div>
        </dl>
        <details><summary>{t('调用和定价依据')}</summary>
          <dl className="operations-facts">
            <div><dt>{t('调用来源')}</dt><dd>{t(provenanceNames[call.provider_provenance as keyof typeof provenanceNames] ?? '来源未知')} · {t(callStatusNames[call.status] ?? '未知')}</dd></div>
            <div><dt>{t('估算费用')}</dt><dd>{t(usd(call.estimated_cost_micro_usd))}</dd></div>
            <div><dt>{t('已核实 Token 费用')}</dt><dd>{t(usd(call.actual_token_micro_usd))}</dd></div>
            <div><dt>{t('已核实工具费用')}</dt><dd>{t(usd(call.actual_tool_micro_usd))}</dd></div>
            {Object.entries(priceLabels).map(([key, label]) => <div key={key}><dt>{t(label)}</dt>
              <dd>{key === 'tool_micro_usd' ? call.tool_micro_usd ?? '—' : call.price_snapshot?.[key as keyof typeof call.price_snapshot] ?? '—'}</dd></div>)}
          </dl>
          <small>{t('Token 单价为微美元/百万 Token，工具单价为微美元/次。')}</small>
        </details>
        {!['completed','failed'].includes(call.status) ? <small>{t('仅已结束的调用可核对费用。')}</small>
          : call.provider_object_id || call.tool_object_id ? <button type="button" aria-expanded={!read.loading && selected === call.call_id}
          onClick={() => {
            setSelected(value => value === call.call_id ? '' : call.call_id)
            setSaved(false)
          }}>{t('核对费用')}</button> : <small>{t('缺少可关联的渠道回执。')}</small>}
        {!read.loading && selected === call.call_id && ['completed','failed'].includes(call.status) && <Reconcile key={call.expected_revision} call={call} onForbidden={onForbidden} saved={() => {
          setSelected('')
          setSaved(true)
          read.reload()
          onChange()
        }} />}
      </article>)}
      <BillingPager label="消耗明细分页" data={read.data} loading={read.loading} change={value => { setSelected(''); setPage(value) }} />
    </>}
  </section>
}

function Reconcile({ call, onForbidden, saved }: { call: Usage; onForbidden: () => void; saved: () => void }) {
  const { t } = useI18n()
  const [component, setComponent] = useState(call.provider_object_id ? 'token' : 'tool')
  const submission = useRef<ArtifactSubmission | null>(null)
  const { run, busy, error, setError } = useBillingAction(onForbidden)
  const receipt = component === 'token' ? call.provider_object_id : call.tool_object_id
  return <form className="admin-billing-form" onSubmit={event => {
    event.preventDefault()
    const inputs = new FormData(event.currentTarget)
    const amount = minorUnits(String(inputs.get('amount')), 6)
    if (amount === null) { setError('实际费用须为非负数，最多六位小数。'); return }
    const body = {
      component, expected_revision: call.expected_revision, provider_object_id: receipt,
      amount_micro_usd: amount, evidence_kind: inputs.get('kind'), evidence_reference: String(inputs.get('reference')).trim(),
      evidence_sha256: String(inputs.get('hash')).trim().toLowerCase(),
    }
    if (submission.current?.body !== JSON.stringify(body)) submission.current = createArtifactSubmission(body)
    void run(adminBase + '/usage/' + encodeURIComponent(call.call_id) + '/reconcile',
      { ...body, event_key: submission.current.key }, saved)
  }}>
    <label>{t('费用类型')}<select value={component} disabled={busy} onChange={event => setComponent(event.target.value)}>
      {call.provider_object_id && <option value="token">Token</option>}
      {call.tool_object_id && <option value="tool">{t('工具')}</option>}</select></label>
    <label>{t('实际费用（美元）')}<input name="amount" inputMode="decimal" required disabled={busy} /></label>
    <label>{t('核对依据')}<select name="kind" disabled={busy}>
      <option value="provider_statement">{t('服务商账单')}</option><option value="provider_support">{t('服务商支持记录')}</option>
    </select></label>
    <label>{t('凭证引用')}<input name="reference" autoComplete="off" required maxLength={256} disabled={busy} /></label>
    <label>{t('凭证 SHA-256')}<input name="hash" required pattern="[a-fA-F0-9]{64}" autoComplete="off" disabled={busy} /></label>
    <button type="submit" disabled={busy || !receipt}>{t('保存实际费用')}</button>
    <p className="muted">{t('只填写凭证引用与摘要，不要粘贴密钥或原始账单。')}</p>
    {error && <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}
  </form>
}
