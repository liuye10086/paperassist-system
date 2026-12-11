import {workbenchRequest} from '../figure-workbench/api'
import {identifier,object,text} from '../figure-workbench/contracts'
import {comparisonMethods} from './analysisSelection'
import {isDatasetSource} from './datasetSource'
import {modelMethods} from './modelSelection'
import {validStatisticsContext} from './statisticsContext'
import type {Result} from './StatisticsResults'
import type {useI18n} from '../../shared/i18n'

export function validHistoricalResult(value:unknown,base:string):value is Result{
 if(!object(value)||!identifier(value.id)||!text(value.filename)||!text(value.completed_at)||!Number.isFinite(Date.parse(value.completed_at))||!Number.isSafeInteger(value.setup_revision)||!isDatasetSource(value.source)||value.source.kind!=='prepared_dataset_version'||value.source_sha256!==value.source.source_sha256||!object(value.selection)||value.selection.sheet_name!==value.source.sheet_name||!object(value.analysis_context)||!object(value.analysis_context.plan))return false
 return validStatisticsContext(value as Result,base)
}

export async function readConfirmedStatisticsHistory(base:string,signal:AbortSignal){
 const page=await workbenchRequest(`${base}/analysis-runs`,signal,(value):value is {items:Result[]}=>object(value)&&Array.isArray(value.items)&&value.items.every(item=>validHistoricalResult(item,base))&&new Set(value.items.map(item=>item.id)).size===value.items.length)
 return page.items
}

export function statisticsHistoryLabel(item:Result,locale:string,t:ReturnType<typeof useI18n>['t']){
 const method=item.result_type==='correlation'?(item.selection.method==='pearson'?'Pearson':'Spearman')
  :item.result_type==='group_comparison'?comparisonMethods[item.selection.method]
  :item.result_type?modelMethods[item.selection.method]:'描述统计'
 return `${t(method)} · ${t('配置修订 {number}',{number:item.setup_revision})} · ${item.selection.sheet_name} · ${new Date(item.completed_at).toLocaleString(locale)}`
}
