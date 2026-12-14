import {useEffect,useRef,useState} from 'react'
import useBioWrite from './useBioWrite'
import useDraftLeaveGuard,{type RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import type {BioImport,BioRun} from './contracts'

type Candidate=BioImport|BioRun

export default function useCandidateDecision(
 project:string, kind:'confirmation'|'import_confirmation', current:Candidate|null,
 reload:()=>Promise<unknown>, openResult:()=>void, registerLeaveGuard?:RegisterLeaveGuard,
){
 const followTask=useRef<string|null>(null)
 const [submitted,setSubmitted]=useState('')
 const key=current?.candidate?JSON.stringify([
  current.id,current.candidate.sha256,current.checkpoint_id,current.wait_id,current.task.revision,
  'expected_setup_revision' in current?current.expected_setup_revision:current.expected_dataset_revision,
 ]):''
 function resume(taskId:string|null){
  if(taskId&&taskId===current?.task.id){
   followTask.current=taskId
   setSubmitted(key)
  }
  void reload()
 }
 const writer=useBioWrite<{id:string}>(project,kind,task=>resume(task.id),receipt=>resume(receipt.task_id))
 useDraftLeaveGuard(registerLeaveGuard,false,writer.busy||writer.unknown)
 useEffect(()=>{
  if(current?.task.status==='succeeded'&&current.result_source&&current.task.id===followTask.current){
   followTask.current=null
   openResult()
  }
 },[current,openResult])
 return {writer,key,disabled:writer.busy||writer.unknown||!writer.valid||writer.completed||key===submitted}
}
