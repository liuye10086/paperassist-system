import ActionToast from '../../shared/components/ActionToast'
import DelayedStatus from '../../shared/components/DelayedStatus'
import {fieldsFromProfile,readProfile,type Profile} from './analysisProfile'
import {isAnalysisSelection, sameSelection as sameAnalysisSelection, type AnalysisSelection} from './analysisSelection'
import { isPreparedPage, isPreparedVersion, preparationRequest, type PreparedVersion, type PreparedPage } from '../datasetPreparation/preparationApi'
import SourceSummary from './SourceSummary'
import DatasetProfile from '../datasetProfile/DatasetProfile'
import { isDatasetSource, sameSource, type DatasetAnalysisSource, type PreparedDatasetAnalysisSource } from './datasetSource'
import { datasetRequest, isStructurePage, isStructure, type DatasetSummary, type StructureVersion, type StructurePage } from '../datasets/datasetApi'
import { useI18n, apiError, safeError } from '../../shared/i18n'
import { workflowNotice } from '../../shared/i18n/workflowMessages'
import { apiFetch, getApiUserId } from '../../shared/api/client'
import useResearchDraft from '../research-results/useResearchDraft'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import StatisticsResults from './StatisticsResults'
import AnalysisPlanLauncher from '../analysisPlan/AnalysisPlanLauncher'
import { isResearchRequest, type ResearchRequest } from '../analysisPlan/researchRequest'
import PagedList from '../../shared/components/PagedList'
import { OnFirstVisit } from '../../shared/components/OnFirstVisit'
import { WorkflowProvider, WorkflowStage, WorkflowNavigation, WorkflowEmptyResults } from './AnalysisWorkflow'
import { useWorkflowNavigation, type AnalysisStage, type TableQualityOptions } from './analysisWorkflowContext'
import type { RegisterLeaveGuard } from '../projects/useDraftLeaveGuard'
import { AnalysisActivity } from './AnalysisActivity'
import { useAnalysisCanLeave, useAnalysisLeaveGuard } from './analysisActivityContext'

import { isAnalysisWorkbook } from '../files/fileLibraryApi'

type FileSummary = { id: string; filename: string; file_type: string; uploaded_at: string; parse_status: 'queued' | 'parsing' | 'parsed' | 'failed' }
export type Selection = { data_roles?:import('./statisticsRoles').StatisticsRoles; task_type: 'descriptive_boxplot'; sheet_name: string; numeric_column: string
  group_column: string | null; unit: string; missing_policy: 'exclude_selected_missing' }
export type Check = { ready: boolean; row_count: number; valid_count: number; excluded_count: number
  groups: { label: string; count: number }[]; issues: string[]; warnings: string[] }
type Saved = { source?: DatasetAnalysisSource; file_id: string; source_sha256: string; status: 'configured'; revision: number
  research_request?: ResearchRequest
  analysis_plan?: { plan_id: string; sha256: string; resolutions: Record<string, string> }
  updated_at: string; selection: AnalysisSelection; check: Check }
const typeNames: Record<string, string> = { number: '数值', text: '文本', boolean: '布尔', datetime: '日期/时间',
  formula: '公式', error: 'Excel 错误', mixed: '混合类型', empty: '空列' }

function matchesStructureSource(source: DatasetAnalysisSource, structure: StructureVersion) {
  const input = structure.task.input_version
  return input.kind === 'excel_structure' && input.source_sha256 === source.source_sha256 && input.parser_version === source.parser_version
}


async function request<T>(url: string, signal: AbortSignal, init?: RequestInit): Promise<T> {
  const response = await apiFetch(url, { ...init, signal })
  const result = await response.json().catch(() => null)
  if (!response.ok) { const error = new Error(apiError(result, '分析配置请求失败，请检查字段选择后重试。')); Object.assign(error, { status: response.status }); throw error }
  return result
}

function errorMessage(cause: unknown, aborted: boolean) {
  return aborted ? '请求超时，请重新载入配置确认结果后重试。'
    : cause instanceof TypeError ? '无法连接后端，请确认服务正常后重试。'
      : safeError(cause, '读取分析配置失败，请重试。')
}

type AnalysisDataset = Pick<DatasetSummary, 'id' | 'file_id' | 'structure_id' | 'version' | 'sheet_index' | 'sheet_name'>
type FieldsStatus = 'checking' | 'saved' | 'needs_plan' | 'unsaved'
function SheetAnalysis({ base, projectId, fileId, sheetName, dataset, structure, expectedSource, saved, onSaved, onBusyChange, onMatchChange, onConflict, onPlanPublished, running, beforeSave, qualityBlocked }: {
  qualityBlocked: boolean; beforeSave: () => boolean; base: string; projectId: string; fileId: string; sheetName: string; dataset: AnalysisDataset; structure: StructureVersion | null; expectedSource?: DatasetAnalysisSource; running: boolean; onMatchChange: (status: FieldsStatus) => void; onConflict: (message: string) => void; onPlanPublished: (id: string, revision: number) => void; saved: Saved | null; onSaved: (value: Saved) => void; onBusyChange: (value: boolean) => void
}) {
  const { t } = useI18n()
  const navigation = useWorkflowNavigation()
  const prepared = expectedSource?.kind === 'prepared_dataset_version'
  const previous = saved?.selection.task_type==='descriptive_boxplot' && saved?.selection.sheet_name === sheetName && isDatasetSource(expectedSource) && sameSource(saved.source, expectedSource) ? saved.selection : null
  const [planChanged,setPlanChanged] = useState(false)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [attempt, setAttempt] = useState(0)
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState(previous && !prepared ? '已载入上次保存的配置；检查字段后可以重新保存。' : '')
  const [numeric, setNumeric] = useState(previous?.numeric_column ?? '')
  const [group, setGroup] = useState(previous?.group_column ?? '')
  const [unit, setUnit] = useState(previous?.unit ?? '')
  const [checked, setChecked] = useState<Check | null>(null)
  const [busy, setBusy] = useState(false)
  const actionController = useRef<AbortController | null>(null)
  useAnalysisLeaveGuard(!prepared && (numeric !== (previous?.numeric_column ?? '') || group !== (previous?.group_column ?? '') || unit !== (previous?.unit ?? '')), busy)

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    readProfile(base,sheetName,dataset.id,controller)
      .then(result => { if (active) setProfile(result) })
      .catch(cause => { if (active) setLoadError(errorMessage(cause, controller.signal.aborted)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false; controller.abort() }
  }, [base, sheetName, dataset.id, attempt])
  useEffect(() => () => actionController.current?.abort(), [])
  useEffect(() => { onBusyChange(busy); return () => onBusyChange(false) }, [busy, onBusyChange])

  function changed() { setChecked(null); setNotice(''); setError('') }

  async function perform(save: boolean, run = false) {
    if (actionController.current || running || !numeric) return
    if (save && !beforeSave()) return
    const controller = new AbortController()
    actionController.current = controller
    let timedOut = false
    const timeout = window.setTimeout(() => { timedOut = true; controller.abort() }, 120_000)
    const selection: Selection = { task_type: 'descriptive_boxplot', sheet_name: sheetName,
      numeric_column: numeric, group_column: group || null, unit, missing_policy: 'exclude_selected_missing' }
    setBusy(true)
    setError('')
    setNotice('')
    setChecked(null)
    try {
      if (save) {
        const result = await request<Saved>(`${base}/analysis-setup`, controller.signal, { method: 'PUT',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...selection, ...(run ? {run_after_save:true} : {}), dataset_id: dataset.id, expected_revision: saved?.revision ?? 0 }) })
        if (!controller.signal.aborted) {
          if (!isDatasetSource(result.source) || result.source_sha256 !== result.source.source_sha256 || result.file_id !== dataset.file_id || result.source.dataset_id !== dataset.id || result.source.structure_id !== dataset.structure_id || result.source.file_id !== dataset.file_id || result.source.dataset_version !== dataset.version || result.source.sheet_index !== dataset.sheet_index || result.source.sheet_name !== sheetName || result.selection.sheet_name !== sheetName) throw new Error('数据来源或版本不一致，请重新载入配置。')
          const reused = run && saved && result.revision === saved.revision && sameAnalysisSelection(saved.selection,selection) && sameSource(saved.source,result.source)
          if ((!reused && result.revision !== (saved?.revision ?? 0) + 1) || !sameAnalysisSelection(result.selection, selection) || !(structure ? matchesStructureSource(result.source, structure) : sameSource(result.source, expectedSource))
            || saved?.source?.dataset_id === dataset.id && !sameSource(saved.source, result.source)) throw new Error('数据来源或版本不一致，请重新载入配置。')
          onSaved(result)
          setChecked(result.check)
          if (run) navigation?.setStage('statistics')
          else setNotice('已保存分析配置，可前往描述统计。')
        }
      } else {
        const result = await request<Check>(`${base}/analysis-check`, controller.signal, { method: 'POST',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...selection, dataset_id: dataset.id }) })
        if (!controller.signal.aborted) setChecked(result)
      }
    } catch (cause) {
      if (!controller.signal.aborted && cause && typeof cause === 'object' && 'status' in cause && cause.status === 409) { onConflict(errorMessage(cause, false)); return }
      if (!controller.signal.aborted || timedOut) setError(errorMessage(cause, timedOut))
    } finally {
      window.clearTimeout(timeout)
      if (actionController.current === controller) actionController.current = null
      if (!controller.signal.aborted || timedOut) setBusy(false)
    }
  }

  const fieldsMatch = prepared ? !!saved && sameSource(saved.source, expectedSource) && !planChanged
    : !!previous && saved?.source?.dataset_id === dataset.id && numeric === previous.numeric_column
      && (group || null) === previous.group_column && unit === previous.unit
  const fieldsStatus: FieldsStatus = !profile||loading||loadError ? 'checking' : fieldsMatch ? 'saved'
    : expectedSource?.kind==='prepared_dataset_version' ? 'needs_plan' : 'unsaved'
  useEffect(() => { onMatchChange(fieldsStatus); return () => onMatchChange('checking') }, [fieldsStatus, onMatchChange])
  if (loading) return <DelayedStatus>{t("正在检查整张工作表……")}</DelayedStatus>
  if (loadError || !profile) return <div className="error-panel" role="alert">{t(loadError || '字段信息不可用。')}{' '}
    <button type="button" onClick={() => { setLoading(true); setLoadError(''); setAttempt(value => value + 1) }}>{t("重试字段检查")}</button>
  </div>
  const numericColumn = profile.columns.find(column => column.id === numeric)
  const structureSource = structure?.task.input_version.kind === 'excel_structure' ? structure.task.input_version : null
  const descriptiveFields = <div className="analysis-config-form">
    <div className="analysis-field-grid">
      <label>{t("数值列")}<select value={numeric} disabled={busy || running} onChange={event => {
        setNumeric(event.target.value); const metadata = profile.columns.find(c => c.id === event.target.value)?.unit; setUnit(metadata?.status === 'confirmed' ? metadata.value ?? '' : ''); if (group === event.target.value) setGroup(''); changed()
      }}>
        <option value="">{t("请选择数值列")}</option>
        {profile.columns.map(column => <option key={column.id} value={column.id} disabled={!column.can_be_numeric}>
          {column.id} · {t('{name}（{type}）', {name:column.name, type:typeNames[column.type] ? t(typeNames[column.type]) : column.type})}
        </option>)}
      </select></label>
      <label>{t("分组列（可选）")}<select value={group} disabled={busy || running} onChange={event => { setGroup(event.target.value); changed() }}>
        <option value="">{t("不分组")}</option>
        {profile.columns.filter(column => column.can_be_group && column.id !== numeric).map(column =>
          <option key={column.id} value={column.id}>{column.id} · {column.name}</option>)}
      </select></label>
      <label>{t("数值单位（可选）")}<input value={unit} maxLength={80} disabled={busy || running} onChange={event => { setUnit(event.target.value); changed() }} /></label>
    </div>
    <p className="muted">{t("数值列仅接受实际数值，文本数字、布尔、日期、公式、错误及混合类型需先在原文件中核对。分组最多 20 组。")}</p>
    <p className="missing-policy">{t("缺失值规则：后续计算只使用数值列及所选分组列均非缺失的行，原文件保持不变。")}</p>
    <div className="analysis-actions">
      {!prepared && <button type="button" className="button-primary" disabled={qualityBlocked || busy || running || !numericColumn?.can_be_numeric || !profile.row_count} onClick={e => { if (e.detail < 2) void perform(true,true) }}>{t('开始分析')}</button>}
      <button type="button" disabled={busy || running || !numericColumn?.can_be_numeric || !profile.row_count} onClick={() => void perform(false)}>{t("检查字段")}</button>
      {!prepared && <button type="button" disabled={busy || running || !checked?.ready} onClick={() => void perform(true)}>{t("保存分析配置")}</button>}
    </div>
    {busy && <p role="status">{t("正在核对数据，请稍候……")}</p>}
    {error && <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}
    {checked && <div className="selection-check" aria-live="polite">
      {checked.ready ? <p>{t('可用 {valid} 行，排除 {excluded} 行。', { valid: checked.valid_count, excluded: checked.excluded_count })}</p>
        : <ul className="error-panel">{checked.issues.map(issue => <li key={issue}>{workflowNotice(issue, t)}</li>)}</ul>}
      {checked.ready && checked.groups.length > 0 && <ul>{checked.groups.map(group => <li key={group.label}>{group.label}{t('：')}{t('{count} 行', { count: group.count })}</li>)}</ul>}
      {checked.warnings.length > 0 && <ul className="warning-panel">{checked.warnings.map(note => <li key={note}>{workflowNotice(note, t)}</li>)}</ul>}
    </div>}
    {notice && <ActionToast tone={notice === '已保存分析配置，可前往描述统计。' ? 'success' : 'info'} onDismiss={() => setNotice('')}>{t(notice)}</ActionToast>}
    </div>
  return <div className="analysis-fields" aria-busy={busy}>
    {!prepared && <WorkflowStage stage="setup">{descriptiveFields}</WorkflowStage>}
    <WorkflowStage stage="plan" includeSetup={prepared}>
    {!qualityBlocked && expectedSource?.kind !== 'prepared_dataset_version' && <p className="workflow-empty">{t('选择整理数据版本后可生成并确认分析方案；原始数据可保存字段配置后直接执行描述统计。')}</p>}
    {expectedSource?.kind === 'prepared_dataset_version' && <AnalysisPlanLauncher
      defaults={navigation?.defaults} beforeStart={beforeSave} descriptiveFields={descriptiveFields}
      projectId={projectId} fileId={fileId} source={expectedSource}
      selection={{task_type:'descriptive_boxplot', sheet_name:sheetName, numeric_column:numeric,
        group_column:group || null, unit, missing_policy:'exclude_selected_missing'}}
      initialSelection={sameSource(saved?.source, expectedSource) ? saved?.selection : undefined}
      fields={fieldsFromProfile(profile)}
      savedPlan={sameSource(saved?.source, expectedSource) ? saved?.analysis_plan : undefined}
      savedStudy={saved?.research_request && saved.source?.kind === 'prepared_dataset_version'
        ? {source:saved.source, research:saved.research_request} : undefined}
      onDraftChange={setPlanChanged} onSelectionChange={value=>{
        if (value.task_type === 'descriptive_boxplot') {
          setNumeric(value.numeric_column)
          setGroup(value.group_column ?? '')
          setUnit(value.unit)
          changed()
        }
      }}
      setupRevision={saved?.revision ?? 0} disabled={qualityBlocked || busy || running || !profile.row_count}
      onPublished={onPlanPublished} />}
    {!qualityBlocked && fieldsMatch && saved?.analysis_plan && <p className="saved-notice">{t('当前配置已关联已确认分析计划。')}</p>}
    </WorkflowStage>
    <WorkflowStage stage="profile"><section className="analysis-data-overview" aria-label={t("数据概况")}>
    <p className="data-count">{t('整表检查：{count} 行数据', { count: profile.row_count })}</p>
    <p className="muted">{t(expectedSource?.kind === 'prepared_dataset_version' ? '使用已确认的数据区域。单位是可编辑的分析标签，不会转换数值。' : "使用完整工作表。空单元格、空字符串和纯空白字符串视为缺失；NA 等文本保持原义。")}</p>
    {profile.row_count === 0 && <p className="warning-panel">{t("当前工作表没有数据行，请选择其他工作表。")}</p>}
    {profile.warnings.length > 0 && <ul className="warning-panel">{profile.warnings.map(note => <li key={note}>{workflowNotice(note, t)}</li>)}</ul>}
    {profile.columns.length > 0 && <PagedList items={profile.columns}>{columns => <div className="field-table-scroll" tabIndex={0} role="region" aria-label={t("字段概况，可横向滚动")}>
      <table className="field-table"><caption>{t("字段概况（Excel 列字母用于区分同名字段）")}</caption>
        <thead><tr><th scope="col">{t("列")}</th><th scope="col">{t("字段名称")}</th><th scope="col">{t("类型")}</th><th scope="col">{t("非缺失")}</th><th scope="col">{t("缺失")}</th><th scope="col">{t("实际数值")}</th></tr></thead>
        <tbody>{columns.map(column => <tr key={column.id}>
          <th scope="row">{column.id}</th><td>{column.name}</td><td>{typeNames[column.type] ? t(typeNames[column.type]) : column.type}</td>
          <td>{column.non_missing_count}</td><td>{column.missing_count}</td><td>{column.numeric_count}</td>
        </tr>)}</tbody>
      </table>
    </div>}</PagedList>}
    <OnFirstVisit active={!navigation || navigation.stage === 'profile'}>
    {(expectedSource || structureSource) && <DatasetProfile base={base} projectId={projectId} binding={{
      kind: expectedSource?.kind ?? 'dataset_version', dataset_id: dataset.id, structure_id: dataset.structure_id,
      dataset_version: dataset.version, file_id: dataset.file_id, sheet_index: dataset.sheet_index, sheet_name: sheetName,
      source_sha256: expectedSource?.source_sha256 ?? String(structureSource?.source_sha256),
      parser_version: expectedSource?.parser_version ?? String(structureSource?.parser_version), source: expectedSource,
    }} />}
    </OnFirstVisit>
    </section></WorkflowStage>
  </div>
}

type FileReadiness={source:boolean;configured:boolean}
type PendingSource = { id: string; revision: number | null }
function readQualityVersion(base: string, fileId: string, id: string, controller: AbortController, expected?: PreparedDatasetAnalysisSource) {
  return preparationRequest(`${base}/prepared-dataset-versions/${encodeURIComponent(id)}`, controller,
    (v): v is PreparedVersion => isPreparedVersion(v, fileId) && v.id === id && v.quality_confirmed === true &&
      (!expected || sameSource(v.source, expected)), '数据来源或版本不一致，请重新载入配置。')
}

type QualityHandoff = {
  requestedSource?: PreparedDatasetAnalysisSource
  onRequestedSourceConsumed?: () => void
}
type FileAnalysisProps = QualityHandoff & { setupHeading: RefObject<HTMLHeadingElement | null>; active: boolean; projectId: string; fileId: string; filename: string; onReadiness:(id:string,value:FileReadiness)=>void }
function FileAnalysis(props: FileAnalysisProps) {
  return <AnalysisActivity><FileAnalysisContent {...props} /></AnalysisActivity>
}
function FileAnalysisContent({ setupHeading, active: viewActive, projectId, fileId, filename, onReadiness, requestedSource, onRequestedSourceConsumed }: FileAnalysisProps) {
  const canLeave = useAnalysisCanLeave()
  const navigation = useWorkflowNavigation()
  const resultCanLeave = useRef<() => boolean>(() => true)
  const { t, locale } = useI18n()
  const base = `/api/v1/projects/${projectId}/files/${fileId}`
  const [saved, setSaved] = useState<Saved | null>(null)
  const [ready, setReady] = useState(false)
  const [list, setList] = useState<StructurePage | null>(null)
  const [selected, setSelected] = useState<StructureVersion | null>(null)
  const [datasetId, setDatasetId] = useState('')
  const [page, setPage] = useState(1)
  const [refresh, setRefresh] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState('')
  const [listError, setListError] = useState('')
  const [busy, setBusy] = useState(false)
  const [running, setRunning] = useState(false)
  const [fieldsStatus, setFieldsStatus] = useState<FieldsStatus>('checking')
  // A long form only exists after the profile arrives. Align it once if
  // focus is still on the handoff title, never after the user moves away.
  useEffect(() => {
    const target = setupHeading.current
    if (viewActive && fieldsStatus !== 'checking' && target === document.activeElement)
      target?.scrollIntoView?.({block: 'start'})
  }, [fieldsStatus, setupHeading, viewActive])
  const [sourceKind, setSourceKind] = useState<'raw' | 'prepared'>('raw')
  const [preparedList, setPreparedList] = useState<PreparedPage | null>(null)
  const [prepared, setPrepared] = useState<PreparedVersion | null>(null)
  const [preparedError, setPreparedError] = useState('')
  // Remember only a selection, never data, scientific decisions or a pending
  // operation. A published plan or a newer setup takes precedence on reload.
  const [choice, remember] = useResearchDraft<PendingSource | null>(projectId, `quality-source:${fileId}`, () => null)
  const opening = useRef(viewActive && requestedSource?.file_id === fileId ? requestedSource : undefined)
  const restore = useRef(viewActive && !requestedSource && navigation?.stage === 'setup' ? choice : null)
  const [handoffError, setHandoffError] = useState('')
  const initialChoice = useRef(false)
  const rememberChoice = useCallback((next: PreparedVersion | null, setup: Saved | null) => {
    if (getApiUserId()) remember(next?.quality_confirmed && next.id !== setup?.source?.dataset_id
      ? { id: next.id, revision: setup?.revision ?? null } : null)
  }, [remember])
  const choosePrepared = useCallback((next: PreparedVersion | null) => {
    initialChoice.current = true
    setFieldsStatus('checking')
    setPrepared(next)
    setHandoffError('')
    rememberChoice(next, saved)
  }, [rememberChoice, saved])
  const loadingPlan = useRef<{id:string; revision:number}|null>(null)
  const dataset: AnalysisDataset | undefined = sourceKind === 'prepared' ? prepared ? { id: prepared.id, file_id: prepared.file_id, structure_id: prepared.source.structure_id, version: prepared.version, sheet_index: prepared.source.sheet_index, sheet_name: prepared.source.sheet_name } : undefined : selected?.datasets.find(d => d.id === datasetId)
  const hasDataset=!!dataset
  const sourceChange = dataset && saved?.source && dataset.id !== saved.source.dataset_id ? {
    selected:`${t(sourceKind==='prepared'?'整理数据':'原始数据')} · ${dataset.sheet_name} v${dataset.version}`,
    saved:`${t(saved.source.kind==='prepared_dataset_version'?'整理数据':'原始数据')} · ${saved.source.sheet_name} v${saved.source.dataset_version}`,
    stage:sourceKind==='prepared'?'plan' as const:'setup' as const,
  } : undefined
  const requireQuality = !!navigation?.requireQuality
  const qualityBlocked = !!handoffError || requireQuality && (sourceKind !== 'prepared' || prepared?.quality_confirmed !== true)
  const allowLegacySavedReport = ready && saved?.selection.task_type === 'descriptive_boxplot' && !saved.source
    && sourceKind === 'raw' && selected === null && !datasetId
  useEffect(()=>{onReadiness(fileId,{source:ready&&hasDataset,configured:ready&&!!saved})},[fileId,onReadiness,ready,hasDataset,saved])
  useEffect(() => {
    const controller = new AbortController(); let active = true
    const timeout = window.setTimeout(() => controller.abort(), 30_000)
    request<Saved | null>(`${base}/analysis-setup`, controller.signal).then(async value => {
      if (value && (!isAnalysisSelection(value.selection) || value.file_id !== fileId
        || Object.hasOwn(value, 'source') && (!isDatasetSource(value.source)
          || value.source_sha256 !== value.source.source_sha256 || value.source.file_id !== fileId
          || value.source.sheet_name !== value.selection.sheet_name)
        || Object.hasOwn(value, 'research_request') && (!value.analysis_plan
          || value.source?.kind !== 'prepared_dataset_version' || !isResearchRequest(value.research_request)))) {
        throw new Error('数据来源或版本不一致，请重新载入配置。')
      }
      let bound: StructureVersion | null = null
      let boundPrepared: PreparedVersion | null = null
      if (!active || controller.signal.aborted) return
      const pending = loadingPlan.current
      if (pending && (value?.analysis_plan?.plan_id !== pending.id || value.revision !== pending.revision)) {
        loadingPlan.current = null
        throw new Error('数据来源或版本不一致，请重新载入配置。')
      }
      loadingPlan.current = null
      // Prefer the explicit QC handoff over the remembered choice and the
      // saved setup. Do not mount the previous sheet or read its profile first.
      const incoming = opening.current
      const prior = restore.current
      const restoredId = prior && typeof prior.id === 'string' && prior.revision === (value?.revision ?? null)
        && prior.id !== value?.source?.dataset_id ? prior.id : undefined
      const requestedId = incoming?.dataset_id ?? restoredId
      if (!pending && (incoming || !attempt) && requestedId) {
        initialChoice.current = true
        try {
          boundPrepared = await readQualityVersion(base, fileId, requestedId, controller, incoming)
        } catch (cause) {
          if (!active || controller.signal.aborted) throw cause
          setHandoffError(safeError(cause, '数据来源或版本不一致，请重新载入配置。'))
        }
        if (!active || controller.signal.aborted) return
        if (incoming || !boundPrepared) rememberChoice(boundPrepared, value)
      }
      if (!boundPrepared && value?.source) {
        const source = value.source
        if (source.kind === 'prepared_dataset_version') {
          boundPrepared = await preparationRequest(`${base}/prepared-dataset-versions/${encodeURIComponent(source.dataset_id)}`, controller, (v): v is PreparedVersion => isPreparedVersion(v, fileId) && sameSource(v.source, source), '数据来源或版本不一致，请重新载入配置。')
        } else bound = await datasetRequest(`${base}/structure-versions/${encodeURIComponent(source.structure_id)}`, controller,
          (v): v is StructureVersion => isStructure(v, projectId, fileId) && v.id === source.structure_id && v.task.status === 'succeeded' && matchesStructureSource(source, v) && v.datasets.some(d => d.id === source.dataset_id && d.version === source.dataset_version && d.sheet_name === source.sheet_name && d.sheet_index === source.sheet_index), () => {})
      }
      if (!active || controller.signal.aborted) return
      restore.current = null
      setSaved(value); setSelected(bound); setPrepared(boundPrepared); setSourceKind(boundPrepared || requireQuality && !value ? 'prepared' : 'raw'); setDatasetId(value?.source?.dataset_id ?? ''); setReady(true)
    }).catch(cause => { if (active) setError(errorMessage(cause, controller.signal.aborted)) })
      .finally(() => window.clearTimeout(timeout))
    return () => { active = false; controller.abort(); window.clearTimeout(timeout) }
  }, [base, projectId, fileId, attempt, requireQuality, rememberChoice])
  const needVersions = viewActive && ready && (!navigation || navigation.stage === 'setup' || !saved && !requestedSource)
  useEffect(() => {
    if (!needVersions || sourceKind !== 'raw') return
    const controller = new AbortController(); let active = true
    datasetRequest(`${base}/structure-versions?page=${page}&page_size=5`, controller,
      (v): v is StructurePage => isStructurePage(v, projectId, fileId, page), () => {}).then(value => {
        if (active && !controller.signal.aborted) { setList(value); setListError('') }
      }).catch(cause => {
        if (active && !controller.signal.aborted) { setList(null); setListError(errorMessage(cause, false)) }
      })
    return () => { active = false; controller.abort() }
  }, [needVersions, sourceKind, base, page, projectId, fileId, refresh])
  const autoSelect = requireQuality && !requestedSource && !saved
  useEffect(() => {
    if (!needVersions || sourceKind !== 'prepared') return
    let active = true
    const controller = new AbortController()
    preparationRequest(`${base}/prepared-dataset-versions?page=${page}&page_size=5`, controller,
      (v): v is PreparedPage => isPreparedPage(v,fileId,page), '整理版本读取失败，请重试。')
      .then(value => {
        if (!active) return
        setPreparedList(value)
        setPreparedError('')
        if (!autoSelect || initialChoice.current || value.total !== value.items.length) return
        const eligible = value.items.filter(v=>v.quality_confirmed)
        if (eligible.length === 1) {
          initialChoice.current = true
          setPrepared(eligible[0])
        }
      })
      .catch(cause => {
        if (active) { setPreparedList(null); setPreparedError(safeError(cause,'整理版本读取失败，请重试。')) }
      })
    return () => { active = false; controller.abort() }
  }, [needVersions, sourceKind, base, fileId, page, refresh, autoSelect])
  useEffect(() => {
    if (!requestedSource || !ready || !viewActive || requestedSource.file_id !== fileId) return
    initialChoice.current = true
    if (opening.current && sameSource(opening.current,requestedSource)) {
      opening.current = undefined
      onRequestedSourceConsumed?.()
      return
    }
    let active = true
    const controller = new AbortController()
    const message = '数据来源或版本不一致，请重新载入配置。'
    const existing = prepared?.quality_confirmed && sameSource(prepared.source,requestedSource) ? prepared : null
    const load = existing ? Promise.resolve(existing)
      : readQualityVersion(base, fileId, requestedSource.dataset_id, controller, requestedSource)
    load.then(value => {
        if (!active) return
        setHandoffError('')
        if ((sourceKind === 'prepared' && existing) || !canLeave()) return
        setSourceKind('prepared')
        choosePrepared(value)
        setPage(1)
      })
      .catch(cause => { if (active) setHandoffError(safeError(cause, message)) })
      .finally(() => { if (active) onRequestedSourceConsumed?.() })
    return () => { active = false; controller.abort() }
  }, [base, canLeave, choosePrepared, fileId, onRequestedSourceConsumed, prepared, ready, requestedSource, sourceKind, viewActive])
  function reload() { setReady(false); setError(''); setAttempt(n => n + 1) }
  const versions = sourceKind === 'prepared' ? preparedList : list
  const changingPage = !!versions && versions.page !== page
  const options = list?.items.filter(v => v.task.status === 'succeeded' && v.datasets.length > 0) ?? []
  if (selected && !options.some(v => v.id === selected.id)) options.push(selected)
  const preparedOptions = [...(preparedList?.items ?? [])]
  if (prepared && !preparedOptions.some(v => v.id === prepared.id)) preparedOptions.push(prepared)
  return <>
    {handoffError && navigation && ['setup','plan','statistics'].includes(navigation.stage) && <div className="error-panel" role="alert">
      <p>{t(handoffError)}</p>
      {sourceKind === 'prepared' && prepared?.quality_confirmed && <button type="button" disabled={busy || running}
        onClick={() => { rememberChoice(prepared, saved); setHandoffError('') }}>
        {t('使用原先选中的整理版本 v{version}', {version: prepared.version})}
      </button>}
    </div>}
    {!handoffError && qualityBlocked && ready && navigation && ['setup','plan','statistics'].includes(navigation.stage) && <div className="warning-panel">
      <p>{t('分析前请在字段配置中选择已确认质控的整理版本。')}</p>
      {navigation.onOpenQuality && <button type="button" disabled={busy || running} onClick={() => { if (canLeave()) navigation.onOpenQuality?.(fileId) }}>{t('前往表格质量控制')}</button>}
    </div>}
    {navigation && navigation.stage !== 'setup' && (error ? <div className="workflow-read-status">
      <p role="alert" className="error-panel">{t(error)}</p>
      <button type="button" disabled={busy || running} onClick={() => { if (canLeave()) reload() }}>{t('重新载入分析配置')}</button>
    </div> : !ready && <DelayedStatus>{t('正在载入工作表和已保存配置……')}</DelayedStatus>)}
    <WorkflowStage stage="setup">
      {error && <div className="error-panel" role="alert">
        <p>{t(error)}</p>
        <button type="button" disabled={busy || running} onClick={() => { if (canLeave()) reload() }}>{t('重新载入分析配置')}</button>
      </div>}
      {sourceKind === 'raw' && listError && <p className="error-panel" role="alert">{t(listError)}</p>}
      {sourceKind === 'prepared' && preparedError && <p role="alert" className="error-panel">{t(preparedError)}</p>}
      {!ready && !error && <DelayedStatus>{t('正在载入工作表和已保存配置……')}</DelayedStatus>}
      {ready && <>
        {saved && !saved.source && saved.selection.task_type === 'descriptive_boxplot' && <>
          <SourceSummary filename={filename} />
          <p>{t('历史字段配置：工作表 {sheet}；数值列 {numeric}；分组列 {group}；单位 {unit}。', {
            sheet: saved.selection.sheet_name, numeric: saved.selection.numeric_column,
            group: saved.selection.group_column ?? t('不分组'), unit: saved.selection.unit || t('未填写'),
          })}</p>
        </>}
        <div className="analysis-field-grid analysis-version-grid">
          <label>{t('数据来源类型')}
            <select value={sourceKind} disabled={busy || running} onChange={event => {
              if (!canLeave()) return
              setFieldsStatus('checking')
              setSourceKind(event.target.value as 'raw' | 'prepared')
              setHandoffError('')
              remember(null)
              setPage(1)
            }}>
              <option value="raw">{t('原始数据')}</option>
              <option value="prepared">{t('整理数据')}</option>
            </select>
          </label>
          {sourceKind === 'prepared' ? <label>{t('整理数据版本')}
            <select value={prepared?.id ?? ''} disabled={changingPage || busy || running} onChange={event => {
              if (canLeave()) choosePrepared(preparedOptions.find(v => v.id === event.target.value) ?? null)
            }}>
              <option value="">{t('请选择整理版本')}</option>
              {preparedOptions.map(v => <option key={v.id} value={v.id}>{v.source.sheet_name} · v{v.version} · {requireQuality &&
                <>{t(v.quality_confirmed === true ? '已确认质控' : '待质控')} · </>}{new Date(v.created_at).toLocaleString(locale)}</option>)}
            </select>
          </label> : <>
            <label>{t('原始数据版本')}
              <select value={selected?.id ?? ''} disabled={changingPage || busy || running} onChange={event => {
                if (!canLeave()) return
                setFieldsStatus('checking')
                setSelected(options.find(v => v.id === event.target.value) ?? null)
                setDatasetId('')
              }}>
                <option value="">{t('请选择成功的数据版本')}</option>
                {options.map(v => <option key={v.id} value={v.id}>{t('解析时间')} · {new Date(v.completed_at ?? v.created_at).toLocaleString(locale)}</option>)}
              </select>
            </label>
            <label>{t('分析工作表')}
              <select value={datasetId} disabled={!selected || busy || running} onChange={event => {
                if (!canLeave()) return
                setFieldsStatus('checking')
                setDatasetId(event.target.value)
              }}>
                <option value="">{t(selected ? '请选择工作表' : '请先选择数据版本')}</option>
                {selected?.datasets.map(d => <option key={d.id} value={d.id}>{d.sheet_name}</option>)}
              </select>
            </label>
          </>}
        </div>
        <div className="analysis-version-tools">
          <p className="muted">{t(sourceKind === 'prepared' ? '使用已确认的数据区域。单位是可编辑的分析标签，不会转换数值。' : '第一行用作字段名；从第 2 行至最后含值行分析完整数据，保留中间空行，不自动清洗。')}</p>
          {(page > 1 || (versions?.total ?? 0) > 5) && <>
            <button type="button" disabled={changingPage || page <= 1 || busy || running} onClick={() => setPage(page - 1)}>{t('上一页数据版本')}</button>
            <span>{t('第 {page} 页', { page: versions?.page ?? page })}</span>
            <button type="button" disabled={changingPage || !versions || page * 5 >= versions.total || busy || running} onClick={() => setPage(page + 1)}>{t('下一页数据版本')}</button>
          </>}
          <button type="button" disabled={busy || running} onClick={() => setRefresh(n => n+1)}>{t('刷新数据版本')}</button>
        </div>
        {!dataset && !requireQuality && <p className="warning-panel">{t(sourceKind === 'prepared' ? '新分析需明确选择整理数据版本，检查并保存配置。' : '新分析需明确选择原始数据版本，检查并保存配置。')}</p>}
      </>}
    </WorkflowStage>
    {ready && sourceChange && (navigation?.stage === 'setup' || navigation?.stage === 'plan') &&
      <p className="muted analysis-source">{t('所选来源为{selected}，已保存配置使用{saved}。请核对来源版本。',sourceChange)}</p>}
    {ready && !dataset && navigation && ['profile','plan'].includes(navigation.stage) && <div className="workflow-empty"><p>{t('请先在字段配置中明确选择数据版本与工作表。')}</p><button type="button" onClick={()=>navigation.setStage('setup')}>{t('前往字段配置')}</button></div>}
    {ready && dataset && (selected || prepared) && <SheetAnalysis qualityBlocked={qualityBlocked} beforeSave={() => resultCanLeave.current()} key={dataset.id} base={base} projectId={projectId} fileId={fileId} sheetName={dataset.sheet_name} dataset={dataset} structure={sourceKind === 'raw' ? selected : null} expectedSource={sourceKind === 'prepared' ? prepared?.source : saved?.source?.kind === 'dataset_version' && saved.source.dataset_id === dataset.id ? saved.source : undefined} saved={saved}
      running={running || !ready} onSaved={setSaved} onBusyChange={setBusy} onMatchChange={setFieldsStatus} onConflict={message => { reload(); setError(message) }} onPlanPublished={(id, revision) => {
        if (!viewActive || !navigation || !['plan','setup'].includes(navigation.stage)) return
        loadingPlan.current = {id,revision}
        reload()
        navigation.setStage('statistics')
      }} />}
    <AnalysisActivity onCanLeave={guard => { resultCanLeave.current = guard }}>
      <OnFirstVisit active={!navigation || viewActive && ['statistics', 'figure', 'explanation', 'report'].includes(navigation.stage)}>
      {ready && <StatisticsResults key={`${base}:${saved?.revision ?? 0}`} base={base} savedRevision={saved?.revision ?? null} savedSelection={saved?.selection} savedSource={saved?.source} savedPlan={saved?.analysis_plan}
      active={viewActive} selectedSource={sourceKind==='prepared'?prepared?.source:undefined}
      qualityBlocked={qualityBlocked} fieldsMatch={fieldsStatus==='saved' && !!saved?.source} planChanged={fieldsStatus==='needs_plan'} sourceChange={sourceChange} allowLegacySavedReport={allowLegacySavedReport} disabled={busy} onBusyChange={setRunning} onReloadSetup={()=>{if(canLeave())reload()}} />}
      </OnFirstVisit>
    </AnalysisActivity>
  </>
}

type AnalysisSetupProps = QualityHandoff & TableQualityOptions & {
  active?: boolean
  projectId: string; files: FileSummary[]; onOpenFiles?: () => void; analysisOnly?: boolean
  filesLoading?: boolean; filesError?: string; onReloadFiles?: () => void
  stage?: AnalysisStage; onStageChange?: (stage: AnalysisStage) => void
  fileId?: string; onFileChange?: (id: string) => void; registerLeaveGuard?: RegisterLeaveGuard
}
function AnalysisSetupContent({ active = true, projectId, files, onOpenFiles, analysisOnly = false, filesLoading = false, filesError = '', onReloadFiles, fileId, onFileChange, requestedSource, onRequestedSourceConsumed }: AnalysisSetupProps) {
  const { t, locale } = useI18n()
  const navigation = useWorkflowNavigation()
  const heading = useRef<HTMLHeadingElement>(null)
  const finishHandoff = useCallback(() => {
    if (navigation?.stage === 'setup' && heading.current) {
      heading.current.focus({preventScroll: true})
    }
    onRequestedSourceConsumed?.()
  }, [navigation?.stage, onRequestedSourceConsumed])
  // An empty string records a deliberate clear. Only an untouched picker can default locally.
  const [localId, setLocalId] = useState<string>()
  const available = files.filter(isAnalysisWorkbook)
  if (fileId && localId) setLocalId(undefined)
  if (active && !fileId && localId === undefined && !requestedSource && !filesLoading && !filesError && available.length === 1) {
    setLocalId(available[0].id)
  }
  const selectedId = fileId || localId || ''
  const selected = available.find(file => file.id === selectedId)
  const workbookLabel = (file: FileSummary) => file.filename + ' · ' + new Date(file.uploaded_at).toLocaleString(locale)
  const [readiness,setReadiness]=useState<Record<string,FileReadiness>>({})
  const onReadiness=useCallback((id:string,value:FileReadiness)=>setReadiness(previous=>previous[id]?.source===value.source&&previous[id]?.configured===value.configured?previous:{...previous,[id]:value}),[])
  const [visitedIds, setVisitedIds] = useState<string[]>([])
  if (selected && !visitedIds.includes(selected.id)) setVisitedIds(ids => [...ids, selected.id])
  return <section className="analysis-setup" aria-label={t('数据分析')}>
    <WorkflowNavigation onOpenFiles={onOpenFiles} readiness={readiness[selectedId]??{source:false,configured:false}} />
    <div className={analysisOnly ? 'analysis-source-toolbar admin-selects' : 'analysis-source-toolbar'}>
      <label>{t("用于分析的文件")}<select title={selected && workbookLabel(selected)} value={selected?.id ?? ''} onChange={event => {
        const id = event.target.value
        if (fileId === undefined || !id) setLocalId(id)
        onFileChange?.(id)
      }}>
        <option value="">{t("请选择已保存文件")}</option>
        {available.map(file => <option key={file.id} value={file.id}>{workbookLabel(file)}</option>)}
      </select></label>
    </div>
    {filesLoading ? <DelayedStatus>{t('正在读取文件列表……')}</DelayedStatus> : filesError && <div className="analysis-file-status">
      <p role="alert" className="error-panel">{t(filesError)}</p>
      {onReloadFiles && <button type="button" onClick={onReloadFiles}>{t('刷新文件列表')}</button>}
    </div>}
    <WorkflowStage stage="setup">
      <div className="analysis-setup-heading">
        <h2 tabIndex={-1} ref={heading}>{t("字段配置")}</h2>
        <p className="muted">{t("每个文件保存一份当前配置；保存新选择会更新该文件的配置。")}</p>
      </div>
    </WorkflowStage>
    {!filesLoading && !filesError && !available.length && <p className="muted">
      {t(analysisOnly ? '客户资料中暂无可用于分析的 Excel 文件。' : '请先在当前项目上传一份可预览的 Excel。')}
    </p>}
    {!selected && !filesLoading && !filesError && navigation && <>
      {(['profile', 'plan', 'statistics'] as const).map(stage => <WorkflowStage key={stage} stage={stage}><p className="workflow-empty">{t("请先选择文件并保存字段配置。")}</p></WorkflowStage>)}
      <WorkflowEmptyResults message="请先选择文件并完成描述统计。" />
    </>}
    {available.filter(file => visitedIds.includes(file.id)).map(file => <div key={`${projectId}:${file.id}`} hidden={selected?.id !== file.id}><FileAnalysis setupHeading={heading} requestedSource={requestedSource} onRequestedSourceConsumed={finishHandoff} active={active && selected?.id === file.id} onReadiness={onReadiness} projectId={projectId} fileId={file.id} filename={file.filename} /></div>)}
  </section>
}

export default function AnalysisSetup(props: AnalysisSetupProps) {
  return <WorkflowProvider tableScope={props.tableScope} defaults={props.defaults} requireQuality={props.requireQuality} onOpenQuality={props.onOpenQuality} stage={props.stage} onStageChange={props.onStageChange}><AnalysisActivity registerLeaveGuard={props.registerLeaveGuard}><AnalysisSetupContent key={props.projectId} {...props} /></AnalysisActivity></WorkflowProvider>
}
