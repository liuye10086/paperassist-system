import DetailDialog from '../../shared/components/DetailDialog'
import PagedList from '../../shared/components/PagedList'
import {useI18n} from '../../shared/i18n'
import type {ModelResult} from './modelResult'

type RowAudit = Pick<ModelResult['row_audit'], 'included_rows' | 'excluded_rows'>

export default function SourceRowDetails({audit, comparison}: {audit: RowAudit; comparison?: boolean}) {
  const {t} = useI18n()
  const reasons: Record<string, string> = {
    selected_missing: comparison ? '所选测量或分组缺失' : '所选字段缺失',
    incomplete_pair: '缺少另一时点或终点值，整对排除',
    group_not_selected: '未纳入该组',
  }
  return <div className="analysis-actions">
    {audit.included_rows.length > 0 && <DetailDialog title={t('纳入的来源行')} trigger={t('查看纳入行（{count}）', {count: audit.included_rows.length})}>
      <PagedList items={audit.included_rows} searchText={String}>{rows =>
        <p>{t('纳入来源行：{rows}', {rows: rows.join(', ')})}</p>
      }</PagedList>
    </DetailDialog>}
    {audit.excluded_rows.length > 0 && <DetailDialog title={t('排除记录与来源坐标')} trigger={t('查看排除原因（{count}）', {count: audit.excluded_rows.length})}>
      <PagedList items={audit.excluded_rows} searchText={row=>[row.row,...row.coordinates].join(' ')}>{rows =>
        <ul>{rows.map(row => <li key={row.row}>{t('来源行 {row} · {coordinates} · {reason}', {
          row: row.row, coordinates: row.coordinates.join(', '), reason: t(reasons[row.reason] ?? '按分析规则排除'),
        })}</li>)}</ul>
      }</PagedList>
    </DetailDialog>}
  </div>
}
