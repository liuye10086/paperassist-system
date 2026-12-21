import ActionToast from '../../shared/components/ActionToast'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { safeError, useI18n } from '../../shared/i18n'
import type { DatasetSummary } from '../datasets/datasetApi'
import { isDatasetSource, type RawDatasetAnalysisSource } from '../analysis/datasetSource'
import { isTask, type TaskView } from '../tasks/taskTypes'
import PreparationEditor from './PreparationEditor'
import PreparationReview from './PreparationReview'
import { usesOriginalFields, type QualityRequest } from './unchangedPreparation'
import { fileBase, isRecipe, preparationRequest, type PreparationRecipe } from './preparationApi'
import './preparation.css'
import useDraftLeaveGuard, { type RegisterLeaveGuard } from '../projects/useDraftLeaveGuard'

type Props = {
  projectId: string; fileId: string; dataset: DatasetSummary; initialRecipe?: PreparationRecipe
  previewOnOpen?: boolean
  onQuality?: (request: QualityRequest) => void
  readOnOpen?: boolean; onCreated?: () => void; viewActive?: boolean; registerLeaveGuard?: RegisterLeaveGuard
}
export default function PreparationPanel(props: Props) {
  return <Panel key={`${props.projectId}:${props.fileId}:${props.dataset.id}`} {...props} />
}
function Panel({ projectId, fileId, dataset, initialRecipe, readOnOpen, previewOnOpen, onCreated, onQuality, viewActive = true, registerLeaveGuard }: Props) {
  const { t } = useI18n()
  const base = fileBase(projectId, fileId)
  const [header, setHeader] = useState(initialRecipe?.header_row ?? 1)
  const [range, setRange] = useState(initialRecipe?.data_range ?? '')
  const [baseline, setBaseline] = useState(initialRecipe ?? null)
  const [recipe, setRecipe] = useState<PreparationRecipe | null>(initialRecipe ?? null)
  const [pending, setPending] = useState<'read' | 'create' | null>(null)
  const [error, setError] = useState('')
  const [taskId, setTaskId] = useState('')
  const request = useRef<AbortController | null>(null)
  const previewRequested = useRef(previewOnOpen)
  useEffect(() => { if (!viewActive) previewRequested.current = false }, [viewActive])
  const replay = useRef<{ signature: string; key: string } | null>(null)
  const dirty = header !== (baseline?.header_row ?? 1) || range !== (baseline?.data_range ?? '') ||
    JSON.stringify(recipe) !== JSON.stringify(baseline)
  useDraftLeaveGuard(registerLeaveGuard, !taskId && dirty, pending === 'create')

  const suggestOnEntry = useEffectEvent(() => {
    if (readOnOpen && viewActive && !recipe && !dirty) void perform(false, true)
  })
  useEffect(() => {
    // Only the retained editor opened by the Prepare click starts a read, including in Strict Mode.
    let current = true
    queueMicrotask(() => { if (current) suggestOnEntry() })
    return () => { current = false; request.current?.abort(); request.current = null }
  }, [])

  function changeRange() {
    if (pending === 'read') {
      request.current?.abort()
      request.current = null
      setPending(null)
    }
    setRecipe(null)
    setError('')
  }

  async function perform(create: boolean, initial = false) {
    if (request.current || !viewActive || (create && !recipe)) return
    const controller = new AbortController()
    request.current = controller
    setPending(create ? 'create' : 'read')
    setError('')
    let submit = create ? recipe : null
    try {
      if (!create) {
        const params = new URLSearchParams({ header_row: String(header) })
        if (range) params.set('data_range', range)
        const result = await preparationRequest(`${base}/dataset-versions/${encodeURIComponent(dataset.id)}/preparation-defaults?${params}`, controller,
          (v): v is { source: RawDatasetAnalysisSource; recipe: PreparationRecipe } => !!v && typeof v === 'object' &&
            'source' in v && isDatasetSource(v.source) && v.source.kind === 'dataset_version' &&
            v.source.dataset_id === dataset.id && v.source.file_id === fileId && v.source.structure_id === dataset.structure_id &&
            v.source.dataset_version === dataset.version && v.source.sheet_index === dataset.sheet_index && 'recipe' in v && isRecipe(v.recipe),
          '整理字段读取失败，请重试。')
        if (request.current !== controller) return
        if (initial) setBaseline(result.recipe)
        setRecipe(result.recipe)
        setRange(result.recipe.data_range)
        setHeader(result.recipe.header_row)
        if (!initial || !previewRequested.current || !usesOriginalFields(dataset, result.recipe)) return
        previewRequested.current = false
        submit = result.recipe
        setPending('create')
      }
      if (!submit) return
      const signature = JSON.stringify({ dataset_id: dataset.id, recipe: submit })
      if (replay.current?.signature !== signature) replay.current = { signature, key: crypto.randomUUID() }
      const result = await preparationRequest(`${base}/dataset-preparations`, controller,
        (v): v is TaskView => isTask(v, projectId) && v.task_type === 'prepare_dataset' &&
          v.input_version.kind === 'dataset_preparation' && v.input_version.workflow_version === 'dataset_preparation_v1' &&
          v.input_version.source.dataset_id === dataset.id && v.input_version.source.file_id === fileId &&
          v.input_version.source.structure_id === dataset.structure_id && v.input_version.source.dataset_version === dataset.version &&
          v.input_version.source.sheet_index === dataset.sheet_index,
        '整理请求尚未确认，请使用同一请求重试。', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': replay.current.key }, body: signature,
        })
      if (request.current === controller) { setTaskId(result.id); onCreated?.() }
    } catch (cause) {
      if (request.current === controller) setError(safeError(cause, submit ? '整理请求尚未确认，请使用同一请求重试。' : '整理字段读取失败，请重试。'))
    } finally {
      if (request.current === controller) { request.current = null; setPending(null) }
    }
  }

  if (taskId) return <PreparationReview projectId={projectId} taskId={taskId} onQuality={onQuality} original={previewOnOpen ? dataset : undefined}
    onRestart={() => { setTaskId(''); replay.current = null }} active={viewActive} registerLeaveGuard={registerLeaveGuard} />
  const busy = pending !== null
  return <section className="preparation-panel" aria-label={t('整理数据')} aria-busy={busy}>
    <h4>{t('整理数据')}</h4><p>{dataset.sheet_name} · {t('原始数据版本 v{version}', { version: dataset.version })}</p>
    <div className="analysis-field-grid">
      <label>{t('表头行')}<input type="number" min={1} max={100000} value={header} disabled={pending === 'create'}
        onChange={e => { changeRange(); setHeader(Number(e.target.value)) }} /></label>
      <label>{t('数据区域')}<input value={range} placeholder="A2:D35" disabled={pending === 'create'}
        onChange={e => { changeRange(); setRange(e.target.value) }} /></label>
    </div>
    <button disabled={busy} onClick={() => void perform(false)}>{t('读取建议字段')}</button>
    {recipe && (!previewOnOpen || pending !== 'create') && <>
      {previewOnOpen && !usesOriginalFields(dataset, recipe) && <p className="warning-panel">{t('建议字段或范围与原表不一致，请核对后生成预览。')}</p>}
      <PreparationEditor recipe={recipe} onChange={setRecipe} disabled={busy} />
      <button className="button-primary" disabled={busy || !recipe.fields.length || recipe.fields.some(f => !f.name || f.missing_markers.some(m => !m))}
        onClick={() => void perform(true)}>{t('生成预览')}</button>
    </>}
    {busy && <p role="status">{t(pending === 'read' ? '正在读取建议字段……' : '正在提交整理请求……')}</p>}
    {error && <ActionToast tone="error">{t(error)}</ActionToast>}
  </section>
}
