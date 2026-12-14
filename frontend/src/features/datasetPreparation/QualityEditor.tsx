import PagedList from '../../shared/components/PagedList'
import { useEffect, useId, useState } from 'react'
import { safeError, useI18n } from '../../shared/i18n'
import { sameSource, type PreparedDatasetAnalysisSource } from '../analysis/datasetSource'
import { columnLetter, fileBase, isPreparedVersion, preparationRequest, type PreparedRows } from './preparationApi'
import { preparedStructure, type QualityRecipe, type QualitySheet } from './qualityApi'

export default function QualityEditor({ projectId, source, recipe, onChange, disabled = false, initialSheet }: { projectId: string; source: PreparedDatasetAnalysisSource; recipe: QualityRecipe; onChange: (value: QualityRecipe) => void; disabled?: boolean; initialSheet?: QualitySheet }) {
 const duplicatePolicyId = useId()
 const { t } = useI18n(); const [sheet, setSheet] = useState(initialSheet); const [start, setStart] = useState<number | null>(initialSheet ? firstRow(initialSheet.data_range) : null); const [previous, setPrevious] = useState<number[]>([]); const [rows, setRows] = useState<PreparedRows | null>(null); const [error, setError] = useState(''); const [retry, setRetry] = useState(0)
 const base = `${fileBase(projectId, source.file_id)}/prepared-dataset-versions/${encodeURIComponent(source.dataset_id)}`
 useEffect(() => { if (initialSheet) return; const controller = new AbortController(); let active = true
  preparationRequest(base, controller, (v): v is PreparedRows['dataset'] => isPreparedVersion(v, source.file_id) && sameSource(v.source, source), '整理版本读取失败，请重试。').then(v => { if (active) { const structure = preparedStructure(v); setSheet({ index: source.sheet_index, name: source.sheet_name, ...structure }); setStart(firstRow(structure.data_range)); setError('') } }).catch(cause => { if (active) setError(safeError(cause, '整理版本读取失败，请重试。')) })
  return () => { active = false; controller.abort() }
 }, [base, source, initialSheet, retry])
 useEffect(() => { if (start === null) return; const controller = new AbortController(); let active = true
  preparationRequest(`${base}/rows?start_row=${start}&limit=20`, controller, (v): v is PreparedRows => !!v && typeof v === 'object' && 'dataset' in v && isPreparedVersion(v.dataset, source.file_id) && sameSource(v.dataset.source, source) && 'start_row' in v && v.start_row === start && 'rows' in v && Array.isArray(v.rows), '整理数据行读取失败，请重试。').then(v => { if (active) { setRows(v); setError('') } }).catch(cause => { if (active) { setRows(null); setError(safeError(cause, '整理数据行读取失败，请重试。')) } })
  return () => { active = false; controller.abort() }
 }, [base, source, start, retry])
 const [recent, setRecent] = useState({row: 0, page: 1})
 function select(row: number, checked: boolean) {
  if (!checked) {
   onChange({...recipe, manual_exclusions: recipe.manual_exclusions.filter(item => item.row !== row)})
   return
  }
  const items = [...recipe.manual_exclusions, {row, reason: ''}].sort((a, b) => a.row - b.row)
  setRecent({row, page: Math.floor(items.findIndex(item => item.row === row) / 20) + 1})
  onChange({...recipe, manual_exclusions: items})
 }
 return <fieldset className="preparation-editor" disabled={disabled}><legend>{t('质量处理策略')}</legend>
 <p>{t('缺失值：不填补；分析仅按所选变量的完整记录或完整对规则处理。')}</p><p>{t('异常值：IQR 仅提示候选；默认保留，仅排除你明确选定且填写理由的源行。')}</p>
 <label htmlFor={duplicatePolicyId}>{t('重复值策略')}</label><select id={duplicatePolicyId} value={recipe.duplicate_policy} onChange={e => onChange({ ...recipe, duplicate_policy: e.target.value as QualityRecipe['duplicate_policy'] })}><option value="retain">{t('保留全部重复记录（默认）')}</option><option value="exact">{t('全部字段精确去重')}</option></select>
 <p className="muted">{t('按全部字段进行类型敏感比较；数值 1 与 1.0 等价，文本、数字和布尔值不同，文本区分大小写。缺格、空白及纯空白文本按缺失等价；全空行不自动去重。')}</p>
 <p>{t('执行顺序：手选排除 → 字段修剪 → 精确缺失标记 → 全字段精确去重。')}</p><p className="warning-panel">{t('关闭规则不会还原父版本已处理的单元格或已排除的行。恢复须从更早版本派生；结构修改请使用原始整理入口。')}</p>
 {sheet && <><p>{t('锁定父版本 v{version}；数据区域 {range}；字段和单位沿用父版本。', { version: source.dataset_version, range: sheet.data_range })}</p><PagedList items={recipe.fields}>{(fields, offset) => fields.map((field, i) => <div className="quality-field" key={field.column}><strong>{columnLetter(field.column)} · {sheet.fields.find(f => f.column === field.column)?.name}</strong><label><input type="checkbox" checked={field.trim_text} onChange={e => onChange({ ...recipe, fields: recipe.fields.map((f, index) => index === offset + i ? { ...f, trim_text: e.target.checked } : f) })} />{t('去除首尾空白 {column}', { column: columnLetter(field.column) })}</label><label><input type="checkbox" checked={field.missing_markers.length > 0} onChange={e => onChange({ ...recipe, fields: recipe.fields.map((f, index) => index === offset + i ? { ...f, missing_markers: e.target.checked ? [''] : [] } : f) })} />{t('启用缺失标记 {column}', { column: columnLetter(field.column) })}</label>{field.missing_markers.length > 0 && <label>{t('缺失标记 {column}（每行一个）', { column: columnLetter(field.column) })}<textarea value={field.missing_markers.join('\n')} onChange={e => onChange({ ...recipe, fields: recipe.fields.map((f, index) => index === offset + i ? { ...f, missing_markers: e.target.value.split('\n') } : f) })} /></label>}</div>)}</PagedList></>}
 <h5>{t('手选全行排除')}</h5><p>{t('选择跨页保留；每行必须填写理由，理由作为用户声明原样保存。')}</p>
 {error && <p role="alert">{t(error)} <button type="button" onClick={() => setRetry(n => n + 1)}>{t('重试')}</button></p>}
 {rows?.start_row === start && <><div className="structure-table-scroll"><table><caption>{t('可选源行（父版本当前保留记录）')}</caption><thead><tr><th>{t('选择')}</th><th>{t('原始行')}</th>{sheet?.fields.map(f => <th key={f.column}>{columnLetter(f.column)} · {f.name}</th>)}</tr></thead><tbody>{rows.rows.map(row => <tr key={row.row}><td><input type="checkbox" aria-label={t('排除源行 {row}', { row: row.row })} checked={recipe.manual_exclusions.some(item => item.row === row.row)} onChange={e => select(row.row, e.target.checked)} /></td><th>{row.row}</th>{sheet?.fields.map(field => <td key={field.column}>{String(row.cells.find(c => c.column === field.column)?.value ?? t('空值'))}</td>)}</tr>)}</tbody></table></div><div className="structure-pagination"><button type="button" disabled={!previous.length} onClick={() => { setStart(previous[previous.length - 1]); setPrevious(previous.slice(0, -1)); setRows(null) }}>{t('上一页可选源行')}</button><button type="button" disabled={!rows.has_more} onClick={() => { setPrevious([...previous, start!]); setStart(rows.next_start_row ?? rows.rows[rows.rows.length - 1].row + 1); setRows(null) }}>{t('下一页可选源行')}</button></div></>}
 <PagedList key={recent.row} items={recipe.manual_exclusions} initialPage={recent.page} pageSize={20}>
  {items => items.map(item => <div className="quality-reason" key={item.row}><label>{t('源行 {row} 的排除理由（用户声明）', { row: item.row })}<textarea maxLength={500} value={item.reason} onChange={e => onChange({ ...recipe, manual_exclusions: recipe.manual_exclusions.map(v => v.row === item.row ? { ...v, reason: e.target.value } : v) })} /></label><button type="button" onClick={() => select(item.row, false)}>{t('取消排除源行 {row}', { row: item.row })}</button></div>)}
 </PagedList></fieldset>
}
function firstRow(range: string) { return Number(/\d+$/.exec(range.split(':')[0])?.[0] ?? 1) }
