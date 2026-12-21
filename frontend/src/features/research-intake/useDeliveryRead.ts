import {useEffect,useEffectEvent,useState} from 'react'
import {safeError} from '../../shared/i18n'
import {IntakeError} from './api'

type Read<T>={scope:string|null;data:T|null;error:string;denied:boolean;stale?:boolean}

/** Only the current request may expose a delivery or restart its status poll. */
export default function useDeliveryRead<T>(scope:string|null,load:(signal:AbortSignal)=>Promise<T>,fallback:string,poll?:(data:T)=>boolean,active=true){
 const [result,setResult]=useState<Read<T>>({scope,data:null,error:'',denied:false})
 if(result.scope!==scope)setResult({scope,data:null,error:'',denied:false})
 // A hidden step can retain the same catalogue for display, but must recheck it before use.
 else if(!active&&result.data&&!result.stale)setResult({...result,stale:true})
 const fetchCurrent=useEffectEvent(load)
 const keepReading=useEffectEvent((data:T)=>poll?.(data))
 useEffect(()=>{
  if(scope===null||!active)return
  const c=new AbortController()
  let timer=0
  async function read(){
   try{
    const data=await fetchCurrent(c.signal)
    if(c.signal.aborted)return
    setResult({scope,data,error:'',denied:false})
    if(keepReading(data))timer=window.setTimeout(()=>void read(),3000)
   }catch(cause){
    if(c.signal.aborted)return
    const denied=cause instanceof IntakeError&&[401,403,404].includes(cause.status)
    setResult({scope,data:null,error:safeError(cause,fallback),denied})
   }
  }
  void read()
  return()=>{c.abort();window.clearTimeout(timer)}
 },[scope,fallback,active])
 return {...result,loading:active&&scope!==null&&(!result.data||!!result.stale)&&!result.error}
}
