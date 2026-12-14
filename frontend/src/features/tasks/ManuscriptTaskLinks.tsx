import {useEffect,useState} from 'react'
import {onApiSessionChanged} from '../../shared/api/client'
import {useI18n} from '../../shared/i18n'
import {manuscriptBase,validManuscript,type Manuscript} from '../manuscripts/manuscriptTypes'
import {taskRequest} from './taskApi'
import type {TaskWorkspace} from './taskTypes'

type Target = {id:string; revision:number}
type LinkProps = {projectId:string; type:string; customerView:boolean}
type Props = {workspace:TaskWorkspace; active:boolean; customerView?:boolean}

export default function ManuscriptTaskLinks({workspace,active,customerView=false}:Props) {
 const {t}=useI18n()
 const [sessionValid,setSessionValid]=useState(true)
 useEffect(()=>onApiSessionChanged(()=>setSessionValid(false)),[])
 const {task,artifacts}=workspace
 const type=task.task_type
 if(!active||!sessionValid||!['manuscript_writing','manuscript_draft','manuscript_docx'].includes(type))return null

 const input=task.input_version
 const versionId=input.kind==='manuscript_writing'?input.base_version_id:input.kind==='manuscript'?input.manuscript_version_id:''
 const revision=input.kind==='manuscript_writing'?input.base_revision:undefined
 if(!versionId)return <p role="status">{t('任务缺少固定稿件版本，无法定位。')}</p>
 const link={projectId:task.project_id,type,customerView}
 const artifact=artifacts.manuscript
 if(type!=='manuscript_writing'&&artifact?.version_id===versionId)return <VersionLink {...link} target={artifact}/>
 return <HistoryLink {...link} key={JSON.stringify([task.project_id,versionId,revision])} versionId={versionId} revision={revision}/>
}

function HistoryLink({versionId,revision,...link}:LinkProps&{versionId:string;revision?:number}) {
 const {t}=useI18n()
 const {projectId}=link
 const [result,setResult]=useState<Target|string|null>(null)
 useEffect(()=>{
  const controller=new AbortController()
  const failure='稿件历史读取失败，请重试。'
  // A replacement in the same commit can cancel the read before it reaches the server.
  queueMicrotask(()=>{
   if(controller.signal.aborted)return
   void taskRequest(manuscriptBase(projectId),controller,
    (v):v is {items:Manuscript[]}=>!!v&&typeof v==='object'&&'items'in v&&Array.isArray(v.items)&&v.items.every(m=>validManuscript(m,projectId)),
    failure
   ).then(({items})=>{
    if(controller.signal.aborted)return
    const matches=items.flatMap(m=>m.versions
     .filter(v=>v.id===versionId&&(revision===undefined||v.revision===revision))
     .map(v=>({id:m.id,revision:v.revision})))
    setResult(matches.length===1?matches[0]:'无法唯一定位任务关联的固定稿件版本。')
   }).catch(()=>{if(!controller.signal.aborted)setResult(failure)})
  })
  return()=>controller.abort()
 },[projectId,versionId,revision])
 if(typeof result==='string')return <p role="status">{t(result)}</p>
 return result&&<VersionLink {...link} target={result}/>
}

function VersionLink({projectId,type,customerView,target}:LinkProps&{target:Target}) {
 const {t}=useI18n()
 const view=type==='manuscript_writing'?'writing':type==='manuscript_docx'?'exports':'body'
 const label=type==='manuscript_writing'?'返回稿件写作':type==='manuscript_docx'?'查看此版本的 Word':'查看此版本稿件'
 const href=(customerView
  ?'#'+new URLSearchParams({'customer-project':projectId,step:view==='exports'?'word':'manuscripts',manuscript:target.id,revision:String(target.revision),view}).toString()
  :`#project=${encodeURIComponent(projectId)}&section=manuscripts&view=${view}&manuscript=${encodeURIComponent(target.id)}&revision=${target.revision}`)
 return <p><a href={href}>{t(label)}</a></p>
}
