import { useEffect, useState, type Ref } from 'react'
import DelayedStatus from '../../shared/components/DelayedStatus'
import { safeError, useI18n } from '../../shared/i18n'
import type { Project } from '../projects/projectTypes'
import { projectBase } from '../research-intake/api'
import { useResearchRead } from '../research-results/api'
import useResearchDraft from '../research-results/useResearchDraft'
import { basePath, literatureRequest, validSearch, type Search } from '../literature/literatureApi'
import { TaskRequestError } from '../tasks/taskApi'
import { SciDraftGenerator, ThesisDraftGenerator } from './SciDraftGenerator'
import { SciDraftReader } from './SciDraftReader'
import { SciDraftRevision } from './SciDraftRevision'
import CustomerFormalManuscript from './CustomerFormalManuscript'
import type { DraftRequest } from './useSciDraftRead'
import type { UpdatePaperRoute } from './customerPaperNavigation'
import { fixedRevision, validCustomerRouteId } from './customerReviewNavigation'
import type { ThesisRequirements } from './thesisProjectRequirements'
import { PastThesisOpinions, SavedThesisVersion, ThesisHistory } from './ThesisDraftHistory'
import type { SciSettingsState } from './sciProjectSettings'
import { useStepRead } from './useStepRead'

type Draft = { manuscript_id: string; revision: number; request_id: string }

function LinkedSciTask({projectId, taskId, update}: {projectId:string; taskId:string; update:UpdatePaperRoute}) {
  const {t} = useI18n()
  const [error, setError] = useState(''), [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const path = basePath(projectId) + '/searches/' + encodeURIComponent(taskId)
    void literatureRequest(path, controller, (value): value is Search => validSearch(value, projectId) && value.id === taskId)
      .then(() => {
        if (!controller.signal.aborted) update({task:undefined, view:'select', search:taskId}, true, true)
      }).catch(cause => {
        if (controller.signal.aborted) return
        if (cause instanceof TaskRequestError && cause.status === 404) update({task:undefined, view:undefined, search:undefined}, true, true)
        else setError(safeError(cause, '文献资料读取失败，请重试。'))
      })
    return () => controller.abort()
  }, [projectId, taskId, update, attempt])
  return error ? <p role="alert">{t(error)} <button type="button" onClick={() => {setError(''); setAttempt(n => n + 1)}}>{t('重试')}</button></p>
    : <DelayedStatus>{t('正在读取检索记录……')}</DelayedStatus>
}

export default function CustomerSciWorkflow({ project, params, headingRef, onDetails, onMaterials, onOrganizer, onResources, onUpdateRoute, openSearch, legacyTaskId }: {
  project: Project; params: URLSearchParams; headingRef: Ref<HTMLHeadingElement>; onDetails: () => void
  onUpdateRoute: UpdatePaperRoute; openSearch?: boolean; legacyTaskId?: string; onMaterials?: () => void; onOrganizer?: () => void; onResources?: () => void
}) {
  const { t } = useI18n()
  const base = projectBase(project.id)
  const view = params.get('view')
  const manuscript = params.get('manuscript')
  const revision = fixedRevision(params.get('revision'))
  const request = params.get('writingRequest')
  const pinned = params.has('manuscript') || params.has('revision') || params.has('writingRequest')
  const validVersion = validCustomerRouteId(manuscript) && !!revision
  const invalid = pinned && (!validVersion || (request !== null && !validCustomerRouteId(request)))
  const thesis = project.project_type === 'thesis'
  const history = thesis && view === 'draft-history'
  const pastOpinions = thesis && view === 'past-opinions' && validCustomerRouteId(params.get('round'))
  const saved = thesis && validVersion && !request && ['exports','saved','body'].includes(view ?? '')
  const search = openSearch || view === 'select'
  const searchParam = params.get('search')
  const searchId = validCustomerRouteId(searchParam) ? searchParam : undefined
  const query = validVersion ? '?' + new URLSearchParams({ manuscript_id: manuscript, revision: String(revision) }) : ''
  const current = useStepRead<{ draft: Draft | null }>(base + '/sci-current-draft' + query, !legacyTaskId && !invalid && !request && !history && !pastOpinions && !saved)
  const currentDraft = current.data?.draft
  const [review, setReview] = useResearchDraft<Draft | null>(project.id, 'thesis-review-location', () => null)
  // Restore only this tab's still-current thesis. Explicit links and newer drafts always win.
  const resumeReview = thesis && !pinned && !view && !!currentDraft && !!review &&
    review.manuscript_id === currentDraft.manuscript_id && review.revision === currentDraft.revision &&
    review.request_id === currentDraft.request_id
  const draft = validVersion && request ? { manuscript_id: manuscript, revision, request_id: request } : currentDraft
  const generator = search || (!pinned && currentDraft === null)
  // Reopen an unfinished project with both reads in flight. Only the current response selects a draft.
  const settings = useResearchRead<SciSettingsState>(base + '/sci-settings', !thesis && (generator || !pinned && current.preview?.draft === null))
  const requirements = useResearchRead<ThesisRequirements>(base + '/thesis-requirements', generator && thesis)
  const clear = { round:undefined, item:undefined, reference:undefined, manuscript: undefined, revision: undefined, writingRequest: undefined, paragraph: undefined, search: undefined }
  const show = (manuscript: string, revision: number, writingRequest: string) =>
    onUpdateRoute({ ...clear, manuscript, revision, writingRequest, view: 'writing' }, true)
  useEffect(() => {
    if (legacyTaskId || search || invalid || request || history || pastOpinions || saved || !currentDraft) return
    // Keep the base request in the address so a refresh can resume the same conversation.
    onUpdateRoute({ manuscript: currentDraft.manuscript_id, revision: currentDraft.revision, writingRequest: currentDraft.request_id,
      view: resumeReview ? 'formal' : 'writing' }, true, true)
  }, [currentDraft, history, invalid, legacyTaskId, onUpdateRoute, pastOpinions, request, resumeReview, saved, search])
  const currentButton = <button type="button" className={thesis ? 'button-accent' : 'button-quiet'}
    onClick={() => onUpdateRoute({ ...clear, view: thesis ? 'writing' : undefined }, true)}>{t(thesis ? '查看当前稿件' : '查看当前初稿')}</button>

  let content
  if (legacyTaskId) {
    content = <LinkedSciTask key={legacyTaskId} projectId={project.id} taskId={legacyTaskId} update={onUpdateRoute}/>
  } else if (invalid || (!thesis && !search && pinned && !request && current.data?.draft === null)) {
    content = <div role="alert">{t('这个版本没有可读取的正文。')} {currentButton}</div>
  } else if (history) {
    content = <ThesisHistory projectId={project.id} update={onUpdateRoute}/>
  } else if (pastOpinions) {
    content = <PastThesisOpinions projectId={project.id} roundId={params.get('round')!} update={onUpdateRoute}/>
  } else if (saved || (thesis && validVersion && !request && current.data?.draft === null)) {
    content = <SavedThesisVersion projectId={project.id} manuscript={manuscript!} revision={revision!} update={onUpdateRoute}/>
  } else if (generator && !thesis && !settings.data && !settings.error) {
    content = <DelayedStatus>{t('正在读取稿件资料……')}</DelayedStatus>
  } else if (generator) {
    content = <>
      {search && draft && <button type="button" className="button-accent" onClick={() =>
        show(draft.manuscript_id, draft.revision, draft.request_id)}>{t(thesis ? '返回稿件' : '返回初稿')}</button>}
      {thesis ? <ThesisDraftGenerator project={project} requirements={requirements.data} onOpenProject={onDetails} onOpenMaterials={onMaterials} onOpenOrganizer={onOrganizer}
          onOpenResources={onResources} onSubmitted={show} initialSearchId={searchId}/>
        : settings.error ? <p role="alert">{t(settings.error)} <button onClick={settings.refresh}>{t('重试')}</button></p>
        : !settings.data?.settings && !search ? <p>{t('此项目尚未填写 SCI 建项资料。')} <button onClick={onDetails}>{t('补充 SCI 建项资料')}</button></p>
        : <SciDraftGenerator project={project} settings={settings.data?.settings ?? null} onSubmitted={show} onOpenProject={onDetails}
            searchView={search} initialSearchId={searchId} onSearchChange={id => onUpdateRoute({view:'select',search:id || undefined}, true)}
            onOpenOrganizer={onOrganizer} onOpenResources={onResources} />}
    </>
  } else if (draft) {
    const props = { thesis, projectId: project.id, manuscriptId: draft.manuscript_id, revision: draft.revision, requestId: draft.request_id }
    const adjustSources = (fixed: DraftRequest) => onUpdateRoute({ manuscript: fixed.manuscriptId,
      revision: fixed.revision, writingRequest: fixed.requestId, view: 'select' })
    const openFormal = (fixed: DraftRequest) => {
      setReview({manuscript_id:fixed.manuscriptId, revision:fixed.revision, request_id:fixed.requestId})
      onUpdateRoute({...clear, view:'formal', manuscript:fixed.manuscriptId, revision:fixed.revision, writingRequest:fixed.requestId}, true)
    }
    if (thesis && (view === 'formal' || resumeReview)) {
      content = <CustomerFormalManuscript key={props.requestId} projectId={props.projectId} manuscriptId={props.manuscriptId}
        revision={props.revision} requestId={props.requestId}
        onBack={()=>{setReview(null); show(props.manuscriptId, props.revision, props.requestId)}}/>
    } else if (view === 'body') {
      content = <>
        {thesis ? <div className="customer-actions">
          <p role="status">{t('正在查看历史版本，下载的是这一版。')}</p>
          {currentButton}
        </div> : currentButton}
        <SciDraftReader key={props.requestId} {...props}/>
      </>
    } else {
      content = <SciDraftRevision key={props.requestId} {...props} onAdjustSources={adjustSources} onFormal={thesis?openFormal:undefined}
        onContinued={id=>show(props.manuscriptId,props.revision,id)}/>
    }
  } else if (current.error) {
    content = <p role="alert" className="error-panel">{t(current.error)} <button onClick={current.refresh}>{t('重试')}</button></p>
  } else {
    content = <DelayedStatus>{t('正在读取稿件资料……')}</DelayedStatus>
  }
  return <section className="customer-section customer-manuscript-workflow">
    <div className="customer-section-heading"><h1 ref={headingRef} tabIndex={-1} className="visually-hidden">{t('文献与初稿')}</h1>
      {thesis && (history || saved || pastOpinions ? currentButton : <button type="button" className="button-accent"
        onClick={() => onUpdateRoute({...clear, view:'draft-history'})}>{t('历史版本')}</button>)}
    </div>
    {content}
  </section>
}
