import {isSourceReference,type SourceReference} from './recommendationApi'
import {isAnalysisSelection,type AnalysisSelection} from '../analysis/analysisSelection'
import {isDatasetSource,sameSource,type PreparedDatasetAnalysisSource} from '../analysis/datasetSource'
import {isTask,sameInputVersion,type TaskView,type AnalysisPlanInputVersion} from '../tasks/taskTypes'
import {record,isEvidenceVersion,type EvidenceVersion} from '../parsedEvidence/externalEvidenceApi'
import {isResearchRequest,type ResearchRequest} from './researchRequest'
import {isConfirmedPlan,isPlanCheck,type PlanCheck} from './analysisPlanApi'
export type RequirementCheck={rules_version:'analysis_plan_rules_v4'|'analysis_plan_rules_v5';research_missing:string[];data_check:PlanCheck|null;limitations:string[]}
export type Continuation={completion_type:'continued_as_plan';parent_task_id:string;task:TaskView}
export type RequirementReview={run_after_check?:boolean;statistics_task?:TaskView|null;source_mapping?:{code:string;level:string;name:string}[];source_reference?:SourceReference|null;source_resolution?:{confirmed:true;note:string}|null;task:TaskView;source:PreparedDatasetAnalysisSource|null;input_version:AnalysisPlanInputVersion;input_kind:'data'|'materials';evidence_versions:EvidenceVersion[];checkpoint_id:string;wait_id:string|null;plan_revision:number;selection:AnalysisSelection|null;research_request:ResearchRequest;check:RequirementCheck|null;resolutions:Record<string,string>;result:{id:string;setup_revision:number}|null;continuation:Continuation|null;recommendation_ref:{task_id:string;sha256:string}|null;origin_recommendation_ref:{task_id:string;sha256:string}|null}
const strings=(v:unknown):v is string[]=>Array.isArray(v)&&v.every(x=>typeof x==='string')
export function isRequirementCheck(v:unknown):v is RequirementCheck{return record(v)&&['analysis_plan_rules_v4','analysis_plan_rules_v5'].includes(String(v.rules_version))&&strings(v.research_missing)&&(v.data_check===null||isPlanCheck(v.data_check)&&v.data_check.rules_version==='analysis_plan_rules_v3')&&strings(v.limitations)}
export function isContinuation(v:unknown,project:string,parent:string):v is Continuation{return record(v)&&v.completion_type==='continued_as_plan'&&v.parent_task_id===parent&&isTask(v.task,project)&&v.task.task_type==='analysis_plan'&&v.task.id!==parent&&v.task.input_version.kind==='analysis_plan'&&['analysis_plan_v4','analysis_plan_v5'].includes(v.task.input_version.workflow_version)&&isDatasetSource(v.task.input_version.source)}
export function isRequirementReview(v:unknown,project:string,task?:string):v is RequirementReview{
 if(!record(v)||!isTask(v.task,project,task)||v.task.task_type!=='analysis_plan'||v.task.input_version.kind!=='analysis_plan'||!['analysis_plan_v4','analysis_plan_v5'].includes(v.task.input_version.workflow_version)||!record(v.input_version)||!sameInputVersion(v.input_version as AnalysisPlanInputVersion,v.task.input_version)||!['data','materials'].includes(String(v.input_kind))||!Array.isArray(v.evidence_versions)||v.evidence_versions.length>10||!v.evidence_versions.every(x=>isEvidenceVersion(x,project))||!isResearchRequest(v.research_request)||!(v.selection===null||isAnalysisSelection(v.selection))||typeof v.checkpoint_id!=='string'||!(v.wait_id===null||typeof v.wait_id==='string')||!Number.isSafeInteger(v.plan_revision)||Number(v.plan_revision)<1||!record(v.resolutions)||!Object.values(v.resolutions).every(x=>typeof x==='string')||!(v.check===null||isRequirementCheck(v.check)))return false
 if(v.task.input_version.workflow_version==='analysis_plan_v5'&&(!Array.isArray(v.source_mapping)||v.source_mapping.length!==(v.source===null?0:3)||!v.source_mapping.every((x,i)=>record(x)&&x.code===['F1','S1','D1'][i]&&x.level===['file','sheet','dataset'][i]&&typeof x.name==='string')||!(v.source_reference===null||isSourceReference(v.source_reference))||!(v.source_resolution===null||record(v.source_resolution)&&v.source_resolution.confirmed===true&&typeof v.source_resolution.note==='string'&&!!v.source_resolution.note.trim())||v.check!==null&&v.check.rules_version!=='analysis_plan_rules_v5'))return false
 if(v.input_kind==='materials'?(v.source!==null||v.task.input_version.source!==null||v.selection!==null||!v.evidence_versions.length):(!isDatasetSource(v.source)||v.source.kind!=='prepared_dataset_version'||!sameSource(v.source,v.task.input_version.source)||v.selection!==null&&v.selection.sheet_name!==v.source.sheet_name))return false
 if(v.run_after_check!==undefined&&typeof v.run_after_check!=='boolean')return false
 if(v.statistics_task!=null) {
  const run=v.statistics_task
  if(!record(v.result)||!isTask(run,project)||run.task_type!=='statistics_compute'||run.input_version.kind!=='statistics_compute'
    ||run.input_version.setup_revision!==v.result.setup_revision||run.input_version.analysis_plan_id!==v.result.id
    ||run.input_version.output_language!==v.research_request.output_language
    ||!isDatasetSource(v.source)||!sameSource(run.input_version.source,v.source))return false
 }
 if(v.continuation!==null&&!isContinuation(v.continuation,project,v.task.id))return false
 return v.result===null||isDatasetSource(v.source)&&v.selection!==null&&isConfirmedPlan(v.result,project,v.source.file_id)&&v.result.task_id===v.task.id&&sameSource(v.result.source,v.source)&&v.check!==null&&v.check.research_missing.length===0&&v.check.data_check?.selection_check?.ready===true
}
