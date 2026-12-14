import {RESEARCH_LOADING_MESSAGE,jsonRequest,projectBase,researchRequest} from './api'
import {useEffect,useRef,useState} from 'react'
import {onApiSessionChanged} from '../../shared/api/client'
import {safeError,useI18n} from '../../shared/i18n'
import {selectionOnly} from './state'
import {sourceLabels} from './contracts'
import type {Source,SourceChange} from './contracts'
type Props={projectId:string;sources:Source[];buttonLabel?:string;names?:Record<string,string>;readerView?:boolean}
export default function ResearchSourceChanges(props:Props){
 const [valid,setValid]=useState(true)
 useEffect(()=>onApiSessionChanged(()=>setValid(false)),[])
 return valid?<SourceCheck key={JSON.stringify([props.projectId,props.sources.map(selectionOnly)])} {...props}/>:null
}
function SourceCheck({projectId,sources,buttonLabel='检查固定来源更新与影响',names={},readerView=false}:Props){
 const {t}=useI18n(),[items,setItems]=useState<SourceChange[]|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const request=useRef<AbortController|null>(null)
 useEffect(()=>()=>request.current?.abort(),[])
 async function check(){
  if(request.current||!sources.length)return
  const c=new AbortController()
  request.current=c;setBusy(true);setError('');setItems(null)
  try{
   const result=await researchRequest<{items:SourceChange[]}>(`${projectBase(projectId)}/research-results/source-changes`,{...jsonRequest({sources:sources.map(selectionOnly)}),signal:c.signal})
   if(!c.signal.aborted)setItems(result.items)
  }catch(cause){
   if(!c.signal.aborted)setError(safeError(cause,'来源变化查询失败。'))
  }finally{
   if(request.current===c)request.current=null
   if(!c.signal.aborted)setBusy(false)
  }
 }
 const project=encodeURIComponent(projectId)
 function affectedLink(a:SourceChange['affected'][number]){const id=encodeURIComponent(a.source_id);if(a.source_kind==='research_figure_version')return <a href={`#project=${project}&section=artifacts&view=research-figures&artifact=${id}`}>{t('查看固定研究图')}</a>;if(a.source_kind==='research_report_version')return <a href={`#project=${project}&section=artifacts&view=research-reports&artifact=${id}`}>{t('查看固定报告')}</a>;if(a.source_kind==='research_finding_version')return <a href={`#project=${project}&section=analysis&view=research-findings${a.set_id?`&findingSet=${encodeURIComponent(a.set_id)}&findingVersion=${id}`:''}`}>{t(a.set_id?'查看固定研究发现':'打开研究发现来源列表')}</a>;if(a.source_kind==='manuscript_version'&&a.manuscript_id&&a.revision)return <a href={`#project=${project}&section=manuscripts&view=body&manuscript=${encodeURIComponent(a.manuscript_id)}&revision=${a.revision}`}>{t('查看固定稿件')}</a>;return null}
 function newerLink(item:SourceChange){if(!item.newer_version_id)return null;const id=encodeURIComponent(item.newer_version_id);if(item.source_kind==='research_figure_version')return <a href={`#project=${project}&section=artifacts&view=research-figures&artifact=${id}`}>{t('查看新版研究图')}</a>;if(item.source_kind==='research_report_version')return <a href={`#project=${project}&section=artifacts&view=research-reports&artifact=${id}`}>{t('查看新版报告')}</a>;if(item.source_kind==='research_finding_version')return <a href={`#project=${project}&section=analysis&view=research-findings`}>{t('打开研究发现来源列表')}</a>;return null}
 const label=(kind:string)=>kind==='manuscript_version'?'稿件固定版本':sourceLabels[kind as keyof typeof sourceLabels]??'其他固定成果'
 return <section><button type="button" disabled={busy||!sources.length} onClick={()=>void check()}>{t(buttonLabel)}</button>{busy&&<p role="status">{t(RESEARCH_LOADING_MESSAGE)}</p>}{error&&<p role="alert">{t(error)}</p>}{!busy&&!error&&items===null&&<p>{t('尚未检查来源更新。')}</p>}{items&&<><h3>{t('固定来源更新提示（不会自动替换）')}</h3>{items.length===0&&<p>{t('未发现更新版本。')}</p>}<ul>{items.map((item,i)=><li key={`${item.source_kind}:${item.source_id}:${i}`}><strong>{names[item.source_id]??t(label(item.source_kind))}</strong><p>{item.newer_version_id?<>{t('发现更新版本，当前仍使用已选固定版本。')}{!readerView&&item.newer_revision!=null&&` v${item.newer_revision}`} {newerLink(item)}</>:t('未发现更新版本。')}</p><p>{t('已记录引用：')}{item.affected.length}。 {t('引用关系不表示成果失效。')}</p>{item.affected_truncated&&<p>{t('引用列表未列全。')}</p>}<ul>{item.affected.map((a,j)=><li key={`${a.source_kind}:${a.source_id}:${j}`}>{t(label(a.source_kind))} {!readerView&&a.revision!=null&&`v${a.revision}`} {affectedLink(a)}</li>)}</ul></li>)}</ul></>}</section>
}
