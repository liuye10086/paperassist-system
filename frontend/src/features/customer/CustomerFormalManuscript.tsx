import {useState} from 'react'
import {useI18n} from '../../shared/i18n'
import ManuscriptExports from '../manuscripts/ManuscriptExports'
import ManuscriptPreview from '../manuscripts/ManuscriptPreview'
import WritingScienceReview from '../manuscripts/WritingScienceReview'
import {manuscriptBase, manuscriptVersionPath, validManuscriptVersion, type ManuscriptVersion} from '../manuscripts/manuscriptTypes'
import {validLiveRequest, type LiveRequest} from '../manuscripts/writingLiveTypes'
import {useResearchRead} from '../research-results/api'
import {SciDraftWordDownload} from './SciDraftReader'
import {useSciDraftRead, type DraftRequest} from './useSciDraftRead'

export default function CustomerFormalManuscript({onBack, ...fixed}: DraftRequest & {onBack:()=>void}) {
  const {t} = useI18n()
  const {projectId, manuscriptId, requestId, revision} = fixed
  const draft = useSciDraftRead(fixed)
  const [adoptedHere, setAdoptedHere] = useState(false)
  const adopted = draft.valid && (adoptedHere || draft.data?.published_revision === revision + 1)
  const writingPath = manuscriptBase(projectId) + '/' + encodeURIComponent(manuscriptId) + '/writing-requests/' + encodeURIComponent(requestId)
  const request = useResearchRead<LiveRequest>(writingPath, !!draft.data?.can_review && !adopted)
  const saved = useResearchRead<ManuscriptVersion>(manuscriptVersionPath(projectId, manuscriptId, revision + 1),
    adopted, value => value.status === 'pending')
  const version = validManuscriptVersion(saved.data, projectId, manuscriptId) && saved.data.revision === revision + 1 ? saved.data : null
  const candidate = validLiveRequest(request.data, projectId, manuscriptId) && request.data.id === requestId &&
    request.data.base_revision === revision && request.data.task.status === 'succeeded' && !!request.data.candidate ? request.data : null
  const badCandidate = request.error || (request.data && !candidate ? '指定固定稿件版本不可用。' : '')
  const badVersion = saved.error || (saved.data && !version ? '指定固定稿件版本不可用。' : '')
  const working = draft.data?.draft
  const schoolDraft = working ? {
    english_title:working.english_title ?? '',
    keywords:working.sections.flatMap(section => section.purpose==='abstract' && section.keywords?.length
      ? [{chapter_id:section.id,values:section.keywords}] : []),
  } : undefined
  return <section className="manuscript-panel" aria-label={t('正式审核与 Word')}>
    <header className="customer-section-heading">
      <h2>{t('正式审核与 Word')}</h2>
      <div className="customer-actions">
        <SciDraftWordDownload read={draft} thesis workingDraft/>
        <button type="button" onClick={onBack}>{t('返回稿件')}</button>
      </div>
    </header>
    {draft.error ? <p role="alert">{t(draft.error)} <button onClick={draft.refresh}>{t('重试')}</button></p>
      : !draft.data ? <p role="status">{t('正在读取稿件……')}</p>
      : adopted ? badVersion ? <p role="alert">{t(badVersion)} <button onClick={saved.refresh}>{t('重试')}</button></p>
        : version ? <>
          {version.status==='published'&&<p role="status">{t('已采用第 {number} 版，Word 使用这一版。',{number:version.revision})}</p>}
          <ManuscriptExports projectId={projectId} manuscriptId={manuscriptId} version={version}
            customerThesis autoStart/>
          <ManuscriptPreview snapshot={version.snapshot} customerView presentation="body" label="已保存稿件"/>
        </> : <p role="status">{t('正在读取已采用稿件……')}</p>
      : !draft.data.can_review ? <p role="status">{t('这版暂不能采用为正式稿。请返回稿件查看当前状态。')}</p>
      : badCandidate ? <p role="alert">{t(badCandidate)} <button onClick={request.refresh}>{t('重试')}</button></p>
      : candidate ? <WritingScienceReview projectId={projectId} manuscriptId={manuscriptId} request={candidate}
          customerSci customerThesis autoLoad collapseCompleted schoolDraft={schoolDraft} onPublished={()=>setAdoptedHere(true)}/>
        : <p role="status">{t('正在读取稿件……')}</p>}
  </section>
}
