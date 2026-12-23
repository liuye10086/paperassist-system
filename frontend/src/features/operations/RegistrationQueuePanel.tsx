import { useState } from 'react'
import DetailDialog from '../../shared/components/DetailDialog'
import { useI18n } from '../../shared/i18n'
import { DateValue, Filters, Pagination, ReadState, Table } from './OperationsCommon'
import {
  accountReviewNames, accountRoleName, queryUrl, useOperationsList, useOperationsRead,
  type AccountReviewStatus, type Page, type RegistrationSummary,
} from './operationsApi'

const reviewStatuses = ['all', 'pending', 'approved', 'rejected'] as const
const headers = ['称呼', '邮箱', '单位或团队', '申请时间', '角色', '审核状态', '操作']
type Props = { active: boolean; onForbidden: () => void }
type History = {
  review_status: AccountReviewStatus
  note: string
  decision: { status: AccountReviewStatus; reason: string; reviewer_email: string; reviewed_at: number } | null
}

function ReviewStatus({ status }: { status: AccountReviewStatus }) {
  const { t } = useI18n()
  return <span className="status-badge registration-status" data-status={status}>{t(accountReviewNames[status])}</span>
}

function ApplicationDetails({ item, onForbidden }: { item: RegistrationSummary; onForbidden: () => void }) {
  const { t } = useI18n()
  const read = useOperationsRead<History>(`/api/v1/admin/users/${encodeURIComponent(item.user_id)}/registration`, onForbidden)
  const decision = read.data?.decision
  if (read.error) return <ReadState {...read} />
  return <dl aria-busy={read.loading}>
    <div><dt>{t('审核状态')}</dt><dd><ReviewStatus status={read.data?.review_status ?? item.review_status} /></dd></div>
    <div><dt>{t('申请说明')}</dt><dd>{read.data ? read.data.note || t('未填写') : <ReadState {...read} />}</dd></div>
    {(decision || (read.loading && item.review_status !== 'pending')) && <>
      <div><dt>{t('审核人')}</dt><dd>{decision && (decision.reviewer_email || t('未知'))}</dd></div>
      <div><dt>{t('审核时间')}</dt><dd>{decision && <DateValue value={decision.reviewed_at} />}</dd></div>
      <div><dt>{t('审核意见')}</dt><dd>{decision && (decision.reason || t('未填写'))}</dd></div>
    </>}
  </dl>
}

export default function RegistrationQueuePanel({ active, onForbidden }: Props) {
  const { t } = useI18n()
  const [status, setStatus] = useState<AccountReviewStatus | 'all'>('all')
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [page, setPage] = useState(1)
  const url = queryUrl('/api/v1/admin/registrations', filters, page, { review_status: status })
  const read = useOperationsList<Page<RegistrationSummary>>(url, onForbidden, active)

  return <section className="admin-account-panel registration-list" aria-label={t('申请历史')}>
    <div className="admin-account-toolbar">
      <div className="admin-status-filters" role="group" aria-label={t('审核状态')}>
        {reviewStatuses.map(value => <button key={value} type="button" aria-pressed={status === value}
          onClick={() => { setStatus(value); setPage(1) }}>
          {t(value === 'all' ? '全部' : accountReviewNames[value])}
        </button>)}
      </div>
      <div className="admin-account-filters">
        <Filters fields={[{ key: 'q', label: '申请邮箱', maxLength: 254 }]}
          onApply={value => { setFilters(value); setPage(1) }} applyLabel="搜索" />
        <button type="button" onClick={read.reload} disabled={read.loading}>{t('刷新')}</button>
      </div>
    </div>
    <Table headers={headers} refreshing={read.loading && !!read.data}>
      {read.data?.items.map(item => <tr key={item.user_id}>
        <td>{item.display_name}</td>
        <td data-label={t(headers[1])}>{item.email}</td>
        <td data-label={t(headers[2])}>{item.organization || t('未填写')}</td>
        <td data-label={t(headers[3])}><DateValue value={item.submitted_at} /></td>
        <td data-label={t(headers[4])}>{t(item.role ? accountRoleName(item.role) : '未分配')}</td>
        <td data-label={t(headers[5])}><ReviewStatus status={item.review_status} /></td>
        <td>{active && <DetailDialog className="registration-details" trigger={t('查看申请')}
          title={t('申请详情')} description={`${item.display_name} · ${item.email}`}>
          <ApplicationDetails item={item} onForbidden={onForbidden} />
        </DetailDialog>}</td>
      </tr>)}
      {!read.data?.items.length && <tr><td colSpan={headers.length}>
        <ReadState {...read} empty={read.data?.items.length === 0} />
      </td></tr>}
    </Table>
    <div className="admin-account-pager">
      {read.data && <Pagination page={read.data.page ?? page} total={read.data.total} disabled={read.loading} size={read.data.page_size} onChange={setPage} />}
    </div>
  </section>
}
