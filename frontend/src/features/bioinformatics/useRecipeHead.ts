import {useLayoutEffect,useRef,useState} from 'react'
import type {AnalysisNavigation} from '../projects/analysisViews'
import type {BioSetup} from './spatialContracts'
import type {TabularSetup} from './tabularContracts'

type Setup = BioSetup | TabularSetup

export function useStartPermission(allowed:boolean) {
 const current=useRef(allowed)
 useLayoutEffect(()=>{
  current.current=allowed
  return ()=>{current.current=false}
 },[allowed])
 return current
}

export function useRecipeHead(data:Setup|null, reload:()=>Promise<Setup|null>, onNavigate:(n:AnalysisNavigation)=>void) {
 const [saved,setSaved]=useState<{recipeId:string;from:Setup|null}|null>(null)
 const awaiting=!!saved&&data===saved.from
 const advanced=!!saved&&!awaiting&&data?.current_recipe.id!==saved.recipeId
 if(saved&&!awaiting&&!advanced)setSaved(null)

 function reconcile(recipeId:string,setupId:string){
  if(setupId!==data?.id){
   onNavigate({view:'bio-analysis-setup',fileId:'',setupId})
   return
  }
  setSaved({recipeId,from:data})
  return reload()
 }
 return {awaiting,advanced,reconcile,adopt:()=>setSaved(null)}
}
