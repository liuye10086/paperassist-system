import {RESEARCH_REQUEST_TIMEOUT_MS} from '../../shared/api/requestTimeouts'
export {IntakeError as ResearchError,jsonRequest,projectBase} from '../research-intake/api'
import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {onApiSessionChanged} from '../../shared/api/client'
import {safeError} from '../../shared/i18n'
import {useDocumentVisible} from '../tasks/useDocumentVisible'
import {IntakeError, intakeRequest} from '../research-intake/api'
export const RESEARCH_TIMEOUT_MS=RESEARCH_REQUEST_TIMEOUT_MS
export const RESEARCH_LOADING_MESSAGE='正在核验固定来源，大文件可能需要数分钟。'
/** Research provenance closures can verify large retained assets. Keep this bound
 * local to research operations; ordinary requests use the shared standard bound. */
export function researchRequest<T>(url:string,init?:RequestInit,timeoutMs=RESEARCH_TIMEOUT_MS){return intakeRequest<T>(url,init,timeoutMs)}
type PollingOptions<T> = {maxDelayMs?: number; retryTemporaryErrors?: boolean; maxDelayFor?: (value:T)=>number|undefined; notFoundMessage?: string}

export function useResearchRead<T>(url:string,active:boolean,poll?: (value:T)=>boolean, refreshKey=0, polling?: PollingOptions<T>){
 const {maxDelayMs=30000,retryTemporaryErrors=false,maxDelayFor,notFoundMessage}=polling??{}
 const [data,setData]=useState<{url:string;value:T}|null>(null),[failure,setFailure]=useState<{url:string;message:string}|null>(null),[loadingUrl,setLoadingUrl]=useState(''),[attempt,setAttempt]=useState(0),[valid,setValid]=useState(true);const visible=useDocumentVisible(),predicate=useRef(poll);useLayoutEffect(()=>{predicate.current=poll},[poll])
 const currentRead=useRef<AbortController|null>(null)
 useEffect(()=>onApiSessionChanged(()=>{currentRead.current?.abort();setValid(false);setData(null);setFailure(null)}),[])
 useEffect(()=>{
  if(!url||!active||!visible||!valid)return
  let live=true,timer=0,pollAttempt=0,retryAttempt=0
  const c=new AbortController()
  currentRead.current=c
  async function load(first=false){
   if(first){setLoadingUrl(url);setFailure(null)}
   try {
    const value=await researchRequest<T>(url,{signal:c.signal,cache:retryTemporaryErrors?'no-store':undefined})
    if(!live||c.signal.aborted)return
    retryAttempt=0
    setData({url,value});setFailure(null)
    if(predicate.current?.(value))schedule(pollAttempt++,maxDelayFor?.(value)??maxDelayMs)
   } catch(cause) {
    if(!live||c.signal.aborted)return
    const temporary = !(cause instanceof IntakeError) || cause.status >= 500 || cause.status === 408 || cause.status === 429
    if(cause instanceof IntakeError&&[401,403,404].includes(cause.status))setData(null)
    if(retryTemporaryErrors && temporary) schedule(retryAttempt++,30000)
    else setFailure({url,message:notFoundMessage && cause instanceof IntakeError && cause.status===404
     ?notFoundMessage:safeError(cause,'研究成果读取失败，请刷新。')})
   } finally {if(live)setLoadingUrl('')}
  }
  function schedule(attempt:number,cap:number){
   timer=window.setTimeout(()=>void load(),Math.min(3000*2**attempt,cap))
  }
  void load(true)
  return()=>{live=false;currentRead.current=null;c.abort();window.clearTimeout(timer)}
 },[url,active,visible,valid,attempt,refreshKey,maxDelayMs,retryTemporaryErrors,maxDelayFor,notFoundMessage])
 function refresh(): void
 function refresh(mode: 'invalidate'): void
 function refresh(mode?: 'invalidate') {
  if(mode==='invalidate'){
   currentRead.current?.abort()
   setData(null)
   setFailure(null)
  }
  setAttempt(v=>v+1)
 }
 const loading=valid&&active&&visible&&!!url&&url===loadingUrl
 return{data:valid&&data?.url===url?data.value:null,error:failure?.url===url?failure.message:'',loading,loadingMessage:RESEARCH_LOADING_MESSAGE,valid,refresh}
}
