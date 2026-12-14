import {useEffect,useState} from 'react'
import {onApiSessionChanged} from '../../shared/api/client'
import {workbenchRequest} from '../figure-workbench/api'
import {identifier,object,text} from '../figure-workbench/contracts'
import {comparisonMethods} from './analysisSelection'
import {isDatasetSource,sameSource,type DatasetAnalysisSource} from './datasetSource'
import {modelMethods} from './modelSelection'
import {validStatisticsContext} from './statisticsContext'
import type {Result} from './StatisticsResults'
import {safeError,type useI18n} from '../../shared/i18n'
import {selectionMethod,type ExcelGoal} from './excelGoals'

export function validHistoricalResult(value:unknown,base:string):value is Result{
 if(!object(value)||!identifier(value.id)||!text(value.filename)||!text(value.completed_at)||!Number.isFinite(Date.parse(value.completed_at))||!Number.isSafeInteger(value.setup_revision)||!isDatasetSource(value.source)||value.source.kind!=='prepared_dataset_version'||value.source_sha256!==value.source.source_sha256||!object(value.selection)||value.selection.sheet_name!==value.source.sheet_name||!object(value.analysis_context)||!object(value.analysis_context.plan))return false
 return validStatisticsContext(value as Result,base)
}

export async function readConfirmedStatisticsHistory(base:string,signal:AbortSignal){
 const page=await workbenchRequest(`${base}/analysis-runs`,signal,(value):value is {items:Result[]}=>object(value)&&Array.isArray(value.items)&&value.items.every(item=>validHistoricalResult(item,base))&&new Set(value.items.map(item=>item.id)).size===value.items.length)
 return page.items
}

// One selection per requested goal and data version, shared by the results and artifact stages.
export function useStatisticsHistory(base:string,currentId:string|undefined,goal:ExcelGoal|undefined,source:DatasetAnalysisSource|undefined,autoOpen:boolean){
 const [items,setItems]=useState<Result[]|null>(null)
 const [picks,setPicks]=useState(new Map<string,string>())
 const [loading,setLoading]=useState(false),[error,setError]=useState('')
 const [attempt,setAttempt]=useState(0)
 function read(){setLoading(true);setError('');setAttempt(n=>n+1)}
 if(autoOpen&&!attempt)read()
 useEffect(()=>{
  if(!attempt)return
  const controller=new AbortController()
  const stop=onApiSessionChanged(()=>{controller.abort();setItems(null);setPicks(new Map());setLoading(false)})
  readConfirmedStatisticsHistory(base,controller.signal)
   .then(rows=>{if(!controller.signal.aborted)setItems(rows)})
   .catch(cause=>{if(!controller.signal.aborted)setError(safeError(cause,'统计请求失败，请重新读取结果后重试。'))})
   .finally(()=>{if(!controller.signal.aborted)setLoading(false)})
  return()=>{controller.abort();stop()}
 },[base,attempt])

 const scope=JSON.stringify([goal?.id,source?.dataset_id])
 const history=items?.filter(item=>item.id!==currentId&&(!goal||goal.methods.includes(selectionMethod(item.selection))&&sameSource(item.source,source)))
 function select(id:string){setPicks(previous=>new Map(previous).set(scope,id))}
 // The history endpoint orders by completion time, newest first. Pin the ID so a
 // reload never silently substitutes another run when a selected result disappears.
 if(autoOpen&&!picks.has(scope)&&history?.length)select(history[0].id)
 const selectedId=picks.get(scope)??''
 const selected=history?.find(item=>item.id===selectedId)
 return {scope,history,selectedId,selected,select,read,loading,error}
}

export function statisticsHistoryLabel(item:Result,locale:string,t:ReturnType<typeof useI18n>['t']){
 const method=item.result_type==='correlation'?(item.selection.method==='pearson'?'Pearson':'Spearman')
  :item.result_type==='group_comparison'?comparisonMethods[item.selection.method]
  :item.result_type?modelMethods[item.selection.method]:'描述统计'
 return `${t(method)} · ${t('配置修订 {number}',{number:item.setup_revision})} · ${item.selection.sheet_name} · ${new Date(item.completed_at).toLocaleString(locale)}`
}
