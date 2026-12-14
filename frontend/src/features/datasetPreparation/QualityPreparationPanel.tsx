import useDraftLeaveGuard, {type RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { cleanQuality, usesOriginalFields, type QualityRequest } from './unchangedPreparation'
import { safeError, useI18n } from '../../shared/i18n'
import SourceSummary from '../analysis/SourceSummary'
import { sameSource, type PreparedDatasetAnalysisSource } from '../analysis/datasetSource'
import { isTask, type TaskView } from '../tasks/taskTypes'
import { fileBase, preparationRequest } from './preparationApi'
import { isQualityCounts, isQualityRecipe, isQualitySheet, qualityObject, type QualityCounts, type QualityRecipe, type QualitySheet } from './qualityApi'
import QualityEditor from './QualityEditor'
import PreparationReview from './PreparationReview'

type Defaults = { source: PreparedDatasetAnalysisSource; recipe: QualityRecipe; summary: QualityCounts; sheet: QualitySheet }
type Props = { projectId: string; source: PreparedDatasetAnalysisSource; request?: QualityRequest; onCreated?: () => void; viewActive?: boolean; registerLeaveGuard?: RegisterLeaveGuard }
export default function QualityPreparationPanel(props: Props) { return <Panel key={JSON.stringify(props.source)} {...props} /> }
function Panel({ projectId, source, request, onCreated, viewActive = true, registerLeaveGuard }: Props) {
 const original = request?.original
 const { t } = useI18n(); const [defaults, setDefaults] = useState<Defaults | null>(null); const [recipe, setRecipe] = useState<QualityRecipe | null>(null); const [task, setTask] = useState<{ id: string; acceptUnchanged?: TaskView['input_version'] }>(); const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [retry, setRetry] = useState(0); const action = useRef<AbortController | null>(null); const replay = useRef<{ signature: string; key: string } | null>(null)
 useDraftLeaveGuard(registerLeaveGuard, !task && Boolean(defaults) && JSON.stringify(recipe) !== JSON.stringify(defaults?.recipe), busy)
 const base = fileBase(projectId, source.file_id)
 useEffect(() => () => action.current?.abort(), [])
 const previewRequested = useRef(!!original)
 const proceed = useRef(false)
 useEffect(() => { if (!viewActive) { previewRequested.current = false; proceed.current = false } }, [viewActive])
 const acceptDefaults = useEffectEvent((value: Defaults) => {
  setDefaults(value); setRecipe(value.recipe); setError('')
  const requested = previewRequested.current
  previewRequested.current = false
  if (requested && viewActive && original && source.schema_version === 1 && source.parent_dataset_id === original.id &&
    usesOriginalFields(original, value.sheet) && cleanQuality(original, value.recipe, value.summary)) {
   proceed.current = !!request?.enterAnalysis
   void create(value.recipe)
  }
 })
 useEffect(() => {
  const controller = new AbortController()
  queueMicrotask(() => {
   if (controller.signal.aborted) return
   preparationRequest(`${base}/prepared-dataset-versions/${encodeURIComponent(source.dataset_id)}/quality-defaults`, controller,
     (v): v is Defaults => qualityObject(v) && sameSource(v.source as PreparedDatasetAnalysisSource, source) &&
       isQualityRecipe(v.recipe) && isQualityCounts(v.summary) && isQualitySheet(v.sheet), '质量策略读取失败，请重试。')
     .then(v => { if (!controller.signal.aborted) acceptDefaults(v) })
     .catch(cause => { if (!controller.signal.aborted) setError(safeError(cause, '质量策略读取失败，请重试。')) })
  })
  return () => controller.abort()
 }, [base, source, retry])
 async function create(chosen = recipe) {
  if (!viewActive || !chosen || !isQualityRecipe(chosen) || action.current) return
  const signature = JSON.stringify({ base_dataset_id: source.dataset_id, recipe: chosen }); if (replay.current?.signature !== signature) replay.current = { signature, key: crypto.randomUUID() }
  const controller = new AbortController(); action.current = controller; setBusy(true); setError('')
  try { const result = await preparationRequest(`${base}/dataset-quality-preparations`, controller, (v): v is TaskView => isTask(v, projectId) && v.task_type === 'prepare_dataset' && v.input_version.kind === 'dataset_preparation' && v.input_version.workflow_version === (source.schema_version===3?'dataset_preparation_v3':'dataset_preparation_v2') && sameSource(v.input_version.source, source), '整理请求尚未确认，请使用同一请求重试。', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': replay.current.key }, body: signature }); if (!controller.signal.aborted) { setTask({ id: result.id, acceptUnchanged: proceed.current ? result.input_version : undefined }); onCreated?.() } }
  catch (cause) { if (!controller.signal.aborted) setError(safeError(cause, '整理请求尚未确认，请使用同一请求重试。')) }
  finally { proceed.current = false; if (action.current === controller) action.current = null; if (!controller.signal.aborted) setBusy(false) }
 }
 if (task) return <PreparationReview projectId={projectId} taskId={task.id} original={original} acceptUnchanged={task.acceptUnchanged} onRestart={() => { setTask(undefined); replay.current = null }} active={viewActive} registerLeaveGuard={registerLeaveGuard} />
 if (original && !error && (!defaults || busy)) return <p role="status">{t('正在检查质量，不会改值或排除记录。')}</p>
 const needsReview = original && defaults && (!cleanQuality(original, defaults.recipe, defaults.summary) || !usesOriginalFields(original, defaults.sheet))
 return <section className="preparation-panel" aria-label={t('处理质量问题')} aria-busy={busy}>
  <h4>{t('处理质量问题')}</h4><SourceSummary source={source} />
  {error && <p role="alert">{t(error)} {!defaults && <button type="button" onClick={() => setRetry(n => n + 1)}>{t('重试')}</button>}</p>}
  {defaults && recipe && <>
   <p>{t('父版本当前保留 {count} 行。', { count: defaults.summary.record_count })}</p>
   {needsReview && <p className="warning-panel">{t('请核对处理规则。缺失 {missing} 格，空行 {blank} 行，重复 {duplicates} 组，异常候选 {outliers} 个。', {
      missing: defaults.summary.missing_cell_count, blank: defaults.summary.blank_row_count,
      duplicates: defaults.summary.duplicate_group_count, outliers: defaults.summary.outlier_candidate_count,
   })}</p>}
   <QualityEditor projectId={projectId} source={source} recipe={recipe} onChange={setRecipe} initialSheet={defaults.sheet} disabled={busy} />
   <button className="button-primary" disabled={busy || !isQualityRecipe(recipe)} onClick={() => void create()}>{t('生成质量预览')}</button>
  </>}
 </section>
}
