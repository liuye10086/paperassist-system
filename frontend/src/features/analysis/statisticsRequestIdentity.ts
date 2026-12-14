import {taskRequest,TaskRequestError} from '../tasks/taskApi'
import {isTask,type TaskView} from '../tasks/taskTypes'
import {taskMatchesStatisticsContext,type StatisticsTaskContext} from './statisticsTaskContracts'
import {onApiSessionChanged} from '../../shared/api/client'

const prefix='paperassist.statistics.request:'
// Only opaque request keys are kept; no data, results or credentials are stored.
onApiSessionChanged(()=>{
 try{for(const key of Object.keys(sessionStorage))if(key.startsWith(prefix))sessionStorage.removeItem(key)}catch{/* Storage may be disabled. */}
})
export function pendingStatisticsKey(context:string):string|null{
 try{const value=sessionStorage.getItem(prefix+context);return value&&/^[a-zA-Z0-9-]{1,64}$/.test(value)?value:null}catch{return null}
}
export function saveStatisticsKey(context:string,key:string|null){
 try{if(key===null)sessionStorage.removeItem(prefix+context);else sessionStorage.setItem(prefix+context,key)}catch{/* In-memory retries still retain the exact key. */}
}

export function statisticsIdentity(context:StatisticsTaskContext) {
  return JSON.stringify([context.base,context.revision,context.source?.dataset_id,context.plan?.plan_id])
}

export function definitiveRunError(cause:unknown) {
  return cause instanceof TaskRequestError && [400,403,404,409,410,422].includes(cause.status)
}

export async function submitStatistics(context:StatisticsTaskContext, controller:AbortController, key:string) {
  const identity = statisticsIdentity(context)
  saveStatisticsKey(identity,key)
  try {
    const task = await taskRequest(`${context.base}/analysis-runs`,controller,
      (value):value is TaskView => isTask(value,decodeURIComponent(context.base.split('/')[4]))
        && taskMatchesStatisticsContext(value,context),
      '统计提交尚未确认，请核实并继续同一请求。',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({expected_revision:context.revision,idempotency_key:key})})
    if (!controller.signal.aborted) saveStatisticsKey(identity,null)
    return task
  } catch (cause) {
    if (definitiveRunError(cause)) saveStatisticsKey(identity,null)
    throw cause
  }
}
