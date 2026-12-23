import ActionToast from '../../shared/components/ActionToast'
import { useState } from 'react'
import { apiFetch } from '../../shared/api/client'
import CopyReference from './CopyReference'
import DetailDialog from '../../shared/components/DetailDialog'
import { useI18n } from '../../shared/i18n'
import { authFailure, useAccountRequest } from '../auth/authRequests'
import { useCountdown } from '../auth/useCodeDelivery'
import useDraftLeaveGuard, { type RegisterLeaveGuard } from '../projects/useDraftLeaveGuard'
import { WorkspaceIcon } from '../projects/WorkspaceShell'
import { DateValue, Pagination, ReadState, Table } from './OperationsCommon'
import { useOperationsPage } from './operationsApi'
import './mailPanel.css'

const base = '/api/v1/admin/mail'
const views = [
  { id: 'overview', label: '服务概览', icon: 'chart' },
  { id: 'settings', label: '模板与限制', icon: 'file' },
  { id: 'history', label: '配置历史', icon: 'files' },
] as const
type View = typeof views[number]['id']
const purposes = {
  login: '登录或注册', bind: '首次验证邮箱', set_password: '首次设置密码', change_password: '修改密码',
  reset: '重置密码', change_old: '确认原邮箱', change_new: '确认新邮箱', assisted: '管理员协助换绑',
}
const limits = {
  ttl: '验证码有效期（秒）', cooldown: '重发间隔（秒）', max_errors: '单码最大错误次数',
  daily_limit: '每邮箱每日上限', ip_captcha: '同 IP 10 分钟内触发图形验证的次数',
  email_captcha: '同邮箱 15 分钟内触发图形验证的次数', ip_limit: '同 IP 15 分钟内上限',
}
const outcomes = { pending: '已受理', accepted: 'SMTP 已接受', failed: '发送失败', unknown: '结果未知' }
const historyHeaders = ['版本', '操作', '操作人', '变更时间']
const failures = {
  credentials: 'SMTP 凭据错误', tls: 'TLS 连接失败', timeout: 'SMTP 超时', connection: 'SMTP 连接异常',
  rejected: 'SMTP 拒收', quota: 'SMTP 配额不足', invalid_recipient: '收件地址无效', busy: '发送队列已满',
  not_configured: 'SMTP 尚未配置',
}
type Purpose = keyof typeof purposes
type Limit = keyof typeof limits
type Language = 'zh-CN' | 'en'
type Template = { subject: string; body: string }
type Settings = {
  sender_name: string
  policy: Record<Limit, number>
  templates: Record<Purpose, Record<Language, Template>>
}
type Outcome = { created_at: string; status: keyof typeof outcomes; error_code: keyof typeof failures | null }
type Statistics = Record<keyof typeof outcomes, number> & { acceptance_rate: number | null }
type Dashboard = {
  revision: number
  settings: Settings
  bounds: Record<Limit, [number, number]>
  smtp: { configured: boolean; sender_mask: string | null; latest: Outcome | null }
  otp_configured: boolean
  versions: { revision: number; operation: 'save' | 'rollback'; actor_mask?: string | null; created_at: string }[]
  stats: Record<'business' | 'test', Statistics>
  page_size: number
  total: number
  records: (Outcome & {
    request_id: string; recipient_mask: string; revision: number; purpose: Purpose
    language: Language; is_test: boolean; duration_ms: number | null; actor_mask?: string | null
  })[]
}

function Result({ row }: { row: Outcome }) {
  const { t } = useI18n()
  return <>
    <span className="status-badge mail-status" data-state={row.status}>{t(outcomes[row.status])}</span>
    {row.error_code && failures[row.error_code] && <small>{t(failures[row.error_code])}</small>}
  </>
}

function ServiceStatus({ data }: { data: Dashboard }) {
  const { t } = useI18n()
  const latest = data.smtp.latest
  return <dl className="mail-status-strip">
    <div><dt>{t('SMTP 发件地址')}</dt><dd>{data.smtp.sender_mask ?? '—'}</dd></div>
    {([['SMTP 配置', data.smtp.configured], ['验证码密钥', data.otp_configured]] as const).map(([label, ready]) =>
      <div key={label}><dt>{t(label)}</dt><dd>
        <span className="status-badge mail-status" data-state={ready ? 'accepted' : 'failed'}>{t(ready ? '配置完整' : '未配置')}</span>
      </dd></div>)}
    <div><dt>{t('最近发送结果')}</dt><dd>{latest
      ? <><Result row={latest} /><small><DateValue value={latest.created_at} /></small></> : '—'}</dd></div>
  </dl>
}

function StatisticsTable({ data }: { data: Dashboard }) {
  const { t } = useI18n()
  return <div className="mail-stats">
    <div className="mail-section-heading">
      <h2>{t('近 30 天发送统计')}</h2>
      <small>{t('接受率仅计 SMTP 明确接受或失败的邮件，不代表实际送达。')}</small>
    </div>
    <Table headers={['邮件类型', '已受理', 'SMTP 已接受', '发送失败', '结果未知', 'SMTP 接受率']}>
      {(['business', 'test'] as const).map(group => {
        const stats = data.stats[group]
        return <tr key={group}>
          <td>{t(group === 'business' ? '业务邮件' : '测试邮件')}</td>
          <td>{stats.pending}</td><td>{stats.accepted}</td><td className={stats.failed ? 'mail-failed' : undefined}>{stats.failed}</td><td>{stats.unknown}</td>
          <td>{stats.acceptance_rate === null ? <span className="muted">{t('暂无数据')}</span>
            : <strong>{(stats.acceptance_rate * 100).toFixed(2)}%</strong>}</td>
        </tr>
      })}
    </Table>
  </div>
}

function Records({ data, active, refreshing }: { data: Dashboard; active: boolean; refreshing: boolean }) {
  const { t } = useI18n()
  const headers = ['发送时间', '邮件类型', '邮件用途', '收件人', '耗时（毫秒）', '发送状态', '操作']
  return <div className="mail-records">
    <div className="mail-section-heading"><h2>{t('发送记录')}</h2><span className="mail-count">{data.total}</span></div>
    <Table headers={headers} refreshing={refreshing}>
      {data.records.map(row => <tr key={row.request_id}>
        <td data-label={t(headers[0])}><DateValue value={row.created_at} /></td>
        <td data-label={t(headers[1])}>{t(row.is_test ? '测试邮件' : '业务邮件')}</td>
        <td data-label={t(headers[2])}>{t(purposes[row.purpose])}<small>{t(row.language === 'en' ? '英语' : '简体中文')}</small></td>
        <td data-label={t(headers[3])}>{row.recipient_mask}</td>
        <td data-label={t(headers[4])}>{row.duration_ms ?? '—'}</td>
        <td data-label={t(headers[5])}><Result row={row} /></td>
        <td className="mail-detail-action">{active && <DetailDialog trigger={t('查看详情')} title={t('发送详情')} description={row.recipient_mask} className="mail-record-details">
          <dl>
            <div><dt>{t('发送时间')}</dt><dd><DateValue value={row.created_at} /></dd></div>
            <div><dt>{t('发送状态')}</dt><dd><Result row={row} /></dd></div>
            <div><dt>{t('邮件用途')}</dt><dd>{t(purposes[row.purpose])} · {t(row.language === 'en' ? '英语' : '简体中文')}</dd></div>
            <div><dt>{t('模板版本')}</dt><dd>{row.revision}</dd></div>
            {row.actor_mask && <div><dt>{t('操作人')}</dt><dd>{row.actor_mask}</dd></div>}
          </dl>
          <CopyReference label="请求编号" value={row.request_id} />
        </DetailDialog>}</td>
      </tr>)}
      {!data.records.length && <tr><td colSpan={headers.length}><div className="mail-empty">
        <WorkspaceIcon name="file" />{t('暂无发送记录')}
      </div></td></tr>}
    </Table>
  </div>
}

export default function MailPanel({ active, onForbidden, registerLeaveGuard }: {
  active: boolean
  onForbidden: () => void
  registerLeaveGuard: RegisterLeaveGuard
}) {
  const { t, locale } = useI18n()
  const [view, setView] = useState<View>('overview')
  const [page, setPage] = useState(1)
  const read = useOperationsPage<Dashboard>(page === 1 ? base : base + '?page=' + page, onForbidden, active, page, setPage)
  const { data } = read
  const [draft, setDraft] = useState<{ revision: number; settings: Settings } | null>(null)
  const [purpose, setPurpose] = useState<Purpose>('login')
  // Follow the interface until an administrator chooses or starts working on a specific template.
  const [selectedLanguage, setLanguage] = useState<Language | null>(null)
  const language = selectedLanguage ?? locale
  const [preview, setPreview] = useState<Template | null>(null)
  const [notice, setNotice] = useState('')
  const [restore, setRestore] = useState(false)
  const { busy: submitting, run, error, setError } = useAccountRequest()
  const busy = submitting || read.loading
  const [recordPage, setRecordPage] = useState(1)
  if (data && !read.loading && recordPage !== page) setRecordPage(page)
  const cooldown = useCountdown()
  useDraftLeaveGuard(registerLeaveGuard, !!draft, submitting)
  const toolbar = <div className="admin-account-toolbar mail-toolbar">
    <nav className="admin-status-filters" aria-label={t('邮件服务导航')}>
      {views.map(item => <button key={item.id} type="button" aria-pressed={view === item.id}
        onClick={() => { setView(item.id); setRestore(false) }}>
        <WorkspaceIcon name={item.icon} />{t(item.label)}
      </button>)}
    </nav>
    <div className="mail-actions">
      {draft && <span className="mail-draft">{t('有未保存的修改')}</span>}
      <button type="button" disabled={busy} onClick={() => { clearMessages(); read.reload() }}>{t('刷新')}</button>
    </div>
  </div>
  if (!data) return <section className="mail-panel" aria-label={t('邮件服务')}>
    {toolbar}
    <ReadState {...read} />
  </section>

  const revision = draft?.revision ?? data.revision
  const settings = draft?.settings ?? data.settings
  const template = settings.templates[purpose][language]
  const stale = revision !== data.revision

  function clearMessages() {
    setPreview(null)
    setRestore(false)
    setError('')
    setNotice('')
  }
  function edit(value: Partial<Settings>) {
    clearMessages()
    setDraft({ revision, settings: { ...settings, ...value } })
  }
  function editTemplate(value: Partial<Template>) {
    setLanguage(language)
    edit({ templates: { ...settings.templates, [purpose]: {
      ...settings.templates[purpose], [language]: { ...template, ...value },
    } } })
  }
  function submit(action: 'preview' | 'test' | 'save' | 'rollback') {
    if (action === 'preview') setLanguage(language)
    setNotice('')
    setRestore(false)
    void run(async signal => {
      const response = await apiFetch(base + '/' + action, {
        method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expected_revision: revision,
          ...((action === 'save' || action === 'preview') && { settings }),
          ...((action === 'test' || action === 'preview') && { language, purpose }),
        }),
      })
      const result = await response.json().catch(() => null)
      signal.throwIfAborted()
      if (response.status === 403) return onForbidden()
      if (!response.ok) {
        const failure = authFailure(response, result, '邮件操作未完成，请刷新后核对。')
        if (action === 'test') cooldown.start(failure.retry)
        setError(response.status === 409 ? '邮件配置已更新，请刷新后核对。'
          : response.status === 422 ? '请检查模板变量、发件人名称和限流参数。' : failure.text)
        return
      }
      if (action === 'preview' && typeof result?.subject === 'string' && typeof result.body === 'string') {
        setPreview(result)
        return
      }
      if (action === 'test' && result?.status) {
        cooldown.start(60)
        if (result.status === 'accepted') setNotice('SMTP 已接受测试邮件，请检查收件箱或垃圾邮件。')
        else setError('测试邮件未获确认，请查看发送记录。')
      } else if ((action === 'save' || action === 'rollback') && result?.revision === revision + 1) {
        setDraft(null)
        setPreview(null)
        setNotice(action === 'save' ? '邮件配置已保存。' : '已恢复上一版邮件配置。')
      } else {
        setError('邮件操作未完成，请刷新后核对。')
        return
      }
      setPage(1)
      read.reload()
    })
  }

  return <section className="mail-panel" aria-label={t('邮件服务')}>
    {toolbar}
    {(!data.smtp.configured || !data.otp_configured) &&
      <p role="alert" className="error-panel">{t('请在服务器配置 SMTP 和验证码密钥。密码登录仍可用。')}</p>}
    {notice && <ActionToast onDismiss={() => setNotice('')}>{t(notice)}</ActionToast>}
    {error && <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}
    {view === 'overview' && <>
      <ServiceStatus data={data} />
      <StatisticsTable data={data} />
      <Records data={data} active={active} refreshing={read.loading} />
      {data.total > data.page_size && <Pagination page={recordPage} total={data.total} size={data.page_size} onChange={setPage} disabled={busy} />}
    </>}
    {view === 'settings' && <form onSubmit={event => { event.preventDefault(); submit('preview') }}>
      <div className="mail-editor">
        <fieldset disabled={busy} className="mail-template">
          <legend>{t('验证码邮件模板')}</legend>
          <label>{t('发件人名称')}<input required maxLength={60} value={settings.sender_name}
            onChange={event => edit({ sender_name: event.target.value })} /></label>
          <div className="mail-selects">
            <label>{t('邮件用途')}<select value={purpose} onChange={event => { clearMessages(); setPurpose(event.target.value as Purpose) }}>
              {(Object.keys(settings.templates) as Purpose[]).map(key => <option key={key} value={key}>{t(purposes[key])}</option>)}
            </select></label>
            <label>{t('模板语言')}<select value={language} onChange={event => { clearMessages(); setLanguage(event.target.value as Language) }}>
              <option value="zh-CN">{t('简体中文')}</option><option value="en">English</option>
            </select></label>
          </div>
          <label>{t('邮件主题')}<input required maxLength={120} value={template.subject} onChange={event => editTemplate({ subject: event.target.value })} /></label>
          <label>{t('邮件正文')}<textarea required maxLength={1500} rows={5} value={template.body} onChange={event => editTemplate({ body: event.target.value })} /></label>
          <small>{t('主题不含花括号。正文须包含一个 {code}，可用 {ttl} 表示有效秒数。', { code: '{code}', ttl: '{ttl}' })}</small>
        </fieldset>
        <fieldset disabled={busy} className="mail-limits">
          <legend>{t('验证码与发送限制')}</legend>
          {(Object.keys(settings.policy) as Limit[]).map(key => <label key={key}>
            <span>{t(limits[key])}</span>
            <input type="number" aria-label={t(limits[key])} required step={1} min={data.bounds[key][0]} max={data.bounds[key][1]}
              value={settings.policy[key] || ''} onChange={event => edit({ policy: { ...settings.policy, [key]: Number(event.target.value) } })} />
            <small>{data.bounds[key].join(' – ')}</small>
          </label>)}
        </fieldset>
      </div>
      {stale && !error && <p className="error-panel" role="alert">{t('邮件配置已更新，请刷新后核对。')}</p>}
      {preview && <article className="mail-preview" aria-live="polite">
        <div className="mail-section-heading"><h2>{t('邮件预览')}</h2><small>{t(purposes[purpose])} · {t(language === 'en' ? '英语' : '简体中文')}</small></div>
        <strong>{preview.subject}</strong><pre>{preview.body}</pre>
      </article>}
      <div className="mail-editor-footer">
        <div className="mail-actions">
          <button type="button" disabled={busy || !!draft || !data.smtp.configured || !!cooldown.seconds} onClick={() => submit('test')}>
            {cooldown.seconds ? t('{seconds} 秒后可重试', { seconds: cooldown.seconds }) : t('发送测试邮件')}
          </button>
          <small>{t('使用已保存的模板，仅发给当前管理员，每分钟一次。')}</small>
        </div>
        <div className="mail-actions">
          {draft && <button type="button" className="button-quiet" disabled={busy} onClick={() => { clearMessages(); setDraft(null) }}>{t('放弃邮件修改')}</button>}
          <button type="submit" disabled={busy || stale}>{t('预览邮件')}</button>
          <button type="button" className="button-primary" disabled={busy || stale || !draft || !preview} onClick={() => submit('save')}>{t('保存邮件配置')}</button>
        </div>
      </div>
    </form>}
    {view === 'history' && <div className="mail-history">
      <div className="mail-history-actions">
        <span>{t('最近 20 次邮件配置变更')}</span>
        {restore ? <div className="mail-actions">
          <span>{t('恢复上一版将生成新版本。')}</span>
          <button type="button" onClick={() => setRestore(false)}>{t('取消')}</button>
          <button type="button" className="button-primary" onClick={() => submit('rollback')}>{t('确认恢复')}</button>
        </div> : <button type="button" disabled={busy || !!draft || !data.revision} onClick={() => setRestore(true)}>{t('恢复上一版')}</button>}
      </div>
      <Table headers={historyHeaders}>
        {data.versions.map(item => <tr key={item.revision}>
          <td data-label={t(historyHeaders[0])}>{item.revision}</td>
          <td data-label={t(historyHeaders[1])}>{t(item.operation === 'rollback' ? '恢复上一版' : '保存')}</td>
          <td data-label={t(historyHeaders[2])}>{item.actor_mask ?? '—'}</td>
          <td data-label={t(historyHeaders[3])}><DateValue value={item.created_at} /></td>
        </tr>)}
        {!data.versions.length && <tr><td colSpan={4}><div className="mail-empty"><WorkspaceIcon name="files" />{t('暂无变更记录')}</div></td></tr>}
      </Table>
    </div>}
  </section>
}
