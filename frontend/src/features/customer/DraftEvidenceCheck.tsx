import {useEffect, useRef, useState} from 'react'
import {safeError, useI18n} from '../../shared/i18n'
import {reviewName} from '../literature/evidenceApi'
import type {EvidenceReviewResult} from '../literature/assistanceContracts'
import ModelCallHistory from '../literature/ModelCallHistory'
import type {SavedModelCall} from '../literature/assistanceApi'
import {jsonRequest, researchRequest, useResearchRead} from '../research-results/api'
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
  const [preview,setPreview] = useState<Preview|null>(null)
  const [key,setKey] = useState('')
  const [busy,setBusy] = useState(false), [error,setError] = useState(''), [notice,setNotice] = useState('')
  const active = useRef<AbortController|null>(null)
  useEffect(() => () => active.current?.abort(), [])
  const path = base + '/evidence-reviews'
  const scope = {section_id:section, paragraph_id:paragraph, part_index:part, reference_id:citation.project_reference_id}
  const params = new URLSearchParams({...scope, part_index:String(part), revision:String(revision)})
  const history = useResearchRead<{items:Check[]; sentences:string[]; is_current:boolean}>(path + '?' + params, true, pending)
  const sentences = history.data?.sentences ?? []
  const sentence = sentences.includes(chosen) ? chosen : sentences.at(-1) ?? ''
  const selection = {...scope, sentence, evidence_ids:ids}
  function reset() {setPreview(null);setError('');setNotice('')}
  async function submit(confirm:boolean) {
    if (active.current || !ids.length || !sentence || confirm && !preview) return
    const controller = new AbortController()
    active.current = controller
    setBusy(true);setError('');setNotice('')
    try {
      if (confirm && preview) {
        const task = await researchRequest<{status:string}>(path + '?revision=' + revision, {...jsonRequest({
          selection, preview_digest:preview.preview_digest, confirmed:true}, key),signal:controller.signal})
        if (!controller.signal.aborted) {
          setPreview(null)
          setNotice(['succeeded','failed','waiting_confirmation'].includes(task.status) ? '已显示此次选择的已有核对记录。' : '已提交证据核对。')
          history.refresh()
        }
      } else {
        const data = await researchRequest<Preview>(path + '/preview?revision=' + revision,
          {...jsonRequest(selection),signal:controller.signal})
        if (!controller.signal.aborted) {setPreview(data);setKey(crypto.randomUUID())}
      }
    } catch (cause) {
      if (!controller.signal.aborted) setError(safeError(cause,'证据核对暂未完成。'))
    } finally {
      active.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  return <div>
    {history.loading && !history.data && <p role="status">{t('正在读取核对记录。')}</p>}
    {history.data && (history.data.is_current === false ? <p>{t('历史稿件可查看该版本已保存的核对。')}</p> :
    <fieldset disabled={busy}><legend>{t('选择待核对的句子与摘录')}</legend>
      <label>{t('稿件原句')}<select value={sentence} onChange={e => {setSentence(e.target.value);reset()}}>
        {sentences.map((s,i) => <option key={i} value={s}>{s}</option>)}
      </select></label>
      {citation.excerpts.map(e => <label key={e.id}><input type="checkbox" checked={ids.includes(e.id)}
        disabled={!ids.includes(e.id) && ids.length >= 20}
        onChange={() => {setIds(ids.includes(e.id)?ids.filter(v => v!==e.id):[...ids,e.id]);reset()}}/>{e.quote}</label>)}
      {!preview && <button type="button" disabled={!ids.length || !sentence} onClick={() => void submit(false)}>
        {t('预览本次外发内容')}</button>}
      {preview && <section aria-label={t('本次发送给模型的内容')}><h5>{t('本次发送给模型的内容')}</h5>
        <p>{preview.material.sentence}</p>
        {preview.material.excerpts.map(e => <blockquote key={e.id}>{e.id} · {e.quote}</blockquote>)}
        <p>{t('确认后将以上内容发送至 OpenAI 进行一次付费核对。')}</p>
        <button type="button" onClick={() => void submit(true)}>{t('确认发送并核对')}</button>
        <button type="button" onClick={reset}>{t('取消')}</button>
      </section>}
    </fieldset>)}
    {notice && <p role="status">{t(notice)}</p>}
    {error && <p role="alert">{t(error)}</p>}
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
