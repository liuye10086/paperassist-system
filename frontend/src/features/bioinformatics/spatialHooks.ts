import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react'
import {apiFetch,onApiSessionChanged} from '../../shared/api/client'
import {useListResult} from '../../shared/hooks/useListResult'
import {safeError} from '../../shared/i18n'
import {bioRequest} from './api'
// Only display the previous page. Actions still read the response for the current URL.
export function useBioList<T>(url:string,scope:string,poll?:(v:T)=>boolean){
 const read=useBioRead<T>(url,poll)
 const displayed=useListResult({data:read.value,valid:read.valid,error:read.error},!!url,scope)
 return {...read,displayed,refreshing:!!displayed&&!read.value}
}

export function useBioRead<T>(url:string,poll?:(v:T)=>boolean){
 const [state,setState]=useState<{url:string;value:T|null;error:string}>({url:'',value:null,error:''})
 const [valid,setValid]=useState(true)
 const pollRef=useRef(poll)
 const active=useRef<AbortController|null>(null)
 useLayoutEffect(()=>{pollRef.current=poll},[poll])

 // Return the very same read that updates the page. A superseded read cannot start a run.
 const reload=useCallback(()=>{
  if(!url||!valid)return Promise.resolve(null)
  active.current?.abort()
  const c=new AbortController()
  active.current=c
  let timer=0
  c.signal.addEventListener('abort',()=>window.clearTimeout(timer),{once:true})
  async function load():Promise<T|null>{
   try{
    const value=await bioRequest<T>(url,{signal:c.signal})
    if(c.signal.aborted)return null
    setState({url,value,error:''})
    if(pollRef.current?.(value))timer=window.setTimeout(()=>void load(),3000)
    return value
   }catch(cause){
    if(!c.signal.aborted)setState(previous=>({url,value:previous.url===url?previous.value:null,error:safeError(cause,'空间分析读取失败，请重试。')}))
    return null
   }
  }
  return load()
 },[url,valid])
 useLayoutEffect(()=>{
  void reload()
  return ()=>active.current?.abort()
 },[reload])
 useEffect(()=>onApiSessionChanged(()=>{
  active.current?.abort()
  setValid(false)
  setState({url:'',value:null,error:''})
 }),[])
 const current=state.url===url
 return {value:valid&&current?state.value:null,error:!valid?'项目不存在或无权访问。':current?state.error:'',valid,reload}
}

export function useBioImage(url:string){const [state,setState]=useState({url:'',image:''});useEffect(()=>{if(!url)return;const c=new AbortController();let objectUrl='',live=true;void apiFetch(url,{signal:c.signal}).then(async r=>{if(!r.ok)throw Error('image');const blob=await r.blob();if(live&&!c.signal.aborted){objectUrl=URL.createObjectURL(blob);setState({url,image:objectUrl})}}).catch(()=>{});const stop=onApiSessionChanged(()=>{c.abort();setState({url:'',image:''});if(objectUrl){URL.revokeObjectURL(objectUrl);objectUrl=''}});return()=>{live=false;c.abort();stop();if(objectUrl)URL.revokeObjectURL(objectUrl)}},[url]);return state.url===url?state.image:''}
export function useBioText(url:string){const [state,setState]=useState({url:'',text:'',error:''});useEffect(()=>{if(!url)return;const c=new AbortController();let live=true;void apiFetch(url,{signal:c.signal}).then(async r=>{if(!r.ok)throw Error('text');const text=await r.text();if(live&&!c.signal.aborted)setState({url,text,error:''})}).catch(()=>{if(live&&!c.signal.aborted)setState({url,text:'',error:'方法预览读取失败，可通过下载清单重试。'})});const stop=onApiSessionChanged(()=>{c.abort();setState({url:'',text:'',error:''})});return()=>{live=false;c.abort();stop()}},[url]);return state.url===url?state:{url,text:'',error:''}}
