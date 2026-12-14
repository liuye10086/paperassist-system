import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react'
import {getApiUserId,onApiSessionChanged} from '../../shared/api/client'
import {safeError} from '../../shared/i18n'
import {bioRequest,jsonRequest,IntakeError,projectBase} from './api'
import type {BioLookup} from './spatialContracts'
type Pending={key:string;missing?:boolean;url?:string;body?:string}
function restore(storageKey:string){
 try{
  const key=storageKey?sessionStorage.getItem(storageKey):null
  return key&&/^[a-f0-9-]{36}$/.test(key)?{key}:null
 }catch{return null}
}
export default function useBioWrite<T>(project:string,kind:BioLookup['kind'],saved:(v:T)=>void,found:(v:BioLookup)=>void){
 const owner=getApiUserId()
 const storageKey=owner?['paperassist.bio-request.v1',encodeURIComponent(owner),encodeURIComponent(project),kind].join(':'):''
 const [restored]=useState(()=>restore(storageKey))
 const [busy,setBusy]=useState(false),[unknown,setUnknown]=useState(!!restored),[error,setError]=useState(''),[valid,setValid]=useState(true)
 const [completion,setCompletion]=useState<{kind:'saved';value:T}|{kind:'found';value:BioLookup}|null>(null)
 const identity=useRef(storageKey),pending=useRef<Pending|null>(restored),request=useRef<AbortController|null>(null),live=useRef(true),validScope=useRef(true),callbacks=useRef({saved,found});useLayoutEffect(()=>{callbacks.current={saved,found}},[saved,found])
 const forget=useCallback(()=>{
  if(pending.current&&restore(storageKey)?.key===pending.current.key){
   try{sessionStorage.removeItem(storageKey)}catch{}
  }
  pending.current=null
 },[storageKey])
 useLayoutEffect(()=>{
  live.current=true
  if(identity.current!==storageKey){
   identity.current=storageKey
   pending.current=restore(storageKey)
   queueMicrotask(()=>{
    if(live.current&&identity.current===storageKey&&validScope.current){
     setUnknown(!!pending.current);setError('');setBusy(false);setCompletion(null)
    }
   })
  }
  return()=>{live.current=false;request.current?.abort();request.current=null}
 },[storageKey])
 useEffect(()=>onApiSessionChanged(()=>{validScope.current=false;request.current?.abort();forget();setValid(false);setUnknown(false);setCompletion(null);setError('项目不存在或无权访问。')}),[forget])
 useEffect(()=>{if(!completion||!valid)return;if(completion.kind==='saved')callbacks.current.saved(completion.value);else callbacks.current.found(completion.value);queueMicrotask(()=>{if(live.current)setCompletion(null)})},[completion,valid])
 async function submit(url:string,body:unknown,options:{notifySaved?:boolean}={}):Promise<T|undefined>{
  if(!live.current||request.current||!valid||!validScope.current)return
  // Another mounted editor can have an outstanding write of the same kind.
  const previous:Pending|null=pending.current??restore(storageKey)
  if(previous&&!previous.missing){
   pending.current=previous;setUnknown(true)
   return
  }
  const key=previous?.key??crypto.randomUUID()
  const payload=jsonRequest(body,key)
  if(previous?.url&&(previous.url!==url||previous.body!==payload.body)){
   setError('当前设置与上次提交不同，请恢复原设置后继续。')
   return
  }
  const c=new AbortController()
  request.current=c
  // Persist only the identity. No matrix, names, assignments or parameters are written to storage.
  pending.current={key,url,body:payload.body as string}
  try{if(storageKey)sessionStorage.setItem(storageKey,key)}catch{}
  setBusy(true);setError('')
  try{
   const value=await bioRequest<T & {id:string}>(url,{...payload,signal:c.signal})
   // A truncated success response is ambiguous. Resolve the original key before resubmitting.
   if(!value?.id)throw new Error('Missing write receipt')
   if(live.current&&!c.signal.aborted){
    forget();setUnknown(false)
    if(options.notifySaved!==false)setCompletion({kind:'saved',value})
    return value
   }
  }catch(cause){if(live.current&&!c.signal.aborted){
   const definite=cause instanceof IntakeError&&cause.status>=400&&cause.status<500
   if(definite)forget()
   setUnknown(!definite)
   const revisionConflict=definite&&cause.status===409&&cause.code==='bio_revision_conflict'
   const fallback=definite?'请求失败，请重试。':'提交结果待核对，请使用原请求身份查询。'
   setError(revisionConflict?'版本已更新；草稿已保留，请重新读取最新版本后核对。':safeError(cause,fallback))
 }}finally{if(request.current===c)request.current=null;if(live.current)setBusy(false)}}
 async function lookup(){
  if(!live.current||!pending.current||request.current||!valid||!validScope.current)return
  const c=new AbortController()
  request.current=c;setBusy(true);setError('')
  try{
   const url=projectBase(project)+'/bio-requests/'+encodeURIComponent(pending.current.key)+'?kind='+kind
   const value=await bioRequest<BioLookup>(url,{signal:c.signal})
   if(live.current&&!c.signal.aborted){
    if(value.kind!==kind||!value.id||!['run','confirmation','annotation_run'].includes(kind)&&!value.root_id)throw Error('format')
    forget();setUnknown(false);setCompletion({kind:'found',value})
   }
  }catch(cause){
   if(!live.current||c.signal.aborted)return
   if(pending.current&&cause instanceof IntakeError&&cause.status===404&&cause.code==='bio_request_not_found'){
    // Enable only the original form action, so current permissions and all review gates still apply.
    pending.current.missing=true
    setUnknown(false)
    setError('未找到原请求。请核对设置后再次点击原按钮，继续时会沿用原请求身份。')
   }else setError(safeError(cause,'原请求结果尚未核实；请继续核对，不重新提交。'))
  }finally{if(request.current===c){request.current=null;if(live.current)setBusy(false)}}
 }
 return {busy,unknown,error,valid,completed:!!completion,submit,lookup}
}
