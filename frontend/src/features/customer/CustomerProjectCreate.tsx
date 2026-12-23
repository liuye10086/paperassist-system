import { useEffect, useRef, useState, type FormEvent } from 'react'
import ActionToast from '../../shared/components/ActionToast'
import { createArtifactSubmission, type ArtifactSubmission } from '../../shared/api/artifactSubmission'
import { safeError, useI18n } from '../../shared/i18n'
import ProjectCreateDialog from '../projects/ProjectCreateDialog'
import { DEFAULT_OUTPUT_LANGUAGE, customerProjectTypeNames, isProject, type Project } from '../projects/projectTypes'
import { IntakeError, intakeRequest } from '../research-intake/api'
import useResearchDraft from '../research-results/useResearchDraft'
import SciSettingsFields from './SciSettingsFields'
import ThesisBasicsFields from './ThesisBasicsFields'
import { prepareSciSettings, restoreSciSettingsDraft, sciSettingsDraft, type StoredSciSettingsDraft } from './sciProjectSettings'
import { prepareThesisBasics, thesisBasicsDraft, type ThesisBasicsDraft } from './thesisProjectRequirements'
import type { BillingDraft } from '../billing/contracts'
import { validCustomerRouteId } from './customerReviewNavigation'

type Draft = {
  name: string
  goal: string
  submission: ArtifactSubmission | null
  projectType?: Project['project_type']
  sci?: StoredSciSettingsDraft
  thesis?: ThesisBasicsDraft
  includeThesisRequirements?: boolean
}
const emptyDraft = (): Draft => ({ name: '', goal: '', submission: null })

function restoreDraft(saved?: BillingDraft): Draft {
  if (!saved) return emptyDraft()
  const { name, research_topic, project_type, sci_settings, thesis_requirements, default_output_language } = saved.project
  return {
    name, goal: research_topic, projectType: project_type, submission: null,
    ...(sci_settings && { sci: sciSettingsDraft(sci_settings) }),
    ...(thesis_requirements && { thesis: { ...thesis_requirements, language: default_output_language, keywordInput: '' } }),
  }
}

export default function CustomerProjectCreate({ onCreated, onClose, onCheckout, restored }: {
  onCreated: (project: Project) => void
  onClose: () => void
  onCheckout?: (draftId: string) => void
  restored?: BillingDraft
}) {
  const { t } = useI18n()
  const [draft, setDraft] = useResearchDraft(restored?.id ?? 'new-project', 'customer-project-create', () => restoreDraft(restored))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  const projectType = draft.projectType ?? 'research'
  const isThesis = projectType === 'thesis'
  const sci = restoreSciSettingsDraft(draft.sci)
  const outputLanguage = restored?.project.default_output_language ?? DEFAULT_OUTPUT_LANGUAGE
  const thesis = { ...(draft.thesis ?? thesisBasicsDraft()), language: draft.thesis?.language || outputLanguage }
  const includeThesisRequirements = draft.includeThesisRequirements ?? !!draft.thesis
  const locked = busy || !!draft.submission

  function change(update: Partial<Draft>) {
    setDraft(previous => ({ ...previous, ...update }))
    setError('')
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (request.current) return
    const topic = draft.goal.trim()
    const name = draft.name.trim() || (isThesis ? Array.from(topic).slice(0,120).join('') : '')
    const goal = topic || (isThesis ? name : '')
    if (!name || !goal) {
      setError(isThesis ? '请填写项目名称或研究目标。' : '请填写项目名称和研究目标。')
      return
    }
    let submission = draft.submission
    if (!submission) {
      const validated = projectType === 'sci' ? prepareSciSettings(sci) : null
      if (validated && 'error' in validated) { setError(validated.error); return }
      const thesisRequirements = isThesis && includeThesisRequirements ? prepareThesisBasics(thesis) : null
      if (thesisRequirements && 'error' in thesisRequirements) { setError(thesisRequirements.error); return }
      submission = createArtifactSubmission({
        name, research_topic: goal, project_type: projectType, default_output_language: thesisRequirements?.language ?? outputLanguage,
        ...(projectType === 'research' ? { delivery_kinds: ['analysis'] } : {}),
        ...(validated ? { sci_settings: validated.settings } : {}),
        ...(thesisRequirements ? { thesis_requirements: thesisRequirements.basics } : {}),
      })
    }
    setDraft({ ...draft, submission })
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError('')
    let checkingReceipt = !!draft.submission
    try {
      let project: Project | { draft_id: string } | undefined
      if (checkingReceipt) {
        try {
          project = await intakeRequest<Project>(`/api/v1/project-create-requests/${encodeURIComponent(submission.key)}`, {
            signal: controller.signal,
          })
        } catch (cause) {
          if (!(cause instanceof IntakeError) || cause.status !== 404) throw cause
          checkingReceipt = false
        }
      }
      if (!checkingReceipt) project = await intakeRequest<Project | { draft_id: string }>('/api/v1/projects', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': submission.key,
          ...(restored && { 'Billing-Draft-Id': restored.id }) },
        body: submission.body, signal: controller.signal,
      })
      if (controller.signal.aborted) return
      if (project && 'draft_id' in project && validCustomerRouteId(project.draft_id) && onCheckout) {
        setDraft(restored ? { ...draft, submission: null } : emptyDraft())
        onCheckout(project.draft_id)
        return
      }
      if (!isProject(project) || project.project_type !== projectType) throw new Error('项目响应格式不正确，请刷新项目列表。')
      setDraft(emptyDraft())
      onCreated(project)
    } catch (cause) {
      if (controller.signal.aborted) return
      if (!checkingReceipt && cause instanceof IntakeError && cause.status < 500 && cause.status !== 408) {
        setDraft({ ...draft, submission: null })
        setError(safeError(cause, '创建项目失败，请检查输入后重试。'))
      } else {
        setError('项目创建结果待确认，请重试原请求。')
      }
    } finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return <ProjectCreateDialog busy={busy} onClose={onClose} title={restored ? '修改项目信息' : '新建项目'}>
    <form className="project-form customer-project-form" noValidate aria-busy={busy} onSubmit={event => void create(event)}>
      <div className="project-fields">
        <label><span className="customer-required-label">{t('项目类型')}</span><select required value={projectType} disabled={locked}
          onChange={event => change({ projectType: event.target.value as Project['project_type'] })}>
          {Object.entries(customerProjectTypeNames).map(([value, label]) =>
            <option value={value} key={value}>{t(label)}</option>)}
        </select></label>
        <label><span className={isThesis ? undefined : 'customer-required-label'}>{t('项目名称')}</span>
          <input required={!isThesis} value={draft.name} maxLength={120} readOnly={!!draft.submission} disabled={busy}
          onChange={event => change({ name: event.target.value })} /></label>
        <label><span className={isThesis ? undefined : 'customer-required-label'}>{t('研究目标')}</span>
          <textarea required={!isThesis} value={draft.goal} maxLength={500} rows={3} readOnly={!!draft.submission} disabled={busy}
          placeholder={t('例如，比较两组样本的指标差异。')}
          onChange={event => change({ goal: event.target.value })} /></label>
      </div>
      {projectType === 'sci' && <SciSettingsFields draft={sci} disabled={locked} mode="create"
        onChange={value => change({ sci: value })} onError={setError} />}
      {isThesis && <>
        <p className="muted">{t('项目名称或研究目标填写一项即可创建，正式写作要求可以稍后补充。')}</p>
        <label className="customer-project-optional">
          <input type="checkbox" checked={includeThesisRequirements} disabled={locked}
            onChange={event => change({includeThesisRequirements:event.target.checked})}/>
          {t('同时填写正式写作要求')}
        </label>
        {includeThesisRequirements && <ThesisBasicsFields draft={thesis} disabled={locked}
          onChange={value => change({thesis:value})} onError={setError}/>}
      </>}
      {error && (draft.submission ? <p className="error-panel" role="alert">{t(error)}</p>
        : <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>)}
      <div className="project-form-actions">
        <button type="submit" className="button-primary" disabled={busy}>
          {t(busy ? '正在创建……' : draft.submission ? '重试创建项目' : '创建项目')}
        </button>
        <button type="button" onClick={onClose} disabled={busy}>{t('取消')}</button>
      </div>
    </form>
  </ProjectCreateDialog>
}
