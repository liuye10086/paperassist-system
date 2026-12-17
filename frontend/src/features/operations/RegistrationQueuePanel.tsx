import { Fragment, useState } from 'react'
import { useI18n } from '../../shared/i18n'
import { DateValue, Filters, Pagination, ReadState, Table } from './OperationsCommon'
import {
  accountReviewNames, accountRoleName, queryUrl, useOperationsRead,
  type AccountReviewStatus, type Page, type RegistrationSummary,
} from './operationsApi'

const reviewStatuses = ['all', 'pending', 'approved', 'rejected'] as const
const headers = ['称呼', '邮箱', '单位或团队', '申请时间', '角色', '审核状态', '操作']
type Props = { active: boolean; onForbidden: () => void }
type History = {
  note: string
  decision: { status: AccountReviewStatus; reason: string; reviewer_email: string; reviewed_at: number } | null
}

function ApplicationDetails({ userId, active, onForbidden }: Props & { userId: string }) {
  const { t } = useI18n()
  const read = useOperationsRead<History>(`/api/v1/admin/users/${encodeURIComponent(userId)}/registration`, onForbidden, active)
  const decision = read.data?.decision
  return <tr><td colSpan={headers.length}>
    <ReadState {...read} />
    {read.data && <dl className="operations-facts">
      <div><dt>{t('申请说明')}</dt><dd>{read.data.note || t('未填写')}</dd></div>
      {decision && <>
        <div><dt>{t('审核人')}</dt><dd>{decision.reviewer_email || t('未知')}</dd></div>
        <div><dt>{t('审核时间')}</dt><dd><DateValue value={decision.reviewed_at} /></dd></div>
        <div><dt>{t('审核意见')}</dt><dd>{decision.reason || t('未填写')}</dd></div>
      </>}
    </dl>}
  </td></tr>
}

export default function RegistrationQueuePanel({ active, onForbidden }: Props) {
  const { t } = useI18n()
  const [status, setStatus] = useState<AccountReviewStatus | 'all'>('all')
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState('')
  const url = queryUrl('/api/v1/admin/registrations', filters, page, { review_status: status })
  const read = useOperationsRead<Page<RegistrationSummary>>(url, onForbidden, active)
  function changePage(next: number) {
    setPage(next)
    setSelected('')
  }

  return <section className="admin-account-panel" aria-label={t('申请历史')}>
    <p>{t('历史申请仅供查阅。新用户验证邮箱后即可注册。')}</p>
    <div className="admin-account-toolbar">
      <div className="review-status-filters" role="group" aria-label={t('审核状态')}>
        {reviewStatuses.map(value => <button key={value} type="button" aria-pressed={status === value}
          onClick={() => { setStatus(value); changePage(1) }}>
          {t(value === 'all' ? '全部' : accountReviewNames[value])}
        </button>)}
      </div>
      <div className="admin-account-filters">
        <Filters fields={[{ key: 'q', label: '申请邮箱', maxLength: 254 }]}
          onApply={value => { setFilters(value); changePage(1) }} applyLabel="搜索" />
        <button type="button" onClick={read.reload} disabled={read.loading}>{t('刷新')}</button>
      </div>
    </div>
    <Table headers={headers}>
      {read.data?.items.map(item => {
        const expanded = selected === item.user_id
        return <Fragment key={item.user_id}>
          <tr>
            <td>{item.display_name}</td>
            <td>{item.email}</td>
            <td>{item.organization || t('未填写')}</td>
            <td><DateValue value={item.submitted_at} /></td>
            <td>{t(item.role ? accountRoleName(item.role) : '未分配')}</td>
            <td><span className="status-badge registration-status" data-status={item.review_status}>{t(accountReviewNames[item.review_status])}</span></td>
            <td><button type="button" aria-expanded={expanded} onClick={() => setSelected(expanded ? '' : item.user_id)}>
              {t(expanded ? '收起申请' : '查看申请')}
            </button></td>
          </tr>
          {expanded && <ApplicationDetails userId={item.user_id} active={active} onForbidden={onForbidden} />}
        </Fragment>
      })}
      {!read.data?.items.length && <tr><td colSpan={headers.length}>
        <ReadState {...read} empty={read.data?.items.length === 0} />
      </td></tr>}
    </Table>
    <div className="admin-account-pager">
      {read.data && <Pagination page={page} total={read.data.total} size={read.data.page_size} onChange={changePage} />}
    </div>
  </section>
}
