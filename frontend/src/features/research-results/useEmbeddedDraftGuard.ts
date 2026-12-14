import {useCallback,useRef} from 'react'
import type {LeaveGuard,RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'

/** Local tabs can replace an editor without changing the project route.
 * Use the same guard for both paths. Restorable drafts survive a local switch. */
export default function useEmbeddedDraftGuard(parent?:RegisterLeaveGuard){
 const child=useRef<LeaveGuard|null>(null)
 const register=useCallback<RegisterLeaveGuard>((guard,dirty)=>{
  child.current=guard
  const remove=parent?.(guard,dirty)
  return()=>{
   if(child.current===guard)child.current=null
   remove?.()
  }
 },[parent])
 const canReplace=useCallback(()=>child.current?.(true)??true,[])
 return {register,canReplace}
}
