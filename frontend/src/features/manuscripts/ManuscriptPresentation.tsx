import ActionToast from '../../shared/components/ActionToast'
import ReadableDetails from '../../shared/components/ReadableDetails'
import {useEffect,useEffectEvent,useRef,useState,type ReactNode} from 'react'
import {onApiSessionChanged} from '../../shared/api/client'
import {safeError,useI18n} from '../../shared/i18n'
import {taskRequest,TaskRequestError} from '../tasks/taskApi'
import {manuscriptBase,type ManuscriptVersion,type ManuscriptExport} from './manuscriptTypes'
import {useManuscriptDraft} from './useManuscriptDraft'
import {emptyPresentation,normalizePresentationConfig,snapshotParagraphs,statementLabels,validPresentation,validSavedPresentation,visibleChecks,type PresentationConfig,type PresentationPreview,type SavedPresentation} from './presentationTypes'
import PresentationLanguagePanel from './PresentationLanguagePanel'
import type {SchoolExportOptions} from './schoolExportTypes'
// Staff only; customers never mount this panel. Blind review rules were removed on 2026-11-19 (B04 task 0.5f).
type Props={projectId:string;manuscriptId:string;version:ManuscriptVersion;versions:ManuscriptVersion[];exports?:ManuscriptExport[];active:boolean;schoolOptions?:SchoolExportOptions;onSchoolOptions?:(v:SchoolExportOptions)=>void;onSelect:(v:SavedPresentation|null)=>void}
export default function ManuscriptPresentation(props:Props){
 const {t}=useI18n()
 const [sessionValid,setSessionValid]=useState(true)
 const expire=useEffectEvent(()=>{
  setSessionValid(false)
  props.onSelect(null)
 })
 useEffect(()=>onApiSessionChanged(()=>expire()),[])
 if(!sessionValid)return <p role="alert">{t('会话已失效，请重新登录。')}</p>
 return <PresentationEditor key={JSON.stringify([props.projectId,props.manuscriptId,props.version.id])} {...props}/>
}

function PresentationEditor({projectId,manuscriptId,version,versions,exports:completedExports=[],active,schoolOptions,onSchoolOptions,onSelect}:Props){
 const initialConfig=():PresentationConfig=>emptyPresentation()
 const {t}=useI18n(),[config,setConfig]=useState(initialConfig),[peerId,setPeerId]=useState(''),[items,setItems]=useState<SavedPresentation[]>([]),[preview,setPreview]=useState<PresentationPreview|null>(null),[savedId,setSavedId]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[loaded,setLoaded]=useState(false),[attempt,setAttempt]=useState(0)
 const [languageBlocked,setLanguageBlocked]=useState(false),[editorEpoch,setEditorEpoch]=useState(0)
 const [clean,setClean]=useState(()=>JSON.stringify({config:initialConfig(),peerId:''})),[uncertain,setUncertain]=useState(false)
 const request=useRef<AbortController|null>(null),historyRequest=useRef<AbortController|null>(null)
 const saveAttempt=useRef<{signature:string;expectedRevision:number;key:string}|null>(null)
 const base=`${manuscriptBase(projectId)}/${encodeURIComponent(manuscriptId)}/presentations`
 const actualConfig=config.school&&schoolOptions?{...config,school:{...config.school,options:schoolOptions}}:config
 const dirty=JSON.stringify({config:actualConfig,peerId})!==clean||languageBlocked
 useManuscriptDraft(dirty||uncertain,busy)
 useEffect(()=>()=>request.current?.abort(),[])
 const receiveHistory=useEffectEvent((next:SavedPresentation[])=>{
  setItems(next)
  setLoaded(true)
  if(!savedId)return
  const found=next.find(value=>value.id===savedId&&value.base_version_id===version.id)
  if(!found){
   setSavedId('')
   setPreview(null)
   onSelect(null)
  }else if(JSON.stringify(found)!==JSON.stringify(items.find(value=>value.id===savedId)))onSelect(found)
 })
 useEffect(()=>{
  if(!active)return
  const controller=new AbortController()
  historyRequest.current=controller
  // A replacement in the same commit can cancel the read before it reaches the server.
  queueMicrotask(()=>{
   if(controller.signal.aborted)return
   void taskRequest(base,controller,
    (v):v is {items:SavedPresentation[]}=>!!v&&typeof v==='object'&&'items'in v&&Array.isArray(v.items)&&v.items.every(x=>validSavedPresentation(x,manuscriptId)),
    '输出配置读取失败，请刷新。'
   ).then(data=>{if(!controller.signal.aborted)receiveHistory(data.items)})
    .catch(cause=>{if(!controller.signal.aborted)setError(safeError(cause,'输出配置读取失败，请刷新。'))})
  })
  return ()=>controller.abort()
 },[active,base,manuscriptId,attempt])
 function edit(next:PresentationConfig){setConfig(next);setPreview(null);setError('');setUncertain(false)}
 function selectSaved(id:string){
  const found=items.find(x=>x.id===id&&x.base_version_id===version.id)
  if((dirty||uncertain)&&!window.confirm(t('当前项目有未保存的修改。离开并放弃这些修改？')))return
  setLanguageBlocked(false)
  setEditorEpoch(x=>x+1)
  setSavedId(found?.id??'')
  onSelect(found??null)
  const next=found?structuredClone(found.config):initialConfig()
  const peer=found?.peer_version_id??''
  setConfig(next)
  setPeerId(peer)
  setPreview(null)
  setClean(JSON.stringify({config:next,peerId:peer}))
  if(found?.config.school)onSchoolOptions?.(found.config.school.options)
  setUncertain(false)
  setError('')
  saveAttempt.current=null
 }
 async function send(save:boolean){if(request.current)return;const controller=new AbortController();request.current=controller;setBusy(true);setError('')
 const fixedConfig=normalizePresentationConfig(actualConfig);const fixedPeer=peerId||null,signature=JSON.stringify({base:version.id,peer:fixedPeer,config:fixedConfig})
 if(save&&saveAttempt.current?.signature!==signature)saveAttempt.current={signature,expectedRevision:Math.max(0,...items.map(x=>x.revision)),key:crypto.randomUUID()}
 try{const payload={base_version_id:version.id,peer_version_id:fixedPeer,expected_revision:save?saveAttempt.current!.expectedRevision:Math.max(0,...items.map(x=>x.revision)),config:fixedConfig}
 const result=await taskRequest(save?base:`${base}/preview`,controller,(v):v is PresentationPreview=>validPresentation(v,version.id)&&v.peer_version_id===fixedPeer&&(!save||validSavedPresentation(v,manuscriptId)),'输出配置保存或预览失败，请核对后重试。',{method:'POST',headers:{'Content-Type':'application/json',...(save?{'Idempotency-Key':saveAttempt.current!.key}:{})},body:JSON.stringify(payload)})
 if(controller.signal.aborted)return
 if(save){
  const value=result as SavedPresentation
  historyRequest.current?.abort()
  setPreview(null)
  setItems(old=>[value,...old.filter(x=>x.id!==value.id)])
  setSavedId(value.id)
  setConfig(value.config)
  setClean(JSON.stringify({config:value.config,peerId:fixedPeer??''}))
  onSelect(value)
  setUncertain(false)
  saveAttempt.current=null
 }else setPreview(result)
 }catch(cause){
  if(controller.signal.aborted)return
  setError(safeError(cause,'输出配置保存或预览失败，请核对后重试。'))
  if(save){
   const rejected=cause instanceof TaskRequestError&&cause.status>=400&&cause.status<500&&cause.status!==408
   setUncertain(!rejected)
   if(rejected){saveAttempt.current=null;setAttempt(x=>x+1)}
  }
 }finally{
  if(request.current===controller)request.current=null
  if(!controller.signal.aborted)setBusy(false)
 }
 }
 const peer=versions.find(v=>v.id===peerId),zh=version.snapshot.output_language==='zh-CN'?version:peer?.snapshot.output_language==='zh-CN'?peer:null,en=version.snapshot.output_language==='en'?version:peer?.snapshot.output_language==='en'?peer:null
 const chapters=version.snapshot.sections??[],figures=[...version.snapshot.results_groups.flatMap(g=>g.figures),...(peer?.snapshot.results_groups.flatMap(g=>g.figures)??[])],history=items.filter(i=>i.base_version_id===version.id),shown=preview??(savedId?history.find(item=>item.id===savedId):history[0])
 function text(label:string,value:string,onChange:(v:string)=>void){return <label>{t(label)}<input value={value} onChange={e=>onChange(e.target.value)}/></label>}
 function listText(label:string,values:string[],onChange:(v:string[])=>void){return <label>{t(label)}<textarea aria-label={t(label)} value={values.join('\n')} onChange={e=>onChange(e.target.value.split('\n'))}/><small>{t('每行一项。')}</small></label>}
 function section(title:string,children:ReactNode){return <details><summary>{t(title)}</summary>{children}</details>}
 return <section className="manuscript-review manuscript-presentation" aria-label={t('关联双语与输出配置')}><h4>{t('关联双语与输出配置')}</h4><p>{t('固定正文只读；正文修改和翻译仍通过既有写作与科学审核。')}</p><p>{t('保存成功仅固定配置；语义、真实合规与 Word/WPS 仍待人工核对。')}</p>
 <p><a href={`#project=${encodeURIComponent(projectId)}&section=manuscripts&view=exports&manuscript=${encodeURIComponent(manuscriptId)}&revision=${version.revision}`}>{t('当前固定版本导出链接')}</a> · {t('版本')} {version.revision}</p>
 <label>{t('已保存输出配置')}<select value={savedId} disabled={busy} onChange={e=>selectSaved(e.target.value)}><option value="">{t('新建配置 / 使用旧导出')}</option>{history.map(i=><option key={i.id} value={i.id}>{t('配置版本 {number}',{number:i.revision})}{i.stale?` · ${t('需复核')}`:''}</option>)}</select></label>{loaded&&!history.length&&<p>{t('尚无已保存输出配置。')}</p>}
 <fieldset disabled={busy}><legend>{t('本次输出配置草稿')}</legend>
 <details><summary>{t('期刊指南绑定（高级设置）')}</summary><label>{t('固定期刊指南版本')}<input aria-label={t('固定期刊指南版本')} value={config.guide_version_id??config.school?.guide_version_id??''} onChange={e=>edit({...config,guide_version_id:e.target.value||null,...(config.school?{school:{...config.school,guide_version_id:e.target.value||null}}:{})})}/><small>{t('使用期刊工作区中已保存的指南编号；缺失指南保留待核实。')}</small></label></details>
 <label>{t('关联的另一语言固定版本')}<select value={peerId} onChange={e=>{setPeerId(e.target.value);edit({...config,paragraph_groups:[]})}}><option value="">{t('无关联版本')}</option>{versions.filter(v=>v.id!==version.id&&v.status==='published'&&v.snapshot.output_language!==version.snapshot.output_language).map(v=><option key={v.id} value={v.id}>{v.snapshot.title} · v{v.revision} · {t(v.snapshot.output_language==='en'?'英文':'中文')}</option>)}</select></label>
 {section('段落组关联（显式一对一或一对多）',<><p>{t('选择稳定段落；不会按位置自动配对。多对多请拆分组。')}</p>{config.paragraph_groups.map((g,i)=><div className="presentation-row" key={g.id}><strong>{t('关联组 {number}',{number:i+1})}</strong><label>{t('关联状态')}<select value={g.status} onChange={e=>edit({...config,paragraph_groups:config.paragraph_groups.map((x,n)=>n===i?{...x,status:e.target.value as typeof g.status}:x)})}>{(['paired','missing','unpaired'] as const).map(s=><option key={s} value={s}>{t({paired:'已关联',missing:'缺译',unpaired:'不对应'}[s])}</option>)}</select></label>{(['zh','en'] as const).map(language=><label key={language}>{t(language==='zh'?'中文段落':'英文段落')}<select multiple value={g[`${language}_ids`]} onChange={e=>edit({...config,paragraph_groups:config.paragraph_groups.map((x,n)=>n===i?{...x,[`${language}_ids`]:Array.from(e.target.selectedOptions,o=>o.value)}:x)})}>{snapshotParagraphs((language==='zh'?zh:en)?.snapshot??{...version.snapshot,sections:[],methods:[],results_groups:[]}).map(p=><option key={p.id} value={p.id}>{p.chapter} · {p.text.slice(0,100)}</option>)}</select></label>)}<button type="button" onClick={()=>edit({...config,paragraph_groups:config.paragraph_groups.filter((_,n)=>n!==i)})}>{t('删除关联组')}</button></div>)}<button type="button" onClick={()=>edit({...config,paragraph_groups:[...config.paragraph_groups,{id:crypto.randomUUID(),zh_ids:[],en_ids:[],status:'missing'}]})}>{t('添加关联组')}</button></>)}
 {section('术语与图文语言',<>{config.terminology.map((term,i)=><div className="presentation-row" key={i}>{text('中文术语',term.zh,zh=>edit({...config,terminology:config.terminology.map((x,n)=>n===i?{...x,zh}:x)}))}{text('英文术语',term.en,en=>edit({...config,terminology:config.terminology.map((x,n)=>n===i?{...x,en}:x)}))}{listText('允许变体',term.variants,variants=>edit({...config,terminology:config.terminology.map((x,n)=>n===i?{...x,variants}:x)}))}{text('术语来源',term.source,source=>edit({...config,terminology:config.terminology.map((x,n)=>n===i?{...x,source}:x)}))}<label>{t('术语状态')}<select value={term.state} onChange={e=>edit({...config,terminology:config.terminology.map((x,n)=>n===i?{...x,state:e.target.value as 'known'|'pending'}:x)})}><option value="pending">{t('待补')}</option><option value="known">{t('已提供')}</option></select></label><button type="button" onClick={()=>edit({...config,terminology:config.terminology.filter((_,n)=>n!==i)})}>{t('删除术语')}</button></div>)}<button type="button" onClick={()=>edit({...config,terminology:[...config.terminology,{zh:'',en:'',variants:[],source:'',state:'pending'}]})}>{t('添加术语')}</button>
 {config.figure_pairs.map((f,i)=><div className="presentation-row" key={i}>{(['figure_id','zh_figure_id','en_figure_id'] as const).map(field=><label key={field}>{t({figure_id:'逻辑原图',zh_figure_id:'中文图版本',en_figure_id:'英文图版本'}[field])}<select value={f[field]} onChange={e=>edit({...config,figure_pairs:config.figure_pairs.map((x,n)=>n===i?{...x,[field]:e.target.value}:x)})}><option value="">{t('请选择')}</option>{[...new Map(figures.map(x=>[x.id,x])).values()].map(x=><option key={x.id} value={x.id}>{x.title}</option>)}</select></label>)}{text('题注身份',f.caption_identity,caption_identity=>edit({...config,figure_pairs:config.figure_pairs.map((x,n)=>n===i?{...x,caption_identity}:x)}))}{text('图语言来源',f.source,source=>edit({...config,figure_pairs:config.figure_pairs.map((x,n)=>n===i?{...x,source}:x)}))}<label>{t('图语言状态')}<select value={f.language_status} onChange={e=>edit({...config,figure_pairs:config.figure_pairs.map((x,n)=>n===i?{...x,language_status:e.target.value as 'known'|'pending'}:x)})}><option value="pending">{t('待补')}</option><option value="known">{t('已提供')}</option></select></label><button type="button" onClick={()=>edit({...config,figure_pairs:config.figure_pairs.filter((_,n)=>n!==i)})}>{t('删除图关联')}</button></div>)}<button type="button" onClick={()=>edit({...config,figure_pairs:[...config.figure_pairs,{figure_id:'',zh_figure_id:'',en_figure_id:'',caption_identity:'',source:'',language_status:'pending'}]})}>{t('添加图关联')}</button></>)}
 {section('作者与单位',<>{config.affiliations.map((a,i)=><div className="presentation-row" key={a.id}><strong>{t('单位')} {i+1}</strong>{text('单位名称',a.name,name=>edit({...config,affiliations:config.affiliations.map((x,n)=>n===i?{...x,name}:x)}))}{text('单位来源',a.source,source=>edit({...config,affiliations:config.affiliations.map((x,n)=>n===i?{...x,source}:x)}))}<button type="button" onClick={()=>edit({...config,affiliations:config.affiliations.filter((_,n)=>n!==i),authors:config.authors.map(x=>({...x,affiliation_ids:x.affiliation_ids.filter(id=>id!==a.id)}))})}>{t('删除单位')}</button></div>)}<button type="button" onClick={()=>edit({...config,affiliations:[...config.affiliations,{id:crypto.randomUUID(),name:'',source:''}]})}>{t('添加单位')}</button>
 {config.authors.map((a,i)=><div className="presentation-row" key={i}><label>{t('作者姓名 {number}',{number:i+1})}<input value={a.name} onChange={e=>edit({...config,authors:config.authors.map((x,n)=>n===i?{...x,name:e.target.value}:x)})}/></label><label>{t('作者顺序')}<input type="number" min={1} value={a.order} onChange={e=>edit({...config,authors:config.authors.map((x,n)=>n===i?{...x,order:Number(e.target.value)}:x)})}/></label><label><input type="checkbox" checked={a.corresponding} onChange={e=>edit({...config,authors:config.authors.map((x,n)=>n===i?{...x,corresponding:e.target.checked}:x)})}/>{t('通讯作者')}</label><label>{t('关联单位')}<select multiple value={a.affiliation_ids} onChange={e=>edit({...config,authors:config.authors.map((x,n)=>n===i?{...x,affiliation_ids:Array.from(e.target.selectedOptions,o=>o.value)}:x)})}>{config.affiliations.map(x=><option key={x.id} value={x.id}>{x.name||t('未命名单位')}</option>)}</select></label>{text('作者来源',a.source,source=>edit({...config,authors:config.authors.map((x,n)=>n===i?{...x,source}:x)}))}<button type="button" onClick={()=>edit({...config,authors:config.authors.filter((_,n)=>n!==i).map((a,n)=>({...a,order:n+1}))})}>{t('删除作者')}</button></div>)}<button type="button" onClick={()=>edit({...config,authors:[...config.authors,{name:'',order:config.authors.length+1,corresponding:false,affiliation_ids:[],source:''}]})}>{t('添加作者')}</button></>)}
 {section('基金、伦理与投稿声明',<>{config.statements.map((s,i)=><div className="presentation-row" key={s.kind}><h5>{t(statementLabels[s.kind])}</h5><label>{t('声明状态')}<select value={s.state} onChange={e=>edit({...config,statements:config.statements.map((x,n)=>n===i?{...x,state:e.target.value as typeof s.state}:x)})}><option value="pending">{t('待补')}</option><option value="known">{t('已提供')}</option><option value="not_applicable">{t('不适用')}</option></select></label><label>{t('声明文本 / 批准或资助编号')}<textarea value={s.text} onChange={e=>edit({...config,statements:config.statements.map((x,n)=>n===i?{...x,text:e.target.value}:x)})}/></label>{text('声明来源',s.source,source=>edit({...config,statements:config.statements.map((x,n)=>n===i?{...x,source}:x)}))}{text('不适用理由',s.reason,reason=>edit({...config,statements:config.statements.map((x,n)=>n===i?{...x,reason}:x)}))}</div>)}</>)}
 {schoolOptions&&section('学校补充用途与篇幅要求',<><label><input type="checkbox" checked={!!config.school} onChange={e=>edit({...config,school:e.target.checked?{options:schoolOptions,supplements:[],include_chapter_ids:[],exclude_chapter_ids:[],length_requirements:[],guide_version_id:null}:null})}/>{t('固定当前学校导出字段到配置')}</label>{config.school&&<SchoolRequirements config={actualConfig} onChange={edit} chapters={chapters.map(x=>({id:x.id,title:x.title??t('未命名章节')}))}/>}</>)}
 <PresentationLanguagePanel figures={figures} key={`${savedId}:${editorEpoch}`} config={actualConfig} baseVersionId={version.id} peerVersionId={peerId||null} exports={completedExports} presentations={items} onChange={language_review=>edit({...actualConfig,language_review})} onBlocked={setLanguageBlocked}/>
 <div className="manuscript-actions"><button type="button" disabled={languageBlocked} onClick={()=>void send(false)}>{t('预览配置核对')}</button><button type="button" disabled={!loaded||languageBlocked} onClick={()=>void send(true)}>{t(busy?'正在保存……':'保存输出配置')}</button><button type="button" onClick={()=>{setError('');setAttempt(x=>x+1)}}>{t('刷新配置版本')}</button></div></fieldset>
 {dirty&&<p role="status">{t('输出配置有未保存草稿；导出仍使用已选保存版本。')}</p>}{error&&<ActionToast tone="error">{t(error)}</ActionToast>}
 {shown&&<div aria-label={t('输出配置核对清单')}>{'stale'in shown&&shown.stale===true&&<p className="warning-panel">{t('关联稿件已有新版本，当前配置需复核。')}</p>}{shown.journal_check&&<p>{t('固定期刊指南版本')} · {t('已绑定保存的指南与要求版本')}</p>}{visibleChecks(shown.checks).map((c,i)=><p key={`${c.code}-${i}`}><strong>{t({passed:'已核对',pending:'待补 / 人工核对',conflict:'冲突'}[c.status])}</strong> · <ReadableDetails value={t(c.message)}/></p>)}<details><summary>{t('中英逐段预览（中文后英文）')}</summary>{shown.paragraph_groups.map(g=><article key={g.id}><h5>{t('关联段落组')}</h5>{g.zh.map(p=><p key={`zh-${p.id}`} lang="zh-CN">{p.text}</p>)}{g.en.map(p=><p key={`en-${p.id}`} lang="en">{p.text}</p>)}</article>)}</details></div>}
 </section>
}

function SchoolRequirements({config,onChange,chapters}:{config:PresentationConfig;onChange:(c:PresentationConfig)=>void;chapters:{id:string;title:string}[]}){
 const {t}=useI18n(),school=config.school!;const update=(next:typeof school)=>onChange({...config,school:next})
 return <>{(['include_chapter_ids','exclude_chapter_ids'] as const).map(field=><label key={field}>{t(field==='include_chapter_ids'?'纳入章节':'排除章节')}<select multiple value={school[field]} onChange={e=>update({...school,[field]:Array.from(e.target.selectedOptions,o=>o.value)})}>{chapters.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}</select></label>)}
 {school.supplements.map((s,i)=><div className="presentation-row" key={i}><label>{t('补充章节')}<select value={s.chapter_id} onChange={e=>update({...school,supplements:school.supplements.map((x,n)=>n===i?{...x,chapter_id:e.target.value}:x)})}><option value="">{t('请选择')}</option>{chapters.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}</select></label><label>{t('补充用途')}<select value={s.purpose} onChange={e=>update({...school,supplements:school.supplements.map((x,n)=>n===i?{...x,purpose:e.target.value as typeof s.purpose}:x)})}>{Object.entries({abbreviations:'缩略词',appendix:'附录',achievements:'成果',acknowledgements:'致谢'}).map(([k,v])=><option key={k} value={k}>{t(v)}</option>)}</select></label><label><input type="checkbox" checked={s.required} onChange={e=>update({...school,supplements:school.supplements.map((x,n)=>n===i?{...x,required:e.target.checked}:x)})}/>{t('必需补充内容')}</label><label>{t('补充内容来源')}<input value={s.source} onChange={e=>update({...school,supplements:school.supplements.map((x,n)=>n===i?{...x,source:e.target.value}:x)})}/></label><button type="button" onClick={()=>update({...school,supplements:school.supplements.filter((_,n)=>n!==i)})}>{t('删除补充用途')}</button></div>)}<button type="button" onClick={()=>update({...school,supplements:[...school.supplements,{chapter_id:'',purpose:'appendix',required:true,source:''}]})}>{t('添加补充用途')}</button>
 {school.length_requirements.map((r,i)=><div className="presentation-row" key={i}><label>{t('篇幅界限')}<select value={r.kind} onChange={e=>update({...school,length_requirements:school.length_requirements.map((x,n)=>n===i?{...x,kind:e.target.value as typeof r.kind}:x)})}><option value="minimum">{t('最少')}</option><option value="maximum">{t('最多')}</option></select></label><label>{t('篇幅数值')}<input type="number" min={1} value={r.value} onChange={e=>update({...school,length_requirements:school.length_requirements.map((x,n)=>n===i?{...x,value:Number(e.target.value)}:x)})}/></label><label>{t('篇幅口径')}<select value={r.scope} onChange={e=>update({...school,length_requirements:school.length_requirements.map((x,n)=>n===i?{...x,scope:e.target.value as typeof r.scope}:x)})}>{Object.entries({body:'正文',abstract:'摘要',whole:'全文'}).map(([k,v])=><option key={k} value={k}>{t(v)}</option>)}</select></label><label>{t('篇幅语言')}<select value={r.language} onChange={e=>update({...school,length_requirements:school.length_requirements.map((x,n)=>n===i?{...x,language:e.target.value as typeof r.language}:x)})}><option value="zh-CN">{t('中文')}</option><option value="en">{t('英文')}</option></select></label><label>{t('计数单位')}<select value={r.unit} onChange={e=>update({...school,length_requirements:school.length_requirements.map((x,n)=>n===i?{...x,unit:e.target.value as typeof r.unit}:x)})}><option value="words">{t('词数')}</option><option value="characters">{t('字符数')}</option></select></label><label>{t('篇幅要求来源')}<input value={r.source} onChange={e=>update({...school,length_requirements:school.length_requirements.map((x,n)=>n===i?{...x,source:e.target.value}:x)})}/></label><button type="button" onClick={()=>update({...school,length_requirements:school.length_requirements.filter((_,n)=>n!==i)})}>{t('删除篇幅要求')}</button></div>)}<button type="button" onClick={()=>update({...school,length_requirements:[...school.length_requirements,{kind:'minimum',value:1,scope:'whole',language:'zh-CN',unit:'characters',source:''}]})}>{t('添加篇幅要求')}</button></>
}
