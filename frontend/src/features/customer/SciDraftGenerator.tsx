import {useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent} from 'react'
import {onApiSessionChanged} from '../../shared/api/client'
import ActionToast from '../../shared/components/ActionToast'
import DelayedStatus from '../../shared/components/DelayedStatus'
import {useListResult} from '../../shared/hooks/useListResult'
import {apiError, safeError, useI18n} from '../../shared/i18n'
import {parsedMaterialLabel} from '../../shared/parsedMaterialLabel'
import {useEvidenceResource} from '../literature/evidenceHooks'
import {EvidencePagination} from '../literature/LiteratureMaterials'
import {basePath, literatureRequest, validPage, validReference, validSearch, type Page, type Reference, type Search} from '../literature/literatureApi'
import {suggestManualPubMedQuery, suggestPubMedQuery} from '../literature/pubmedKeywords'
import {articleHeading} from '../manuscripts/articleStructure'
import {sciChapterLabel} from './paperMaterials'
import {useAnalysisWritingTransfer} from '../manuscripts/analysisWritingTransfer'
import {emptyInput, manuscriptBase, validCandidates, validManuscript, type Candidates, type Manuscript, type ManuscriptInput} from '../manuscripts/manuscriptTypes'
import {defaultPaperFiles, preparePaperDraft, type DraftReference} from '../manuscripts/preparePaperDraft'
import {findPaperDraft, isPaperDraftRejected, isWritingPreviewStale, submitPaperDraft} from '../manuscripts/submitPaperDraft'
import SciLengthTarget from './SciLengthTarget'
import ThesisLengthTarget from './ThesisLengthTarget'
import WritingNotice from '../manuscripts/WritingNotice'
import {generalThesisOutline, validThesisInput, type SchoolPurpose} from '../manuscripts/thesisTypes'
import {canonicalJson, frozenWritingEvidence, writableSchoolPurpose} from '../manuscripts/writingLiveTypes'
import type {Project} from '../projects/projectTypes'
import {jsonRequest} from '../research-intake/api'
import {useResearchRead} from '../research-results/api'
import useResearchDraft from '../research-results/useResearchDraft'
import {TaskRequestError} from '../tasks/taskApi'
import {isTask, type TaskView} from '../tasks/taskTypes'
import type {SciSettings} from './sciProjectSettings'
import type {ThesisRequirements} from './thesisProjectRequirements'
import ThesisDraftMaterials from './ThesisDraftMaterials'
import {thesisDraftMaterials} from './thesisGenerationInput'
import './sciDraftGenerator.css'

type SharedProps = {project: Project; initialSearchId?:string; onOpenProject?: () => void; onOpenOrganizer?: () => void; onOpenResources?: () => void; onOpenMaterials?: () => void; onSubmitted: (manuscriptId: string, revision: number, requestId: string) => void}
type Props = SharedProps & {settings:SciSettings | null; searchView?: boolean; onSearchChange?: (id:string) => void}
type ThesisProps = SharedProps & {requirements?:ThesisRequirements | null}
type Ticket = {key: string; input: ManuscriptInput; references: DraftReference[]; manuscriptId?: string; preparedId?: string; revision?: number; needsSkillsConfirmation?: true; writingStarted?: boolean}
const maxPapers = 20
const maxSciFigures = 20
const ignoreDenied = () => undefined
const pending = (status: string) => status === 'queued' || status === 'running'
const receiptUnknown = '暂时无法确定这次提交是否成功。请先查看提交结果。'

function hasUnconfirmedWriting(ticket: Ticket) {
  // Older tickets recorded the confirmation screen, but could also have sent the write.
  return !!ticket.preparedId && !!ticket.revision && (ticket.writingStarted ?? ticket.needsSkillsConfirmation === true)
}

function draftMaterials(project: Project, candidates: Candidates, current?: Manuscript) {
  const plan = candidates.paper_plan
  const input = emptyInput(plan?.title || project.name, project.default_output_language ?? 'zh-CN')
  input.expected_revision = current?.current_revision ?? 0
  if (plan) input.paper_plan_token = plan.token
  const linked = new Set(plan?.materials.map(material => material.selection.file_id))
  // Earlier projects may have a result already attributed to one of their uploaded files.
  const previous = current?.versions.find(version => version.revision === current.current_revision)?.input
  const configuredFigures = new Set(plan?.sci_figures?.map(figure => figure.figure_id))
  const useFormalFigures = plan?.sci_figures !== undefined || plan?.sci_figures_need_configuration === true
  const previousImageRoles = new Map(previous?.sources.filter(source => source.kind === 'original' &&
    (source.role === 'methods' || source.role === 'user_results')).map(source => [source.id, source.role]))
  const files = defaultPaperFiles(candidates.items.filter(file => !useFormalFigures || file.kind !== 'original' ||
    !file.allowed_roles.includes('image_observation') || !configuredFigures.has(file.id) && previousImageRoles.has(file.id)), linked)
  input.sources = files.map(file => {
    const previousRole = useFormalFigures && file.kind === 'original' && file.allowed_roles.includes('image_observation')
      ? previousImageRoles.get(file.id) : undefined
    const role = previousRole && file.allowed_roles.includes(previousRole) ? previousRole
      : !useFormalFigures && plan?.kind === 'research' && file.kind === 'original' && file.allowed_roles.includes('image_observation')
        ? 'image_observation' : file.allowed_roles.includes('methods') ? 'methods' : file.allowed_roles[0]
    return {id:file.id, kind:file.kind, file_id:file.file_id, role}
  })
  if (previous?.reported_result && plan?.kind === 'research') {
    const sourceIds = previous.reported_result.source_ids.map(id => {
      const original = previous.sources.find(source => source.id === id && source.role === 'user_results')
      return files.find(file => file.file_id === original?.file_id && file.allowed_roles.includes('user_results'))?.id
    })
    if (sourceIds.length && sourceIds.every((id): id is string => !!id)) {
      input.reported_result = {text: previous.reported_result.text, source_ids: sourceIds}
      input.sources = input.sources.map(source => sourceIds.includes(source.id) ? {...source, role:'user_results'} : source)
    }
  }
  const hasResult = !!input.reported_result || !!plan?.sections.some(section => section.text.trim()) ||
    !!plan?.materials.some(material => material.result.trim())
  const parsing = files.filter(file => file.kind === 'original' && /\.(docx|xlsx)$/i.test(file.label))
  return {input, hasResult, parsing}
}

function referenceCitation(reference: Reference) {
  return [reference.record.journal, reference.record.year, `PMID ${reference.pmid}`].filter(Boolean).join(' · ')
}

function ReferenceDetails({reference, onClose}: {reference: Reference; onClose: () => void}) {
  const {t} = useI18n()
  const titleId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    if (!element.open) {
      if (typeof element.showModal === 'function') element.showModal()
      else element.setAttribute('open', '')
    }
    return () => { if (element.open && typeof element.close === 'function') element.close() }
  }, [])

  const {record} = reference
  const abstract = record.abstract.filter(part => part.text.trim())
  return <dialog ref={dialog} className="sci-reference-dialog" aria-labelledby={titleId}
    onCancel={event => {event.preventDefault(); onClose()}}>
    <header>
      <h2 id={titleId}>{record.title || t('题名未提供')}</h2>
      <button type="button" className="button-accent" onClick={onClose}>{t('关闭详情')}</button>
    </header>
    <div className="sci-reference-dialog-body">
      {record.authors.length > 0 && <p>{record.authors.join(', ')}</p>}
      <p className="muted">{referenceCitation(reference)}</p>
      <h3>{t('原文摘要')}</h3>
      {abstract.length ? abstract.map((part, index) => <p key={index} className="sci-reference-abstract-part">
        {part.label && <strong>{part.label} · </strong>}{part.text}</p>) : <p>{t('摘要未返回')}</p>}
      <a href={`https://pubmed.ncbi.nlm.nih.gov/${reference.pmid}/`} target="_blank" rel="noopener noreferrer">{t('PubMed 原始条目')}</a>
    </div>
  </dialog>
}

function Generator({project, settings, requirements, searchView, initialSearchId, onSearchChange, onSubmitted, onOpenProject, onOpenOrganizer, onOpenResources, onOpenMaterials}: Props & {requirements?:ThesisRequirements | null}) {
  const {t, locale} = useI18n()
  const id = project.id, lit = basePath(id), base = manuscriptBase(id)
  const school = project.project_type === 'thesis'
  const scope = school ? 'thesis-simple-' : 'sci-simple-'
  const keywords = requirements?.keywords ?? settings?.keywords ?? []
  const [draftQuery, setDraftQuery] = useResearchDraft(id, scope + 'query', () => suggestPubMedQuery(keywords).query || (school ? keywords.join(' ') : ''))
  const [editedQuery, setEditedQuery] = useState<string | null>(null)
  const [recentSearch, setRecentSearch] = useResearchDraft(id, scope + 'search' + (school && initialSearchId ? ':' + initialSearchId : ''), () => initialSearchId ?? '')
  const pinnedSearch = !school && !!initialSearchId
  const searchId = pinnedSearch || searchView ? initialSearchId ?? '' : recentSearch
  function selectSearch(id:string) {
    setRecentSearch(id)
    onSearchChange?.(id)
  }
  const [ticket, setTicket] = useResearchDraft<Ticket | null>(id, scope + 'submit', () => null)
  const [checkedAttempt, setCheckedAttempt] = useState('')
  const receiptPending = !!ticket && hasUnconfirmedWriting(ticket)
  const receiptMissing = receiptPending && checkedAttempt === ticket.key
  const legacyPreview = ticket?.writingStarted === undefined && ticket?.needsSkillsConfirmation
  const [purposes, setPurposes] = useResearchDraft<Record<string,SchoolPurpose>>(id, 'thesis-chapter-purposes', () => ({}))
  const [resultTargets, setResultTargets] = useResearchDraft<Record<string,string>>(id, 'thesis-result-chapter', () => ({}))
  const [tableRoles, setTableRoles] = useResearchDraft<Record<string,boolean>>(id, 'thesis-result-tables', () => ({}))
  const [omittedCitation, setOmittedCitation] = useResearchDraft(id, 'thesis-omitted-citation', () => '')
  const transfer = useAnalysisWritingTransfer()
  const [requestedPage, setPage] = useState(1), [selectedOnly, setSelectedOnly] = useState(false)
  const [readingReference, setReadingReference] = useState<Reference | null>(null)
  const [refresh, setRefresh] = useState(0), [projectRefresh, setProjectRefresh] = useState(0)
  const [busy, setBusy] = useState(''), [error, setError] = useState('')
  const [literatureError, setLiteratureError] = useState('')
  const [needsEvidence, setNeedsEvidence] = useState(false)
  const [failedRecovery, setFailedRecovery] = useState('')
  const operation = useRef<AbortController | null>(null)
  const searchKey = useRef({signature:'', key:''})
  useEffect(() => {
    const stop = () => {operation.current?.abort(); operation.current = null}
    const unsubscribe = onApiSessionChanged(stop)
    return () => {stop(); unsubscribe()}
  }, [])
  const search = useResearchRead<Search>(searchId ? lit + '/searches/' + encodeURIComponent(searchId) : '', !!searchId,
    value => validSearch(value, id) && pending(value.task.status))
  const savedSearch = validSearch(search.data, id) && search.data.id === searchId ? search.data : null
  const query = pinnedSearch ? editedQuery ?? savedSearch?.input.query ?? '' : draftQuery
  const setQuery = pinnedSearch ? setEditedQuery : setDraftQuery
  const loadingSearch = !!searchId && (search.loading || !!savedSearch && pending(savedSearch.task.status))
  const stoppedSearch = savedSearch && !pending(savedSearch.task.status) && savedSearch.task.status !== 'succeeded'
  const waitingForPubMed = !school && savedSearch?.task.status === 'waiting_confirmation' &&
    [savedSearch.task.error_code, savedSearch.task.reason_code].includes('ncbi_not_configured')
  const searchProblem = waitingForPubMed
    ? '这次检索使用的 PubMed 配置当时未就绪。核对或修改检索词后，点“重新检索”开始一次新检索。原检索记录会保留。'
    : stoppedSearch && savedSearch.task.error_code === 'storage_accounting_unknown'
    ? '保存检索结果时中断了。点「重新检索」可继续原任务，已选文献仍然保留。'
    : stoppedSearch ? apiError({code:savedSearch.task.error_code},
    apiError({code:savedSearch.task.reason_code}, '检索未完成，请核对条件后重试。')) : ''
  const readPage = (value: unknown, number: number): value is Page<Reference> =>
    validPage(value, id, number, row => validReference(row, id))
  const shortlist = useEvidenceResource<Page<Reference>>(lit + '/references?page=1&selection=shortlisted',
    (v): v is Page<Reference> => readPage(v, 1), refresh, ignoreDenied, {keepDataOnRefresh: true})
  // Bind both pages of a valid selection before the click, and reuse those same
  // pages for the selected view. More than 20 rows may still be browsed and removed.
  const needsSecondPage = !!shortlist.data && shortlist.data.total > shortlist.data.page_size && shortlist.data.total <= maxPapers
  const secondPage = useEvidenceResource<Page<Reference>>(needsSecondPage ? lit + '/references?page=2&selection=shortlisted' : null,
    (v): v is Page<Reference> => readPage(v, 2), refresh, ignoreDenied, {keepDataOnRefresh: true})
  const chosenPapers = [...(shortlist.data?.items ?? []), ...(needsSecondPage ? secondPage.data?.items ?? [] : [])]
  const page = selectedOnly && shortlist.data
    ? Math.min(requestedPage, Math.max(1, Math.ceil(shortlist.data.total / shortlist.data.page_size))) : requestedPage
  const selectedPage = !selectedOnly ? null : page === 1 ? shortlist : page === 2 && needsSecondPage ? secondPage : null
  const params = new URLSearchParams({page: String(page)})
  if (selectedOnly) params.set('selection', 'shortlisted')
  else if (searchId) params.set('search_id', searchId)
  const otherPage = useEvidenceResource<Page<Reference>>(selectedPage || loadingSearch && !selectedOnly ? null : lit + '/references?' + params,
    (v): v is Page<Reference> => readPage(v, page), refresh + (savedSearch?.retrieved_count ?? 0), ignoreDenied, {keepDataOnRefresh: true})
  const records = selectedPage ?? otherPage
  const displayedRecords = useListResult({...records, valid:search.valid}, selectedOnly || !loadingSearch, JSON.stringify([id, searchId]))
  const candidates = useEvidenceResource<Candidates>(base + '/candidates',
    (v): v is Candidates => validCandidates(v, id) && (v.project_type === 'thesis') === school, projectRefresh, ignoreDenied, {keepDataOnRefresh: true})
  const history = useEvidenceResource<{items: Manuscript[]}>(base,
    (v): v is {items: Manuscript[]} => !!v && typeof v === 'object' && 'items' in v &&
      Array.isArray(v.items) && v.items.every(root => validManuscript(root, id)), projectRefresh, ignoreDenied, {keepDataOnRefresh: true})
  const current = history.data?.items[0]
  const last = current?.versions.find(version => version.revision === current.current_revision)
  const resultTargetKey = (last?.id ?? '') + '/' + (candidates.data?.thesis?.confirmation_id ?? '')
  const resultChapter = resultTargets[resultTargetKey] ?? ''
  const thesisMaterial = school && candidates.data
    ? thesisDraftMaterials(project, requirements ?? null, candidates.data, current, purposes, resultChapter, transfer?.pending, tableRoles) : null
  const citation = thesisMaterial?.input.citation_draft
  const citationKey = citation ? citation.id + '/' + citation.revision : ''
  const count = school && shortlist.error ? 0 : shortlist.data?.total
  const carryCitation = !!citation && !count && omittedCitation !== citationKey
  if (thesisMaterial && !carryCitation) thesisMaterial.input.citation_draft = null
  const materials = thesisMaterial ? {...thesisMaterial, hasResult:false} :
    candidates.data ? draftMaterials(project, candidates.data, current) : null
  const kind = candidates.data?.paper_plan?.kind ?? settings?.article_type
  const plan = candidates.data?.paper_plan
  const lengthTarget = !ticket && plan?.length_requirement
  const needsSciTemplate = !school && !!onOpenOrganizer && !plan?.sci_template
  const needsSciResources = !school && plan?.sci_figures_need_configuration === true
  const needsThesisResources = school && plan?.thesis_figures_need_configuration === true
  const formalFigures = school ? plan?.thesis_figures : plan?.sci_figures
  const academicFigureTitles = plan?.sci_figure_title_version === 1
  const tooManySciFigures = !school && (formalFigures?.length ?? 0) > maxSciFigures
  const reviewFigures = !formalFigures && !needsSciResources && plan?.kind === 'narrative_review' ? plan.materials.filter(material => material.kind === 'figure') : []
  function reviewFigureHeading(id:string) {
    const section = plan?.sections.find(section => section.id === id)
    if (!section) return articleHeading('narrative_review', id, locale === 'en' ? locale : project.default_output_language ?? 'zh-CN')
    return settings && 'review_sections' in settings && !settings.review_sections.length && section.label === '研究进展'
      ? t(section.label) : section.label
  }
  const sourceLabels = school ? [] : materials?.input.sources.flatMap(source => {
    if (materials.parsing.some(file => file.file_id === source.file_id)) return []
    const candidate = candidates.data?.items.find(item => item.id === source.id && item.kind === source.kind)
    return candidate ? [candidate] : []
  }) ?? []
  const sourceCount = new Set([...(materials?.input.sources.map(source => source.id) ?? []),
    ...(formalFigures?.map(figure => figure.figure_id) ?? []),
    ...(plan?.kind !== 'research' ? plan?.materials.map(material => material.selection.id) ?? [] : [])]).size
  const readiness = candidates.data?.thesis
  const generalOutline = school && readiness?.confirmation_id === generalThesisOutline
  const workingDraft = generalOutline || school && readiness?.length_pending
  const missingDirectory = school && candidates.data && !readiness?.ready
  const chapterInput = thesisMaterial?.input.thesis
  const missing = !school && !settings ? '请先保存项目信息。'
    : needsSciResources ? '请先在资源配置中核对并保存图件。'
    : tooManySciFigures ? '一版初稿最多使用 20 张图，请在资源配置中调整。'
    : !candidates.data || !history.data || count === undefined ? ''
    : school && (missingDirectory || plan?.kind !== 'thesis') ? '暂时无法读取毕业论文工作稿提纲。'
    : school && (!validThesisInput(chapterInput) || !chapterInput.chapter_mappings.some(ch => writableSchoolPurpose(ch.purpose)))
      ? '请核对下方章节用途，至少选择一个需要生成正文的章节。'
    : thesisMaterial?.unassignedResult ? thesisMaterial.resultChoices ? '请选择已有结果所属的章节。' : '请将用户提供的结果分配给一个结果章节。'
    : kind === 'research' && !materials?.hasResult ? '请在项目信息中补充主要结果。'
    : kind === 'narrative_review' && !count ? '请至少勾选一篇有摘要的文献。'
    : count > maxPapers ? '一次最多使用 20 篇文献，请减少勾选数量。'
    : sourceCount > 50 ? '本项目超过单次写作可使用的 50 项资料。' : ''
  const selectionLoaded = !shortlist.loading && count !== undefined &&
    (!needsSecondPage || !!secondPage.data && !secondPage.loading)
  const selectionChanged = selectionLoaded && count <= maxPapers && !shortlist.error &&
    (needsSecondPage && secondPage.data?.total !== count || chosenPapers.length !== count ||
      new Set(chosenPapers.map(item => item.id)).size !== count)
  const loadingMaterials = candidates.loading || history.loading || !materials || !history.data || !selectionLoaded
  const ready = !loadingMaterials && !selectionChanged && !missing
  const failed = current?.versions.find(version => version.revision === current.current_revision && version.status === 'failed')
  const savedPapers = new Set(failed?.snapshot.references.map(ref => ref.project_reference_id))
  const samePapers = carryCitation && canonicalJson(citation) === canonicalJson(failed?.input.citation_draft) ||
    count === savedPapers.size && chosenPapers.length === count && chosenPapers.every(item => savedPapers.has(item.id))
  const sameFiles = failed && materials && failed.input.sources.length === materials.input.sources.length &&
    failed.input.sources.every(old => materials.input.sources.some(item => item.id === old.id && item.kind === old.kind && item.role === old.role))
  const recoverable = failed && !failed.current_changes.length && samePapers && sameFiles &&
    failed.input.paper_plan_token === materials?.input.paper_plan_token && (!school ||
      canonicalJson({...failed.input,expected_revision:0,citation_draft:null}) === canonicalJson({...materials?.input,expected_revision:0,citation_draft:null}))
  const refreshPage = () => setRefresh(revision => revision + 1)
  const searchIssue = error || records.error || shortlist.error || secondPage.error || search.error ||
    (selectionChanged ? '已选文献发生变化，请重新生成。' : '')
  const issue = needsSciTemplate && !ticket ? searchIssue : searchIssue || candidates.error || history.error
  const issueNotice = issue && <p role="alert">{t(issue)} <button type="button" className="button-accent"
    onClick={() => {setError(''); setNeedsEvidence(false); refreshPage(); setProjectRefresh(v => v + 1); search.refresh()}}>{t('刷新')}</button>
    {needsEvidence && onOpenMaterials && <button type="button" className="button-accent" onClick={onOpenMaterials}>{t('管理上传材料')}</button>}</p>
  const emptyMessage = selectedOnly ? '此项目暂无已入选的文献。'
    : !searchId ? '此项目还没有保存的候选文献。'
    : savedSearch?.task.status === 'succeeded' ? '本次检索没有返回候选文献。请调整检索词后重试。' : ''

  async function perform(label: string, action: (controller: AbortController) => Promise<void>, feedback: 'inline' | 'toast' = 'inline') {
    if (operation.current) return
    const controller = new AbortController()
    operation.current = controller
    setBusy(label); setError(''); setLiteratureError(''); setNeedsEvidence(false)
    try {await action(controller)}
    catch (cause) {
      if (operation.current === controller && !controller.signal.aborted) {
        const message = safeError(cause, '本次操作未确认，请重试。')
        if (feedback === 'toast') setLiteratureError(message)
        else {
          setError(message)
          setNeedsEvidence(cause instanceof TaskRequestError && cause.code === 'thesis_draft_materials_required')
        }
      }
    }
    finally {if (operation.current === controller) {operation.current = null; setBusy('')}}
  }
  function startSearch(event: FormEvent) {
    event.preventDefault()
    const raw = query.trim()
    if (!raw || ticket) return
    const suggestion = suggestManualPubMedQuery(raw)
    const topic = project.research_topic || project.name
    const prior = savedSearch?.input
    const terms = suggestion && !suggestion.omitted.length && suggestion.query || raw
    const body = waitingForPubMed && prior ? {...prior,query:raw === prior.query ? raw : terms}
      : {research_topic:topic, source_context:{kind:'project_topic',label:'',text:topic},
      query:terms, year_from:null, year_to:null,
      publication_types:[], sort:'relevance', limit:20, output_language:project.default_output_language ?? 'zh-CN'}
    const retry = savedSearch?.task.status === 'failed' && savedSearch.task.revision &&
      ['ncbi_unavailable', 'storage_accounting_unknown', 'storage_quota_exceeded', 'storage_disk_insufficient'].includes(savedSearch.task.error_code ?? '') &&
      prior?.query === body.query && prior.research_topic === topic && prior.source_context.kind === 'project_topic' &&
      prior.source_context.text === topic && prior.source_context.label === '' && prior.output_language === body.output_language &&
      prior.limit === body.limit && prior.sort === body.sort && prior.year_from === null && prior.year_to === null &&
      prior.publication_types.length === 0 ? savedSearch.task : null
    const payload = retry ? {operation:'retry', wait_id:null, expected_task_revision:retry.revision, input_version:retry.input_version} : body
    const path = retry ? '/api/v1/tasks/' + encodeURIComponent(retry.id) + '/resume' : lit + '/searches'
    const signature = JSON.stringify([path, payload])
    if (searchKey.current.signature !== signature) searchKey.current = {signature, key:crypto.randomUUID()}
    void perform('正在检索文献……', async controller => {
      const task = await literatureRequest(path, controller,
        (v): v is TaskView => isTask(v, id, retry?.id) && v.task_type === 'literature_search', jsonRequest(payload, searchKey.current.key))
      controller.signal.throwIfAborted()
      searchKey.current = {signature:'',key:''}
      selectSearch(task.id); setPage(1); setSelectedOnly(false)
      if (retry) search.refresh()
    }, 'toast')
  }
  function toggle(reference: Reference) {
    void perform('正在保存文献选择……', async controller => {
      const status = reference.selection.status === 'shortlisted' ? 'candidate' : 'shortlisted'
      try {
        await literatureRequest(lit + '/references/' + encodeURIComponent(reference.id), controller,
          (v): v is Reference => validReference(v, id) && v.id === reference.id && v.selection.status === status, {
            method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify({
              expected_revision:reference.selection.revision, note:reference.selection.note, status,
            }),
          })
        if (citationKey) setOmittedCitation(citationKey)
      } finally {if (!controller.signal.aborted) refreshPage()}
    }, 'toast')
  }
  async function restoreReceipt(saved: Ticket, controller: AbortController) {
    if (!saved.preparedId || !saved.revision) return false
    const receipt = await findPaperDraft({projectId:id, manuscriptId:saved.preparedId, attemptKey:saved.key, signal:controller.signal})
    controller.signal.throwIfAborted()
    if (!receipt) return false
    setTicket(null)
    onSubmitted(saved.preparedId, receipt.base_revision, receipt.id)
    return true
  }
  async function returnToMaterials(saved: Ticket, controller: AbortController) {
    if (await restoreReceipt(saved, controller)) return
    setTicket(null)
    refreshPage()
    setProjectRefresh(value => value + 1)
  }
  async function generate(controller: AbortController, recover = false) {
    const signal = controller.signal
    setCheckedAttempt('')
    let saved = ticket
    if (!saved) {
      if (!ready || !materials) return
      const selected:Reference[] = []
      if (!school || !shortlist.error) {
        const first = await literatureRequest(lit + '/references?page=1&selection=shortlisted', controller,
          (v): v is Page<Reference> => readPage(v, 1))
        if (first.total !== count) {refreshPage(); throw new Error('已选文献发生变化，请重新生成。')}
        selected.push(...first.items)
        for (let number = 2; number <= Math.ceil(first.total / first.page_size); number++) {
          const next = await literatureRequest(lit + '/references?page=' + number + '&selection=shortlisted', controller,
            (v): v is Page<Reference> => readPage(v, number))
          if (next.total !== count) {refreshPage(); throw new Error('已选文献发生变化，请重新生成。')}
          selected.push(...next.items)
        }
      }
      signal.throwIfAborted()
      if (selected.length !== count || new Set(selected.map(item => item.id)).size !== count ||
          selected.some((item, index) => {
            const shown = chosenPapers[index]
            return item.id !== shown.id || item.source.search_id !== shown.source.search_id ||
              item.source.receipt_id !== shown.source.receipt_id || item.selection.revision !== shown.selection.revision
          })) {
        refreshPage(); throw new Error('已选文献发生变化，请重新生成。')
      }
      if (recover && (!recoverable || !current || selected.some(item => !savedPapers.has(item.id)))) {
        if (failed) setFailedRecovery(failed.id)
        throw new Error('当前资料已变更，请使用当前资料生成。')
      }
      saved = recover && failed && current
        ? {key:(school ? 'thesis-resume-' : 'sci-resume-') + failed.id, manuscriptId:current.id, preparedId:current.id, revision:failed.revision,
          input:failed.input, references:[]}
        : {key:crypto.randomUUID(), manuscriptId:current?.id, input:materials.input,
          references:selected.map(item => ({project_reference_id:item.id, search_id:item.source.search_id}))}
      setTicket(saved)
    }
    let preparing = false
    try {
      if (await restoreReceipt(saved, controller)) return
      preparing = true
      const result = await preparePaperDraft({projectId:id, manuscriptId:saved.preparedId ?? saved.manuscriptId, input:saved.input,
        references:saved.references, attemptKey:saved.key, signal,
        ...(saved.preparedId && saved.revision ? {existingRevision:saved.revision} : {})})
      preparing = false
      signal.throwIfAborted()
      const prepared = {...saved, preparedId:result.manuscriptId, revision:result.version.revision,
        writingStarted:hasUnconfirmedWriting(saved)}
      setTicket(prepared)
      const receipt = await submitPaperDraft({projectId:id, manuscriptId:result.manuscriptId, version:result.version,
        attemptKey:saved.key, sciSettings:settings, documentKind:school ? 'thesis' : 'sci', signal,
        onWritingRequest: () => {
          setTicket(current => current && {...current,writingStarted:true})
          setBusy(school ? '正在提交稿件……' : '正在提交初稿……')
        },
      })
      signal.throwIfAborted()
      setTicket(null); onSubmitted(result.manuscriptId, result.version.revision, receipt.id)
    } catch (cause) {
      const preparationRejected = preparing && cause instanceof TaskRequestError && cause.status >= 400 && cause.status < 500 && cause.status !== 408
      if (saved.preparedId && preparationRejected && failed) setFailedRecovery(failed.id)
      if (!signal.aborted && (isWritingPreviewStale(cause) ||
        !hasUnconfirmedWriting(saved) && (isPaperDraftRejected(cause) || preparationRejected))) {
        setTicket(null); refreshPage(); setProjectRefresh(v => v + 1)
      }
      throw cause
    }
  }
  const showGeneration = (!receiptPending || receiptMissing) &&
    (!!ticket || !!candidates.data && !!history.data && (!failed || selectionLoaded))
  const literatureResults = <>
    {literatureError && <ActionToast tone="error" onDismiss={() => setLiteratureError('')}>{t(literatureError)}</ActionToast>}
    <div className="literature-actions">
      <button type="button" className="button-accent" aria-pressed={!selectedOnly}
        onClick={() => {setSelectedOnly(false); setPage(1)}}>{t('检索结果')}</button>
      <button type="button" className="button-accent" aria-pressed={selectedOnly}
        onClick={() => {setSelectedOnly(true); setPage(1)}}>{t('已选文献')} {count ?? ''}</button>
      {searchId && <button type="button" className="button-accent"
        onClick={() => {selectSearch(''); setSelectedOnly(false); setPage(1)}}>{t('查看已有候选')}</button>}
    </div>
    {loadingSearch && <DelayedStatus>{t('正在检索文献……')}</DelayedStatus>}
    {!selectedOnly && searchProblem && busy !== '正在检索文献……' && <p role="alert">{t(searchProblem)}</p>}
    {displayedRecords && (displayedRecords.items.length ? <ul className="sci-reference-list" role="list" aria-busy={records.loading} inert={!records.data} aria-label={t(selectedOnly ? '已选文献' : '检索结果')}>
      {displayedRecords.items.map(item => {
        const title = item.record.title || t('题名未提供')
        const selected = item.selection.status === 'shortlisted'
        const abstract = item.record.abstract.find(part => part.text.trim())?.text.trim() ?? ''
        const excerpt = abstract.length > 220 ? `${abstract.slice(0, 220).trimEnd()}…` : abstract
        return <li key={item.id}>
          <div className="sci-reference-text">
            <h3><button type="button" className="button-quiet sci-reference-title" aria-haspopup="dialog"
              onClick={() => setReadingReference(item)}>{title}</button></h3>
            <p className="muted sci-reference-citation">{referenceCitation(item)}</p>
            <p className="sci-reference-excerpt">{excerpt || t('摘要未返回')}</p>
          </div>
          <input type="checkbox" aria-label={title} checked={selected}
            disabled={!!busy || !!ticket || records.loading || shortlist.loading || count === undefined ||
              !selected && (count >= maxPapers || !abstract)}
            onChange={() => toggle(item)} />
        </li>
      })}
    </ul> : records.data && emptyMessage && <p>{t(emptyMessage)}</p>)}
    {displayedRecords && displayedRecords.total > displayedRecords.page_size && <EvidencePagination page={displayedRecords.page} total={displayedRecords.total} busy={records.loading}
      onPage={setPage} label="候选文献分页" buttonClassName="button-accent"/>}
  </>

  const searchForm = <form onSubmit={startSearch} className="literature-actions">
      <label>{t('检索词')}<input value={query} maxLength={4000} onChange={e => setQuery(e.target.value)}/></label>
      <button type="submit" className="button-accent" disabled={!query.trim() || !!busy || !!ticket || loadingSearch}>
        {t(stoppedSearch ? '重新检索' : '搜索文献')}</button>
    </form>
  if (needsSciTemplate && !ticket) {
    return <section className="sci-draft-generator" data-project-type={project.project_type}>
      {searchView && <>{searchForm}{literatureResults}
        {readingReference && <ReferenceDetails reference={readingReference} onClose={() => setReadingReference(null)} />}
        {issueNotice}</>}
      {candidates.error ? <p role="alert" className="error-panel">{t(candidates.error)}{' '}
        <button type="button" className="button-accent" onClick={() => setProjectRefresh(value => value + 1)}>{t('重试')}</button></p>
      : !candidates.data ? !loadingSearch && <DelayedStatus>{t('正在读取稿件资料……')}</DelayedStatus>
      : <><p>{t('生成初稿前，请先核对并使用 SCI 模板。')}</p>
        <button type="button" className="button-accent" onClick={onOpenOrganizer}>{t('前往论文模板与配图')}</button></>}
    </section>
  }

  return <section className="sci-draft-generator" data-project-type={project.project_type}>
    {readingReference && <ReferenceDetails reference={readingReference} onClose={() => setReadingReference(null)} />}
    {searchForm}
    {thesisMaterial && candidates.data && <ThesisDraftMaterials candidates={candidates.data} material={thesisMaterial}
      requirements={requirements ?? null} locked={!!ticket || !!busy || candidates.loading || history.loading} resultChapter={resultChapter}
      onTableRole={(file,selected) => setTableRoles(old=>({...old,[file]:selected}))}
      onResultChapter={chapter => setResultTargets(old => ({...old,[resultTargetKey]:chapter}))}
      onChange={(key,purpose) => setPurposes(previous => ({...previous,[key]:purpose}))}/>}
    {citation && last && count === 0 && <div>
      <label><input type="checkbox" checked={carryCitation} disabled={!!busy || !!ticket}
        onChange={event => setOmittedCitation(event.target.checked ? '' : citationKey)}/>{t('沿用上次稿件的引用')}</label>
      <details><summary>{t('查看原文摘录')}</summary>
        {last.snapshot.references.map(ref => <p key={ref.project_reference_id}>{ref.text}</p>)}
        {frozenWritingEvidence(last.snapshot).map(evidence => <blockquote key={evidence.id}>{evidence.quote}</blockquote>)}
      </details>
    </div>}
    {!school && literatureResults}
    <div className="sci-generate-panel">
      {school && !ticket && candidates.data && (candidates.data.thesis?.length_pending
        ? <p className="muted">{t('学校篇幅要求待核对，本次先按学校目录起稿。')}</p>
        : requirements?.length_target && <ThesisLengthTarget target={requirements.length_target}/>)}
      {!school && lengthTarget && <p>{t('本次稿件篇幅要求')} · <SciLengthTarget target={lengthTarget}/></p>}
      {issueNotice}
      {busy && <p role="status">{t(busy)}</p>}
      {loadingMaterials && !ticket && !busy && !issue && !missing && !loadingSearch && <DelayedStatus>{t('正在读取稿件资料……')}</DelayedStatus>}
      {school && !ticket && <div>
        {generalOutline && !missingDirectory && <p>{t('没有学校模板也可以先生成工作稿。')}{' '}
          {onOpenOrganizer && <button type="button" className="button-accent" onClick={onOpenOrganizer}>{t('前往学校模板')}</button>}</p>}
        {needsThesisResources && <p>{t('有图件尚未配置入稿章节或图注，本次暂不使用这些配置。')}{' '}
          {!generalOutline && !missingDirectory && onOpenResources && <button type="button" className="button-accent" onClick={onOpenResources}>{t('前往图件配置')}</button>}</p>}
        {shortlist.error && <p>{t('暂时无法读取已选文献，可以先生成不含这些文献的工作稿。')}</p>}
      </div>}
      {!ticket && missing && <div><p>{t(missing)}</p>{school && onOpenOrganizer && (missingDirectory ||
        thesisMaterial?.unassignedResult && !thesisMaterial.resultChoices ||
        validThesisInput(chapterInput) && !chapterInput.chapter_mappings.some(c => writableSchoolPurpose(c.purpose))) &&
        <button type="button" className="button-accent" onClick={onOpenOrganizer}>{t(missingDirectory ? '前往学校模板' : '前往模板与资料整理')}</button>}
        {school && onOpenMaterials && sourceCount > 50 && <button type="button" className="button-accent" onClick={onOpenMaterials}>{t('管理上传材料')}</button>}
        {(needsSciResources || tooManySciFigures) && onOpenResources && <button type="button" className="button-accent" onClick={onOpenResources}>{t('前往资源配置')}</button>}
        {onOpenProject && kind === 'research' && !materials?.hasResult &&
        <button type="button" className="button-accent" onClick={onOpenProject}>{t('补充主要结果')}</button>}</div>}
      {!ticket && !missing && !!materials?.parsing.length && <div><p>{t('以下文件尚无可读正文。本次仅使用已保存的文件说明。')}</p>
        <ul>{materials.parsing.map(file => <li key={file.file_id}>{file.label}</li>)}</ul>
        <button type="button" className="button-accent" onClick={() => setProjectRefresh(v => v + 1)}>{t('刷新文件状态')}</button></div>}
      {!ticket && reviewFigures.length > 0 && <details className="sci-planned-figures">
        <summary>{t('本次配图（{count} 张）', {count:reviewFigures.length})}</summary>
        <ul>{reviewFigures.map((figure, i) => <li key={figure.selection.id}>{academicFigureTitles
          ? [`${t('图')} ${i+1}`,figure.result].filter(Boolean).join(' ') : figure.filename} · {reviewFigureHeading(figure.section_id)}</li>)}</ul>
      </details>}
      {!ticket && !!formalFigures?.length && <section className="sci-planned-figures" aria-label={t('本次配图（{count} 张）', {count:formalFigures.length})}>
        <h3>{t('本次配图（{count} 张）', {count:formalFigures.length})}</h3>
        <ul>{formalFigures.map((figure, i) => <li key={figure.figure_id}>
          <strong>{figure.title || [`${t('图')} ${i+1}`,figure.caption].filter(Boolean).join(' ')}</strong> · <span>{school ? figure.chapter_label :
            sciChapterLabel(figure.chapter_id,figure.chapter_label,locale,plan?.sci_template?.id)}</span>
          {!!figure.title && !!figure.caption && (!academicFigureTitles || figure.caption !== figure.title) && <p>{figure.caption}</p>}
        </li>)}</ul>
      </section>}
      {showGeneration && <WritingNotice action="draft" split={school}
        estimate={candidates.data?.writing_call_estimate_micro_usd}>
        {ticket ? <p>{t('继续会沿用上次保存的资料和篇幅。要使用当前设置，请返回修改后重新生成。')}</p> :
          <><p>{t('本次使用 {sections} 节已填写内容、{materials} 项关联资料和 {references} 篇文献。', {
            sections:plan?.sections.filter(section => section.text.trim()).length ?? 0,
            materials:sourceCount, references:carryCitation ? last?.snapshot.references.length ?? 0 : chosenPapers.length,
          })}</p>
          {selectionLoaded && !selectionChanged && chosenPapers.length > 0 && <ol>{chosenPapers.map(ref => <li key={ref.id}>{ref.record.title} · PMID {ref.pmid}</li>)}</ol>}
          {sourceLabels.length > 0 && <ul>{sourceLabels.map(source =>
            <li key={source.id}>{parsedMaterialLabel(source) ?? source.label}</li>)}</ul>}</>}
      </WritingNotice>}
      {!ticket && failed && !recoverable && ready && <p>{t('当前资料已变更，请使用当前资料生成。')}</p>}
      {receiptPending && <>{receiptMissing
        ? <p role="status">{t('还没有找到这次提交的记录。请稍后再查看提交结果；不会自动重新提交。')}</p>
        : !error && <p role="status">{t(receiptUnknown)}</p>}
        <button type="button" className="button-accent" disabled={!!busy}
          onClick={() => void perform('正在查看提交结果……', async controller => {
            if (!await restoreReceipt(ticket, controller)) setCheckedAttempt(ticket.key)
          })}>{t('查看提交结果')}</button>
      </>}
      {showGeneration && <button type="button" className="button-accent sci-generate-action" disabled={!!busy || !ticket && !ready}
        onClick={() => void perform('正在整理写作材料……', controller => generate(controller, !!recoverable && !(school && failedRecovery === failed?.id)))}>
        {t(ticket ? '继续本次生成' : recoverable && !(school && failedRecovery === failed?.id)
          ? '恢复原整理任务并生成初稿' : failed ? '使用当前资料生成' : workingDraft ? '生成工作稿' : '生成初稿')}</button>}
      {ticket && (!receiptPending || receiptMissing && legacyPreview) &&
        <button type="button" className="button-accent" disabled={!!busy}
          onClick={() => void perform('正在查看提交结果……', controller => returnToMaterials(ticket, controller))}>{t('返回修改')}</button>}
      {!school && !ticket && recoverable && failedRecovery === failed?.id && <button type="button" className="button-accent" disabled={!!busy || !ready}
        onClick={() => void perform('正在整理写作材料……', controller => generate(controller))}>{t('使用当前资料生成')}</button>}
    </div>
    {school && literatureResults}
  </section>
}

export function SciDraftGenerator(props: Props) {
  return <Generator key={props.project.id + (props.initialSearchId ?? '')} {...props}/>
}

export function ThesisDraftGenerator(props: ThesisProps) {
  return <Generator key={props.project.id + (props.initialSearchId ?? '')} {...props} settings={null}/>
}
