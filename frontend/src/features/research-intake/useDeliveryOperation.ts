import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react'
import {getApiUserId,onApiSessionChanged} from '../../shared/api/client'
import {safeError} from '../../shared/i18n'
import {intakeRequest,IntakeError,jsonRequest} from './api'
type Pending={key:string;url:string;body:unknown;lookup:string;operation:'freeze'|'package'|'acceptance'}
// Only delivery's three writes use this local intent. The existing owner-scoped
// research draft cleanup also removes this request prefix on session transition.
function readPending(storage:string,project:string,delivery:string,scope:string):Pending|null {
 try {
  const raw=sessionStorage.getItem(storage)
  if(!raw)return null
  const item=JSON.parse(raw) as Pending
  if(!item.key||typeof item.key!=='string'||!item.body||typeof item.body!=='object')return null
  const base=`/api/v1/projects/${encodeURIComponent(project)}/deliveries/${encodeURIComponent(delivery)}/snapshots`
  const [operation,snapshot]=scope.split(':')
  if(item.operation!==operation)return null
  if(operation==='freeze')return scope==='freeze'&&item.url===base&&item.lookup===base+'/requests/'+encodeURIComponent(item.key)?item:null
  if(!snapshot||!['package','acceptance'].includes(operation)||scope!==operation+':'+snapshot)return null
  const target=base+'/'+encodeURIComponent(snapshot)+(operation==='package'?'/package':'/acceptances')
  return item.url===target&&item.lookup===target?item:null
 }catch{return null}
}

export default function useDeliveryOperation<T>(project:string,delivery:string,scope:string,onSuccess?:(value:T)=>void){
 const storage=`paperassist.research-request.v1:${getApiUserId()??'anonymous'}:${project}:delivery:${delivery}:${scope}`
 const [owner,setOwner]=useState(()=>({storage,initial:readPending(storage,project,delivery,scope)}))
 const {initial}=owner
 const [busy,setBusy]=useState(false),[unknown,setUnknown]=useState(!!initial),[retryable,setRetryable]=useState(false),[valid,setValid]=useState(true),[error,setError]=useState(''),[value,setValue]=useState<T|null>(null)
 const pending=useRef<Pending|null>(initial),request=useRef<AbortController|null>(null),live=useRef(true),allowed=useRef(true)
 const [pendingBody,setPendingBody]=useState<unknown>(initial?.body)
 const receive=useRef(onSuccess)
 if(valid&&owner.storage!==storage){
  const restored=readPending(storage,project,delivery,scope)
  setOwner({storage,initial:restored})
  setPendingBody(restored?.body);setUnknown(!!restored);setBusy(false);setRetryable(false);setValue(null);setError('')
 }
 useLayoutEffect(()=>{
  pending.current=owner.initial
  return()=>{request.current?.abort();request.current=null}
 },[owner])
 useLayoutEffect(()=>{receive.current=onSuccess},[onSuccess])
 const forget=useCallback(()=>{pending.current=null;setPendingBody(undefined);try{sessionStorage.removeItem(storage)}catch{}},[storage])
 useEffect(()=>{
  live.current=true
  const unsubscribe=onApiSessionChanged(()=>{
   allowed.current=false;request.current?.abort();forget();setValid(false);setValue(null);setUnknown(false)
   setError('会话已改变，请重新打开项目。')
  })
  return()=>{live.current=false;request.current?.abort();unsubscribe()}
 },[forget])
 function complete(result:T){
  forget();setUnknown(false);setRetryable(false);setValue(result)
  receive.current?.(result)
 }
 async function send(p:Pending){
  const c=new AbortController();request.current=c;setBusy(true);setError('')
  try{
   const result=await intakeRequest<T>(p.url,{...jsonRequest(p.body,p.key),signal:c.signal})
   if(p.operation==='acceptance'){
    const receipt=result as {snapshot_id?:string;snapshot_sha256?:string}|null
    const expected=(p.body as {snapshot_sha256:string}).snapshot_sha256
    if(!receipt||receipt.snapshot_sha256!==expected||receipt.snapshot_id!==undefined&&scope!=='acceptance:'+receipt.snapshot_id)
     throw Error('Acceptance receipt mismatch')
   }
   if(live.current&&allowed.current&&!c.signal.aborted)complete(result)
  }catch(cause){
   if(live.current&&allowed.current&&!c.signal.aborted){
    const definitive=cause instanceof IntakeError&&cause.status>=400&&cause.status<500
    const legacyRevisionConflict=cause instanceof IntakeError&&cause.code==='research_revision_conflict'
    if(definitive)forget()
    setUnknown(!definitive);setRetryable(false)
    setError(legacyRevisionConflict?'版本冲突：草稿已保留。读取服务器历史，明确比较父快照与修订号后重新预览。':safeError(cause,'提交结果待核对；原请求键与固定输入已保留。'))
   }
  }finally{
   if(request.current===c){request.current=null;if(live.current)setBusy(false)}
  }
 }
 async function submit(operation:Pending['operation'],url:string,body:unknown,lookup:string){if(request.current||pending.current||!allowed.current)return;const key=crypto.randomUUID(),p={key,url,body:structuredClone(body),lookup:lookup.replace('{key}',encodeURIComponent(key)),operation};pending.current=p;setPendingBody(p.body);setValue(null);try{sessionStorage.setItem(storage,JSON.stringify(p))}catch{}await send(p)}
 async function lookup(){
  const p=pending.current
  if(request.current||!p||!allowed.current)return
  const c=new AbortController()
  request.current=c;setBusy(true);setRetryable(false);setError('')
  try{
   const result=await intakeRequest<T&{task_id?:string|null}>(p.lookup,{signal:c.signal})
   if(!live.current||!allowed.current||c.signal.aborted)return
   if(p.operation==='freeze'||p.operation==='package'&&result.task_id){
    complete(result)
   }else{
    setRetryable(true)
    setError(p.operation==='acceptance'?'已读回接受历史；使用原键核对本次追加，避免把旧的相同文字当成本次回执。':'原快照尚无封包任务，可用原键重试固定请求。')
   }
  }catch(cause){
   if(!live.current||!allowed.current||c.signal.aborted)return
   const missing=cause instanceof IntakeError&&cause.status===404
   setRetryable(missing)
   setError(missing?'尚无原请求回执；可显式使用原键和固定输入重试。':safeError(cause,'原请求结果尚未核实，请继续查询。'))
  }finally{
   if(request.current===c){request.current=null;if(live.current)setBusy(false)}
  }
 }
 async function retry(){if(!request.current&&pending.current&&retryable&&allowed.current)await send(pending.current)}
 function clearError(){
  if(!pending.current&&!request.current&&allowed.current)setError('')
 }
 return{busy,unknown,retryable,valid,error,value,pendingBody,submit,lookup,retry,clearError}
}
