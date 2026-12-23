import { useCallback, useContext, useEffect, useId, useState, type ComponentProps } from 'react'
import { createPortal } from 'react-dom'
import { WorkspaceChromeContext } from '../../shared/components/WorkspaceChromeContext'
import ActionToast from '../../shared/components/ActionToast'
import { message, useI18n } from '../../shared/i18n'
import { WorkspaceFrame, WorkspaceIcon } from '../projects/WorkspaceShell'
import type { RegisterLeaveGuard } from '../projects/useDraftLeaveGuard'
import AccountsPanel from './AccountsPanel'
import ConfigurationsPanel from './ConfigurationsPanel'
import MailPanel from './MailPanel'
import LogsPanel from './LogsPanel'
import ProjectAssignmentsPanel from './ProjectAssignmentsPanel'
import RegistrationQueuePanel from './RegistrationQueuePanel'
import RuntimeStatus from './RuntimeStatus'
import StoragePanel from './StoragePanel'
import TasksPanel from './TasksPanel'
import UsagePanel from './UsagePanel'
import AdminBilling from '../billing/AdminBilling'

const pageNames = {
  reviews: '申请历史',
  mail: '邮件服务',
  accounts: '账号管理',
  permissions: '项目分配',
  billing: '付费管理',
  tasks: '系统任务',
  usage: '用量统计',
  logs: '运行日志',
  configurations: '配置治理',
  storage: '存储治理',
  runtime: '运行状态',
} as const
type Page = keyof typeof pageNames

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement

function validationError(field: Field) {
  const validity = field.validity
  if (validity.badInput) return field.type === 'number' ? '请填写有效的数字。' : '请填写完整的日期和时间。'
  if (validity.valueMissing) return '请填写此字段。'
  if (validity.typeMismatch && field.type === 'email') return '请填写格式正确的邮箱地址。'
  if (validity.tooShort && 'minLength' in field) return message('请至少填写 {min} 个字符。', { min: field.minLength })
  if (field instanceof HTMLInputElement) {
    if (validity.rangeUnderflow) return message('请输入不小于 {min} 的值。', { min: field.min })
    if (validity.rangeOverflow) return message('请输入不大于 {max} 的值。', { max: field.max })
    if (validity.stepMismatch) return message('请按 {step} 的步长输入数值。', { step: field.step || 1 })
    if (validity.patternMismatch && field.name === 'hash') return '请填写 64 位十六进制 SHA-256 值。'
  }
  return '请按要求填写此字段。'
}

const primaryPages = [['accounts', 'home'], ['reviews', 'file'], ['permissions', 'files'], ['billing', 'receipt']] as const
const toolPages = ['mail', 'tasks', 'usage', 'logs', 'configurations', 'storage', 'runtime'] as const

function addressPage(): Page {
  const value = window.location.hash.slice('#admin='.length)
  return window.location.hash.startsWith('#admin=') && Object.hasOwn(pageNames, value) ? value as Page : 'accounts'
}

export default function AdminWorkspace({ userId, active, onForbidden, onProject, registerLeaveGuard }: {
  userId: string
  active: boolean
  onForbidden: () => void
  onProject?: () => void
  registerLeaveGuard: RegisterLeaveGuard
}) {
  const { t } = useI18n()
  const chrome = useContext(WorkspaceChromeContext)
  const toolsId = useId()
  const rememberAddress = !onProject
  const [page, setPage] = useState<Page>(() => rememberAddress ? addressPage() : 'accounts')
  const [visited, setVisited] = useState<Page[]>([page])
  const [validation, setValidation] = useState<{ field: Field; error: string } | null>(null)
  const [toolsOpen, setToolsOpen] = useState(() => toolPages.some(value => value === page))
  const [logLink, setLogLink] = useState({ auditTarget: '', taskId: '', linkLabel: '', linkIntent: 0 })

  const showPage = useCallback((next: Page) => {
    setValidation(null)
    setPage(next)
    setVisited(pages => pages.includes(next) ? pages : [...pages, next])
    if (toolPages.some(value => value === next)) setToolsOpen(true)
  }, [])

  useEffect(() => {
    if (!rememberAddress) return
    const restorePage = () => showPage(addressPage())
    window.addEventListener('popstate', restorePage)
    window.addEventListener('hashchange', restorePage)
    return () => {
      window.removeEventListener('popstate', restorePage)
      window.removeEventListener('hashchange', restorePage)
    }
  }, [rememberAddress, showPage])

  function selectPage(next: Page) {
    showPage(next)
    if (rememberAddress && page !== next) window.history.pushState(null, '', `#admin=${next}`)
  }

  function openLogs(auditTarget: string, taskId: string, linkLabel: string) {
    setLogLink(link => ({ auditTarget, taskId, linkLabel, linkIntent: link.linkIntent + 1 }))
    selectPage('logs')
  }

  function renderNavigation(closeMenu: () => void) {
    function pageButton(value: Page, icon: ComponentProps<typeof WorkspaceIcon>['name']) {
      const label = t(pageNames[value])
      return <button key={value} type="button" className="workspace-nav-item" aria-label={label} title={label}
        aria-current={page === value ? 'page' : undefined} onClick={() => { selectPage(value); closeMenu() }}>
        <WorkspaceIcon name={icon} /><span className="sidebar-text">{label}</span>
      </button>
    }
    return <nav aria-label={t('管理员页面')}>
      {primaryPages.map(([value, icon]) => pageButton(value, icon))}
      <div className="workspace-nav-group admin-sidebar-tools">
        <button type="button" className="workspace-nav-item workspace-group-toggle" aria-label={t('运营工具')} title={t('运营工具')}
          aria-expanded={toolsOpen} aria-controls={toolsId} onClick={() => setToolsOpen(open => !open)}>
          <WorkspaceIcon name="chart" /><span className="sidebar-text">{t('运营工具')}</span>
          <span className="group-chevron sidebar-text" aria-hidden="true">›</span>
        </button>
        <div className="workspace-group-children" id={toolsId} hidden={!toolsOpen}>
          {toolPages.map(value => pageButton(value, 'file'))}
        </div>
      </div>
    </nav>
  }

  const shown = (name: Page) => active && page === name
  const pageHeading = <h1 className="admin-page-title visually-hidden">{t(pageNames[page])}</h1>
  const shared = { onForbidden, registerLeaveGuard }
  return <div hidden={!active}>
    {active && chrome?.navigation && createPortal(pageHeading, chrome.navigation)}
    <WorkspaceFrame className="admin-workbench" homeLabel="返回账号管理" onHome={() => selectPage('accounts')} navigation={renderNavigation}>
      <div className="operations-workspace" onInvalid={event => {
        // Keep native constraint checks, but use the application language for the first error.
        if (event.defaultPrevented) return
        const field = event.target
        if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement)) return
        event.preventDefault()
        if (field.form && field !== field.form.querySelector('input:invalid, select:invalid, textarea:invalid')) return
        field.focus()
        setValidation({ field, error: validationError(field) })
      }} onInput={() => { if (validation) setValidation(null) }}>
        {validation && createPortal(
          <ActionToast tone="error" onDismiss={() => setValidation(null)}>{t(validation.error)}</ActionToast>,
          validation.field.closest('dialog') ?? document.body,
        )}
        {!chrome?.navigation && pageHeading}
        {visited.includes('reviews') && <div hidden={!shown('reviews')}><RegistrationQueuePanel onForbidden={onForbidden} active={shown('reviews')} /></div>}
        {visited.includes('accounts') && <div hidden={!shown('accounts')}><AccountsPanel {...shared} userId={userId} active={shown('accounts')} onAudit={(id, email) => openLogs(id, '', email)} /></div>}
        {visited.includes('permissions') && <div hidden={!shown('permissions')}><ProjectAssignmentsPanel {...shared} active={shown('permissions')} /></div>}
        {visited.includes('billing') && <div hidden={!shown('billing')}><AdminBilling {...shared} active={shown('billing')} /></div>}
        {visited.includes('mail') && <div hidden={!shown('mail')}><MailPanel {...shared} active={shown('mail')} /></div>}
        {visited.includes('tasks') && <div hidden={!shown('tasks')}><TasksPanel {...shared} userId={userId} active={shown('tasks')} onProject={onProject} onLogs={(id, label) => openLogs('', id, label)} /></div>}
        {visited.includes('usage') && <div hidden={!shown('usage')}><UsagePanel {...shared} admin active={shown('usage')} /></div>}
        {visited.includes('logs') && <div hidden={!shown('logs')}><LogsPanel onForbidden={onForbidden} active={shown('logs')} {...logLink} /></div>}
        {visited.includes('configurations') && <div hidden={!shown('configurations')}><ConfigurationsPanel {...shared} active={shown('configurations')} /></div>}
        {visited.includes('storage') && <div hidden={!shown('storage')}><StoragePanel {...shared} admin active={shown('storage')} /></div>}
        {visited.includes('runtime') && <div hidden={!shown('runtime')}><RuntimeStatus onForbidden={onForbidden} active={shown('runtime')} /></div>}
      </div>
    </WorkspaceFrame>
  </div>
}
