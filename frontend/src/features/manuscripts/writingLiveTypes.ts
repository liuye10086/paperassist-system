import type {SchoolExportOptions} from './schoolExportTypes'
import type {ThesisLengthTarget} from '../customer/thesisProjectRequirements'
import type {ThesisWorkDraft} from './thesisTypes'
import {isTask,type TaskView} from '../tasks/taskTypes'
import {object,identifier,integer,text,language,validEvidence} from '../literature/evidenceApi'
import {validSnapshot,sectionIds,type Snapshot,type SectionId} from './manuscriptTypes'
import {validMetadata,type ResolvedBinding,type ClaimFragment} from '../literature/citationApi'
export {object}
export function frozenWritingEvidence(snapshot: Snapshot) {
 const excerpts = new Map<string, {id: string; quote: string}>()
 const paragraphs = snapshot.citation_snapshot?.paragraphs
 if (Array.isArray(paragraphs)) {
  for (const paragraph of paragraphs) {
   if (!object(paragraph) || !Array.isArray(paragraph.fragments)) continue
   for (const fragment of paragraph.fragments) {
    if (!object(fragment) || !Array.isArray(fragment.bindings)) continue
    for (const binding of fragment.bindings) {
     if (!object(binding) || !Array.isArray(binding.evidence)) continue
     for (const item of binding.evidence) {
      if (object(item) && text(item.id) && text(item.quote) && !excerpts.has(item.id)) {
       excerpts.set(item.id, {id: item.id, quote: item.quote})
      }
     }
    }
   }
  }
 }
 return [...excerpts.values()]
}
export const sha=(v:unknown):v is string=>text(v)&&/^[a-f0-9]{64}$/.test(v)
const strings=(v:unknown):v is string[]=>Array.isArray(v)&&v.every(text)
export type ArticleType='research'|'brief'|'narrative_review'|'methods'
export type WritingMode='full_draft'|'rewrite_section'|'results_discussion'|'expand_restructure'|'polish'
export const writingTaskNumber=(taskId:string,index:number)=>Number(/^task-([1-4])$/.exec(taskId)?.[1]??index+1)
export type ParagraphPlan={id:string;section_id:string;source_paragraph_ids:string[]}
export type BriefLimits={max_words:number|null;max_figures:number|null}
export type LegacyPreviewInput={schema_version:2|3;base_revision:number;mode:'full_draft'|'rewrite_section';target_section:string|null;output_language:'en'|'zh-CN';instructions:string;keywords:string[];acknowledgements:string;selected_source_ids:string[];selected_evidence_ids:string[]}
export type ArticlePreviewInput={schema_version:4;base_revision:number;document_kind:'sci'|'thesis';article_type:ArticleType;mode:WritingMode;target_section:string|null;target_sections:string[];target_paragraph_ids:string[];paragraph_plan:ParagraphPlan[];brief_limits:BriefLimits|null;output_language:'en'|'zh-CN';instructions:string;keywords:string[];acknowledgements:string;selected_source_ids:string[];selected_evidence_ids:string[];validation_source_ids?:string[]}
export type PreviewInput={schema_version:2|3|4;revision_of_request_id?:string;draft_advice?:true;work_draft?:true;document_context_version?:'selected-text-v1';base_revision:number;mode:WritingMode;target_section:string|null;output_language:'en'|'zh-CN';instructions:string;keywords:string[];acknowledgements:string;selected_source_ids:string[];selected_evidence_ids:string[];document_kind?:'sci'|'thesis';article_type?:ArticleType;target_sections?:string[];target_paragraph_ids?:string[];paragraph_plan?:ParagraphPlan[];brief_limits?:BriefLimits|null;validation_source_ids?:string[]}
export type NumericContext={kind:'provided_context';location:string;origin:'user_provided'|'frozen_illustration'|'source_table';text:string;values:{fact_path:string;value:string}[]}
export type SchoolManifest={schema_version:1;chapters:Record<string,{chapter_id:string;title:string;level:number;purpose:string;output_language:'en'|'zh-CN';result_group_ids:string[];allowed_source_aliases?:string[]}>;writable_aliases:string[]}
const chapterId=(v:unknown):v is string=>text(v)&&v.length>0&&v.length<=200
export const schoolWritablePurposes=['abstract','introduction','materials_and_methods','results','discussion','conclusion'] as const
export const writableSchoolPurpose=(purpose:unknown)=>schoolWritablePurposes.includes(purpose as typeof schoolWritablePurposes[number])
export type LocalManifest={school?:SchoolManifest;thesis_work_draft?:ThesisWorkDraft;protected_identity?:{sha256:string};sources:Record<string,string>;evidence:Record<string,{evidence_id:string;binding:ResolvedBinding}>;numeric_context?:Record<string,NumericContext>}
export type Bundle={id:string;project_id:string;manuscript_id:string;base_version_id:string;request_json:PreviewInput;wire_json:string;bundle_sha256:string;wire_sha256:string;wire_bytes:number;input_token_allowance?:number;reserved_micro_usd?:number|null;gateway_digest:string;policy_version:string;policy_json:{model:string;max_output_tokens?:number;price?:{version:string;input_micro_usd_per_million:number;cached_input_micro_usd_per_million:number;output_micro_usd_per_million:number}};omitted_manifest:unknown;local_manifest:LocalManifest;school_chapter_posts?:number;school_chapter_resume?:{request_id:string;completed_steps:number;total_steps:number;prefix_sha256:string};execution_contract?:{school_draft_length?:ThesisLengthTarget;[key:string]:unknown}|null}

export function writingSkillsWorkflow(bundle: Bundle) {
  const contract = bundle.execution_contract
  const skills = object(contract) ? contract.skills_snapshot : null
  const trace = object(skills) ? skills.trace : null
  return object(trace) && typeof trace.workflow === 'string' ? trace.workflow : null
}
// provider and storage_scope come from the server's authorization manifest; when absent the page names no service.
export type WritingCapabilities={real_calls_enabled:boolean;provider?:string|null;storage_scope?:string|null;writing_call_estimate_micro_usd?:number|null}
const optionalText=(v:unknown)=>v===undefined||v===null||text(v)
export const validCapabilities=(v:unknown):v is WritingCapabilities=>object(v)&&typeof v.real_calls_enabled==='boolean'&&optionalText(v.provider)&&optionalText(v.storage_scope)&&(v.writing_call_estimate_micro_usd==null||typeof v.writing_call_estimate_micro_usd==="number"&&Number.isSafeInteger(v.writing_call_estimate_micro_usd)&&v.writing_call_estimate_micro_usd>=0)
export type Grant={logical_task_id:string;bundles:{bundle_id:string;bundle_sha256:string}[]}
export type Authorization={id:string;project_id:string;status:'active'|'closed'|'revoked';revision:number;manifest_sha256:string;manifest:{tasks:Grant[];max_posts:number;max_corrections:number;materials:unknown[]};occupied_posts:number;logical_task_usage:{logical_task_id:string;occupied_posts:number}[]}
export type LiveCall={id:string;model:string;status:'reserved'|'submitting'|'submitted'|'submission_unknown'|'completed'|'failed'|'released';provider_provenance:'synthetic_fixture'|'openai_live'|'not_submitted'|'not_recorded';bundle_id:string;authorization_id:string;logical_task_id:string;estimated_cost_micro_usd?:number|null;usage?:Record<string,number|null>|null}
export type LiveRequest={schema_version:2;id:string;project_id:string;manuscript_id:string;base_revision:number;input:PreviewInput;task:TaskView;candidate:Snapshot|null;published_revision:number|null;real_calls_enabled:boolean;model_calls:LiveCall[];execution?:ExecutionGroup}
/** The (preview, authorization, task) group a writing request was created for. */
export type ExecutionGroup={bundle_id:string;authorization_id:string;logical_task_id:string}
const validGroup=(v:unknown):v is ExecutionGroup=>object(v)&&identifier(v.bundle_id)&&identifier(v.authorization_id)&&text(v.logical_task_id)
/** A queued request can be matched by its execution group before a worker records its first call. */
export const requestUsesGroup=(item:LiveRequest,group:ExecutionGroup)=>{
 const same=(g:ExecutionGroup)=>g.bundle_id===group.bundle_id&&g.authorization_id===group.authorization_id&&g.logical_task_id===group.logical_task_id
 return (!!item.execution&&same(item.execution))||item.model_calls.some(same)
}
export function matchesWritingGrant(auth:Authorization,bundle:Bundle,tasks:Grant[]){
 if(auth.status!=='active'||auth.occupied_posts>0||canonicalJson(auth.manifest.tasks)!==canonicalJson(tasks))return false
 if(!bundle.school_chapter_posts)return true
 const material=auth.manifest.materials.find(item=>object(item)&&item.bundle_id===bundle.id)
 const granted=object(material)?material.school_chapter_resume:null
 return canonicalJson(granted??null)===canonicalJson(bundle.school_chapter_resume??null)
}
export function matchesWritingRequest(result:LiveRequest,bundle:Bundle,execution:ExecutionGroup){
 const version=result.task.input_version
 return version.kind==='manuscript_writing'&&version.base_version_id===bundle.base_version_id&&
  canonicalJson(result.input)===canonicalJson(bundle.request_json)&&requestUsesGroup(result,execution)
}
export type ScienceReview={id:string;request_id:string;candidate_sha256:string;review_sha256:string;reviewed_candidate_sha256:string;candidate:Snapshot;report:Record<string,unknown>;request:Record<string,unknown>}
export type ReviewContext={schema_version:2;request_id:string;candidate:Snapshot;candidate_sha256:string;body_sha256:string;required_paragraph_ids:string[];claim_contexts:Record<string,string>;local_manifest:LocalManifest;base_revision:number;reviews:ScienceReview[];language_status:'pending';paragraph_languages?:Record<string,'en'|'zh-CN'>;abstract_chapter_ids?:string[];latest_language_review?:{id:string;review_id:string}}
export type NumericBinding={occurrence:number;value:string;kind:'study'|'context';source_alias:string;fact_path:string}|{occurrence:number;value:string;kind:'literature';evidence_id:string}
export type ScienceParagraph={paragraph_id:string;text_sha256:string;corrected_text:string;classification:'non_claim'|'study_claim'|'context_claim'|'literature_claim'|'mixed_claim';scientific_basis:string;claim:ClaimFragment|null;numeric_bindings:NumericBinding[];source_aliases?:string[]}
export type LanguageException={start:number;end:number;kind:'proper_name'|'unit'|'reference_metadata';reason:string}
export type InventoryItem={location:string;kind:string;text:string;content_sha256:string;scope?:string;narrative_ranges?:{start:number;end:number}[];[key:string]:unknown}
export type LanguageEdit={path:string;original_sha256:string;text:string;reason:string}
export type FigureDecision={figure_id:string;version_id:string;original_sha256:string}
export type LanguagePreparation={schema_version:2|3;school?:SchoolExportOptions;review_id:string;review_sha256:string;edits:LanguageEdit[];figure_versions:FigureDecision[]}
export type LanguageContext={schema_version:2|3;review_id:string;review_sha256:string;output_language:'en'|'zh-CN';candidate:Snapshot;inventory:InventoryItem[];inventory_sha256:string;editable_fields:{path:string;text:string;original_sha256:string}[];renderer_version:string}
export type LanguageArtifact={id:string;request_id:string;review_id:string;review_sha256:string;candidate:Snapshot;candidate_sha256:string;inventory:InventoryItem[];inventory_sha256:string;artifact_sha256:string;request?:LanguagePreparation&{decisions:{location:string;content_sha256:string;decision:'target_language'|'no_text'|'provided_literal';reason:string;exceptions:LanguageException[]}[]}}
export type FigureVersion={schema_version:1;id:string;output_language:'en'|'zh-CN';mode:'local_boxplot'|'uploaded_replacement'|'no_text_confirmation';original:{kind:'figure'|'original'|'document_version';id:string;file_id:string;image_id?:string|null;sha256:string};sha256:string;snapshot_sha256:string;data_fingerprint:string|null;geometry_fingerprint:string|null;text_manifest:{location:string;text:string;sha256:string}[];title:string;caption:string;download_url:string}
const articleTypes:ArticleType[]=['research','brief','narrative_review','methods']
const articleModes:WritingMode[]=['full_draft','rewrite_section','results_discussion','expand_restructure','polish']
const validPlan=(v:unknown):v is ParagraphPlan=>object(v)&&text(v.id)&&v.id.length<=200&&text(v.section_id)&&v.section_id.length<=200&&strings(v.source_paragraph_ids)&&v.source_paragraph_ids.length<=200&&new Set(v.source_paragraph_ids).size===v.source_paragraph_ids.length
function validArticlePreviewInput(v:Record<string,unknown>):v is ArticlePreviewInput{
 const sectionTargetsRequired=v.mode==='polish'||v.mode==='expand_restructure'
 const revisionTargetsAllowed=v.mode==='full_draft'&&v.document_kind==='sci'&&identifier(v.revision_of_request_id)
 return v.schema_version===4&&integer(v.base_revision,1)&&['sci','thesis'].includes(String(v.document_kind))&&articleTypes.includes(v.article_type as ArticleType)&&articleModes.includes(v.mode as WritingMode)&&language(v.output_language)&&text(v.instructions)&&strings(v.keywords)&&strings(v.selected_source_ids)&&strings(v.selected_evidence_ids)&&typeof v.acknowledgements==='string'&&Array.isArray(v.target_sections)&&v.target_sections.length<=300&&v.target_sections.every(text)&&new Set(v.target_sections).size===v.target_sections.length&&Array.isArray(v.target_paragraph_ids)&&v.target_paragraph_ids.length<=1000&&v.target_paragraph_ids.every(text)&&new Set(v.target_paragraph_ids).size===v.target_paragraph_ids.length&&Array.isArray(v.paragraph_plan)&&v.paragraph_plan.length<=1000&&v.paragraph_plan.every(validPlan)&&new Set(v.paragraph_plan.map(p=>(p as ParagraphPlan).id)).size===v.paragraph_plan.length&&(v.brief_limits===null||object(v.brief_limits)&&('max_words'in v.brief_limits)&&('max_figures'in v.brief_limits)&&(v.brief_limits.max_words===null||integer(v.brief_limits.max_words,1))&&(v.brief_limits.max_figures===null||integer(v.brief_limits.max_figures,0)))&&(v.mode==='rewrite_section'?(text(v.target_section)&&!!v.target_section):v.target_section===null)&&(sectionTargetsRequired?v.target_sections.length>0:revisionTargetsAllowed||v.target_sections.length===0)&&(v.mode==='expand_restructure'?v.paragraph_plan.length>0:v.paragraph_plan.length===0)&&(v.mode==='full_draft'?v.target_paragraph_ids.length===0:true)&&(v.article_type==='brief'||v.brief_limits===null)&&(v.validation_source_ids===undefined||strings(v.validation_source_ids)&&new Set(v.validation_source_ids).size===v.validation_source_ids.length&&(v.article_type==='methods'||v.validation_source_ids.length===0)&&v.validation_source_ids.every(id=>(v.selected_source_ids as string[]).includes(id)))&&(v.document_kind!=='thesis'||v.article_type==='research'&&v.keywords.length===0&&v.acknowledgements===''&&v.brief_limits===null)
}
export function validPreviewInput(v:unknown):v is PreviewInput{
 if(!object(v)||!integer(v.base_revision,1))return false
 const revisionProtocol=v.schema_version===3||v.schema_version===4&&v.document_kind==='sci'
 if(v.work_draft!==undefined&&(v.work_draft!==true||v.schema_version!==3||v.mode!=='full_draft'))return false
 if(v.draft_advice!==undefined&&(v.draft_advice!==true||!revisionProtocol||
    !identifier(v.revision_of_request_id)||!Array.isArray(v.target_sections)||!v.target_sections.length))return false
 if(v.document_context_version!==undefined&&(v.schema_version===2||v.document_context_version!=='selected-text-v1'))return false
 if(v.revision_of_request_id!==undefined&&(!identifier(v.revision_of_request_id)||
    !revisionProtocol||v.mode!=='full_draft'||!text(v.instructions)||!v.instructions.trim()))return false
 if(v.schema_version===4)return validArticlePreviewInput(v)
 if(v.schema_version===3&&v.target_sections!==undefined&&(!identifier(v.revision_of_request_id)||
    !Array.isArray(v.target_sections)||!v.target_sections.length||v.target_sections.length>300||
    !v.target_sections.every(chapterId)||new Set(v.target_sections).size!==v.target_sections.length))return false
 return (v.schema_version===2||v.schema_version===3)&&['full_draft','rewrite_section'].includes(String(v.mode))&&(v.mode==='full_draft'?v.target_section===null:v.schema_version===3?chapterId(v.target_section):v.target_section!=='references'&&sectionIds.includes(v.target_section as SectionId))&&language(v.output_language)&&text(v.instructions)&&strings(v.keywords)&&text(v.acknowledgements)&&strings(v.selected_source_ids)&&strings(v.selected_evidence_ids)
}
const illustrationTableLocation=/^illustrations\[(0|[1-9]\d*)\]\.table_cells$/
const sourceTableLocation=/^(s[1-9]\d*)\.result_tables\[(0|[1-9]\d*)\]$/
const tableCellPath=/^\/(?:rows\/(?:0|[1-9]\d*)\/(?:0|[1-9]\d*)|columns\/(?:0|[1-9]\d*))$/
const rawCellPath=/^\/raw_cells\/(?:0|[1-9]\d*)\/value$/
const numberPath=/^\/numbers\/(?:0|[1-9]\d*)$/
export function sourceTablePosition(location:string){
 const match=sourceTableLocation.exec(location)
 return match ? {source:match[1],number:Number(match[2])+1} : null
}
export const isTableNumericLocation=(location:string)=>illustrationTableLocation.test(location)||sourceTableLocation.test(location)
function validNumericContext(v:unknown,sources:Record<string,unknown>):v is Record<string,NumericContext>{
 return object(v)&&Object.entries(v).every(([alias,c])=>{
  if(!/^c[1-9]\d*$/.test(alias)||!object(c)||c.kind!=='provided_context'||!text(c.location)||!c.location.trim()||!text(c.text)||!Array.isArray(c.values))return false
  const sourceTable=sourceTableLocation.exec(c.location)
  const illustration=illustrationTableLocation.test(c.location)
  if(c.origin==='source_table'){
   if(!sourceTable||!Object.hasOwn(sources,sourceTable[1])||!Array.isArray(c.source_ids)||
      c.source_ids.length!==1||c.source_ids[0]!==sources[sourceTable[1]])return false
  }else if(sourceTable||!(c.origin==='frozen_illustration'||c.origin==='user_provided'&&!illustration))return false
  const pathMatches=(path:string)=>sourceTable?tableCellPath.test(path)||rawCellPath.test(path)
   :illustration?tableCellPath.test(path):numberPath.test(path)
  return c.values.every(n=>object(n)&&text(n.fact_path)&&pathMatches(n.fact_path)&&text(n.value)&&!!n.value.trim())
   &&new Set(c.values.map(n=>(n as {fact_path:string}).fact_path)).size===c.values.length
 })
}
function validSchoolManifest(v:unknown):v is SchoolManifest{return object(v)&&v.schema_version===1&&object(v.chapters)&&Object.keys(v.chapters).length>0&&Object.entries(v.chapters).every(([alias,c])=>/^chapter[1-9][0-9]*$/.test(alias)&&object(c)&&chapterId(c.chapter_id)&&text(c.title)&&integer(c.level,1)&&text(c.purpose)&&language(c.output_language)&&strings(c.result_group_ids))&&strings(v.writable_aliases)&&new Set(v.writable_aliases).size===v.writable_aliases.length&&v.writable_aliases.every(alias=>object(v.chapters)&&(alias in v.chapters)&&writableSchoolPurpose((v.chapters[alias] as SchoolManifest['chapters'][string]).purpose))}
export function validManifest(v:unknown):v is LocalManifest{return object(v)&&object(v.sources)&&Object.values(v.sources).every(identifier)&&object(v.evidence)&&Object.values(v.evidence).every(e=>object(e)&&identifier(e.evidence_id)&&object(e.binding)&&identifier(e.binding.project_reference_id)&&identifier(e.binding.metadata_version_id)&&validMetadata(e.binding.metadata)&&Array.isArray(e.binding.evidence)&&e.binding.evidence.every(item=>object(item)&&identifier(item.claim_id)&&integer(item.claim_revision,1)&&validEvidence(item,item.claim_id,item.claim_revision))&&e.binding.evidence.some(item=>object(item)&&item.id===e.evidence_id))&&(v.numeric_context===undefined||validNumericContext(v.numeric_context,v.sources))&&(v.school===undefined||validSchoolManifest(v.school)&&object(v.protected_identity)&&sha(v.protected_identity.sha256))}
function validOptionalPrice(price: unknown){
 return price===undefined||object(price)&&text(price.version)&&['input_micro_usd_per_million','cached_input_micro_usd_per_million','output_micro_usd_per_million'].every(k=>integer(price[k]))
}
export function validBundle(v:unknown,p:string,m?:string):v is Bundle{return object(v)&&identifier(v.id)&&v.project_id===p&&identifier(v.manuscript_id)&&(!m||v.manuscript_id===m)&&identifier(v.base_version_id)&&validPreviewInput(v.request_json)&&text(v.wire_json)&&sha(v.bundle_sha256)&&sha(v.wire_sha256)&&integer(v.wire_bytes,1)&&(v.input_token_allowance===undefined||integer(v.input_token_allowance,1))&&(v.reserved_micro_usd==null||integer(v.reserved_micro_usd))&&sha(v.gateway_digest)&&text(v.policy_version)&&object(v.policy_json)&&text(v.policy_json.model)&&(v.policy_json.max_output_tokens===undefined||integer(v.policy_json.max_output_tokens,1))&&validOptionalPrice(v.policy_json.price)&&validManifest(v.local_manifest)&&(!(v.request_json.schema_version===3||v.request_json.schema_version===4&&v.request_json.document_kind==='thesis')||!!v.local_manifest.school&&!!v.local_manifest.protected_identity)}
const grant=(v:unknown):v is Grant=>object(v)&&text(v.logical_task_id)&&!!v.logical_task_id&&Array.isArray(v.bundles)&&v.bundles.length>0&&v.bundles.every(b=>object(b)&&identifier(b.bundle_id)&&sha(b.bundle_sha256))
export function validAuthorization(v:unknown,p:string):v is Authorization{return object(v)&&identifier(v.id)&&v.project_id===p&&['active','closed','revoked'].includes(String(v.status))&&integer(v.revision,1)&&sha(v.manifest_sha256)&&object(v.manifest)&&Array.isArray(v.manifest.tasks)&&v.manifest.tasks.length>=1&&v.manifest.tasks.length<=4&&v.manifest.tasks.every(grant)&&new Set(v.manifest.tasks.map(t=>t.logical_task_id)).size===v.manifest.tasks.length&&integer(v.manifest.max_posts,1)&&integer(v.manifest.max_corrections)&&Array.isArray(v.manifest.materials)&&integer(v.occupied_posts)&&Array.isArray(v.logical_task_usage)&&v.logical_task_usage.every(u=>object(u)&&text(u.logical_task_id)&&integer(u.occupied_posts))}
export function validLiveRequest(v:unknown,p:string,m:string):v is LiveRequest{return object(v)&&v.schema_version===2&&identifier(v.id)&&v.project_id===p&&v.manuscript_id===m&&integer(v.base_revision,1)&&validPreviewInput(v.input)&&v.input.base_revision===v.base_revision&&isTask(v.task,p,v.id)&&v.task.task_type==='manuscript_writing'&&v.task.input_version.kind==='manuscript_writing'&&v.task.input_version.workflow_version==='manuscript_writing_v2'&&v.task.input_version.base_revision===v.base_revision&&v.task.input_version.output_language===v.input.output_language&&typeof v.real_calls_enabled==='boolean'&&(v.published_revision===null||integer(v.published_revision,Number(v.base_revision)+1))&&(v.candidate===null||validSnapshot(v.candidate,p)&&!!v.candidate.sections&&v.candidate.output_language===v.input.output_language&&v.candidate.writing_provenance?.schema_version===2)&&Array.isArray(v.model_calls)&&v.model_calls.every(c=>object(c)&&identifier(c.id)&&text(c.model)&&['reserved','submitting','submitted','submission_unknown','completed','failed','released'].includes(String(c.status))&&(c.estimated_cost_micro_usd==null||integer(c.estimated_cost_micro_usd))&&['synthetic_fixture','openai_live','not_submitted','not_recorded'].includes(String(c.provider_provenance))&&identifier(c.bundle_id)&&identifier(c.authorization_id)&&text(c.logical_task_id))&&(v.execution===undefined||validGroup(v.execution))}
export function validScienceReview(v:unknown,p:string,r:string):v is ScienceReview{return object(v)&&identifier(v.id)&&v.request_id===r&&sha(v.candidate_sha256)&&sha(v.review_sha256)&&sha(v.reviewed_candidate_sha256)&&validSnapshot(v.candidate,p)&&object(v.report)&&object(v.request)}
export function validReviewContext(v:unknown,p:string,r:string):v is ReviewContext{return object(v)&&v.schema_version===2&&v.request_id===r&&validSnapshot(v.candidate,p)&&!!v.candidate.sections&&sha(v.candidate_sha256)&&sha(v.body_sha256)&&strings(v.required_paragraph_ids)&&new Set(v.required_paragraph_ids).size===v.required_paragraph_ids.length&&v.required_paragraph_ids.every(id=>(v.candidate as Snapshot).sections!.some(s=>((v.candidate as Snapshot).thesis_context?writableSchoolPurpose(s.purpose):s.id!=='references')&&s.paragraphs.some(p=>p.id===id)))&&object(v.claim_contexts)&&Object.values(v.claim_contexts).every(text)&&validManifest(v.local_manifest)&&integer(v.base_revision,1)&&Array.isArray(v.reviews)&&v.reviews.every(x=>validScienceReview(x,p,r))&&v.language_status==='pending'&&(!((v.candidate as Snapshot).thesis_context)||object(v.paragraph_languages)&&v.required_paragraph_ids.every(id=>object(v.paragraph_languages)&&language(v.paragraph_languages[id]))&&strings(v.abstract_chapter_ids)&&JSON.stringify(v.abstract_chapter_ids)===JSON.stringify((v.candidate as Snapshot).sections!.filter(c=>c.purpose==='abstract').map(c=>c.id)))}
const inventory=(v:unknown):v is InventoryItem[]=>Array.isArray(v)&&v.every(i=>object(i)&&text(i.location)&&text(i.kind)&&text(i.text)&&sha(i.content_sha256))
export function validLanguageContext(v:unknown,p:string,r:ScienceReview):v is LanguageContext{return object(v)&&(v.schema_version===2||v.schema_version===3)&&v.review_id===r.id&&v.review_sha256===r.review_sha256&&language(v.output_language)&&validSnapshot(v.candidate,p)&&inventory(v.inventory)&&(v.schema_version!==3||(v.candidate as Snapshot).thesis_context!==undefined&&v.inventory.every(i=>language(i.target_language)&&(i.chapter_id===null||chapterId(i.chapter_id))&&(i.protected_identity===undefined||typeof i.protected_identity==='boolean')))&&sha(v.inventory_sha256)&&Array.isArray(v.editable_fields)&&v.editable_fields.every(e=>object(e)&&text(e.path)&&text(e.text)&&sha(e.original_sha256))&&text(v.renderer_version)}
export function validLanguageArtifact(v:unknown,p:string,r:ScienceReview):v is LanguageArtifact{return object(v)&&identifier(v.id)&&v.request_id===r.request_id&&v.review_id===r.id&&v.review_sha256===r.review_sha256&&validSnapshot(v.candidate,p)&&sha(v.candidate_sha256)&&inventory(v.inventory)&&sha(v.inventory_sha256)&&sha(v.artifact_sha256)}
export function validFigureVersion(v:unknown,p:string):v is FigureVersion{return object(v)&&v.schema_version===1&&identifier(v.id)&&language(v.output_language)&&['local_boxplot','uploaded_replacement','no_text_confirmation'].includes(String(v.mode))&&object(v.original)&&['figure','original','document_version'].includes(String(v.original.kind))&&identifier(v.original.id)&&identifier(v.original.file_id)&&sha(v.original.sha256)&&sha(v.sha256)&&sha(v.snapshot_sha256)&&(v.data_fingerprint===null||sha(v.data_fingerprint))&&(v.geometry_fingerprint===null||sha(v.geometry_fingerprint))&&Array.isArray(v.text_manifest)&&v.text_manifest.every(t=>object(t)&&text(t.location)&&text(t.text)&&sha(t.sha256))&&text(v.title)&&text(v.caption)&&v.download_url===`/api/v1/projects/${encodeURIComponent(p)}/manuscript-figure-language-versions/${encodeURIComponent(v.id)}/download`}
export const listOf=<T,>(guard:(v:unknown)=>v is T)=>(v:unknown):v is {items:T[]}=>object(v)&&Array.isArray(v.items)&&v.items.every(guard)
// Match the server's Unicode codepoint ordering and JSON UTF-8 digest, including quotes for strings.
export function canonicalJson(value:unknown):string{if(Array.isArray(value))return `[${value.map(canonicalJson).join(',')}]`;if(object(value))return `{${Object.keys(value).sort((a,b)=>{const x=Array.from(a),y=Array.from(b);for(let i=0;i<Math.min(x.length,y.length);i++){const d=x[i].codePointAt(0)!-y[i].codePointAt(0)!;if(d)return d}return x.length-y.length}).map(k=>`${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;return JSON.stringify(value)}
export async function wireDigest(value:string){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),b=>b.toString(16).padStart(2,'0')).join('')}
export const jsonDigest=(value:unknown)=>wireDigest(canonicalJson(value))
export function bodyProjection(candidate:Snapshot,edits:Record<string,string>){return candidate.sections?.filter(s=>candidate.thesis_context?writableSchoolPurpose(s.purpose):s.id!=='references').map(s=>({id:s.id,paragraphs:s.paragraphs.map(p=>({id:p.id,text:edits[p.id]??p.text}))}))??[]}
export const codepointRange=(textValue:string,start:number,end:number)=>({start:Array.from(textValue.slice(0,start)).length,end:Array.from(textValue.slice(0,end)).length})
export const dollars=(micro:number)=>`US$${(micro/1000000).toFixed(6)}`
// Round the customer-facing estimate up to the cent, including for a resumed draft.
export const estimatedWritingCost = (micro: number) => `US$${(Math.ceil(micro / 10000) / 100).toFixed(2)}`
