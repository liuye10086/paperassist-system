import DelayedStatus from '../../shared/components/DelayedStatus'
import './researchLayout.css'
import {useEffect,useState} from 'react'
import {onApiSessionChanged} from '../../shared/api/client'
import useResearchCompletion from './useResearchCompletion'
import {useI18n} from '../../shared/i18n'
import {projectBase,useResearchRead,RESEARCH_LOADING_MESSAGE} from './api'
import type {Manuscript,ManuscriptVersion} from '../manuscripts/manuscriptTypes'
import ManuscriptPreview from '../manuscripts/ManuscriptPreview'
import ManuscriptExports from '../manuscripts/ManuscriptExports'
import ManuscriptWriting from '../manuscripts/ManuscriptWriting'
import WritingMaterialsPreview from '../manuscripts/WritingMaterialsPreview'
import {ManuscriptDraftProvider} from '../manuscripts/ManuscriptDraftProvider'
import type {RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import type {ManuscriptView} from '../projects/manuscriptViews'
import { OnFirstVisit } from '../../shared/components/OnFirstVisit'

type Props = {
  projectId: string
  active: boolean
  manuscriptId: string
  revision: number
  view: ManuscriptView
  onView: (view: ManuscriptView) => void
  onSelect: (id: string, revision: number, view?: ManuscriptView) => void
  onOpenTask?: (id: string) => void
  registerLeaveGuard?: RegisterLeaveGuard
}

const views = [
  ['body', '正文'], ['evidence', '固定材料'], ['versions', '版本历史'],
  ['writing', '完整稿件写作'], ['exports', '导出文档'],
] as const

export default function ResearchPublished({
  projectId, active, manuscriptId, revision, view, onView, onSelect, onOpenTask, registerLeaveGuard,
}: Props) {
  const {t} = useI18n()
  const path = `${projectBase(projectId)}/manuscripts`
  const roots = useResearchRead<{items: Manuscript[]}>(path, active)
  const detail = useResearchRead<Manuscript>(manuscriptId ? `${path}/${encodeURIComponent(manuscriptId)}` : '', active && !!manuscriptId)
  const [documents, setDocuments] = useState<Record<string, Manuscript>>({})
  useResearchCompletion(detail.data, document => setDocuments(old => ({...old, [document.id]: document})))
  useEffect(() => onApiSessionChanged(() => setDocuments({})), [])
  const root = documents[manuscriptId]
  const versionStatus = (status: ManuscriptVersion['status']) =>
    t(({pending: '等待发布', published: '已发布', failed: '发布失败'} as const)[status])
  function refresh() {
    roots.refresh()
    detail.refresh()
  }

  return <section hidden={!active} className="research-panel research-published">
    <h2>{t('正式稿件与历史版本')}</h2>
    <button type="button" onClick={refresh}>{t('刷新正式稿件')}</button>
    {roots.error && <p role="alert">{t(roots.error)}</p>}
    {detail.loading && !root && <DelayedStatus>{t(RESEARCH_LOADING_MESSAGE)}</DelayedStatus>}
    {detail.error && <p role="alert">{t(detail.error)}</p>}
    {!roots.loading && !roots.error && roots.data?.items.length === 0 &&
      <p>{t('还没有已发布稿件，请先核对并显式发布事实候选。')}</p>}
    <label className="research-manuscript-picker">{t('正式稿件')}
      <select value={manuscriptId} onChange={event => {
        const manuscript = roots.data?.items.find(m => m.id === event.target.value)
        if (manuscript) onSelect(manuscript.id, manuscript.current_revision)
      }}>
        <option value="">{t('请选择稿件')}</option>
        {roots.data?.items.map(m => <option key={m.id} value={m.id}>{m.title}</option>)}
      </select>
    </label>
    {root && <>
      <nav aria-label={t('正式稿件视图')}>
        {views.map(([value, label]) => <button type="button" key={value}
          aria-current={view === value ? 'page' : undefined} onClick={() => onView(value)}>{t(label)}</button>)}
      </nav>
      {view === 'versions' && <ol className="research-published-content">
        {root.versions.map(v => <li key={v.id}>
          <button type="button" onClick={() => onSelect(root.id, v.revision)}>
            {root.title} · {t('版本')} {v.revision} · {versionStatus(v.status)}
          </button>{' '}
          <button type="button" onClick={() => onSelect(root.id, v.revision, 'exports')}>
            {t('查看版本 {number} 的 Word', {number: v.revision})}
          </button>
        </li>)}
      </ol>}
    </>}
    {Object.values(documents).flatMap(document => document.versions.map(version => {
      const selected = active && document.id === manuscriptId && version.revision === revision
      const writing = selected && view === 'writing'
      const evidence = selected && view === 'evidence'
      return <OnFirstVisit key={`${document.id}:${version.id}`} active={selected}>
        <div className="research-published-content" hidden={!selected || view === 'versions'}>
          <ManuscriptDraftProvider register={registerLeaveGuard}>
            <p>{t('固定稿件版本')}：{document.title} · {t('版本')} {version.revision} · {versionStatus(version.status)}</p>
            {selected && (view === 'body' || view === 'list') && <>
              <button type="button" onClick={() => onView('exports')}>{t('查看此版本的 Word')}</button>
              <ManuscriptPreview snapshot={version.snapshot} presentation="body"/>
            </>}
            <OnFirstVisit active={evidence}>
              <div hidden={!evidence}>
                <ManuscriptPreview snapshot={version.snapshot} presentation="evidence"/>
                <WritingMaterialsPreview projectId={projectId} manuscriptId={document.id} revision={version.revision} active={evidence}/>
              </div>
            </OnFirstVisit>
            <OnFirstVisit active={writing}>
              <div hidden={!writing}>
                <ManuscriptWriting projectId={projectId} manuscriptId={document.id} version={version}
                  active={writing} onPublished={v => { refresh(); onSelect(v.id, v.current_revision) }}/>
              </div>
            </OnFirstVisit>
            <div hidden={view !== 'exports'}>
              <ManuscriptExports projectId={projectId} manuscriptId={document.id} version={version} versions={document.versions}
                onOpenTask={onOpenTask} active={selected && view === 'exports'} registerLeaveGuard={registerLeaveGuard}/>
            </div>
          </ManuscriptDraftProvider>
        </div>
      </OnFirstVisit>
    }))}
  </section>
}
