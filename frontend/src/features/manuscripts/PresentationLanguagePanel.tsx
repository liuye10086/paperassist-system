import LanguageItemLocation from './LanguageItemLocation'
import {unlocatedEmptyImage,type ReviewFigure} from './languageImageLocation'
import {useEffect,useEffectEvent,useLayoutEffect,useState} from 'react'
import {useI18n} from '../../shared/i18n'
import {canonicalJson} from './writingLiveTypes'
import {LanguageItem,type ItemDecision} from './WritingLanguageReview'
import type {ManuscriptExport} from './manuscriptTypes'
import {emptyPresentation,historicalBlind,normalizePresentationConfig,type PresentationConfig,type PresentationLanguageReview,type PresentationLanguageItem,type SavedPresentation} from './presentationTypes'
function contentKey(config:PresentationConfig){const fixed={...emptyPresentation(),...normalizePresentationConfig(config),guide_version_id:config.guide_version_id??null};delete fixed.language_review;return canonicalJson(fixed)}
type Props={figures?:ReviewFigure[];config:PresentationConfig;baseVersionId:string;peerVersionId:string|null;exports:ManuscriptExport[];presentations:SavedPresentation[];onChange:(value:PresentationLanguageReview|null)=>void;onBlocked:(blocked:boolean)=>void}
type ReviewSource = Omit<PresentationLanguageReview,'decisions'>
type Item = Pick<PresentationLanguageItem,'location'|'content_sha256'>

function answerKey(source:ReviewSource,item:Item) {
 return JSON.stringify([source.source_export_id,source.source_sha256,source.language_view,source.review_mode,
  item.location,item.content_sha256])
}

export default function PresentationLanguagePanel(props:Props){
 return <LanguageForm key={props.baseVersionId} {...props}/>
}

function LanguageForm({config,baseVersionId,peerVersionId,exports,presentations,onChange,onBlocked,figures}:Props){
 const {t}=useI18n()
 const initial=config.language_review
 const [sourceId,setSourceId]=useState(initial?.source_export_id??'')
 const [decisions,setDecisions]=useState<Record<string,ItemDecision>>(()=>Object.fromEntries(
  initial?initial.decisions.map(d=>[answerKey(initial,d),{decision:d.decision,reason:d.reason,exceptions:d.exceptions}]):[]
 ))
 // Historical blind exports are never a language confirmation source (blind review removed 2026-11-19).
 const sources=exports.filter(item=>item.version_id===baseVersionId&&item.status==='succeeded'&&item.sha256&&!historicalBlind(item.presentation?.binding)&&item.presentation?.language_inventory?.length&&item.presentation.language_inventory.every(i=>['export_text','image','figure_text'].includes(i.kind)&&(i.protected_identity===undefined||typeof i.protected_identity==='boolean')&&['zh-CN','en'].includes(i.target_language)))
 const source=sources.find(item=>item.id===sourceId)
 const binding=source?.presentation?.binding
 const basis=presentations.find(item=>item.id===binding?.presentation_version_id)
 const inventory=source?.presentation?.language_inventory??[]
 const matches=!!source&&!!basis&&basis.base_version_id===baseVersionId&&basis.peer_version_id===peerVersionId&&contentKey(basis.config)===contentKey(config)
 const origin:ReviewSource|null=source?.sha256&&binding?{
  source_export_id:source.id,source_sha256:source.sha256,language_view:binding.language_view,review_mode:binding.review_mode,
 }:null
 const selected=(item:Item)=>origin?decisions[answerKey(origin,item)]:undefined
 const ready=matches&&inventory.length>0&&inventory.every(item=>{
  const decision=selected(item)
  if(!decision?.reason.trim()||unlocatedEmptyImage(item,figures))return false
  if(item.kind==='image')return item.language_known===true&&decision.exceptions.length===0&&decision.decision===(item.no_text===true?'no_text':'target_language')
  return item.protected_identity===true?decision.decision==='provided_literal':decision.decision==='target_language'
 })
 const blocked=!!sourceId&&!ready
 const next:PresentationLanguageReview|null=ready&&origin?{...origin,decisions:inventory.map(item=>{
  const value=selected(item)!
  return {location:item.location,content_sha256:item.content_sha256,...value,decision:value.decision as Exclude<ItemDecision['decision'],''>}
 })}:null
 const currentKey=canonicalJson(config.language_review??null)
 const nextKey=canonicalJson(next)
 const syncBlocked=useEffectEvent(()=>onBlocked(blocked))
 const attach=useEffectEvent(()=>onChange(next))
 useLayoutEffect(()=>{syncBlocked()},[blocked])
 useEffect(()=>{if(!blocked&&currentKey!==nextKey)attach()},[blocked,currentKey,nextKey])
 return <details><summary>{t('固定导出逐项语言确认')}</summary><p>{t('复用已完成 DOCX 的精确文字与固定版本；自动有限检查不代替逐项人工决定。')}</p><label>{t('语言确认来源 DOCX')}<select value={sourceId} onChange={e=>{setSourceId(e.target.value);setDecisions({})}}><option value="">{t('不附加语言确认')}</option>
  {sourceId&&!source&&<option value={sourceId} disabled>{t('来源不可用')}</option>}
  {sources.map((item,index)=><option key={item.id} value={item.id}>{t('DOCX 导出')} {index+1} · {t(item.presentation!.binding.language_view==='en'?'英文':item.presentation!.binding.language_view==='zh-CN'?'中文':'中英逐段对照')}</option>)}</select></label>{!sources.length&&<p>{t('尚无包含精确语言清单的已完成导出；先生成对应配置的 DOCX。')}</p>}{sourceId&&(!source||!basis)&&<p role="alert">{t('语言确认来源暂不可用，请刷新 DOCX 与配置版本后核对。')}</p>}{sourceId&&source&&basis&&!matches&&<p role="alert">{t('当前配置或固定正文与来源导出不同，语言确认已过期；请使用对应配置的已完成导出。')}</p>}{origin&&matches&&<><p>{t('已绑定所选 DOCX 来源版本')}</p><p>{t('正文只读；科学或普通文字改写请返回既有写作与科学审核。')}</p>{inventory.map((item,index)=>item.kind==='image'&&item.language_known!==true?<article key={item.location}><LanguageItemLocation item={item} figures={figures} inventory={inventory}/><p className="warning-panel">{t('图内文字未知，须补充已核实的图语言来源或无文字版本；此项不能确认。')}</p></article>:<LanguageItem figures={figures} inventory={inventory} index={index+1} key={answerKey(origin,item)} item={item} value={selected(item)??{decision:'',reason:'',exceptions:[]}} onChange={value=>setDecisions(old=>({...old,[answerKey(origin,item)]:value}))}/>)}<p>{t(ready?'逐项决定已附加到草稿；保存将新增配置版本。':'仍有未明确决定或缺少理由的项目，当前语言确认不能保存。')}</p></>}</details>
}
