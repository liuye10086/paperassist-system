import DetailDialog from '../../shared/components/DetailDialog'
import { translate, useI18n } from '../../shared/i18n'
import { protocolLabel } from '../../shared/i18n/protocolLabels'
import CopyReference from './CopyReference'
import { DateValue } from './OperationsCommon'
import { storageNames, type RecoveryReceipt, type StorageInventory, type StorageUsage } from './storageTypes'

export function StorageSize({ bytes }: { bytes?: number | null }) {
  if (bytes == null) return translate('未知')
  if (bytes < 1024) return translate('{count} 字节', { count: bytes })
  const units = ['KiB', 'MiB', 'GiB', 'TiB', 'PiB']
  let index = 0
  let value = bytes / 1024
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index++
  }
  return Number(value.toFixed(2)) + ' ' + units[index]
}

export function StorageStatus({ value }: { value?: string }) {
  const state = value ?? 'unknown'
  const text = state === 'deferred' ? translate('未核对') : protocolLabel(storageNames, state, '未知')
  return <span className="status-badge storage-status" data-state={state}>{text}</span>
}

export function StorageOverview({ data }: { data: StorageUsage }) {
  const { t } = useI18n()
  const { disk, quota } = data
  const used = disk.total_bytes && disk.free_bytes != null && disk.free_bytes >= 0 && disk.free_bytes <= disk.total_bytes
    ? disk.total_bytes - disk.free_bytes : null
  return <section className="usage-dashboard storage-overview" aria-label={t('存储概览')}>
    <dl className="usage-highlights">
      <div><dt>{t('已用资产')}</dt><dd><StorageSize bytes={data.usage_bytes} /></dd></div>
      <div><dt>{t('预留资产')}</dt><dd><StorageSize bytes={data.reserved_bytes} /></dd></div>
      <div><dt>{t('资产对象数')}</dt><dd>{data.object_count ?? t('未知')}</dd></div>
      <div><dt>{t('配额状态')}</dt><dd><StorageStatus value={data.status} /></dd></div>
    </dl>
    <div className="usage-breakdowns">
      <section>
        <header><h4>{t('磁盘空间')}</h4><StorageStatus value={disk.status} /></header>
        <dl>
          <div><dt>{t('可用空间')}</dt><dd><StorageSize bytes={disk.free_bytes} /></dd></div>
          <div><dt>{t('总容量')}</dt><dd><StorageSize bytes={disk.total_bytes} /></dd></div>
          <div><dt>{t('保护阈值')}</dt><dd><StorageSize bytes={disk.threshold_bytes} /></dd></div>
        </dl>
        {used != null && disk.total_bytes != null &&
          <progress aria-label={t('磁盘已用空间')} max={disk.total_bytes} value={used} />}
        {disk.status !== 'sufficient' && <small>{t('磁盘不足或无法测量时拒绝新增写入；现有读取继续遵循原权限。')}</small>}
        <small>{t('测量时间')} <DateValue value={disk.measured_at} /></small>
      </section>
      <section>
        <header><h4>{t('存储账本')}</h4><StorageStatus value={data.reconciliation_status} /></header>
        <dl>
          <div><dt>{t('未知预留')}</dt><dd>{data.unknown_reservation_count ?? t('未知')}</dd></div>
          <div><dt>{t('未知对象')}</dt><dd>{data.unknown_object_count ?? t('未知')}</dd></div>
          <div><dt>{t('无法归属的控制记录')}</dt><dd>{data.unattributed_intent_count ?? t('未知')}</dd></div>
        </dl>
        {quota?.limit_bytes != null && <div className="storage-inline">
          <span><StorageSize bytes={data.usage_bytes + data.reserved_bytes} /> / <StorageSize bytes={quota.limit_bytes} /></span>
          <StorageStatus value={quota.mode} />
          <small>{t('配额修订：{revision}', { revision: quota.revision })}</small>
        </div>}
        <small>{t(data.reconciliation_status === 'deferred' ? '更新时间' : '账本核对时间')} <DateValue value={data.reconciled_at} /></small>
      </section>
    </div>
    <div className="storage-inline">
      <span>{t('保留策略')}</span><StorageStatus value={data.retention_policy} /><StorageStatus value={data.cleanup_status} />
      <DetailDialog trigger={t('统计口径与范围')} title={t('统计口径与范围')} className="usage-scope-dialog">
        <p>{t('统计范围为应用资产文件；数据库正文不计入资产配额。')}</p>
        <p>{t('资产、备份和历史记录默认持续保留，不自动删除。')}</p>
        <p>{t('80% 提醒；100% 在强制模式拒绝新增写入。降低配额不删除已有资料。')}</p>
        <p>{t('磁盘不足或无法测量时拒绝新增写入；现有读取继续遵循原权限。')}</p>
      </DetailDialog>
    </div>
  </section>
}

export function InventoryReport({ inventory }: { inventory: StorageInventory | null }) {
  const { t } = useI18n()
  if (!inventory) return <p className="storage-empty">{t('尚无盘点记录；不能推断为零。')}</p>
  return <div className="usage-dashboard">
    <div className="storage-inline">
      <StorageStatus value={inventory.status} />
      <DateValue value={inventory.scanned_at} />
      <small>{t(inventory.coverage === 'asset_files' ? '覆盖：资产文件；不含数据库正文。'
        : inventory.coverage === 'not_started' ? '覆盖：盘点尚未开始。' : '覆盖范围未知。')}</small>
    </div>
    {inventory.error_code === 'storage_control_directory_unsafe' &&
      <p className="warning-panel">{t('控制目录不安全，本次盘点未开始。')}</p>}
    <dl className="usage-highlights">
      <div><dt>{t('盘点对象数')}</dt><dd>{inventory.physical_object_count ?? t('未知')}</dd></div>
      <div><dt>{t('资产大小')}</dt><dd><StorageSize bytes={inventory.physical_bytes} /></dd></div>
      <div><dt>{t('未知对象')}</dt><dd>{inventory.unknown_count ?? t('未知')}</dd></div>
      <div><dt>{t('未知大小')}</dt><dd><StorageSize bytes={inventory.unknown_bytes} /></dd></div>
      <div><dt>{t('盘点失败次数')}</dt><dd>{inventory.scan_failure_count ?? t('未知')}</dd></div>
    </dl>
  </div>
}

export function RecoveryReport({ receipt }: { receipt: RecoveryReceipt }) {
  const { t } = useI18n()
  const { backup, restore } = receipt
  const available = receipt.status === 'available'
  return <section className="usage-dashboard storage-recovery" aria-label={t('恢复回执')}>
    <header className="storage-inline">
      <span className="status-badge storage-status" data-state={receipt.status}>
        {t(available ? '恢复回执可用' : '恢复回执不可用')}
      </span>
      {available && receipt.synthetic_only && <strong>{t('仅合成夹具验证范围')}</strong>}
      <small>{t('备份无限期保留。')}</small>
    </header>
    <div className="usage-breakdowns">
      <section>
        <header><h4>{t('备份点')}</h4><StorageStatus value={available ? backup.status : undefined} /></header>
        {available && <div className="storage-inline">
          <DateValue value={backup.finished_at} />
          {backup.consistency_id && <CopyReference label="备份记录" value={backup.consistency_id} />}
        </div>}
      </section>
      <section>
        <header><h4>{t(receipt.synthetic_only === false ? '隔离恢复核验' : '实际恢复')}</h4>
          <StorageStatus value={available ? restore.status : undefined} /></header>
        {available && <div className="storage-inline">
          <DateValue value={restore.finished_at} />
          <span>{t('验证结果')}</span><StorageStatus value={restore.verification} />
          {restore.duration_seconds != null && <span>{t('耗时（秒）')} {restore.duration_seconds}</span>}
        </div>}
      </section>
    </div>
    {available && restore.verification === 'passed' && backup.sequence_count != null &&
      <small>{t('核验范围（备份时点）：{tables} 张表、{sequences} 个序列、{files} 个附件文件。', {
        tables: backup.table_count ?? t('未知'), sequences: backup.sequence_count, files: backup.asset_count ?? t('未知'),
      })}</small>}
  </section>
}
