import {useEffect,useRef,useState} from 'react'
import {safeError,useI18n} from '../../shared/i18n'
import {manuscriptBase} from '../manuscripts/manuscriptTypes'
import {continueThesisChapters} from '../manuscripts/submitPaperDraft'
import {estimatedWritingCost, validBundle, type Bundle} from '../manuscripts/writingLiveTypes'
import {useResearchRead} from '../research-results/api'
import type {DraftRequest} from './useSciDraftRead'

export default function ThesisChapterContinuation({projectId, manuscriptId, requestId, bundleId, onContinued}:
  DraftRequest & {bundleId: string; onContinued: (id: string) => void}) {
  const {t} = useI18n()
  const base = manuscriptBase(projectId) + '/' + encodeURIComponent(manuscriptId)
  const read = useResearchRead<Bundle>(base + '/writing-previews/' + encodeURIComponent(bundleId), true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])
  const bundle = read.data
  if (read.error) return <p role="alert">{t(read.error)} <button onClick={read.refresh}>{t('重试')}</button></p>
  if (!validBundle(bundle, projectId, manuscriptId) || bundle.id !== bundleId ||
      bundle.school_chapter_resume?.request_id !== requestId) return null
  const prefix = bundle.school_chapter_resume
  async function submit(confirmed: Bundle) {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setError('')
    try {
      const next = await continueThesisChapters({projectId, manuscriptId, requestId, bundle: confirmed,
        attemptKey: 'continue-chapters-' + requestId, signal: controller.signal})
      if (!controller.signal.aborted) onContinued(next.id)
    } catch (issue) {
      if (!controller.signal.aborted) setError(safeError(issue, '续写提交结果待确认，请重试以读取本次记录。'))
    } finally {
      active.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  return <section>
    <p>{t('已保存 {done} 步，可从下一步继续。续写会将相同材料和已完成的章节发送到写作服务。',{done:prefix.completed_steps})}
      {bundle.reserved_micro_usd != null && <> {t('剩余步骤预计费用最多 {amount}。', {
        amount: estimatedWritingCost(bundle.reserved_micro_usd)})}</>}</p>
    <button type="button" onClick={()=>void submit(bundle)} disabled={busy}>{t('确认费用并续写')}</button>
    {error&&<p role="alert">{t(error)}</p>}
  </section>
}
