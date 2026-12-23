import DetailDialog from '../../shared/components/DetailDialog'
import { apiError, useI18n } from '../../shared/i18n'
import CopyReference from './CopyReference'
import { DateValue } from './OperationsCommon'
import { accountReviewNames, accountRoleName, type Audit, type Log } from './operationsApi'

type Rows<T> = { items: T[]; headers: string[] }

const operationNames = new Map([
  ['admin/users', '账号管理'], ['admin/registrations', '申请历史'], ['admin/project-assignments', '项目分配'],
  ['admin/billing', '付费管理'], ['admin/mail', '邮件服务'], ['admin/tasks', '系统任务'], ['admin/usage', '用量统计'],
  ['admin/logs', '请求日志'], ['admin/metrics', '请求指标'], ['admin/audit', '操作审计'],
  ['admin/configurations', '配置治理'], ['admin/storage', '存储管理'], ['admin/runtime', '运行状态'],
  ['auth/login', '登录'], ['auth/logout', '退出登录'], ['auth/me', '当前账号'], ['auth/activity', '会话活动'],
  ['auth/captcha', '图形验证码'], ['auth/email-code', '邮箱验证码'], ['auth/preferences', '个人设置'],
  ['auth/change-password', '修改密码'], ['auth/reset-password', '重置密码'], ['auth', '账号验证'],
  ['projects', '项目管理'], ['assigned-projects', '项目分配'], ['project-create-requests', '创建项目'],
  ['tasks', '项目任务'], ['me/storage', '存储管理'], ['me/usage', '本人用量'], ['billing', '付费管理'],
  ['runtime', '运行状态'], ['ai', '模型调用'], ['excel', '表格处理'],
])
const methods = new Map([['GET', '查询'], ['POST', '提交'], ['PUT', '更新'], ['PATCH', '更新'], ['DELETE', '删除'], ['HEAD', '检查'], ['OPTIONS', '预检']])
const failures = new Map([[400, '请求内容有误'], [401, '需要登录'], [403, '权限不足'], [404, '未找到请求内容'],
  [409, '数据发生冲突'], [422, '请求内容有误'], [429, '请求过于频繁'], [503, '服务暂不可用']])

function operation(item: Log) {
  if (item.task_operation === 'resume') return '继续原任务'
  if (item.task_operation === 'retry' || item.route_template === '/api/v1/tasks/{task_id}/retry') return '重试原任务'
  if (!item.route_template) return '未匹配请求'
  const [area, section] = item.route_template.replace(/^\/api\/v1\//, '').split('/')
  return operationNames.get(area + '/' + section) ?? operationNames.get(area) ?? '其他请求'
}

function errorReason(item: Log) {
  if (!item.error_code && item.status < 400) return null
  const fallback = failures.get(item.status) ?? (item.status >= 500 ? '服务异常' : '失败原因待核查')
  return apiError({ code: item.error_code }, fallback)
}

function RequestStatus({ status }: { status: number }) {
  const { t } = useI18n()
  const group = Math.floor(status / 100)
  return <span className="status-badge http-status" data-code={group}>
    {t(group === 2 ? '成功' : group === 3 ? '重定向' : group >= 4 ? '失败' : '处理中')}
  </span>
}

function RequestDetails({ item }: { item: Log }) {
  const { t } = useI18n()
  const reason = errorReason(item)
  return <DetailDialog title={t('请求详情')} trigger={t('查看详情')} className="log-details">
    <dl>
      <div><dt>{t('时间')}</dt><dd><DateValue value={item.created_at} /></dd></div>
      <div><dt>{t('业务操作')}</dt><dd>{t(operation(item))}</dd></div>
      <div><dt>{t('请求类型')}</dt><dd>{t(methods.get(item.method) ?? '其他')} <RequestStatus status={item.status} /></dd></div>
      <div><dt>{t('耗时')}</dt><dd>{item.elapsed_ms} ms</dd></div>
      {reason && <div><dt>{t('失败原因')}</dt><dd>{t(reason)}</dd></div>}
    </dl>
    <div className="log-references">
      <CopyReference label="请求标识" value={item.request_id} />
      {item.user_id && <CopyReference label="用户标识" value={item.user_id} />}
      {item.task_id && <CopyReference label="任务标识" value={item.task_id} />}
      <CopyReference label="诊断信息" value={JSON.stringify({
        request_id: item.request_id, method: item.method, route: item.route_template, status: item.status,
        task_id: item.task_id, task_operation: item.task_operation, error_code: item.error_code,
      })} />
    </div>
  </DetailDialog>
}

export function RequestRows({ items, headers }: Rows<Log>) {
  const { t } = useI18n()
  return items.map((item, index) => {
    const reason = errorReason(item)
    return <tr key={`${item.request_id}:${index}`}>
      <td data-label={t(headers[0])}><DateValue value={item.created_at} /></td>
      <td data-label={t(headers[1])}>
        <strong>{t(operation(item))}</strong>
        {reason && <small className="log-error">{t(reason)}</small>}
      </td>
      <td data-label={t(headers[2])}>{t(methods.get(item.method) ?? '其他')}</td>
      <td data-label={t(headers[3])}><RequestStatus status={item.status} /></td>
      <td data-label={t(headers[4])}>{item.elapsed_ms} ms</td>
      <td><div className="log-actions">
        <CopyReference label="请求标识" value={item.request_id} />
        <RequestDetails item={item} />
      </div></td>
    </tr>
  })
}

function AuditState({ item, before = false }: { item: Audit; before?: boolean }) {
  const { t } = useI18n()
  const role = before ? item.before_role : item.after_role
  const active = before ? item.before_active : item.after_active
  const review = before ? item.before_review_status : item.after_review_status
  if (before && role === null && active === null) return <span className="log-absent">{t('创建前不存在')}</span>
  const activeName = active === true ? '启用' : active === false ? '停用' : '未知'
  const state = review ? t(accountReviewNames[review]) + ' / ' + t(role ? accountRoleName(role) : '未分配')
    : t(accountRoleName(role)) + ' / ' + t(activeName)
  return <span className="audit-state" data-current={!before} data-state={review ?? (active == null ? 'unknown' : active ? 'enabled' : 'disabled')}>{state}</span>
}

function AuditSource({ item }: { item: Audit }) {
  const { t } = useI18n()
  const source = t(item.source === 'cli' ? '命令行' : item.source === 'web' ? '管理后台' : '未知')
  const name = item.actor_email ?? item.operator
  return name ? <>{name}<small>{source}</small></> : <>{source}</>
}

const cliReasons = new Map([
  ['CLI bootstrap account', '初始化管理员账号'], ['CLI create account', '创建账号'],
  ['CLI admin_password_reset', '重置密码'], ['CLI account_enabled', '启用账号'], ['CLI account_disabled', '停用账号'],
])

function AuditReason({ item }: { item: Audit }) {
  const { t } = useI18n()
  if (item.source === 'web' && item.before_role && !item.before_review_status && !item.after_review_status
    && item.reason === '账号管理更新') return t(item.reason)
  const action = item.source === 'cli' && cliReasons.get(item.reason)
  return action ? t(action) : item.reason
}

function AuditDetails({ item }: { item: Audit }) {
  const { t } = useI18n()
  return <DetailDialog title={t('审计详情')} trigger={t('查看详情')} className="log-details">
    <dl>
      <div><dt>{t('生效时间')}</dt><dd><DateValue value={item.effective_at} /></dd></div>
      <div><dt>{t('来源 / 操作人')}</dt><dd><AuditSource item={item} /></dd></div>
      <div><dt>{t('目标账号')}</dt><dd>{item.target_email ?? t('已删除账号')}</dd></div>
      <div><dt>{t('变更前')}</dt><dd><AuditState item={item} before /></dd></div>
      <div><dt>{t('变更后')}</dt><dd><AuditState item={item} /></dd></div>
      <div><dt>{t('变更理由')}</dt><dd className="operations-reason"><AuditReason item={item} /></dd></div>
    </dl>
    <div className="log-references">
      <CopyReference label="目标账号标识" value={item.target_user_id} />
      {item.actor_user_id && <CopyReference label="操作者账号标识" value={item.actor_user_id} />}
      {item.request_id && <CopyReference label="请求标识" value={item.request_id} />}
    </div>
  </DetailDialog>
}

export function AuditRows({ items, headers }: Rows<Audit>) {
  const { t } = useI18n()
  return items.map(item => <tr key={item.id}>
    <td data-label={t(headers[0])}><DateValue value={item.effective_at} /></td>
    <td data-label={t(headers[1])}><AuditSource item={item} /></td>
    <td className="audit-target" data-label={t(headers[2])}>{item.target_email ?? t('已删除账号')}</td>
    <td data-label={t(headers[3])}><AuditState item={item} before /></td>
    <td data-label={t(headers[4])}><AuditState item={item} /></td>
    <td data-label={t(headers[5])}><span className="operations-reason"><AuditReason item={item} /></span></td>
    <td className="usage-action"><AuditDetails item={item} /></td>
  </tr>)
}
