import {useMemo,useState,useSyncExternalStore} from 'react'
import {getApiUserId,onApiSessionChanged} from '../../shared/api/client'

export type ManuscriptRequestScope={projectId:string;manuscriptId:string;versionId:string;operation:string}
export type PendingManuscriptRequest={key:string;url:string;body:string;phase:'sending'|'unknown'}
function restore(storageKey:string|null):PendingManuscriptRequest|null {
 if(!storageKey)return null
 try{
  const old=JSON.parse(sessionStorage.getItem(storageKey)??'null') as PendingManuscriptRequest|null
  if(!old||typeof old.key!=='string'||!old.key||typeof old.url!=='string'||typeof old.body!=='string')return null
  return {...old,phase:'unknown'}
 }catch{return null}
}

// A receipt is both the synchronous submission lock and the render snapshot.
// Switching fixed versions detaches the old callbacks without erasing its receipt.
function requestSlot(storageKey:string|null,endSession:()=>void) {
 let pending=restore(storageKey)
 let notify:(()=>void)|null=null
 function subscribe(listener:()=>void) {
  if(storageKey===null)return ()=>{}
  notify=listener
  const off=onApiSessionChanged(()=>{
   save(null)
   notify=null
   endSession()
  })
  return ()=>{off();notify=null}
 }
 function save(value:PendingManuscriptRequest|null) {
  if(!notify)return
  pending=value
  if(storageKey)try{
   if(value)sessionStorage.setItem(storageKey,JSON.stringify(value))
   else sessionStorage.removeItem(storageKey)
  }catch{/* The active tab can still protect this request without storage. */}
  notify()
 }
 function begin(url:string,body:unknown,key?:string) {
  if(!notify)return null
  const serialized=JSON.stringify(body)
  if(pending&&(pending.url!==url||pending.body!==serialized))return null
  const next:PendingManuscriptRequest={key:pending?.key??key??crypto.randomUUID(),url,body:serialized,phase:'sending'}
  save(next)
  return next
 }
 return {subscribe,snapshot:()=>pending,begin,complete:()=>save(null),
  unknown:()=>{if(pending)save({...pending,phase:'unknown'})}}
}

export default function useManuscriptPendingRequest(scope?:ManuscriptRequestScope) {
 const [owner,setOwner]=useState<string|null>(()=>getApiUserId()??'anonymous')
 const storageKey=owner===null?null:scope?`paperassist.research-draft.v1:${owner}:${scope.projectId}:manuscript-request:${scope.manuscriptId}:${scope.versionId}:${scope.operation}`:''
 const slot=useMemo(()=>requestSlot(storageKey,()=>setOwner(null)),[storageKey])
 const pending=useSyncExternalStore(slot.subscribe,slot.snapshot)
 return {pending,begin:slot.begin,unknown:slot.unknown,complete:slot.complete}
}
