import PagedList from '../../shared/components/PagedList'
import {journalSourceVersion} from './customerJournalText'
import {useI18n} from '../../shared/i18n'
import useDraftLeaveGuard,{type RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import {useState} from 'react'
import type {ManuscriptChoice} from './contracts'
import type {Target} from './formatContracts'
import {submissionStatuses,type SubmissionEvent,type SubmissionHistory,type SubmissionRequest} from './adaptationContracts'
export default function JournalSubmissionPanel({targets,manuscripts,history,busy,onSave,registerLeaveGuard}:{targets:Target[];manuscripts:ManuscriptChoice[];history:SubmissionHistory;busy:boolean;onSave:(v:SubmissionRequest)=>Promise<SubmissionEvent|null>;registerLeaveGuard?:RegisterLeaveGuard}){
 const {t,locale}=useI18n();const [dirty,setDirty]=useState(false);useDraftLeaveGuard(registerLeaveGuard,dirty,false)
 const [targetId,setTarget]=useState(''),[status,setStatus]=useState<SubmissionRequest['status']>('not_recorded'),[eventDate,setDate]=useState(()=>new Date().toLocaleDateString('sv-SE')),[note,setNote]=useState(''),[manuscript,setManuscript]=useState(''),[exportId,setExport]=useState(''),[corrects,setCorrects]=useState('')
 const events=history.items.filter(e=>e.target_id===targetId),current=history.current_by_target[targetId]
 const choices = manuscripts.flatMap(m => m.versions.filter(v=>v.status==='published').map(v=>({
   key:m.id+':'+v.revision,
   value:{id:m.id,revision:v.revision,version_id:v.id},
   label:[v.snapshot?.title||m.title,t('稿件第 {revision} 版',{revision:v.revision}),v.created_at && new Date(v.created_at).toLocaleString(locale)].filter(Boolean).join(' · '),
   files:(v.exports??[]).filter(file=>file.status==='succeeded' && file.version_id===v.id),
 })))
 const exports = choices.flatMap(m=>m.files.map(file=>({id:file.id,key:m.key,label:[m.label,file.filename||t('已关联导出文件'),new Date(file.created_at).toLocaleString(locale)].join(' · ')})))
 const linked = exports.find(file=>file.id===exportId)
 const selected = choices.find(m=>m.key===manuscript)?.value
 const original = events.find(e=>e.id===corrects)?.manuscript
 const previous = original && !selected && manuscript===`${original.id}:${original.revision}` ? original : null
 const eventNumbers = new Map(events.map((e,i)=>[e.id, events.length-i]))
 const corrected = new Set(events.map(e=>e.corrects_event_id))
 async function save(){if(!targetId||!eventDate)return;const value=await onSave({target_id:targetId,status,event_date:eventDate,note,manuscript:selected??previous,export_id:exportId.trim()||null,corrects_event_id:corrects||null});if(value){setDirty(false);setCorrects('');setNote('')}}
 function canReplace(){return !registerLeaveGuard||!dirty||window.confirm(t('当前项目有未保存的修改。离开并放弃这些修改？'))}
 function correct(id:string){if(!canReplace())return;setDirty(false);setCorrects(id);const e=events.find(e=>e.id===id);if(e){setStatus(e.status);setDate(e.event_date);setNote(e.note);setManuscript(e.manuscript?`${e.manuscript.id}:${e.manuscript.revision}`:'');setExport(e.export_id??'')}}
 return <section onChangeCapture={()=>setDirty(true)} className="journal-panel" aria-label={t("实际投稿记录")}><h3>{t("实际投稿记录")}</h3><p>{t("仅由用户本人记录实际事件；任务、适配、Word 完成不改变投稿进度。记录不作为已核实期刊证据；纠正会追加事件并保留历史。")}</p><fieldset disabled={busy}><label>{t("投稿记录目标")}<select value={targetId} onChange={e=>{if(!canReplace())return;setDirty(false);setTarget(e.target.value);setCorrects('');setManuscript('');setExport('');setNote('')}}><option value="">{t("请选择明确目标")}</option>{targets.map(target=><option key={target.id} value={target.id}>{target.candidate.profile.name} · {journalSourceVersion(target.guide.source_version,target.guide.acquired_on)} · {new Date(target.confirmed_at).toLocaleString(locale)}</option>)}</select></label><p>{t("同目标最新有效进展：")}{current?`${t(submissionStatuses[current.status])} · ${current.event_date} · ${current.note}`:t("未记录")}</p><label>{t("纠正已有事件")}<select value={corrects} onChange={e=>correct(e.target.value)}><option value="">{t("新增实际事件")}</option>{events.map(e=><option key={e.id} value={e.id}>{t('投稿记录 {number}',{number:eventNumbers.get(e.id)!})} · {t(submissionStatuses[e.status])} · {e.event_date}</option>)}</select></label><label>{t("实际投稿状态")}<select value={status} onChange={e=>setStatus(e.target.value as SubmissionRequest['status'])}>{Object.entries(submissionStatuses).map(([key,label])=><option key={key} value={key}>{t(label)}</option>)}</select></label><label>{t("实际事件日期")}<input type="date" value={eventDate} onChange={e=>setDate(e.target.value)}/></label><label>{t("投稿记录备注")}<textarea maxLength={4000} value={note} onChange={e=>setNote(e.target.value)}/></label><label>{t("投稿关联稿件版本（可选）")}<select value={manuscript} onChange={e=>{setManuscript(e.target.value);if(e.target.value&&e.target.value!==linked?.key)setExport('')}}><option value="">{t("不关联")}</option>{previous&&<option value={manuscript}>{t('稿件第 {revision} 版',{revision:previous.revision})}</option>}{choices.map(m=><option key={m.key} value={m.key}>{m.label}</option>)}</select></label><label>{t('投稿关联导出文件（可选）')}
   <select value={exportId} onChange={e=>setExport(e.target.value)}>
    <option value="">{t('不关联')}</option>
    {exportId&&!linked&&<option value={exportId}>{t('原记录关联的导出文件')}</option>}
    {exports.filter(file=>!manuscript||file.key===manuscript).map(file=><option key={file.id} value={file.id}>{file.label}</option>)}
   </select>
  </label>
  <button type="button" disabled={busy||!targetId||!eventDate} onClick={()=>void save()}>{t("保存实际投稿事件")}</button>
 </fieldset>
 <h4>{t("用户记录历史（含纠正链）")}</h4>
 <PagedList key={targetId} items={events}>{records=>records.map(e=><article key={e.id}>
   <p>{t('投稿记录 {number}',{number:eventNumbers.get(e.id)!})} · {t(submissionStatuses[e.status])} · {e.event_date} · {e.note}</p>
   <p>{t("本人记录：")}<time dateTime={e.created_at}>{new Date(e.created_at).toLocaleString(locale)}</time>
    {e.corrects_event_id&&eventNumbers.has(e.corrects_event_id)&&<> · {t('纠正投稿记录 {number}',{number:eventNumbers.get(e.corrects_event_id)!})}</>}
    {corrected.has(e.id)&&t(" · 已有后续纠正，旧记录保留")}
   </p>
   {e.manuscript&&<p>{choices.find(m=>m.value.version_id===e.manuscript?.version_id)?.label??t('稿件第 {revision} 版',{revision:e.manuscript.revision})}</p>}
   {e.export_id&&<p>{exports.find(file=>file.id===e.export_id)?.label??t('已关联导出文件')}</p>}
 </article>)}</PagedList>
 </section>
}
