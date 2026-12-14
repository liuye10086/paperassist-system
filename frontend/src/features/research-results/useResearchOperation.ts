import {useCallback,useEffect,useRef,useState} from 'react'
import {getApiUserId,onApiSessionChanged} from '../../shared/api/client'
import {safeError} from '../../shared/i18n'
import {researchRequest,ResearchError,jsonRequest,projectBase} from './api'
import type {Lookup} from './contracts'
type Pending={key:string;url:string;body:unknown;found?:Lookup}
export default function useResearchOperation<T>(project:string,kind:'finding'|'figure'|'report'|'report_narrative'|'candidate'|'bio_report_context'|'statistics_report_context',scope:string,options?:{retainFound?:boolean;onResolved?:(result:T|Lookup)=>void}){
 const isContext=kind==='bio_report_context'||kind==='statistics_report_context'
 const retainFound=kind==='finding'&&!!options?.retainFound
 const storage=`paperassist.research-request.v1:${getApiUserId()??'anonymous'}:${project}:${kind}:${scope}`
 const [busy,setBusy]=useState(false),[unknown,setUnknown]=useState(false),[retryable,setRetryable]=useState(false),[error,setError]=useState(''),[valid,setValid]=useState(true),[conflict,setConflict]=useState(false),[value,setValue]=useState<T|null>(null),[found,setFound]=useState<Lookup|null>(null)
 const pending=useRef<Pending|null>(null),request=useRef<AbortController|null>(null),live=useRef(true),allowed=useRef(true)
 const forget=useCallback(()=>{pending.current=null;try{sessionStorage.removeItem(storage)}catch{}},[storage])
 useEffect(()=>{live.current=true;try{const raw=sessionStorage.getItem(storage);if(raw){const p=JSON.parse(raw) as Pending;if(p.key&&p.url.startsWith(projectBase(project)+'/')){pending.current=p;queueMicrotask(()=>{if(live.current&&pending.current===p){if(retainFound&&p.found?.id&&p.found.set_id){setFound(p.found);setUnknown(false)}else setUnknown(true)}})}}}catch{}return()=>{live.current=false;request.current?.abort();request.current=null;pending.current=null}},[storage,project,retainFound])
 useEffect(()=>onApiSessionChanged(()=>{allowed.current=false;request.current?.abort();forget();setValid(false);setValue(null);setFound(null);setUnknown(false);setRetryable(false);setBusy(false);setError('会话已改变，请重新打开项目。')}),[storage,forget])
 async function send(p:Pending,submission?:{silent?:boolean}):Promise<T|undefined>{if(!live.current||!allowed.current||request.current)return;const c=new AbortController();request.current=c;setBusy(true);setError('');setConflict(false);try{const result=await researchRequest<T>(p.url,{...jsonRequest(p.body,p.key),signal:c.signal});if(live.current&&!c.signal.aborted&&allowed.current&&request.current===c){options?.onResolved?.(result);forget();setUnknown(false);setRetryable(false);if(!submission?.silent)setValue(result);return result}}catch(cause){if(live.current&&!c.signal.aborted&&allowed.current&&request.current===c){const definitive=cause instanceof ResearchError&&cause.status>=400&&cause.status<500;if(definitive)forget();setUnknown(!definitive);setRetryable(false);setConflict(cause instanceof ResearchError&&cause.status===409);setError(cause instanceof ResearchError&&cause.status===409&&kind!=='report_narrative'&&!isContext?'版本已更新；草稿已保留，请刷新并比较后另存新版本。':safeError(cause,'提交结果待核对，请先查询原请求。'))}}finally{if(request.current===c){request.current=null;if(live.current)setBusy(false)}}}
 async function submit(url:string,body:unknown,options?:{silent?:boolean}):Promise<T|undefined>{if(!live.current||request.current||pending.current||!allowed.current)return;const p={key:crypto.randomUUID(),url,body:structuredClone(body)};pending.current=p;try{sessionStorage.setItem(storage,JSON.stringify(p))}catch{}return await send(p,options)}
 async function lookup(){
  if(!live.current||request.current||!pending.current||!allowed.current)return
  const c=new AbortController()
  request.current=c
  setBusy(true)
  setError('')
  try{
   const key=encodeURIComponent(pending.current.key),base=projectBase(project)
   const path=kind==='statistics_report_context'?'/statistics-reader-reports/requests/':kind==='bio_report_context'?'/bio-reader-reports/requests/':kind==='report_narrative'?'/research-report-narratives/requests/':''
   const url=path?`${base}${path}${key}`:`${base}/research-requests/${key}?kind=${kind}`
   const result=await researchRequest<T|Lookup>(url,{signal:c.signal})
   if(!live.current||c.signal.aborted||!allowed.current||request.current!==c)return
   options?.onResolved?.(result)
   if(isContext){
    setValue(result as T)
    forget()
   }else{
    const receipt=result as Lookup
    if(retainFound&&pending.current){
     pending.current={...pending.current,found:receipt}
     try{sessionStorage.setItem(storage,JSON.stringify(pending.current))}catch{}
    }else forget()
    setFound(receipt)
   }
   setUnknown(false)
   setRetryable(false)
  }catch(cause){
   if(live.current&&!c.signal.aborted&&allowed.current&&request.current===c){
    const missing=cause instanceof ResearchError&&cause.status===404
    setRetryable(missing)
    setError(missing?'尚未找到原请求。可显式重试原请求，保留原键和固定输入。':safeError(cause,'原请求结果尚未核实，请继续查询。'))
   }
  }finally{if(request.current===c){request.current=null;if(live.current)setBusy(false)}}
 }
 async function retry(){if(!live.current||request.current||!retryable||!pending.current||!allowed.current||retainFound&&!!pending.current.found)return;await send(pending.current)}
 function cancelWaiting(){
  if(!request.current||!pending.current)return
  request.current.abort()
  request.current=null
  setBusy(false)
  setUnknown(true)
  setRetryable(false)
 }
 return{busy,unknown,retryable,error,valid,conflict,value,found,submit,lookup,retry,cancelWaiting,unresolved:()=>!!pending.current,acceptFound:(id:string)=>{if(retainFound&&live.current&&allowed.current&&pending.current?.found?.id===id){forget();setFound(null);setUnknown(false)}},clear:()=>{setValue(null);setFound(null);setError('');setConflict(false)}}
}
