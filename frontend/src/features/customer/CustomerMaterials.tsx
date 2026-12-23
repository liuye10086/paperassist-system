import { useContext, useEffect, useRef, useState, type Ref } from 'react'
import DelayedStatus from '../../shared/components/DelayedStatus'
import { ReadPreviews } from '../../shared/hooks/useReadPreview'
import { useStepRead } from './useStepRead'
import ProjectDownloadLink from '../../shared/components/ProjectDownloadLink'
import { useListResult } from '../../shared/hooks/useListResult'
import { useI18n } from '../../shared/i18n'
import BioUpload from '../bioinformatics/BioUpload'
import BatchUpload from '../files/BatchUpload'
import type { MaterialHistory } from '../files/UploadHistory'
import { parseStatusLabels, type FilePage } from '../files/fileLibraryApi'
import type { RegisterLeaveGuard } from '../projects/useDraftLeaveGuard'
import { projectBase } from '../research-intake/api'
import { useResearchRead } from '../research-results/api'
import type { AnalysisPick } from './CustomerAnalysisResults'
import { SupplementForm, SupplementRequest, type ClosedSupplement } from './CustomerSupplement'
import { customerBase, type Progress } from './customerWorkspaceApi'
import PaperMaterialEditor from './PaperMaterialEditor'
import SciFileNote from './SciFileNote'
import { paperMaterialKind, paperMaterialsUrl, paperTargetLabel, useMaterialAnalysisPicks, type PaperFile, type PaperMaterialNote, type PaperMaterialsRead, type PaperMaterialTarget } from './paperMaterials'
import ReturnBar from './ReturnBar'
import type { ReturnTarget } from './returnToken'

const uploadKinds = [['bio', '测序数据与样本表'], ['documents', '表格、文档与图片']] as const
function historyUrl(projectId: string, documents: boolean, page: number) {
  const filter = documents ? 'outside_document_batches=true' : 'outside_batch_profile=bioinformatics_v1'
  return `${projectBase(projectId)}/files?page=${page}&page_size=5&${filter}`
}

// Warm only the default tab's first page. File contents are never fetched here.
export function UploadPreview({ projectId, writing }: { projectId: string; writing: boolean }) {
  const previews = useContext(ReadPreviews)
  const files = historyUrl(projectId, writing, 1)
  const batches = projectBase(projectId) + (writing ? '/file-batches?page=1&page_size=5' : '/bio-upload-batches?page=1')
  useStepRead(files, !previews?.has(files))
  useStepRead(batches, !previews?.has(batches))
  return null
}

const fileNatures: Record<string, string> = {
  docx: 'Word 文档', xlsx: 'Excel 表格', pdf: 'PDF 文档',
  png: '图片', jpg: '图片', jpeg: '图片', tif: '图片', tiff: '图片',
  bio_bundle: '测序数据包', bio_component: '测序文件',
}

/** Supplement mode (`step=upload&mode=supplement`): the analyst asked for more materials. */
export type SupplementMode = {
  /** Set only when the page was reached with a valid return token. */
  returnTarget: ReturnTarget | null
  onReturn: (href: string) => void
  onSubmitted: () => void
  onProgress: () => void
}

type MaterialsProps = {
  projectId: string
  headingRef?: Ref<HTMLHeadingElement>
  registerLeaveGuard: RegisterLeaveGuard
  forWriting?: 'sci' | 'thesis'
  onRequirements?: () => void
  onSkipFigures?: () => void
  active?: boolean
  supplement?: SupplementMode
  /** Called once a file appears that was not on the first page when it was first read (B03 task 7). */
  onUploaded?: () => void
  /** Analysis results downloaded in this browser tab (B05 task 6): a file with the same name shows where it came from. */
  analysisPicks?: AnalysisPick[]
  onAnalysisResults?: () => void
  analysisResultsRef?: Ref<HTMLButtonElement>
}

type UploadActions = {onContinue: () => void; onUnavailable: () => void}
type MaterialsView = ({kind: 'upload'} & UploadActions) | {kind: 'organizer'; chapterRevision: number}

export function ThesisMaterialOrganizer({projectId, registerLeaveGuard, chapterRevision = 0}: {
  projectId: string; registerLeaveGuard: RegisterLeaveGuard; chapterRevision?: number
}) {
  const [picks] = useMaterialAnalysisPicks(projectId)
  return <MaterialsContent projectId={projectId} forWriting="thesis" registerLeaveGuard={registerLeaveGuard}
    analysisPicks={picks} view={{kind:'organizer', chapterRevision}} />
}

export default function CustomerMaterials({onContinue, onUnavailable, ...props}: MaterialsProps & UploadActions) {
  return <MaterialsContent {...props} view={{kind:'upload', onContinue, onUnavailable}} />
}

function MaterialsContent({ projectId, headingRef, view, registerLeaveGuard, forWriting, onRequirements, onSkipFigures, active = true, supplement, onUploaded, analysisPicks = [], onAnalysisResults, analysisResultsRef }: MaterialsProps & {view: MaterialsView}) {
  const { t, locale } = useI18n()
  const simpleSci = forWriting === 'sci' && !onRequirements
  const thesis = forWriting === 'thesis'
  const organizing = view.kind === 'organizer'
  const supplementing = !!supplement && !forWriting
  const previews = useContext(ReadPreviews)
  const pageSize = supplementing ? 50 : 5
  const groupUploads = view.kind === 'upload' && !supplementing
  const groupWritingUploads = groupUploads && !!forWriting
  const inlineNotes = simpleSci || organizing
  const [noteFile, setNoteFile] = useState<string | null>(null)
  const [kind, setKind] = useState<'documents' | 'bio'>(forWriting ? 'documents' : 'bio')
  const [uploading, setUploading] = useState(false)
  const [page, setPage] = useState(1)
  const [editing, setEditing] = useState<{ file: PaperFile; note?: PaperMaterialNote; targets: PaperMaterialTarget[]; prefill?: string } | null>(null)
  // The upload list filters out files that belong to batches. Only the assembly
  // catalogue can tell us whether there are images, existing groups or work in progress.
  const checkFigures = !!onSkipFigures && (simpleSci || thesis)
  const figurePath = thesis ? '/thesis-figures' : '/sci-figures'
  const assembly = useResearchRead<{available:{total:number};groups:{total:number};has_pending:boolean}>(
    projectBase(projectId) + figurePath + '/assembly?page=1&group_page=1&page_size=1', active && checkFigures)
  const checkingFigures = checkFigures && !assembly.error && (!assembly.data || assembly.loading)
  const skipFigures = checkFigures && assembly.valid && !assembly.error && !assembly.loading &&
    assembly.data?.available?.total === 0 && assembly.data.groups?.total === 0 && assembly.data.has_pending === false
  const filesUrl = projectBase(projectId) + '/files'
  const files = useStepRead<FilePage>(groupUploads ? historyUrl(projectId, kind === 'documents', page)
    : `${filesUrl}?page=${page}&page_size=${pageSize}`, active)
  const displayedFiles = useListResult(files, active, projectId) ?? (supplementing ? null : files.preview)
  const changingPage = !!displayedFiles && !files.data
  const recentUploads = useResearchRead<FilePage>(`${filesUrl}?page=1&page_size=${pageSize}`, active && groupUploads && !!onUploaded)
  const pages = Math.max(1, Math.ceil((displayedFiles?.total ?? 0) / (displayedFiles?.page_size || pageSize)))
  const eligibleIds = forWriting ? displayedFiles?.items.filter(file => {
    const material = paperMaterialKind(file)
    return material && (forWriting !== 'sci' || material === 'table')
  }).map(file => file.id) ?? [] : []
  const notes = useResearchRead<PaperMaterialsRead>(paperMaterialsUrl(projectId, groupWritingUploads ? [] : eligibleIds),
    active && (groupWritingUploads || eligibleIds.length > 0), undefined, view.kind === 'organizer' ? view.chapterRevision : 0)
  const noteByFile = new Map(notes.data?.items.map(item => [item.file_id, item]))
  const [closed, setClosed] = useState<ClosedSupplement | null>(null)
  const progress = useResearchRead<Progress>(customerBase(projectId) + '/progress', active && supplementing)
  const supplementVersion = !closed && !progress.error && progress.data?.status === 'needs_materials'
    ? progress.data.requirement_version : null
  const checkingSupplement = supplementing && !closed && !progress.data && !progress.error
  const refreshFiles = () => {
    files.refresh()
    if (checkFigures) assembly.refresh('invalidate')
    if (groupUploads && onUploaded) recentUploads.refresh()
  }
  const uploadProps = { projectId, embedded: true, customerView: true, registerLeaveGuard,
    onChanged: () => { if (supplementing) setPage(1); refreshFiles() }, onBusyChange: setUploading }
  // Newest files come first, so a new upload shows on page 1. Files already there when the page opened do not count.
  const knownFiles = useRef<Set<string> | null>(null)
  const uploaded = useRef(onUploaded)
  useEffect(() => { uploaded.current = onUploaded })
  const observedUploads = groupUploads ? recentUploads : files
  useEffect(() => {
    if (!onUploaded || (!groupUploads && page !== 1) || !observedUploads.data || observedUploads.error) return
    const ids = observedUploads.data.items.map(file => file.id)
    if (!knownFiles.current) { knownFiles.current = new Set(ids); return }
    const known = knownFiles.current
    if (!ids.some(id => !known.has(id))) return
    ids.forEach(id => known.add(id))
    uploaded.current?.()
  }, [groupUploads, observedUploads.data, observedUploads.error, onUploaded, page])

  function describeFile(id: string | null, filename: string, fileType: string) {
    const template = thesis && id && notes.data?.template_source_file_ids?.includes(id)
    const nature = t(template ? '学校模板' : (fileNatures[fileType] ?? '文件'))
    if (!id) return { nature }

    const file = { id, filename, file_type: fileType }
    const kind = paperMaterialKind(file)
    const allowsNotes = !!kind && (forWriting !== 'sci' || kind === 'table')
    const note = template || !allowsNotes ? undefined : noteByFile.get(id)
    const figure = organizing && kind === 'figure'
    const linkedTable = organizing && kind === 'table' && !!(note?.target_id || note?.worksheet_names?.length)
    const useEditor = linkedTable || !!(onRequirements && forWriting && !thesis && !inlineNotes)
    const chooseWorksheets = organizing && file.file_type === 'xlsx' && !template && !linkedTable && !!notes.data?.targets.length
    const pick = forWriting ? analysisPicks.find(item => item.memberNames.includes(file.filename)) : undefined
    const source = pick ? t('来自 {project} · {delivery}', { project: pick.researchProjectName, delivery: pick.deliveryTitle }) : ''
    const targetLabel = note?.target_label && paperTargetLabel(note.target_id, note.target_label, locale)
    const chapter = figure && (note?.target_available && targetLabel
      ? t('配图章节 · {name}', { name: targetLabel })
      : note?.target_id && targetLabel ? t('原章节「{name}」已变更，将自动安排', { name: targetLabel })
        : t('配图章节 · 自动安排'))
    const context = [template && !groupWritingUploads && t('学校模板'), chapter,
      note && useEditor && (targetLabel && note.target_available ? targetLabel : t('待关联')), source]
      .filter(Boolean).join(' · ')
    const description = inlineNotes && noteFile === id
      ? <SciFileNote key={id} projectId={projectId} file={file} note={note} prefill={source}
          figureTargets={figure ? (thesis ? notes.data?.figure_targets ?? [] : notes.data?.targets) : undefined}
          registerLeaveGuard={registerLeaveGuard} onDone={saved => { setNoteFile(null); if (saved) notes.refresh() }} />
      : inlineNotes && note?.result ? <p>{note.result}</p> : null
    const actions = <>
      {inlineNotes && !template && !useEditor && allowsNotes && noteFile !== id &&
        <button type="button" className="button-quiet" disabled={changingPage || !notes.data || notes.loading || !!notes.error || noteFile !== null}
          onClick={() => setNoteFile(id)}>{t(figure ? '设置配图' : note ? '编辑说明' : '添加说明')}</button>}
      {(useEditor || chooseWorksheets) && allowsNotes && <button type="button" className="button-quiet"
        disabled={changingPage || !notes.data || !!notes.error || noteFile !== null}
        aria-label={chooseWorksheets ? undefined : t(note ? '编辑 {name} 的图表资料' : '填写 {name} 的图表资料', { name: filename })}
        onClick={() => {
          if (notes.data) setEditing({ file, note, targets: notes.data.targets, prefill: source || undefined })
        }}>{t(chooseWorksheets ? '入稿工作表' : note ? '编辑图表资料' : '填写图表资料')}</button>}
    </>
    return { nature, context, description, actions,
      details: context || description ? <>{context && <p className="muted">{context}</p>}{description}</> : null }
  }

  const filePagination = !editing && displayedFiles && (displayedFiles.page > 1 || pages > 1) && <nav className="customer-pagination" aria-label={t('文件分页')} aria-busy={changingPage}>
    <button type="button" onClick={() => setPage(value => value - 1)} disabled={page <= 1 || changingPage || files.loading || noteFile !== null}>{t('上一页')}</button>
    <span>{t('第 {page} / {pages} 页 · 共 {count} 个文件', { page: displayedFiles.page, pages, count: displayedFiles.total })}</span>
    <button type="button" onClick={() => setPage(value => value + 1)}
      disabled={page >= pages || changingPage || files.loading || noteFile !== null}>{t('下一页')}</button>
  </nav>
  const notesError = (groupWritingUploads || eligibleIds.length > 0) && notes.error && <p role="alert" className="error-panel">{t(notes.error)}{' '}
    <button type="button" onClick={notes.refresh}>{t('重新读取图表资料')}</button>
  </p>
  const fileReadStatus = <>
    {files.error && <p role="alert" className="error-panel">{t(files.error)}</p>}
    {notesError}
    {!displayedFiles && !files.error && <DelayedStatus>{t('正在读取文件列表……')}</DelayedStatus>}
  </>
  const materialHistory: MaterialHistory | undefined = groupUploads ? {
    otherFiles: displayedFiles?.items ?? [],
    ready: !!files.data && !files.error,
    status: fileReadStatus,
    pagination: filePagination,
    editing: noteFile !== null,
    refresh: () => { refreshFiles(); if (groupWritingUploads) notes.refresh() },
    describe: describeFile,
  } : undefined

  const FileListHeading = organizing ? 'h2' : 'h3'
  return <div className="customer-section customer-materials" hidden={!active}>
    {supplementing && <ReturnBar target={supplement.returnTarget} onReturn={supplement.onReturn}>
      {t('正在为“{place}”补充资料', { place: supplement.returnTarget?.label ?? '' })}
    </ReturnBar>}
    {view.kind === 'upload' && <div className="customer-section-heading">
      {forWriting && !simpleSci && !thesis ? <h2>{t('上传写作资料')}</h2> :
        <h1 ref={headingRef} tabIndex={-1} className={supplementing ? undefined : 'visually-hidden'}>{t(supplementing ? '补交资料' : '上传资料')}</h1>}
    </div>}
    {supplementing && <SupplementRequest progress={progress.data} error={progress.error} closed={closed}
      onRetry={progress.refresh} onProgress={supplement.onProgress} />}
    <div className="customer-materials-body" tabIndex={0} role="region" aria-label={t(organizing ? '已上传资料' : supplementing ? '补交资料' : '上传资料')}>
      {editing && <PaperMaterialEditor key={editing.file.id} projectId={projectId}
        original={editing.file} note={editing.note} targets={notes.data?.targets ?? editing.targets} prefill={editing.prefill} registerLeaveGuard={registerLeaveGuard}
        onBack={() => setEditing(null)} onSaved={notes.refresh} onRequirements={onRequirements} />}
      <div hidden={!!editing}>
      {view.kind === 'upload' && (!supplementing || supplementVersion != null) && <>
        {!forWriting && <div className="admin-status-filters" role="group" aria-label={t('资料类型')}>
          {uploadKinds.map(([value, label]) => <button type="button" key={value} aria-pressed={kind === value} disabled={uploading}
            onClick={() => {
              setKind(value)
              if (!supplementing && value !== kind) setPage(1)
            }}>{t(label)}</button>)}
        </div>}
        <div className="customer-upload-source" hidden={kind !== 'documents'}>
          {onAnalysisResults && <button ref={analysisResultsRef} type="button" className="button-accent" onClick={onAnalysisResults}>{t('从我的分析项目取用成果')}</button>}
          <BatchUpload {...uploadProps} active={active && !editing && kind === 'documents'} onUnavailable={view.onUnavailable}
            writingMaterials={forWriting} materialHistory={kind === 'documents' ? materialHistory : undefined} />
        </div>
        {!forWriting && <div className="customer-upload-source" hidden={kind !== 'bio'}>
          <BioUpload {...uploadProps} active={active && !editing && kind === 'bio'} materialHistory={kind === 'bio' ? materialHistory : undefined} />
        </div>}
      </>}
      {!groupUploads && !checkingSupplement && <>
      <div className="customer-section-heading customer-material-history">
        <FileListHeading>{t(supplementVersion != null ? '本次补交的文件' : supplementing ? '项目里已有的文件' : '已上传资料')}</FileListHeading>
        {(!organizing || files.error) && <button type="button" className="button-quiet" disabled={files.loading} onClick={() => {
          refreshFiles()
          if ((inlineNotes || thesis) && eligibleIds.length > 0) notes.refresh()
        }}>{t('刷新资料')}</button>}
      </div>
      {fileReadStatus}
      {supplementing && supplementVersion != null ?
        <SupplementForm key={supplementVersion} projectId={projectId} version={supplementVersion} files={displayedFiles}
          refreshing={changingPage || files.loading || uploading} pagination={filePagination}
          onClosed={reason => { setClosed(reason); if (reason.kind === 'revision') progress.refresh() }}
          onSubmitted={() => {
            previews?.delete(customerBase(projectId) + '/progress')
            supplement.onSubmitted()
          }} />
        : displayedFiles && (displayedFiles.items.length === 0
        ? <p>{t('此项目还没有文件。')}</p>
        : <ul className={organizing ? 'customer-list customer-card-list' : 'customer-list'} aria-label={t('已上传资料')} inert={changingPage}>
          {displayedFiles.items.map(file => {
            const material = describeFile(file.id, file.filename, file.file_type)
            return <li key={file.id}>
              <div><strong>{file.filename}</strong><p className="muted">
                <span className="upload-batch-file-state" data-status={file.parse_status}>{t(file.parse_status === 'stored' ? '已上传' : parseStatusLabels[file.parse_status])}</span>
                {material.context && <> · {material.context}</>}
              </p>{material.description}
              </div>
              <div className="sci-inline-controls">
                {material.actions}
                <ProjectDownloadLink href={`${filesUrl}/${encodeURIComponent(file.id)}/download`} filename={file.filename}
                  ariaLabel={t('下载 {name}', { name: file.filename })}>{t('下载原文件')}</ProjectDownloadLink>
              </div>
            </li>
          })}
        </ul>)}
      </>}
      </div>
    </div>
    {!groupUploads && !checkingSupplement && supplementVersion == null && filePagination}
    {view.kind === 'upload' && !supplementing && <footer className="customer-step-actions">
      {uploading && <span role="status" className="muted">{t('文件正在上传，请稍候再继续。')}</span>}
      {checkingFigures ? !uploading && <DelayedStatus>{t('正在读取拼版列表……')}</DelayedStatus>
        : <button type="button" className="button-primary" disabled={uploading || noteFile !== null} onClick={skipFigures ? onSkipFigures : view.onContinue}>
          {t(skipFigures ? thesis ? '下一步 模板与资料整理' : '下一步 论文模板与配图'
            : thesis || simpleSci ? '下一步 图件拼版' : forWriting ? '下一步 稿件与复核' : '下一步 选择需求')}
        </button>}
    </footer>}
  </div>
}
