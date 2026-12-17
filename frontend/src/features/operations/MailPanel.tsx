import { useState } from 'react'
import { apiFetch } from '../../shared/api/client'
import { useI18n } from '../../shared/i18n'
import { authFailure, useAccountRequest } from '../auth/authRequests'
import { useCountdown } from '../auth/useCodeDelivery'
import useDraftLeaveGuard, { type RegisterLeaveGuard } from '../projects/useDraftLeaveGuard'
import { DateValue, Pagination, ReadState, Table } from './OperationsCommon'
import { useOperationsRead } from './operationsApi'

const base = '/api/v1/admin/mail'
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
  versions: { revision: number; operation: 'save' | 'rollback'; actor_user_id: string | null; created_at: string }[]
  stats: Record<'business' | 'test', Statistics>
  page_size: number
  total: number
  records: (Outcome & {
    request_id: string; recipient_mask: string; revision: number; purpose: Purpose
    language: Language; is_test: boolean; duration_ms: number | null; actor_user_id?: string | null
  })[]
}

function Result({ row }: { row: Outcome }) {
  const { t } = useI18n()
  return <>{t(outcomes[row.status])}{row.error_code && <small>{t(failures[row.error_code])}</small>}</>
}

function StatisticsTable({ data }: { data: Dashboard }) {
  const { t } = useI18n()
  return <>
    <h2>{t('近 30 天发送统计')}</h2>
    <Table headers={['邮件类型', '已受理', 'SMTP 已接受', '发送失败', '结果未知', 'SMTP 接受率']}>
      {(['business', 'test'] as const).map(group => {
        const stats = data.stats[group]
        return <tr key={group}>
          <td>{t(group === 'business' ? '业务邮件' : '测试邮件')}</td>
          <td>{stats.pending}</td><td>{stats.accepted}</td><td>{stats.failed}</td><td>{stats.unknown}</td>
          <td>{stats.acceptance_rate === null ? t('暂无数据') : (stats.acceptance_rate * 100).toFixed(2) + '%'}</td>
        </tr>
      })}
    </Table>
    <small>{t('接受率仅统计 SMTP 明确接受和明确失败的邮件。收件箱是否收到仍需另行确认。')}</small>
  </>
}

function Records({ data }: { data: Dashboard }) {
  const { t } = useI18n()
  return <>
    <h2>{t('发送记录')}</h2>
    <Table headers={['发送时间', '邮件类型', '邮件用途', '收件人', '请求编号', '模板版本', '耗时（毫秒）', '发送状态', '操作人']}>
      {data.records.map(row => <tr key={row.request_id}>
        <td><DateValue value={row.created_at} /></td><td>{t(row.is_test ? '测试邮件' : '业务邮件')}</td>
        <td>{t(purposes[row.purpose])}<small>{row.language}</small></td><td>{row.recipient_mask}</td>
        <td>{row.request_id}</td><td>{row.revision}</td><td>{row.duration_ms ?? '—'}</td>
        <td><Result row={row} /></td><td>{row.actor_user_id ?? '—'}</td>
      </tr>)}
    </Table>
    {!data.records.length && <p>{t('没有符合筛选条件的记录。')}</p>}
  </>
}

export default function MailPanel({ active, onForbidden, registerLeaveGuard }: {
  active: boolean
  onForbidden: () => void
  registerLeaveGuard: RegisterLeaveGuard
}) {
  const { t, locale } = useI18n()
  const [page, setPage] = useState(1)
  const read = useOperationsRead<Dashboard>(page === 1 ? base : base + '?page=' + page, onForbidden, active)
  const { data } = read
  const [draft, setDraft] = useState<{ revision: number; settings: Settings } | null>(null)
  const [purpose, setPurpose] = useState<Purpose>('login')
  const [language, setLanguage] = useState<Language>(locale)
  const [preview, setPreview] = useState<Template | null>(null)
  const [notice, setNotice] = useState('')
  const [restore, setRestore] = useState(false)
  const { busy, run, error, setError } = useAccountRequest()
  const cooldown = useCountdown()
  useDraftLeaveGuard(registerLeaveGuard, !!draft, busy)
  if (!data) return <>
    <ReadState {...read} />
    {read.error && <button onClick={read.reload}>{t('刷新')}</button>}
  </>

  const revision = draft?.revision ?? data.revision
  const settings = draft?.settings ?? data.settings
  const template = settings.templates[purpose][language]
  const latest = data.smtp.latest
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
    edit({ templates: { ...settings.templates, [purpose]: {
      ...settings.templates[purpose], [language]: { ...template, ...value },
    } } })
  }
  function submit(action: 'preview' | 'test' | 'save' | 'rollback') {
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

  return <section className="configuration-panel" aria-label={t('邮件服务')}>
    <div className="admin-account-toolbar">
      <strong>{t('邮件配置版本 {version}', { version: data.revision })}</strong>
      <button type="button" disabled={busy} onClick={() => { clearMessages(); read.reload() }}>{t('刷新')}</button>
    </div>
    <dl className="operations-facts">
      <div><dt>{t('SMTP 发件地址')}</dt><dd>{data.smtp.sender_mask ?? '—'}</dd></div>
      <div><dt>{t('SMTP 配置')}</dt><dd>{t(data.smtp.configured ? '配置完整' : 'SMTP 尚未配置')}</dd></div>
      <div><dt>{t('验证码密钥')}</dt><dd>{t(data.otp_configured ? '配置完整' : '验证码密钥未配置')}</dd></div>
      <div><dt>{t('最近发送结果')}</dt><dd>{latest
        ? <><Result row={latest} /><small><DateValue value={latest.created_at} /></small></> : '—'}</dd></div>
    </dl>
    {(!data.smtp.configured || !data.otp_configured) &&
      <p role="alert" className="error-panel">{t('请在服务器配置 SMTP 和验证码密钥。密码登录仍可用。')}</p>}
    <StatisticsTable data={data} />
    <form onSubmit={event => { event.preventDefault(); submit('preview') }}>
      <h2>{t('验证码邮件模板')}</h2>
      <fieldset disabled={busy}>
        <label>{t('发件人名称')}<input required maxLength={60} value={settings.sender_name}
          onChange={event => edit({ sender_name: event.target.value })} /></label>
        <div className="configuration-fields">
          <label>{t('邮件用途')}<select value={purpose} onChange={event => { clearMessages(); setPurpose(event.target.value as Purpose) }}>
            {(Object.keys(settings.templates) as Purpose[]).map(key => <option key={key} value={key}>{t(purposes[key])}</option>)}
          </select></label>
          <label>{t('模板语言')}<select value={language} onChange={event => { clearMessages(); setLanguage(event.target.value as Language) }}>
            <option value="zh-CN">简体中文</option><option value="en">English</option>
          </select></label>
        </div>
        <label>{t('邮件主题')}<input required maxLength={120} value={template.subject} onChange={event => editTemplate({ subject: event.target.value })} /></label>
        <label>{t('邮件正文')}<textarea required maxLength={1500} rows={4} value={template.body} onChange={event => editTemplate({ body: event.target.value })} /></label>
        <small>{t('主题仅支持纯文本。正文须包含一次验证码变量，可使用有效秒数变量。')} <code>{'{code} · {ttl}'}</code></small>
      </fieldset>
      <fieldset disabled={busy}><legend>{t('验证码与发送限制')}</legend>
        <div className="configuration-fields">
          {(Object.keys(settings.policy) as Limit[]).map(key => <label key={key}>{t(limits[key])}
            <input type="number" aria-label={t(limits[key])} required step={1} min={data.bounds[key][0]} max={data.bounds[key][1]}
              value={settings.policy[key] || ''} onChange={event => edit({ policy: { ...settings.policy, [key]: Number(event.target.value) } })} />
            <small>{data.bounds[key].join(' – ')}</small>
          </label>)}
        </div>
      </fieldset>
      {stale && <p className="error-panel" role="alert">{t('邮件配置已更新，请刷新后核对。')}</p>}
      <div className="configuration-actions">
        <button type="submit" disabled={busy || stale}>{t('预览邮件')}</button>
        <button type="button" disabled={busy || stale || !draft || !preview} onClick={() => submit('save')}>{t('保存邮件配置')}</button>
        {draft && <button type="button" disabled={busy} onClick={() => { clearMessages(); setDraft(null) }}>{t('放弃邮件修改')}</button>}
      </div>
      {preview && <article className="operations-note" aria-live="polite"><strong>{preview.subject}</strong><pre>{preview.body}</pre></article>}
    </form>
    <p>{t('测试使用已保存的模板，仅向当前管理员发送示例内容，每分钟一次。')}</p>
    <div className="configuration-actions">
      <button type="button" disabled={busy || !!draft || !data.smtp.configured || !!cooldown.seconds} onClick={() => submit('test')}>
        {cooldown.seconds ? t('{seconds} 秒后可重试', { seconds: cooldown.seconds }) : t('发送测试邮件')}
      </button>
      <button type="button" disabled={busy || !!draft || !data.revision} onClick={() => setRestore(true)}>{t('恢复上一版')}</button>
      {restore && <>
        <button type="button" onClick={() => submit('rollback')}>{t('确认恢复')}</button>
        <button type="button" onClick={() => setRestore(false)}>{t('取消')}</button>
      </>}
    </div>
    {notice && <p role="status">{t(notice)}</p>}
    {error && <p role="alert" className="error-panel">{t(error)}</p>}
    <details><summary>{t('最近 20 次邮件配置变更')}</summary>
      {data.versions.map(item => <div key={item.revision} className="configuration-history">
        <strong>{item.revision}</strong><span>{t(item.operation === 'rollback' ? '恢复上一版' : '保存')}</span>
        <span>{item.actor_user_id ?? '—'}</span><DateValue value={item.created_at} />
      </div>)}
    </details>
    <Records data={data} />
    <Pagination page={page} total={data.total} size={data.page_size} onChange={setPage} disabled={busy} />
  </section>
}
