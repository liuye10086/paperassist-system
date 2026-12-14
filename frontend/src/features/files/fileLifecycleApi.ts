import {fileRequest} from './fileLibraryApi'
import {statusNames,taskNames} from '../tasks/taskTypes'
import {captureApiSession} from '../../shared/api/client'
const originalLifecycleCounts = {parse_versions:'解析版本',structure_versions:'结构版本记录',dataset_versions:'原始数据版本记录',prepared_dataset_versions:'整理数据版本记录',ocr_review_versions:'文字核对版本',confirmed_plans:'已确认分析计划',analysis_setups:'分析配置引用',analysis_runs:'统计分析引用',figures:'图表引用',explanations:'结果解释引用',reports:'Word 报告引用',tasks:'任务引用',legacy_jobs:'历史作业',active_tasks:'在途任务',registered_candidates:'已登记候选引用',model_calls:'模型调用记录',budget_reservations:'模型费用记录',task_outbox:'任务派发记录',task_checkpoints:'任务检查点',task_events:'任务事件',task_attempts:'任务尝试',task_waits:'任务等待记录',task_resume_requests:'任务恢复申请',usage_events:'用量记录',dataset_preparation_decisions:'数据整理决策',ocr_review_decisions:'文字核对决策',analysis_plan_decisions:'分析计划决策'} as const
export const lifecycleCounts={...originalLifecycleCounts,research_material_refs:'需求与实验设计引用',prepared_dataset_derivations:'质量派生与回执',figure_configurations:'图表配置',figure_config_versions:'图表配置版本',figure_projection_decisions:'投影确认决定',figure_projection_results:'投影计算结果',report_collections:'报告集合',report_collection_versions:'报告集合版本',report_collection_items:'报告集合条目',report_build_requests:'报告导出意图',collection_reports:'集合 Word 成果'} as const
export const reasonLabels = {
 bio_history_retained:'生信分析历史引用了此文件。',
 research_results_history_retained:'已有研究成果或交付记录引用了此文件。',
 research_material_history_retained:'已有研究资料记录引用了此文件。',
 journal_history_retained:'期刊资料记录引用了此文件。',
 paper_material_note_retained:'论文写作资料说明引用了此文件。',
 customer_material_submission_retained:'客户补交资料记录引用了此文件。',
 review_history_retained:'审阅或返修记录引用了此文件。',
 school_template_history_retained:'学校模板或论文语言核对记录引用了此文件。',
 school_change_history_retained:'论文模板迁移记录引用了此文件。',
 report_build_pending:'仍有等待成果或可恢复的报告导出意图。',internal_testing_retention:'内测期间保留原件、历史版本和备份。',active_tasks:'存在在途任务。',integrity_unknown:'部分来源完整性无法确认，相关身份可能不显示。',external_work_unresolved:'外部工作结果尚未确认。',budget_reservations_held:'仍有模型调用费用待核对。',outbox_pending:'存在待派发的任务记录。',recoverable_candidates:'存在可恢复的工作候选。',legacy_work_unknown:'历史工作状态尚未确认。',original_missing:'原件已缺失，无法确认可用性。',original_changed:'原件完整性核验失败。',original_unavailable:'原件暂时不可读取。',active_parse:'已有解析或结构提取任务，请等待完成。',unsupported_file_type:'此文件类型不支持重解析。',file_not_parsed:'请等待 Excel 初始解析完成。'} as const
export type Reason = keyof typeof reasonLabels
export type Counts = Record<keyof typeof originalLifecycleCounts,number> & Partial<Record<keyof typeof lifecycleCounts,number>>
type Latest = {parse_versions:number;structure_versions:number;confirmed_plans:number;dataset_versions:{id:string;version:number;sheet_index:number}[];prepared_dataset_versions:{id:string;version:number;parent_dataset_id:string}[];ocr_review_versions:{id:string;version:number;parent_parse_id:string}[]}
export type Assessment = {policy_version:string;action:'delete'|'reparse';file_id:string;assessment_revision:string;impact_scope:'file_wide';counts:Counts;latest_versions:Latest;reasons:{code:Reason}[];original_integrity:'valid'|'missing'|'changed'|'unavailable';original_available:boolean;physical_deletion_available:false;automatic_deletion:false;retained_original:true;history_downloads_preserved:true;operation_preserves_history:true;can_reparse:boolean;reparse_reason:Reason|null;deletion_status:'retained'|'blocked'}
export type Receipt = {id:string;file_id:string;reason:string;status:'retained'|'blocked';requested_at:string;resolved_at:string;policy_version:string;assessment_revision:string;assessment:Assessment}
export type ImpactTask = {id:string;origin:'task'|'legacy';task_type:keyof typeof taskNames;status:keyof typeof statusNames;created_at:string;sources:{kind:keyof typeof lifecycleCounts;id:string;version:number|null;sheet_index?:number}[];has_newer_version:boolean;source_status:'frozen_source'|'newer_attempt_available'|'newer_published_version'|'integrity_unknown';stale_reasons:('newer_attempt_available'|'newer_published_version')[]}
export type Page<T> = {items:T[];total:number;page:number;page_size:number}
export type ImpactPage = Page<ImpactTask> & {counts:Counts}

// Intake references protect the original from deletion. Creating the first
// structure neither replaces the original nor changes those references.
const initialReferences = new Set(['parse_versions', 'tasks', 'task_outbox', 'task_events', 'task_attempts', 'research_material_refs'])
export function canGenerateInitialStructure(value: Assessment, page: ImpactPage) {
 const {counts, latest_versions: latest} = value
 if (value.action !== 'reparse' || !value.can_reparse
  || value.reasons.some(({code}) => code !== 'internal_testing_retention' && code !== 'research_material_history_retained')
  || value.reasons.some(({code}) => code === 'research_material_history_retained') !== !!counts.research_material_refs
  || latest.structure_versions || latest.confirmed_plans || latest.dataset_versions.length
  || latest.prepared_dataset_versions.length || latest.ocr_review_versions.length) return false
 // These reads are separate. New reference categories and inconsistent snapshots
 // require review. The POST additionally checks the frozen assessment revision.
 const taskCounts: Record<string, number | undefined> = page.counts
 if (page.page !== 1 || page.total !== page.items.length || page.total !== counts.tasks
  || Object.keys(taskCounts).length !== Object.keys(counts).length
  || Object.entries(counts).some(([k,n]) => n !== taskCounts[k] || (n && !initialReferences.has(k)))) return false
 if (!page.total) return !latest.parse_versions && Object.values(counts).every(n => n === 0)
 const task = page.items[0]
 return page.total === 1 && counts.parse_versions === 1 && latest.parse_versions === 1
  && task.origin === 'task' && task.task_type === 'parse_file' && task.status === 'succeeded'
  && task.source_status === 'frozen_source' && !task.has_newer_version
  && task.sources.length === 1 && task.sources[0].kind === 'parse_versions' && task.sources[0].version === 1
}
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
const integer=(v:unknown,min=0):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min
const identity=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=512&&Array.from(v).every(c=>c.charCodeAt(0)>31&&c.charCodeAt(0)!==127)
const revision=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const date=(v:unknown)=>typeof v==='string'&&Number.isFinite(Date.parse(v))
const own=(map:object,v:unknown)=>typeof v==='string'&&Object.hasOwn(map,v)
export function isCounts(v:unknown):v is Counts{
 return object(v)&&Object.keys(originalLifecycleCounts).every(k=>Object.hasOwn(v,k))&&Object.values(v).every(n=>integer(n))
}
function latest(v:unknown):v is Latest {
 if(!object(v)||!exact(v,['parse_versions','structure_versions','confirmed_plans','dataset_versions','prepared_dataset_versions','ocr_review_versions']))return false
 return ['parse_versions','structure_versions','confirmed_plans'].every(k=>integer(v[k]))&&['dataset_versions','prepared_dataset_versions','ocr_review_versions'].every(k=>Array.isArray(v[k])&&v[k].every((x:unknown)=>{const parent=k==='dataset_versions'?'sheet_index':k==='prepared_dataset_versions'?'parent_dataset_id':'parent_parse_id';return object(x)&&exact(x,['id','version',parent])&&identity(x.id)&&integer(x.version,1)&&(parent==='sheet_index'?integer(x[parent]):identity(x[parent]))}))
}
export function isAssessment(v:unknown,fileId:string,action:Assessment['action']):v is Assessment {
 if(!object(v)||!Array.isArray(v.reasons)||!v.reasons.every(x=>object(x)&&own(reasonLabels,x.code)))return false
 const codes=v.reasons.map(x=>x.code)
 if(!codes.includes('internal_testing_retention')||new Set(codes).size!==codes.length||v.deletion_status!==(codes.length>1?'blocked':'retained'))return false
 if(v.original_integrity!=='valid'&&!codes.includes('original_'+String(v.original_integrity)))return false
 if(v.reparse_reason!==null&&!['original_missing','original_changed','original_unavailable','active_parse','unsupported_file_type','file_not_parsed','integrity_unknown'].includes(String(v.reparse_reason)))return false
 return object(v)&&exact(v,['policy_version','action','file_id','assessment_revision','impact_scope','counts','latest_versions','reasons','original_integrity','original_available','physical_deletion_available','automatic_deletion','retained_original','history_downloads_preserved','operation_preserves_history','can_reparse','reparse_reason','deletion_status'])&&v.policy_version==='internal_testing_keep_v1'&&v.action===action&&v.file_id===fileId&&revision(v.assessment_revision)&&v.impact_scope==='file_wide'&&isCounts(v.counts)&&latest(v.latest_versions)&&Array.isArray(v.reasons)&&v.reasons.length>0&&v.reasons.every(x=>object(x)&&exact(x,['code'])&&own(reasonLabels,x.code))&&['valid','missing','changed','unavailable'].includes(String(v.original_integrity))&&v.original_available===(v.original_integrity==='valid')&&v.physical_deletion_available===false&&v.automatic_deletion===false&&v.retained_original===true&&v.history_downloads_preserved===true&&v.operation_preserves_history===true&&typeof v.can_reparse==='boolean'&&(v.reparse_reason===null||own(reasonLabels,v.reparse_reason))&&v.can_reparse===(v.reparse_reason===null)&&(!v.can_reparse||v.original_available===true)&&['retained','blocked'].includes(String(v.deletion_status))
}
export function isReceipt(v:unknown,fileId:string):v is Receipt{return object(v)&&exact(v,['id','file_id','reason','status','requested_at','resolved_at','policy_version','assessment_revision','assessment'])&&identity(v.id)&&v.file_id===fileId&&typeof v.reason==='string'&&v.reason.trim()===v.reason&&v.reason.length>=1&&v.reason.length<=500&&date(v.requested_at)&&date(v.resolved_at)&&v.requested_at===v.resolved_at&&isAssessment(v.assessment,fileId,'delete')&&v.status===v.assessment.deletion_status&&v.policy_version===v.assessment.policy_version&&v.assessment_revision===v.assessment.assessment_revision}
export function isImpactTask(v:unknown):v is ImpactTask {
 return object(v)&&exact(v,['id','origin','task_type','status','created_at','sources','has_newer_version','source_status','stale_reasons'])&&identity(v.id)&&['task','legacy'].includes(String(v.origin))&&own(taskNames,v.task_type)&&own(statusNames,v.status)&&date(v.created_at)&&typeof v.has_newer_version==='boolean'&&['frozen_source','newer_attempt_available','newer_published_version','integrity_unknown'].includes(String(v.source_status))&&Array.isArray(v.stale_reasons)&&v.stale_reasons.every(x=>['newer_attempt_available','newer_published_version'].includes(String(x)))&&v.has_newer_version===(v.stale_reasons.length>0)&&Array.isArray(v.sources)&&v.sources.every(x=>object(x)&&exact(x,Object.hasOwn(x,'sheet_index')?['kind','id','version','sheet_index']:['kind','id','version'])&&own(lifecycleCounts,x.kind)&&identity(x.id)&&(x.version===null||integer(x.version,1))&&(!Object.hasOwn(x,'sheet_index')||integer(x.sheet_index)))&&(v.source_status!=='integrity_unknown'||v.sources.length===0)
}
export function isPage<T>(v:unknown,page:number,check:(v:unknown)=>v is T,tasks=false):v is Page<T>{return object(v)&&exact(v,tasks?['items','total','page','page_size','counts']:['items','total','page','page_size'])&&v.page===page&&v.page_size===10&&integer(v.total)&&Array.isArray(v.items)&&v.items.length<=10&&v.items.length<=v.total&&v.items.every(check)&&new Set(v.items.map(x=>object(x)?x.id:null)).size===v.items.length&&(!tasks||isCounts(v.counts))}
export const lifecycleBase=(projectId:string,fileId:string)=>`/api/v1/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(fileId)}/lifecycle`
function validTarget(url:string,method:string){
 if(!/^\/api\/v1\/projects\/[^/?#]+\/files\/[^/?#]+\/lifecycle\/(assessment|tasks|deletion-requests)(?:\?[^#]*)?$/.test(url))return false
 const parsed=new URL(url,'http://local'),endpoint=parsed.pathname.split('/').at(-1),params=parsed.searchParams
 if(method==='POST')return endpoint==='deletion-requests'&&!parsed.search
 if(method!=='GET')return false
 if(endpoint==='assessment')return [...params.keys()].length===1&&params.has('action')&&['delete','reparse'].includes(params.get('action')??'')
 return [...params.keys()].length===2&&params.get('page_size')==='10'&&/^[1-9][0-9]{0,6}$/.test(params.get('page')??'')&&Number(params.get('page'))<=1000000
}
export async function lifecycleRequest<T>(url:string,signal:AbortSignal,onUnavailable:()=>void,check:(v:unknown)=>v is T,init?:RequestInit):Promise<T>{if(!validTarget(url,init?.method??'GET'))throw new Error('文件影响响应无效，请重新读取后核对。');const session=captureApiSession();let value:unknown;try{value=await fileRequest<unknown>(url,signal,onUnavailable,init)}catch(cause){session();if(cause&&typeof cause==='object'&&'status'in cause&&cause.status===404&&'code'in cause&&cause.code==='file_not_found'){onUnavailable();throw new DOMException('File unavailable','AbortError')}throw cause}session();if(!check(value))throw new Error('文件影响响应无效，请重新读取后核对。');return value}
