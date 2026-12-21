import DelayedStatus from '../../shared/components/DelayedStatus'
import ActionToast from '../../shared/components/ActionToast'
import {captureApiSession} from '../../shared/api/client'
import WritingNotice from '../manuscripts/WritingNotice'
import {useEffect, useRef, useState} from 'react'
import {safeError, useI18n} from '../../shared/i18n'
import {reviewName} from '../literature/evidenceApi'
import type {EvidenceReviewResult} from '../literature/assistanceContracts'
import ModelCallHistory from '../literature/ModelCallHistory'
import type {SavedModelCall} from '../literature/assistanceApi'
import {jsonRequest, ResearchError, researchRequest, useResearchRead} from '../research-results/api'
import {taskErrorMessage} from '../tasks/taskApi'
import type {Citation} from './useSciDraftRead'

type Props = {base: string; revision: number; section: string; paragraph: string; part: number; citation: Citation}
type Preview = {preview_digest: string; material: {sentence: string; excerpts: {id:string; quote:string}[]}}
type Check = {id:string; status:string; error_code:string|null; material:{sentence:string; reference:{number:number;title:string}; evidence:Citation['excerpts']};
  result:EvidenceReviewResult|null; model_calls:SavedModelCall[]}
const pending = (items: {items:Check[]}) => items.items.some(c => ['queued','running'].includes(c.status))
const states: Record<string,string> = {queued:'已排队', running:'正在处理', waiting_confirmation:'等待确认',
  waiting_input:'等待输入', failed:'核对失败', cancelled:'已取消'}

export default function DraftEvidenceCheck(props:Props) {
  const {t} = useI18n()
  const [open,setOpen] = useState(false)
  return <div className="draft-evidence-check">
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{t('AI 证据核对')}</button>
    {open && <CheckForm {...props}/>}
  </div>
}

function CheckForm({base,revision,section,paragraph,part,citation}:Props) {
  const {t} = useI18n()
  const [chosen,setSentence] = useState('')
  const [ids,setIds] = useState(citation.excerpts.slice(0,20).map(e => e.id))
  const key = useRef(crypto.randomUUID())
  const [busy,setBusy] = useState(false), [error,setError] = useState(''), [notice,setNotice] = useState('')
  const active = useRef<AbortController|null>(null)
  useEffect(() => () => active.current?.abort(), [])
  const path = base + '/evidence-reviews'
  const scope = {section_id:section, paragraph_id:paragraph, part_index:part, reference_id:citation.project_reference_id}
  const params = new URLSearchParams({...scope, part_index:String(part), revision:String(revision)})
  const history = useResearchRead<{items:Check[]; sentences:string[]; is_current:boolean; can_submit?:boolean; call_estimate_micro_usd?:number}>(path + '?' + params, true, pending)
  const sentences = history.data?.sentences ?? []
  const sentence = sentences.includes(chosen) ? chosen : sentences.at(-1) ?? ''
  const selection = {...scope, sentence, evidence_ids:ids}
  function reset() {key.current = crypto.randomUUID();setError('');setNotice('')}
  async function submit() {
    if (active.current || !ids.length || !sentence || !history.data?.is_current || history.data.can_submit === false) return
    const controller = new AbortController()
    const checkSession = captureApiSession()
    active.current = controller
    setBusy(true);setError('');setNotice('')
    try {
      const preview = await researchRequest<Preview>(path + '/preview?revision=' + revision,
        {...jsonRequest(selection),signal:controller.signal})
      controller.signal.throwIfAborted()
      checkSession()
      const selected = citation.excerpts.filter(e => ids.includes(e.id))
      if (!/^[a-f0-9]{64}$/.test(preview.preview_digest) || preview.material?.sentence !== sentence ||
          !Array.isArray(preview.material.excerpts) || preview.material.excerpts.length !== selected.length ||
          selected.some((item,i) => preview.material.excerpts[i]?.id !== 'e'+(i+1) ||
            preview.material.excerpts[i].quote !== item.quote)) {
        setError('证据已变化，请重新选择要核对的句子和摘录。')
        return
      }
      const task = await researchRequest<{status:string}>(path + '?revision=' + revision, {...jsonRequest({
        selection, preview_digest:preview.preview_digest, confirmed:true}, key.current),signal:controller.signal})
      if (!controller.signal.aborted) {
        setNotice(['succeeded','failed','waiting_confirmation'].includes(task.status) ? '已显示此次选择的已有核对记录。' : '已提交证据核对。')
        history.refresh()
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(safeError(cause,'证据核对暂未完成。'))
        if (cause instanceof ResearchError && cause.code === 'literature_assistance_not_authorized') history.refresh()
      }
    } finally {
      active.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  return <div>
    {history.loading && !history.data && <DelayedStatus>{t('正在读取核对记录。')}</DelayedStatus>}
    {history.data && (history.data.is_current === false ? <p>{t('历史稿件可查看该版本已保存的核对。')}</p> :
    history.data.can_submit === false ? <div>
      <p role="status">{t('暂时无法发起新的证据核对。')}</p>
      <button type="button" onClick={() => {setError('');history.refresh()}}>{t('刷新核对状态')}</button>
    </div> :
    <fieldset disabled={busy}><legend>{t('选择待核对的句子与摘录')}</legend>
      <label>{t('稿件原句')}<select value={sentence} onChange={e => {setSentence(e.target.value);reset()}}>
        {sentences.map((s,i) => <option key={i} value={s}>{s}</option>)}
      </select></label>
      {citation.excerpts.map(e => <label key={e.id}><input type="checkbox" checked={ids.includes(e.id)}
        disabled={!ids.includes(e.id) && ids.length >= 20}
        onChange={() => {setIds(ids.includes(e.id)?ids.filter(v => v!==e.id):[...ids,e.id]);reset()}}/>{e.quote}</label>)}
      <WritingNotice action="evidence" estimate={history.data.call_estimate_micro_usd}>
        <p>{t('只核对所选原句和摘录，结果供人工判断，不会自动更改引用。')}</p>
      </WritingNotice>
      <button type="button" disabled={!ids.length || !sentence} onClick={() => void submit()}>{t('核对证据')}</button>
    </fieldset>)}
    {notice && <ActionToast tone={notice === '已提交证据核对。' ? 'success' : 'info'} onDismiss={() => setNotice('')}>{t(notice)}</ActionToast>}
    {error && <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}
    {history.error && <p role="alert">{t(history.error)} <button type="button" onClick={history.refresh}>{t('重试')}</button></p>}
    {history.data?.items.map(c => <section key={c.id}><h5>{t('已保存的证据核对')}</h5>
      <p>{c.material.sentence}</p>
      {c.result ? <><strong>{t(reviewName(c.result.status))}</strong><p>{c.result.reason}</p>
        {c.result.narrowed_statement && <p>{c.result.narrowed_statement}</p>}
        {c.result.limitations.map((limit,i) => <p key={i}>{limit}</p>)}
        <strong>[{c.material.reference.number}] {c.material.reference.title}</strong>
        {c.material.evidence.filter(e => c.result?.evidence_ids.includes(e.id)).map(e => <blockquote key={e.id}>{e.quote}</blockquote>)}</> :
        <p>{t(states[c.status] ?? '证据核对暂未完成。')}</p>}
      {c.model_calls.length>0 && <details><summary>{t('已保存模型调用')}</summary><ModelCallHistory calls={c.model_calls}/></details>}
      {c.error_code && <p>{t(taskErrorMessage(c.error_code,'证据核对暂未完成。',true))}</p>}
    </section>)}
  </div>
}
