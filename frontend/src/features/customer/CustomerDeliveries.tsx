import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import CustomerDownloadLink from './CustomerDownloadLink'
import DetailDialog from '../../shared/components/DetailDialog'
import PagedList from '../../shared/components/PagedList'
import {formatFileSize} from '../files/fileSize'
import { fileCountLabel, useI18n } from '../../shared/i18n'
import VersionLabel from '../../shared/VersionLabel'
import type { LeaveGuard, RegisterLeaveGuard } from '../projects/useDraftLeaveGuard'
import { deliveryLabels } from '../research-intake/contracts'
import { useResearchRead } from '../research-results/api'
import { useStepRead } from './useStepRead'
import CustomerFeedback from './CustomerFeedback'
import { customerBase, type DeliveryDetail, type DeliveryMember, type DeliverySummary } from './customerWorkspaceApi'

type DownloadTarget = { delivery_id: string } & ({ kind: 'package' } | { kind: 'member'; member_id: string })
type DeliveryList = { items: DeliverySummary[]; downloads?: Record<string, DownloadTarget> }
const historyPageSize = 3

type Props = {
  projectId: string
  initialSnapshotId?: string
  initialDeliveryId?: string
  onSelectSnapshot: (id: string | null) => void
  headingRef: RefObject<HTMLHeadingElement | null>
  showHeading?: boolean
  registerLeaveGuard: RegisterLeaveGuard
}

export default function CustomerDeliveries({ projectId, initialDeliveryId, initialSnapshotId, onSelectSnapshot, headingRef, showHeading = true, registerLeaveGuard }: Props) {
  const { t } = useI18n()
  const selected = initialSnapshotId ?? null
  const [history, setHistory] = useState<{ id: string; page: number }>()
  const returnDelivery = useRef<string | null>(null)
  const returnButton = useRef<HTMLButtonElement | null>(null)
  const read = useStepRead<DeliveryList>(customerBase(projectId) + '/deliveries', selected === null)
  const list = read.data ?? read.preview
  const deliveries = list?.items.filter(item => !initialDeliveryId || item.delivery_id === initialDeliveryId)
  useLayoutEffect(() => {
    if (!selected && returnDelivery.current) {
      (returnButton.current ?? headingRef.current)?.focus()
      returnDelivery.current = null
    }
  }, [selected, headingRef])
  if (selected) return <ReleasedDelivery key={selected} projectId={projectId} snapshotId={selected}
    expectedDeliveryId={initialDeliveryId} onBack={() => onSelectSnapshot(null)} registerLeaveGuard={registerLeaveGuard} />

  return <div className="customer-section customer-deliveries">
    <div className="customer-section-heading">
      <h1 ref={headingRef} tabIndex={-1} className={showHeading ? undefined : 'visually-hidden'}>{t('已发布交付')}</h1>
      <button type="button" aria-label={t('刷新交付')} disabled={read.loading} onClick={read.refresh}>{t('刷新')}</button>
    </div>
    {read.error && <p role="alert" className="error-panel">{t(read.error)}</p>}
    {!list && !read.error && <p className="visually-hidden" role="status">{t('正在读取已发布交付……')}</p>}
    {deliveries && !read.error && (deliveries.length === 0
      ? <p>{t(initialDeliveryId ? '此交付暂无已发布版本。' : '此项目暂无已发布交付。')}</p>
      : groupByDelivery(deliveries).map(([current, ...older]) => {
        const showHistory = history?.id === current.delivery_id
        const version = (delivery: DeliverySummary, isCurrent: boolean, page = 1) => <DeliveryVersion key={delivery.id}
          projectId={projectId} delivery={delivery} current={isCurrent} target={list?.downloads?.[delivery.id]}
          viewRef={button => { if (returnDelivery.current === delivery.id) returnButton.current = button }}
          onOpen={() => {
            if (!isCurrent) setHistory({ id: current.delivery_id, page })
            returnDelivery.current = delivery.id
            onSelectSnapshot(delivery.id)
          }} />
        const headingId = `customer-delivery-${current.id}`
        return <section key={current.id} className="customer-delivery-group" aria-labelledby={headingId} inert={read.loading || !!read.preview}>
          <header className="customer-delivery-group-heading">
            <h2 id={headingId}>{current.title}</h2>
            <span className="muted">{t(deliveryLabels[current.kind])}</span>
          </header>
          <ul className="customer-list">{version(current, true)}</ul>
          {older.length > 0 && <div className="customer-delivery-history">
            <button type="button" className="button-quiet" aria-expanded={showHistory}
              onClick={() => setHistory(showHistory ? undefined : { id: current.delivery_id, page: 1 })}>{t('历史版本')}</button>
            {showHistory && <PagedList items={older} pageSize={historyPageSize} initialPage={history.page}>
              {(rows, start) => <ul className="customer-list">{rows.map(item => version(item, false, 1 + start / historyPageSize))}</ul>}
            </PagedList>}
          </div>}
        </section>
      }))}
  </div>
}

// Published snapshots arrive newest first; keep that order, so each group starts with its current delivery.
function groupByDelivery(items: DeliverySummary[]) {
  const groups = new Map<string, DeliverySummary[]>()
  for (const item of items) {
    const versions = groups.get(item.delivery_id)
    if (versions) versions.push(item)
    else groups.set(item.delivery_id, [item])
  }
  return [...groups.values()]
}

function DeliveryVersion({ projectId, delivery, current, viewRef, onOpen, target }: {
  target?: DownloadTarget
  projectId: string
  delivery: DeliverySummary
  current: boolean
  viewRef: (button: HTMLButtonElement | null) => void
  onOpen: () => void
}) {
  const { t } = useI18n()
  const href = directDownload(projectId, delivery, target)
  const name = current ? delivery.title : `${delivery.title} ${t('第 {revision} 版', { revision: delivery.revision })}`
  return <li className="customer-delivery-row">
    <div className="customer-delivery-info">
      {!current && <strong>{delivery.title}</strong>}
      <p>
        <VersionLabel revision={delivery.revision} savedAt={delivery.published_at} />
        {current && <span className="version-label-current">{t('最新版')}</span>}
        {' · '}<span>{fileCountLabel(delivery.member_count)}</span>
      </p>
    </div>
    <div className="customer-actions">
      <button type="button" className={current && !href ? 'button-primary' : 'button-accent'} aria-label={t('查看交付 {title}', { title: name })}
        ref={viewRef} onClick={onOpen}>{t(href ? '查看详情' : '查看并下载')}</button>
      {href && <CustomerDownloadLink href={href} ariaLabel={t('下载交付 {title}', { title: name })}>{t('下载')}</CustomerDownloadLink>}
    </div>
  </li>
}

function directDownload(projectId: string, delivery: DeliverySummary, target?: DownloadTarget) {
  if (!target || target.delivery_id !== delivery.delivery_id) return null
  const base = `${customerBase(projectId)}/deliveries/${encodeURIComponent(delivery.id)}`
  if (target.kind === 'package') return base + '/download'
  if (target.kind === 'member' && delivery.member_count === 1 && typeof target.member_id === 'string'
    && /^[A-Za-z0-9_-]+$/.test(target.member_id)) return `${base}/members/${target.member_id}/download`
  return null
}

function ReleasedDelivery({ projectId, snapshotId, expectedDeliveryId, onBack, registerLeaveGuard }: {
  projectId: string
  snapshotId: string
  expectedDeliveryId?: string
  onBack: () => void
  registerLeaveGuard: RegisterLeaveGuard
}) {
  const { t } = useI18n()
  const base = `${customerBase(projectId)}/deliveries/${encodeURIComponent(snapshotId)}`
  const read = useResearchRead<DeliveryDetail>(base, true, undefined, 0, {
    notFoundMessage: '此交付版本不可用，请返回交付列表查看已发布的版本。',
  })
  const mismatch = !!read.data && (read.data.id !== snapshotId ||
    !!expectedDeliveryId && read.data.delivery_id !== expectedDeliveryId)
  const delivery = mismatch ? null : read.data
  const heading = useRef<HTMLHeadingElement | null>(null)
  const backButton = useRef<HTMLButtonElement | null>(null)
  useLayoutEffect(() => { backButton.current?.focus() }, [])
  useLayoutEffect(() => {
    if (document.activeElement === backButton.current) heading.current?.focus()
  }, [delivery?.id, read.error])
  const feedbackGuard = useRef<LeaveGuard | null>(null)
  const registerFeedback = useCallback<RegisterLeaveGuard>((guard, isDirty) => {
    feedbackGuard.current = guard
    const unregister = registerLeaveGuard(guard, isDirty)
    return () => { feedbackGuard.current = null; unregister() }
  }, [registerLeaveGuard])

  return <div className="customer-section customer-deliveries">
    <div className="customer-section-heading">
      <button ref={backButton} type="button" className="button-accent" onClick={() => {
        if (feedbackGuard.current?.(true) !== false) onBack()
      }}>{t('返回交付列表')}</button>
      <button type="button" aria-label={t('刷新交付')} disabled={read.loading} onClick={() => read.refresh()}>
        {t('刷新')}
      </button>
    </div>
    {read.error && <p role="alert" className="error-panel">{t(read.error)}</p>}
    {mismatch && <p role="alert">{t('该交付版本与链接不匹配。')}</p>}
    {!read.data && !read.error && <p className="visually-hidden" role="status">{t('正在读取交付详情……')}</p>}
    {delivery && !read.error && <>
      <div className="customer-delivery-row customer-delivery-heading">
        <div className="customer-delivery-info">
          <span className="delivery-kicker">{t('交付概览')}</span>
          <h1 ref={heading} tabIndex={-1}>{delivery.title}</h1><p className="muted">
          <VersionLabel revision={delivery.revision} savedAt={delivery.published_at} />
          {' · '}{fileCountLabel(delivery.members.length)}
        </p></div>
        {delivery.package_url === base + '/download' && <div className="customer-actions">
          <CustomerDownloadLink href={delivery.package_url}>{t('下载交付包')}</CustomerDownloadLink>
        </div>}
      </div>
      <div className="delivery-content">
        <div className="delivery-files">
          <h2>{t('文件清单')}</h2>
          <DeliveryMembers base={base} members={delivery.members} label={t('交付文件')} />
        </div>
        <CustomerFeedback projectId={projectId} snapshotId={snapshotId} entries={delivery.feedback}
          onSaved={read.refresh} registerLeaveGuard={registerFeedback} />
      </div>
    </>}
  </div>
}

const formatLabels: Record<string, string> = {
  docx: 'Word', xlsx: 'Excel', pdf: 'PDF',
  png: '图片', jpg: '图片', jpeg: '图片', tif: '图片', tiff: '图片', svg: '图片',
  zip: 'ZIP 压缩包', csv: 'CSV 数据表', tsv: 'TSV 数据表',
}

/**
 * The files of one published snapshot, without feedback. A file is only offered for download when its address is
 * exactly the member address under `base`; `note` adds a line under a file name.
 */
export function DeliveryMembers({ base, members, label, note, onDownloaded }: {
  base: string
  members: DeliveryMember[]
  label: string
  note?: (member: DeliveryMember) => string | null
  onDownloaded?: (member: DeliveryMember) => void
}) {
  const { t, locale } = useI18n()
  return <PagedList items={members} pageSize={12}>{rows=><ul className="customer-list customer-card-list delivered-files" aria-label={label}>
    {rows.map(member => {
      const href = `${base}/members/${encodeURIComponent(member.id)}/download`
      const downloadable = href === member.download_url
      const format = member.format.toLowerCase()
      const image = downloadable && ['png', 'jpg', 'jpeg'].includes(format)
      const extra = note?.(member)
      return <li key={member.id} className="customer-delivery-member">
        <div className="customer-delivery-row">
          <span className="delivery-file-icon" data-format={format} aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
              <path d="M5 2h9l5 5v15H5ZM14 2v5h5"/>
              <path d={['xlsx','tsv','csv'].includes(format)?'M8 11h8v7H8zM8 14.5h8M11 11v7':'M8 11h8M8 14h8M8 17h5'}/>
            </svg>
          </span>
          <div className="customer-delivery-info"><strong>{member.name}</strong><p className="muted">
            {t(Object.hasOwn(formatLabels, format) ? formatLabels[format] : '文件')} · <span title={t('{count} 字节', { count: member.size_bytes.toLocaleString(locale) })}>{formatFileSize(member.size_bytes,locale,t)}</span>
            {extra && <> · {extra}</>}
          </p></div>
          {downloadable && <div className="customer-actions">
            {image && <DetailDialog title={member.name} trigger={t('预览图件')}>
              <ReleasedImage key={href} href={href} name={member.name} />
            </DetailDialog>}
            <CustomerDownloadLink href={href} filename={member.name} onDownloaded={onDownloaded && (() => onDownloaded(member))}
              ariaLabel={t('下载 {name}', { name: member.name })}>{t('下载文件')}</CustomerDownloadLink>
          </div>}
        </div>
      </li>
    })}
  </ul>}</PagedList>
}

function ReleasedImage({ href, name }: { href: string; name: string }) {
  const { t } = useI18n()
  const [failed, setFailed] = useState(false)
  return failed
    ? <p role="alert">{t('无法预览图件，请下载后查看。')}</p>
    : <img className="customer-delivery-image" src={href} alt={name} onError={() => setFailed(true)} />
}
