import DelayedStatus from '../../shared/components/DelayedStatus'
import ActionToast from '../../shared/components/ActionToast'
import { useContext, useEffect, useEffectEvent, useRef, useState } from 'react'
import type { DatasetSummary } from '../datasets/datasetApi'
import { PreparedAnalysisContext } from './preparedAnalysisContext'
import { unchangedPreparation, unchangedQuality, usesOriginalFields, type QualityRequest } from './unchangedPreparation'
import { onApiSessionChanged } from '../../shared/api/client'
import { safeError, useI18n } from '../../shared/i18n'
import PagedList from '../../shared/components/PagedList'
import ProjectDownloadLink from '../../shared/components/ProjectDownloadLink'
import { isDatasetSource, sameSource, type RawDatasetAnalysisSource } from '../analysis/datasetSource'
import SourceSummary from '../analysis/SourceSummary'
import { isTask, sameInputVersion, statusNames, type TaskView } from '../tasks/taskTypes'
import { TaskRequestError } from '../tasks/taskApi'
import { useDocumentVisible } from '../tasks/useDocumentVisible'
import PreparationEditor from './PreparationEditor'
import { columnLetter, fileBase, isRecipe, isReview, preparationRequest, type Review, type PreparationRecipe, type PreparationSummary } from './preparationApi'
import './preparation.css'
import { isQualityReview, type QualityReview, type QualityRecipe } from './qualityApi'
import {isFilterReview,type FilterReview} from './populationFilterApi'
import {PopulationFilterReview} from './PopulationFilter'
import QualityPreparationReview from './QualityPreparationReview'
import useDraftLeaveGuard, { type RegisterLeaveGuard } from '../projects/useDraftLeaveGuard'
type Props = { projectId: string; taskId: string; blocked?: boolean; onChanged?: () => void; refreshKey?: number; active?: boolean; registerLeaveGuard?: RegisterLeaveGuard; onRestart?: () => void; original?: DatasetSummary; onQuality?: (request: QualityRequest) => void; acceptUnchanged?: TaskView['input_version'] }
export default function PreparationReview(props: Props) { return <Panel key={`${props.projectId}:${props.taskId}`} {...props} /> }
function Panel({ projectId, taskId, blocked = false, onChanged, refreshKey = 0, active: viewActive = true, registerLeaveGuard, onRestart, onQuality, original, acceptUnchanged }: Props) {
 const { t, locale } = useI18n(); const visible = useDocumentVisible()
 const [review, setReview] = useState<Review | QualityReview | FilterReview | null>(null); const [draft, setDraft] = useState<PreparationRecipe | null>(null)
 const [editing, setEditing] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [refresh, setRefresh] = useState(0)
 const action = useRef<AbortController | null>(null); const mounted = useRef(true); const replay = useRef<{ signature: string; key: string } | null>(null)
 useDraftLeaveGuard(registerLeaveGuard, editing && Boolean(draft), busy)
 const openAnalysis = useContext(PreparedAnalysisContext)
 const heading = useRef<HTMLHeadingElement>(null)
 // Only the preview the user just requested moves focus. A history read,
 // background poll or later tab visit must not interrupt an editor.
 const focusPreview = useRef(Boolean(original && viewActive && visible))
 useEffect(() => {
  if (!viewActive || !visible) focusPreview.current = false
  if (!focusPreview.current || !heading.current || (!error && review?.task.status !== 'waiting_confirmation')) return
  focusPreview.current = false
  heading.current.focus({preventScroll: true})
  heading.current.scrollIntoView?.({block: 'start'})
 }, [error, review?.task.status, viewActive, visible])
 const [sessionValid, setSessionValid] = useState(true)
 const follow = useRef<{ input: TaskView['input_version']; enterAnalysis: boolean } | null>(null)
 // One intent from the active preview. History reads, edits, navigation and
 // lost responses must never cause an approval on a later visit.
 const pendingQuality = useRef(acceptUnchanged)
 function stopContinuation() {
  follow.current = null
  pendingQuality.current = undefined
 }
 useEffect(() => { if (!viewActive || !visible || blocked) stopContinuation() }, [viewActive, visible, blocked])
 useEffect(() => onApiSessionChanged(() => {
  stopContinuation()
  action.current?.abort()
  setSessionValid(false)
 }), [])
 function unchangedReview(value: QualityReview) {
  return Boolean(original && value.root_source.dataset_id === original.id && value.recipe_revision === 1 &&
    value.source.schema_version === 1 && !value.changes.length && value.preview &&
    unchangedQuality(original, value.recipe, value.preview))
 }
 const afterRead = useEffectEvent((value: Review | QualityReview | FilterReview) => {
  if (['queued', 'running'].includes(value.task.status)) return
  const expected = pendingQuality.current
  pendingQuality.current = undefined
  if (expected && openAnalysis && isQualityReview(value) && sameInputVersion(expected, value.task.input_version) &&
      value.impact_url && value.impact_download_url && unchangedReview(value)) {
   void submitDecision(value, null, 'analysis')
   return
  }
  if (!follow.current) return
  const requested = follow.current
  follow.current = null
  if (!original || !viewActive || blocked || value.task.status !== 'succeeded' || value.result?.task_id !== taskId ||
    !sameInputVersion(requested.input, value.task.input_version) || isFilterReview(value, projectId, taskId)) return
  if (isQualityReview(value)) {
   const result = value.result
   if (result && result.source.schema_version === 2 && 'quality_confirmed' in result && result.quality_confirmed === true &&
     sameSource(result.base_source, value.source) && usesOriginalFields(original, result.sheet) &&
     unchangedQuality(original, result.recipe, result.summary)) openAnalysis?.(result.source)
  } else {
   const result = matchingVersion(value)
   if (result && 'header_row' in result.recipe && 'columns' in result.summary &&
     unchangedPreparation(original, result.recipe, result.summary)) onQuality?.({ version: result, original, enterAnalysis: requested.enterAnalysis })
  }
 })
 useEffect(() => { mounted.current = true; return () => { mounted.current = false; action.current?.abort() } }, [])
 const quickPreview = !!original
 useEffect(() => {
  if (!visible || !viewActive || !sessionValid) return
  const controller = new AbortController(); let active = true; let timer = 0
  // One early check without pushing the usual five-second check back.
  const initialDelays = quickPreview ? [3000, 2000] : []
  async function load() { try {
   const value = await preparationRequest(`/api/v1/tasks/${encodeURIComponent(taskId)}/dataset-preparation`, controller, (v): v is Review | QualityReview | FilterReview => isReview(v, projectId, taskId) || isQualityReview(v, projectId, taskId) || isFilterReview(v,projectId,taskId), '整理任务读取失败，请重试。')
   if (!active || controller.signal.aborted) return
   setReview(value); afterRead(value)
   if (['queued', 'running'].includes(value.task.status)) {
    timer = window.setTimeout(() => void load(), initialDelays.shift() ?? 5000)
   }
  } catch (cause) { if (active) { stopContinuation(); setError(safeError(cause, '整理任务读取失败，请重试。')) } } }
  queueMicrotask(() => { if (active) void load() })
  return () => { active = false; controller.abort(); window.clearTimeout(timer) }
 }, [projectId, taskId, refresh, refreshKey, visible, viewActive, quickPreview, sessionValid])
 async function readFields() {
  if (!review || isQualityReview(review) || isFilterReview(review,projectId,taskId) || !draft || action.current) return
  const controller = new AbortController(); action.current = controller; setBusy(true); setError('')
  const params = new URLSearchParams({ header_row: String(draft.header_row), data_range: draft.data_range })
  try {
   const value = await preparationRequest(`${fileBase(projectId, review.source.file_id)}/dataset-versions/${encodeURIComponent(review.source.dataset_id)}/preparation-defaults?${params}`, controller, (v): v is { source: RawDatasetAnalysisSource; recipe: PreparationRecipe } => !!v && typeof v === 'object' && 'source' in v && isDatasetSource(v.source) && sameSource(v.source, review.source) && 'recipe' in v && isRecipe(v.recipe), '整理字段读取失败，请重试。')
   if (mounted.current && !controller.signal.aborted) setDraft(value.recipe)
  } catch (cause) { if (mounted.current) setError(safeError(cause, '整理字段读取失败，请重试。')) }
  finally { if (action.current === controller) action.current = null; if (mounted.current) setBusy(false) }
 }
 async function submitDecision(value: Review | QualityReview, recipe: PreparationRecipe | QualityRecipe | null, next?: 'quality' | 'analysis') {
  const { task, wait } = value
  if (action.current || blocked || !viewActive || !visible || !sessionValid || task.status !== 'waiting_confirmation' ||
      wait?.status !== 'open' || wait.task_revision !== task.revision) return
  if (!recipe && next) follow.current = { input: task.input_version, enterAnalysis: next === 'analysis' }
  const signature = JSON.stringify({
   operation: recipe ? 'revise' : 'approve', wait_id: wait.id, checkpoint_id: value.checkpoint_id,
   expected_task_revision: task.revision, input_version: task.input_version, recipe,
  })
  if (replay.current?.signature !== signature) replay.current = { signature, key: crypto.randomUUID() }
  const controller = new AbortController()
  action.current = controller
  setBusy(true)
  setError('')
  try {
   const result = await preparationRequest(`/api/v1/tasks/${encodeURIComponent(taskId)}/dataset-preparation/decision`, controller,
    (v): v is TaskView => isTask(v, projectId, taskId) && sameInputVersion(v.input_version, task.input_version),
    '整理决定尚未确认，请重新读取任务。', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': replay.current.key }, body: signature })
   if (controller.signal.aborted) return
   setReview({ ...value, task: result, wait: null })
   setEditing(false)
   setDraft(null)
   replay.current = null
   setRefresh(n => n + 1)
   onChanged?.()
  } catch (cause) {
   stopContinuation()
   if (controller.signal.aborted) return
   if (cause instanceof TaskRequestError && cause.status === 409) {
    replay.current = null
    setEditing(false)
    setReview(null)
    setError('任务状态已更新，请核对重新读取的内容后再操作。')
    setRefresh(n => n + 1)
    onChanged?.()
   } else setError(safeError(cause, '整理决定尚未确认，请重新读取任务。'))
  } finally {
   if (action.current === controller) action.current = null
   if (mounted.current) setBusy(false)
  }
 }
 if (!sessionValid) return <p role="alert">{t('会话已失效，请重新登录。')}</p>
 if (review?.task.status === 'waiting_confirmation' && review.wait?.status === 'open' &&
     review.wait.task_revision !== review.task.revision) {
  return <section className="preparation-panel">
   <p role="alert">{t('任务状态已更新，请核对重新读取的内容后再操作。')}</p>
   <button type="button" onClick={() => { setReview(null); setRefresh(n => n + 1) }}>{t('重新读取整理任务')}</button>
  </section>
 }
 const restart = review?.task.status === 'succeeded' && onRestart ? <button onClick={onRestart}>{t('按原规则新建整理任务')}</button> : null
 if (review && isFilterReview(review,projectId,taskId)) return <>{restart}<PopulationFilterReview registerLeaveGuard={registerLeaveGuard} key={`${review.checkpoint_id}:${review.task.revision}`} projectId={projectId} review={review} blocked={blocked||!!error} onReload={()=>{setError('');setReview(null);setRefresh(n=>n+1);onChanged?.()}}/></>
 if (review && isQualityReview(review)) {
  const unchanged = unchangedReview(review)
  const canFollow = !!openAnalysis && unchanged
  return <>{restart}<QualityPreparationReview registerLeaveGuard={registerLeaveGuard} key={`${review.checkpoint_id}:${review.task.revision}`}
    projectId={projectId} review={review} blocked={blocked || !viewActive} busy={busy} error={error}
    unchanged={unchanged} canFollow={canFollow} onDecision={recipe => void submitDecision(review, recipe, canFollow ? 'analysis' : undefined)}
    onReload={() => { setError(''); setReview(null); setRefresh(n => n + 1); onChanged?.() }} /></>
 }
 const canCheckQuality = !!(onQuality && original && review && review.source.dataset_id === original.id &&
   review.recipe_revision === 1 && !review.changes.length && review.preview && unchangedPreparation(original, review.recipe, review.preview))
 const qualityVersion = review && matchingVersion(review)
 const rules = review && <>
   <PreparationRulesView recipe={review.recipe} />
   {review.preview && <PreparationSummaryView summary={review.preview} />}
 </>
 return <section className="preparation-panel" aria-label={t('整理预览与确认')} aria-busy={busy}>
 <div className="preparation-review-heading">
   <h4 tabIndex={-1} ref={heading}>{t('整理预览与确认')}</h4>
   <button type="button" disabled={busy} onClick={() => { setError(''); setRefresh(n => n + 1) }}>{t('重新读取整理任务')}</button>
 </div>
 {error && (review ? <ActionToast tone="error">{t(error)}</ActionToast> : <p role="alert" className="error-panel">{t(error)}</p>)}
 {!review && !error && <DelayedStatus>{t('正在读取整理任务……')}</DelayedStatus>}
 {restart}
 {review && <><SourceSummary source={review.source} /><p role="status">{t(statusNames[review.task.status])}</p><p>{t('表头行 {row}；数据区域 {range}', { row: review.recipe.header_row, range: review.recipe.data_range })}</p>
 {canCheckQuality && !editing && review.preview ? <>
   <p>{t('{rows} 行、{columns} 列，保留全部原值。未修剪文本，未替换缺失标记。', { rows: review.preview.record_count, columns: review.recipe.fields.length })}</p>
   <div className="warning-panel"><span>{t('以下字段的单位尚未确认。')}</span>
     <p className="preparation-field-names">{review.recipe.fields.slice(0, 8).map(f => f.name).join(locale === 'en' ? ', ' : '、')}{review.recipe.fields.length > 8 && '…'}</p>
   </div>
   <details className="preparation-details"><summary>{t('查看字段和完整整理规则')}</summary>{rules}</details>
 </> : rules}
 {review.changes.length > 0 && <PagedList items={review.changes}>{changes => <table><caption>{t('前 20 项单元格变化（完整数据见 JSON）')}</caption><thead><tr><th>{t('原始位置')}</th><th>{t('整理前')}</th><th>{t('整理后')}</th></tr></thead><tbody>{changes.map(c => <tr key={c.coordinate}><th>{c.coordinate}</th><td><pre>{JSON.stringify(c.before.value)}</pre></td><td><pre>{JSON.stringify(c.after.value)}</pre></td></tr>)}</tbody></table>}</PagedList>}
 {review.preview_download_url && <ProjectDownloadLink href={review.preview_download_url} filename="preparation-preview.json">{t('下载完整预览 JSON')}</ProjectDownloadLink>}
 {review.task.status === 'waiting_confirmation' && review.wait?.status === 'open' && review.preview && <>
  {editing && draft && <><RangeEditor recipe={draft} onChange={setDraft} disabled={busy || blocked} /><button disabled={busy || blocked} onClick={() => void readFields()}>{t('读取建议字段')}</button><PreparationEditor recipe={draft} onChange={setDraft} disabled={busy || blocked} /></>}
  {canCheckQuality && !editing && <p>{t(openAnalysis ? '进入分析会保存原值和质控记录。发现缺失、重复、异常候选或改值时，先停下来供你核对。不会自动运行统计。' : '发布后检查质量。未发现缺失、重复或异常候选时，直接生成质量预览。')}</p>}
  <div className="structure-actions">{editing ? <button className="button-primary" disabled={busy || blocked || !draft?.fields.every(f => f.name.length > 0 && f.missing_markers.every(m => m.length > 0))} onClick={() => draft && void submitDecision(review, draft)}>{t('重新生成预览')}</button> : <>
    {canCheckQuality && openAnalysis && <button type="button" className="button-primary" disabled={busy || blocked || !viewActive}
      onClick={() => void submitDecision(review, null, 'analysis')}>{t('保留原值并进入分析')}</button>}
    <button type="button" className={canCheckQuality && openAnalysis ? undefined : 'button-primary'} disabled={busy || blocked || !viewActive} onClick={() => void submitDecision(review, null, canCheckQuality ? 'quality' : undefined)}>{t(canCheckQuality ? '发布原值并检查质量' : '确认并发布')}</button>
    <button disabled={busy || blocked} onClick={() => { setDraft(review.recipe); setEditing(true) }}>{t('修改规则')}</button>
  </>}</div>
  <p className="muted">{t('离开页面后任务仍等待确认，可在任务中心继续。')}</p>
 </>}
 {review.result && <p>{t('已发布：原始数据 v{raw} · 整理数据 v{prepared}', { raw: review.result.parent_dataset_version, prepared: review.result.version })}</p>}
 {onQuality && qualityVersion && <button className="button-primary" disabled={!viewActive || busy || blocked || !!error}
   onClick={() => onQuality({ version: qualityVersion })}>{t('按此版本处理质量问题')}</button>}
 </>}
 </section>
}
function matchingVersion(review: Review) {
 const published = review.task.status === 'succeeded' && review.result?.task_id === review.task.id ? review.result : null
 const source = published?.source
 return source?.schema_version === 1 && source.parent_dataset_id === review.source.dataset_id
   && source.parent_dataset_version === review.source.dataset_version && source.structure_id === review.source.structure_id
   && source.sheet_index === review.source.sheet_index && source.source_sha256 === review.source.source_sha256 ? published : null
}
export function RangeEditor({ recipe, onChange, disabled }: { recipe: PreparationRecipe; onChange: (recipe: PreparationRecipe) => void; disabled: boolean }) { const { t } = useI18n(); return <div className="analysis-field-grid"><label>{t('表头行')}<input type="number" min={1} max={100000} value={recipe.header_row} disabled={disabled} onChange={e => onChange({ ...recipe, header_row: Number(e.target.value) })} /></label><label>{t('数据区域')}<input value={recipe.data_range} disabled={disabled} placeholder="A2:D35" onChange={e => onChange({ ...recipe, data_range: e.target.value })} /></label></div> }
export function PreparationRulesView({ recipe }: { recipe: PreparationRecipe }) { const { t } = useI18n(); return <div className="structure-table-scroll"><table><caption>{t('当前整理规则')}</caption><thead><tr><th>{t('列')}</th><th>{t('字段名称')}</th><th>{t('单位')}</th><th>{t('去除首尾空白')}</th><th>{t('缺失标记')}</th></tr></thead><tbody>{recipe.fields.map(f => <tr key={f.column}><th>{columnLetter(f.column)}</th><td>{f.name}</td><td>{f.unit.status === 'confirmed' ? f.unit.value === '' ? t('无单位（已确认）') : f.unit.value : t('单位未确认')}</td><td>{t(f.trim_text ? '开启' : '关闭')}</td><td><pre>{f.missing_markers.length ? JSON.stringify(f.missing_markers) : t('关闭')}</pre></td></tr>)}</tbody></table></div> }
const issueLabels: Record<string, string> = { formula_unverified: '公式未核验', error_values: '错误值', mixed_types: '混合类型', unconfirmed_unit: '单位未确认', merged_cells: '合并单元格' }
export function PreparationSummaryView({ summary: s }: { summary: PreparationSummary }) { const { t } = useI18n(); return <><p>{t('记录 {records} 行；变化 {cells} 格、{rows} 行；去除空白 {trimmed} 格；缺失标记 {missing} 格。', { records: s.record_count, cells: s.changed_cell_count, rows: s.changed_row_count, trimmed: s.trimmed_cell_count, missing: s.missing_marker_cell_count })}</p>
 {s.columns.length > 0 && <PagedList items={s.columns}>{columns => <table><caption>{t('整理后的字段概况')}</caption><thead><tr><th>{t('字段名称')}</th><th>{t('类型')}</th><th>{t('缺失')}</th><th>{t('非缺失')}</th></tr></thead><tbody>{columns.map(c => <tr key={c.column}><th>{c.name}</th><td>{c.observed_types.map(k => t(`读取类型：${k}`)).join(' / ')}</td><td>{c.missing_count}</td><td>{c.non_missing_count}</td></tr>)}</tbody></table>}</PagedList>}
 {s.unresolved.length > 0 && <PagedList items={s.unresolved}>{issues => <ul className="warning-panel">{issues.map((issue, i) => <li key={i}>{t(issueLabels[issue.code] ?? '需人工核对')} · {issue.column ?? t('数据区域')} · {issue.count}</li>)}</ul>}</PagedList>}</> }
