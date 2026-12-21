import ActionToast from '../../shared/components/ActionToast'
import { useContext, useEffect, useId, useRef, useState, type Ref } from 'react'
import { ReadPreviews, useReadPreview } from '../../shared/hooks/useReadPreview'
import { onApiSessionChanged } from '../../shared/api/client'
import { safeError, useI18n } from '../../shared/i18n'
import useDraftLeaveGuard, { type RegisterLeaveGuard } from '../projects/useDraftLeaveGuard'
import { IntakeError, intakeRequest, jsonRequest, projectBase } from '../research-intake/api'
import type { Content, Intake, MaterialRef, SampleRegistration, Version } from '../research-intake/contracts'
import DesignForm from '../research-intake/DesignForm'
import type { MaterialSource } from '../research-intake/MaterialReferences'
import { cleanMaterialRefs, withSampleMaterialRefs } from '../research-intake/state'
import '../research-intake/intake.css'
import '../research-intake/requirementLayout.css'
import { useResearchRead } from '../research-results/api'
import useResearchDraft from '../research-results/useResearchDraft'
import {
  availableTypes, analysisTypes, buildRequirementContent, deliveryChoices, mergeRequirementInput, onlyExcelStatistics, previousAnalyses, readRequirementInput,
  sameRequirementInput, selectedSpecies, speciesChoices, toggleRequirementChoice, upcomingTypes, type Choice, type RequirementInput,
} from './customerRequirementChoices'
import { customerBase, type Progress } from './customerWorkspaceApi'
import './customerRequirements.css'

const analystStatuses = new Set<Progress['status']>(['assigned', 'analyzing', 'needs_materials', 'materials_submitted', 'delivered'])

type Props = {
  projectId: string
  headingRef?: Ref<HTMLHeadingElement>
  onSubmitted: () => void
  registerLeaveGuard?: RegisterLeaveGuard
}
type Operation = Version['operation']
type Draft = { revision: number; baseline: RequirementInput; input: RequirementInput }
type PendingWrite = { key: string; body: { expected_revision: number; operation: Operation; content: Content; material_refs: MaterialRef[] } }
type LocalState = { draft: Draft | null; pending: PendingWrite | null }
type WriteResult = { revision: number; version: Version }
const emptyLocalState = (): LocalState => ({ draft: null, pending: null })
const speciesRequired = '请至少选择或填写一种研究物种。'

export default function CustomerRequirements(props: Props) {
  return <RequirementsForm key={props.projectId} {...props}/>
}

function RequirementsForm({ projectId, headingRef, onSubmitted, registerLeaveGuard }: Props) {
  const { t } = useI18n()
  const headingId = useId()
  const base = projectBase(projectId)
  const [root, setRoot] = useState<Intake | null>(null)
  const [reading, setReading] = useState(true)
  const [readAttempt, setReadAttempt] = useState(0)
  const [working, setWorking] = useState(false)
  const [saved, setSaved] = useState(false)
  const [needsReload, setNeedsReload] = useState(false)
  const [error, setError] = useState('')
  const [{ draft, pending }, setLocal] = useResearchDraft(projectId, 'customer-requirements', emptyLocalState)
  const sessionValid = useRef(true)
  const request = useRef<AbortController | null>(null)
  const typeField = useRef<HTMLFieldSetElement>(null)
  const speciesField = useRef<HTMLFieldSetElement>(null)

  const previews = useContext(ReadPreviews)
  const preview = useReadPreview(base + '/research-intake', root, !!root || reading)
  const displayed = root ?? (reading ? preview : null)
  const baseline = readRequirementInput(displayed?.current_requirement ?? null)
  const input = draft ? {...baseline, ...draft.input} : baseline
  const sampleInformation = input.sampleInformation ?? baseline.sampleInformation
  const files = useResearchRead<{id:string; filename:string}[]>(base+'/files', !!root)
  const sources: MaterialSource[] = [
    ...(Array.isArray(files.data) ? files.data.map(file => ({kind:'file' as const, id:file.id, name:file.filename})) : []),
    ...(displayed?.current_requirement?.material_sources ?? []).map(source => ({
      kind:'bio' as const, id:source.bio_dataset_version_id, name:source.dataset_name+' · v'+source.version,
    })),
  ]
  const selectedTypes = analysisTypes.filter(group => !group.customerChoice.disabledReason && input.selected.includes(group.type.id))
  const confirmation = displayed && buildRequirementContent(displayed, input, 'confirm', t)
  const retained = confirmation ? previousAnalyses(confirmation) : []
  const retainedDetails = retained.filter(choice => choice.parent)
  const typeRequired = retained.length ? '已保留原选择，请再选一种已开放的分析类型。' : '请选择至少一种分析类型。'
  const typeNeeded = !input.notes.trim()
  const needsSpecies = !confirmation || !onlyExcelStatistics(confirmation)
  const speciesRequiredNow = needsSpecies && (selectedTypes.length > 0 || !typeNeeded)
  const standardWorkflows = selectedTypes.filter(group => group.standardSteps.length > 0)
  const conflict = needsReload || !!(draft && root && draft.revision !== root.revision)
  const busy = reading || working
  useDraftLeaveGuard(registerLeaveGuard, !!draft, working || !!pending)

  useEffect(() => {
    const unsubscribe = onApiSessionChanged(() => {
      sessionValid.current = false
      request.current?.abort()
      setRoot(null)
      setReading(false)
      setWorking(false)
      setNeedsReload(false)
      setError('')
    })
    return () => { unsubscribe(); request.current?.abort() }
  }, [])

  useEffect(() => {
    if (!sessionValid.current) return
    const controller = new AbortController()
    request.current = controller
    void intakeRequest<Intake>(`${base}/research-intake`, { signal: controller.signal }).then(data => {
      if (controller.signal.aborted) return
      if (data?.project_id !== projectId || !Number.isSafeInteger(data.revision) || data.revision < 1 || !Array.isArray(data.deliveries)) {
        throw new Error('Invalid intake response')
      }
      setRoot(data)
      setNeedsReload(false)
    }).catch(cause => {
      if (!controller.signal.aborted) setError(safeError(cause, '需求读取失败，请重试。'))
    }).finally(() => {
      if (request.current === controller) request.current = null
      if (!controller.signal.aborted) setReading(false)
    })
    return () => controller.abort()
  }, [base, projectId, readAttempt])

  function reload() {
    if (!sessionValid.current || request.current) return
    setError('')
    setReading(true)
    setReadAttempt(value => value + 1)
  }

  function updateInput(next: RequirementInput) {
    if (!root || busy || pending) return
    setSaved(false)
    setError('')
    const original = draft?.baseline ?? baseline
    setLocal({ pending: null, draft: sameRequirementInput(next, original) ? null : {
      revision: draft?.revision ?? root.revision, baseline: original, input: next,
    } })
  }

  function resolveConflict(keepLocal: boolean) {
    if (!root || !draft || needsReload || busy || pending) return
    const merged = keepLocal ? mergeRequirementInput(draft.baseline, draft.input, baseline) : baseline
    setLocal({ pending: null, draft: sameRequirementInput(merged, baseline) ? null : {
      revision: root.revision, baseline, input: merged,
    } })
    setError('')
  }

  async function resolveWrite(write: PendingWrite, lookup = false) {
    if (!sessionValid.current || request.current) return
    const controller = new AbortController()
    request.current = controller
    if (!lookup) setLocal({ draft, pending: write })
    setSaved(false)
    setWorking(true)
    setError('')
    const { key, body } = write
    const revision = body.expected_revision + 1
    let accepted = false
    try {
      let version: Version
      if (lookup) {
        version = await intakeRequest<Version>(`${base}/requirements/requests/${encodeURIComponent(key)}`, { signal: controller.signal })
      } else {
        const result = await intakeRequest<WriteResult>(`${base}/requirements`, { ...jsonRequest(body, key), signal: controller.signal })
        if (result?.revision !== revision) throw new Error('Invalid requirement revision')
        version = result.version
      }
      if (controller.signal.aborted) return
      if (!version?.id || version.operation !== body.operation || version.content?.schema_version !== 1 ||
          (version.project_id && version.project_id !== projectId)) throw new Error('Invalid requirement version')
      setLocal(emptyLocalState())
      setNeedsReload(false)
      setRoot(previous => previous && previous.revision <= revision ? { ...previous, revision, current_requirement: version } : previous)
      setSaved(body.operation === 'save')
      accepted = true
    } catch (cause) {
      if (controller.signal.aborted) return
      if (lookup) {
        setError(cause instanceof IntakeError && cause.status === 404
          ? '尚未查到这次保存。可按原请求重试。'
          : safeError(cause, '需求读取失败，请重试。'))
      } else if (cause instanceof IntakeError && cause.status >= 400 && cause.status < 500 && cause.status !== 408) {
        setLocal({ draft, pending: null })
        if (cause.status === 409) setNeedsReload(true)
        else setError(safeError(cause, '需求保存失败，编辑内容已保留。'))
      }
    } finally {
      if (request.current === controller) request.current = null
      if (!controller.signal.aborted) setWorking(false)
    }
    if (accepted && body.operation === 'confirm') {
      previews?.delete(customerBase(projectId) + '/progress')
      previews?.delete(base + '/research-intake')
      onSubmitted()
    }
    else if (accepted && !root) reload()
  }

  function save(operation: Operation) {
    if (!root || !confirmation || busy || pending || conflict || request.current) return
    // Preserve submissions from drafts that already contain notes.
    if (operation === 'confirm' && typeNeeded && !selectedTypes.length) {
      setError(typeRequired)
      typeField.current?.focus()
      return
    }
    if (operation === 'confirm' && needsSpecies && !selectedSpecies(input).length) {
      setError(speciesRequired)
      speciesField.current?.focus()
      return
    }
    const content = operation === 'confirm' ? confirmation : buildRequirementContent(root, input, operation, t)
    if (Array.isArray(content.scope_items) && content.scope_items.length > 100) {
      setError('新选项与已有范围合计超过 100 项，请减少本次选择。')
      return
    }
    void resolveWrite({ key: crypto.randomUUID(), body: {
      expected_revision: root.revision, operation, content,
      material_refs: withSampleMaterialRefs(cleanMaterialRefs(root.current_requirement?.material_refs ?? []), sampleInformation?.samples ?? []),
    } })
  }

  const choiceProps = { selected: input.selected, onChange: (id: string, checked: boolean) => updateInput(toggleRequirementChoice(input, id, checked)) }
  const current = root?.current_requirement
  const disabled = busy || !!pending
  // B02-2: once an analyst holds the submitted requirement, an update starts a new version for them to re-check.
  const progress = useResearchRead<Progress>(customerBase(projectId) + '/progress', current?.operation === 'confirm')
  const updatesAssigned = current?.operation === 'confirm' && !!progress.data && analystStatuses.has(progress.data.status)
  return <section className="customer-section customer-requirements" aria-labelledby={headingId}>
    <h1 id={headingId} ref={headingRef} tabIndex={-1} className="visually-hidden">{t('选择需求')}</h1>
    {reading && !displayed && <p className="visually-hidden" role="status">{t('正在读取需求……')}</p>}
    {!root && !reading && error && <button type="button" onClick={reload}>{t('重新读取需求')}</button>}
    {displayed && <div className="customer-requirements__form" aria-busy={busy} inert={!root}>
      <div className="customer-requirements__row">
        <span><span id={`${headingId}-types`}>{t('分析类型')}</span>
          <small className={typeNeeded ? 'required' : undefined}>{t(typeNeeded ? '必选，可多选' : '可多选')}</small>
        </span>
        <fieldset ref={typeField} tabIndex={-1} aria-labelledby={`${headingId}-types`} disabled={disabled}>
          <div className="customer-requirements__types">
            <ChoiceGroup choices={availableTypes} {...choiceProps}/>
            <ChoiceGroup choices={upcomingTypes} selected={retained.map(choice => choice.id)}/>
          </div>
          {retainedDetails.length > 0 && <p className="customer-requirements__retained">
            {t('已保留原选择')}{retainedDetails.map(choice => <span key={choice.id}>{t(choice.label)}</span>)}
          </p>}
          {error === typeRequired && <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}
        </fieldset>
      </div>
      {standardWorkflows.length > 0 && <div className="customer-requirements__row">
        <span id={`${headingId}-standard`}>{t('已包含的分析')}</span>
        <fieldset aria-labelledby={`${headingId}-standard`}>
          <div className="customer-requirements__groups">
            {standardWorkflows.map(({type, customerChoice, standardSteps}) =>
              <div key={type.id} className="customer-requirements__group" role="group" aria-label={t(customerChoice.label)}>
                <h3>{t(customerChoice.label)}</h3>
                <ul className="customer-requirements__included">
                  {standardSteps.map(step => <li key={step}>{t(step)}</li>)}
                </ul>
              </div>)}
          </div>
        </fieldset>
      </div>}
      <div className="customer-requirements__row">
        <span><span id={`${headingId}-analyses`}>{t('个性化分析')}</span><small>{t('选填')}</small></span>
        <fieldset aria-labelledby={`${headingId}-analyses`} disabled={disabled}>
          {selectedTypes.length === 0 ? <p>{t('选择分析类型后可勾选对应的分析。')}</p> :
            <div className="customer-requirements__groups">
              {selectedTypes.map(group => <ChoiceGroup key={group.type.id} title={group.customerChoice.label} choices={group.analyses} {...choiceProps}/>)}
            </div>}
        </fieldset>
      </div>
      <div className="customer-requirements__row">
        <span><span id={`${headingId}-deliveries`}>{t('图件与交付')}</span><small>{t('选填')}</small></span>
        <fieldset aria-labelledby={`${headingId}-deliveries`} disabled={disabled}>
          <div className="customer-requirements__groups">
            {selectedTypes.map(group => <ChoiceGroup key={group.type.id} title={group.customerChoice.label} choices={group.figures} {...choiceProps}/>)}
            <ChoiceGroup title="项目交付" choices={deliveryChoices} {...choiceProps}/>
          </div>
        </fieldset>
      </div>
      <div className="customer-requirements__row">
        <span><span id={`${headingId}-species`}>{t('研究物种')}</span>
          <small className={speciesRequiredNow ? 'required' : undefined}>
            {t(!needsSpecies ? '选填' : speciesRequiredNow ? '必选，可多选' : '仅做普通 Excel 统计可不填')}
          </small>
        </span>
        <fieldset className="customer-requirements__species" ref={speciesField} tabIndex={-1} aria-labelledby={`${headingId}-species`} disabled={disabled}>
          <ChoiceGroup choices={speciesChoices} selected={input.species ?? []} onChange={(name, checked) => {
            const selected = new Set(input.species)
            if (checked) selected.add(name)
            else selected.delete(name)
            updateInput({...input, species: speciesChoices.map(choice => choice.id).filter(id => selected.has(id))})
          }}/>
          <label className="customer-requirements__other-species">{t('其他物种')}
            <input type="text" value={input.otherSpecies ?? ''} placeholder={t('多个名称用逗号或顿号分隔')}
              onChange={event => updateInput({...input, otherSpecies:event.target.value})}/>
          </label>
          {error === speciesRequired && <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}
        </fieldset>
      </div>
      <div className="customer-requirements__samples">
        <p className="customer-requirements__sample-hint"><strong>{t('样本资料（选填）')}</strong>
          {t('先添加样本分组，再填写样本信息或从表格导入。')}
        </p>
        {files.error && <div className="customer-requirements__source-error">
          <p>{t('样本来源列表读取失败，仍可手动填写样本信息。')}</p>
          <button type="button" disabled={files.loading} onClick={files.refresh}>{t('重新读取材料')}</button>
        </div>}
        <DesignForm mode="customerSamples" projectId={projectId} sources={sources} disabled={disabled}
          value={{ schema_version:1, ...sampleInformation }}
          onChange={value => updateInput({...input, sampleInformation:{
            groups:(value.groups ?? []) as SampleRegistration['groups'], samples:(value.samples ?? []) as SampleRegistration['samples'],
          }})}/>
      </div>
    </div>}
    {error && error !== speciesRequired && error !== typeRequired && (root && !pending
      ? <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>
      : <p role="alert" className="error-panel">{t(error)}</p>)}
    {conflict && !pending && <div className="customer-requirements__recovery">
      <p role="status">{t(needsReload
        ? '服务器已有新版本，草稿已保留。重新读取后核对并合并，再保存。'
        : '服务器版本已读取。可合并本地修改或采用服务器版本。')}</p>
      <div className="customer-requirements__actions">
        <button type="button" disabled={busy} onClick={reload}>{t('读取服务器版本并保留草稿')}</button>
        {!needsReload && draft && root && <>
          <button type="button" disabled={busy} onClick={() => resolveConflict(true)}>{t('合并本地修改')}</button>
          <button type="button" disabled={busy} onClick={() => resolveConflict(false)}>{t('采用已读取的服务器版本')}</button>
        </>}
      </div>
    </div>}
    {pending && working && <p className="visually-hidden" role="status">{t('正在处理需求请求……')}</p>}
    {pending && !working && <div className="customer-requirements__recovery">
      <p role="status">{t('需求保存结果尚未确认。请核对或按原请求重试。')}</p>
      <div className="customer-requirements__actions">
        <button type="button" disabled={reading} onClick={() => void resolveWrite(pending, true)}>{t('核对保存结果')}</button>
        <button type="button" disabled={reading} onClick={() => void resolveWrite(pending)}>{t('按原请求重试')}</button>
      </div>
    </div>}
    {root && updatesAssigned && <p className="customer-requirements__impact" role="note">
      {t('更新后，分析员需要按新需求重新核对。已发布的交付仍可下载。')}
    </p>}
    {displayed && <footer className="customer-requirements__actions">
      {!pending && draft && <span className="customer-requirements__status" role="status">{t('有未保存的修改。')}</span>}
      {saved && <ActionToast onDismiss={() => setSaved(false)}>{t('草稿已保存。')}</ActionToast>}
      <button type="button" className="button-accent" disabled={disabled || conflict} onClick={() => save('save')}>{t('保存草稿')}</button>
      <button type="button" className="button-primary" disabled={disabled || conflict} onClick={() => save('confirm')}>
        {t(updatesAssigned ? '更新已提交的需求' : '提交需求')}
      </button>
    </footer>}
  </section>
}

function ChoiceGroup({ choices, title, selected, onChange }: {
  choices: Choice[]
  title?: string
  selected: string[]
  onChange?: (id: string, checked: boolean) => void
}) {
  const { t } = useI18n()
  return <div className="customer-requirements__group" role={title ? 'group' : undefined} aria-label={title && t(title)}>
    {title && <h3>{t(title)}</h3>}
    <div className="customer-requirements__choices">
      {choices.map(choice => <label className="customer-requirements__choice" key={choice.id}>
        <input type="checkbox" checked={selected.includes(choice.id)} disabled={!!choice.disabledReason}
          onChange={event => onChange?.(choice.id, event.target.checked)}/>
        <span>{t(choice.label)}</span>
        {choice.disabledReason && <small>{t(choice.disabledReason)}</small>}
      </label>)}
    </div>
  </div>
}
