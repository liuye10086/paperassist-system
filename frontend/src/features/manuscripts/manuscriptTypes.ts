import {validPresentationExport,type PresentationExport} from './presentationTypes'
import {articleHeading,articleStructures,narrativeSectionOrder,templateSectionHeading,validSciTemplate,type ArticleType,type SciTemplate} from './articleStructure'
import {validSchoolExportResult,type SchoolExportOptions,type SchoolExportResult} from './schoolExportTypes'
import {isSchoolWritingPurpose,validThesisInput,validReadiness,validSchoolContext,validSchoolReport,type ThesisInput,type ThesisReadiness,type ThesisContext,type SchoolReport,type SchoolChapter,type SchoolWritingPurpose} from './thesisTypes'
import {validFrozenReview,type FrozenReview} from './reviewTypes'
import type { Locale } from '../../shared/i18n'
export const methodFields = ['research_question','purpose','hypothesis','study_design','population','samples','groups','materials','procedures','conditions','statistical_methods','ethics'] as const
export type MethodField = typeof methodFields[number]
export const methodLabels: Record<MethodField,string>={research_question:'研究问题',purpose:'研究目的',hypothesis:'研究假设',study_design:'研究设计',population:'研究对象',samples:'样本与纳入排除',groups:'实验分组',materials:'材料与仪器',procedures:'实验步骤',conditions:'实验条件',statistical_methods:'统计方法',ethics:'伦理信息'}
export const roleLabels={methods:'方法资料',user_results:'用户提供的结果',literature:'外部文献',image_observation:'图像观察',computed_results:'固定统计结果'}
export type SourceRole = keyof typeof roleLabels
export type SourceKind = 'original'|'document_version'|'ocr_review_version'|'external_evidence_version'|'analysis_run'|'figure'|'figure_language_version'|'analysis_report'|'collection_report'
export type SourceSelection={kind:SourceKind;id:string;file_id:string;role:SourceRole}
export type SourceCandidate=Omit<SourceSelection,'role'>&{label:string;version:number|null;allowed_roles:SourceRole[];download_url:string|null}
export type PaperPlanSection={id:string;label:string;text:string;group_title?:string;chapter_id?:string;purpose?:SchoolWritingPurpose}
export type PaperPlanMaterial={section_id:string;chapter_id?:string;filename:string;kind:'figure'|'table';result:string;selection:SourceSelection;worksheet_names?:string[]}
export type SciPlanFigure={figure_id:string;chapter_id:string;chapter_label:string;title:string;caption:string}
type ThesisPlanFigure=SciPlanFigure&{panel_file_ids?:string[]}
export type PaperPlan={kind:'research'|'narrative_review'|'thesis';title:string;keywords:string[];sections:PaperPlanSection[];materials:PaperPlanMaterial[];
 length_requirement?:import('../customer/sciProjectSettings').LengthRequirement;
 sci_template?:SciTemplate;combine_review_topics?:true;sci_figures?:SciPlanFigure[];sci_figures_need_configuration?:boolean;sci_figure_title_version?:1;
 thesis_figures?:ThesisPlanFigure[];thesis_figures_need_configuration?:boolean}
export type PaperPlanCandidate=PaperPlan&{token:string;omitted_count:number}
export type Candidates={writing_call_estimate_micro_usd?:number;project_type?:'sci'|'thesis';thesis?:ThesisReadiness|null;paper_plan?:PaperPlanCandidate;items:SourceCandidate[];citation_drafts:{id:string;revision:number;title:string;usable:boolean}[];methods_fields:MethodField[]}
export type ResultsGroup={id:string;title:string;analysis_run_ids:string[];figure_ids:string[]}
export type FigureNote={figure_id:string;caption:string;panels:{label:string;description:string}[]}
export type ManuscriptInput={paper_plan_token?:string;analysis_handoff_run_ids?:string[];thesis?:ThesisInput;title:string;output_language:Locale;expected_revision:number;sources:SourceSelection[];methods:Record<MethodField,string>;method_source_ids:Partial<Record<MethodField,string[]>>;method_conflicts:{field:MethodField;values:string[];note:string}[];results_groups:ResultsGroup[];figure_notes:FigureNote[];citation_draft:{id:string;revision:number}|null;reported_result?:{text:string;source_ids:string[]}|null}
export type CrossReference={kind:'figure'|'table';target_id:string;number:number;panel_label:null|string}
export type FrozenCitation={project_reference_id:string;reference_id:string;review_id:string;metadata_version_id:string}
export type Paragraph={verification_status?:'pending'|'scientific_reviewed';id:string;text:string;origin:'user_provided'|'computed_result'|'literature'|'image_observation'|'model_generated';numeric_bindings?:({value:string;source_id:string}|{value:string;fact_id:string}|{occurrence:number;value:string;kind:'study'|'context'|'literature';source_alias?:string|null;fact_path?:string|null;evidence_id?:string|null})[];cross_references?:CrossReference[];source_ids:string[];suggested_source_aliases?:string[];suggested_evidence_aliases?:string[];citations:(number|FrozenCitation)[]}
export type FrozenSource=SourceSelection&{label:string;sha256:string;download_url:string|null;content:Record<string,unknown>}
export const sectionIds = ['title','abstract','introduction','results','discussion','materials_and_methods','references'] as const
export type SectionId=typeof sectionIds[number]
export const sectionLabels:Record<SectionId,string>={title:'标题',abstract:'摘要',introduction:'引言',results:'结果',discussion:'讨论',materials_and_methods:'材料与方法',references:'参考文献'}
export type JournalDisplayContext={version:'journal_display_v1';names:Record<string,string>;order:string[];styles:Partial<Record<'heading_font_size_pt'|'body_font_size_pt'|'heading_line_spacing'|'body_line_spacing'|'heading_space_before_pt'|'heading_space_after_pt'|'body_space_before_pt'|'body_space_after_pt',number>>;frontiers_review?:{headings?:true;single_spacing?:true;page_line_numbers?:true;reference_texts?:string[];submission_layout?:true}}
export type UserReturnProvenance={schema_version:1;return_id:string;previous_round_id:string;revision_id:string|null;base_version_id:string;input_sha256:string;source:Record<string,unknown>;mappings:{input_section_id:string;chapter_id:string}[];preview_sha256:string}
export type ReviewRevisionProvenance={revision_id:string;round_id:string;base_version_id:string;input_sha256:string;synthetic:boolean}
export type ManuscriptSection={id:string;paragraphs:Paragraph[];parent_id?:string}&Partial<Omit<SchoolChapter,'id'>>
export type Snapshot={paper_plan?:PaperPlan;article_type?:ArticleType;article_structure_version?:'article-scope-v1';user_return_provenance?:UserReturnProvenance;review_revision_provenance?:ReviewRevisionProvenance;review_school_layout?:{options?:SchoolExportOptions;language_mapping_version?:1;pagination_version?:2};journal_display_context?:JournalDisplayContext;journal_adaptation_provenance?:{adaptation_id:string;base_version_id:string;input_sha256:string;display_version:string;synthetic?:boolean};school_change_provenance?:Record<string,unknown>;thesis_context?:ThesisContext;school_content_report?:SchoolReport;review?:FrozenReview;review_provenance?:Record<string,unknown>;review_history?:{provenance:Record<string,unknown>;review:FrozenReview;applies_to_current_text:false;status:'historical_requires_recheck'}[];sections?:ManuscriptSection[];keywords?:string[];acknowledgements?:string;writing_provenance?:{schema_version?:1|2;composition_version?:2;provider_provenance:string;verification_status:string;[key:string]:unknown};schema_version:1;illustration_check_version?:1;workflow_version:'manuscript_fact_draft_v1';project_id:string;title:string;output_language:Locale;notice:string;methods:Paragraph[];results_groups:{id:string;title:string;illustration_chapter_id?:string;paragraphs:Paragraph[];tables:{id:string;number?:number;title:string;columns:string[];rows:string[][];source_ids:string[]}[];figures:{id:string;number:number;title:string;caption:string;sha256:string;source_ids:string[];panels?:{label:string;description:string}[];caption_origin?:'user_provided'|'source';caption_status?:'supplied'|'source'|'candidate'|'missing';preview_url?:string|null;download_url?:string|null;image_id?:string}[]}[];references:{number:number;text:string;project_reference_id:string}[];issues:{id:string;kind:'missing'|'conflict'|'limitation';field:string;message:string;values:string[]}[];sources:FrozenSource[];citation_snapshot:Record<string,unknown>|null}
export type ManuscriptExport={presentation?:PresentationExport;school?:SchoolExportResult;id:string;version_id:string;task_id:string;status:'queued'|'running'|'succeeded'|'failed';error_code:string|null;filename:string|null;download_url:string|null;sha256:string|null;size_bytes:number|null;created_at:string}
// A pending or failed Word export has no filename until the renderer produces the file.
export function reviewedWordDigest(version: ManuscriptVersion) {
  const proof = version.snapshot.writing_provenance
  return proof?.language_review_id && proof.school_final_render && typeof proof.school_docx_sha256 === 'string'
    ? proof.school_docx_sha256 : undefined
}
export const isWordExport = (file: ManuscriptExport) => file.filename == null || /\.docx$/i.test(file.filename)
export function isDownloadableWord(file: ManuscriptExport): file is ManuscriptExport & {filename:string; download_url:string} {
 return file.status === 'succeeded' && !!file.filename && !!file.download_url && isWordExport(file)
}
export type ManuscriptVersion={id:string;revision:number;parent_version_id:string|null;task_id:string;status:'pending'|'published'|'failed';created_at:string;input:ManuscriptInput;snapshot:Snapshot;current_changes:{kind:string;id:string;reasons:string[]}[];exports:ManuscriptExport[]}
export type Manuscript={id:string;project_id:string;title:string;current_revision:number;created_at:string;updated_at:string;versions:ManuscriptVersion[]}
export const manuscriptBase=(projectId:string)=>`/api/v1/projects/${encodeURIComponent(projectId)}/manuscripts`
export const manuscriptVersionPath=(projectId:string,manuscriptId:string,revision:number)=>`${manuscriptBase(projectId)}/${encodeURIComponent(manuscriptId)}/versions/${revision}`
export const sourceKey=(source:{kind:string;id:string})=>`${source.kind}:${source.id}`
// A version carries an adopted body when the backend's `is_written_version` holds (its writing provenance points at
// its parent) or it was derived from an adopted body (review, revision, user return, journal or school provenance).
const adoptedProvenance=['review_provenance','review_revision_provenance','user_return_provenance','journal_adaptation_provenance','school_change_provenance'] as const
export function isAdoptedSnapshot(snapshot:Snapshot,parentVersionId:string|null):boolean{
 const writing=snapshot.writing_provenance
 if(writing&&parentVersionId&&writing.base_version_id===parentVersionId)return true
 return adoptedProvenance.some(key=>snapshot[key]!==undefined&&snapshot[key]!==null)
}
export function emptyInput(title:string,language:Locale):ManuscriptInput{return{title,output_language:language,expected_revision:0,sources:[],methods:Object.fromEntries(methodFields.map(k=>[k,''])) as Record<MethodField,string>,method_source_ids:{},method_conflicts:[],results_groups:[],figure_notes:[],citation_draft:null}}
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)
const text=(v:unknown):v is string=>typeof v==='string'
const id=(v:unknown):v is string=>text(v)&&/^[A-Za-z0-9_-]{1,64}$/.test(v)
const integer=(v:unknown,min=0):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min
const strings=(v:unknown):v is string[]=>Array.isArray(v)&&v.every(text)
const date=(v:unknown)=>text(v)&&Number.isFinite(Date.parse(v))
const language=(v:unknown)=>v==='zh-CN'||v==='en'
const sourceKinds=['original','document_version','ocr_review_version','external_evidence_version','analysis_run','figure','figure_language_version','analysis_report','collection_report']
function selection(v:unknown):v is SourceSelection & Record<string,unknown>{return record(v)&&sourceKinds.includes(String(v.kind))&&id(v.id)&&id(v.file_id)&&text(v.role)&&Object.hasOwn(roleLabels,v.role)}
const planToken=(v:unknown):v is string=>text(v)&&/^[a-f0-9]{64}$/.test(v)
export function isNativeReviewFigure(section:unknown, kind:unknown, source:SourceSelection){
 return kind==='figure'&&source.kind==='original'&&source.role==='image_observation'&&
   (section==='introduction'||section==='discussion'||section==='conclusion')
}
function validPlanFigures(value:unknown, thesis:boolean, allowUntitled=false){
 return Array.isArray(value)&&value.every(figure=>record(figure)&&id(figure.figure_id)&&
   (thesis?text(figure.chapter_id)&&!!figure.chapter_id.trim():id(figure.chapter_id))&&
   text(figure.chapter_label)&&!!figure.chapter_label.trim()&&text(figure.title)&&(allowUntitled||!!figure.title.trim())&&text(figure.caption)&&
   (!thesis||figure.panel_file_ids===undefined||Array.isArray(figure.panel_file_ids)&&figure.panel_file_ids.every(id)))&&
   new Set(value.map(figure=>figure.figure_id)).size===value.length
}
function validPaperPlan(v:unknown):v is PaperPlan {
 if(!record(v)||!['research','narrative_review','thesis'].includes(String(v.kind))||!text(v.title)||!v.title.trim()||!strings(v.keywords)||!Array.isArray(v.sections)||!v.sections.every(s=>record(s)&&id(s.id)&&text(s.label)&&!!s.label.trim()&&text(s.text)&&(s.group_title===undefined||text(s.group_title))&&(v.kind==='thesis'?text(s.chapter_id)&&s.chapter_id.length>0&&isSchoolWritingPurpose(s.purpose):s.chapter_id===undefined&&s.purpose===undefined)))return false
 if(v.sci_template!==undefined&&(!validSciTemplate(v.sci_template)||v.sci_template.article_type!==v.kind))return false
 if(v.combine_review_topics!==undefined&&(v.combine_review_topics!==true||v.kind!=='narrative_review'||!v.sci_template))return false
 if(v.sci_figures_need_configuration!==undefined&&(v.kind==='thesis'||typeof v.sci_figures_need_configuration!=='boolean'))return false
 if(v.sci_figure_title_version!==undefined&&(v.kind==='thesis'||v.sci_figure_title_version!==1))return false
 if(v.sci_figures!==undefined&&(v.kind==='thesis'||!validPlanFigures(v.sci_figures,false,v.sci_figure_title_version===1)))return false
 if(v.thesis_figures_need_configuration!==undefined&&(v.kind!=='thesis'||typeof v.thesis_figures_need_configuration!=='boolean'))return false
 if(v.thesis_figures!==undefined&&(v.kind!=='thesis'||!validPlanFigures(v.thesis_figures,true)))return false
 const sectionIds=new Set(v.sections.map(s=>s.id))
 const figureChapters=new Map<string,string>()
 if(v.figure_chapters!==undefined){
   if(v.kind!=='thesis'||!Array.isArray(v.figure_chapters))return false
   for(const chapter of v.figure_chapters){
     if(!record(chapter)||!id(chapter.id)||!text(chapter.chapter_id)||!chapter.chapter_id||!text(chapter.label)||
        !chapter.label.trim()||sectionIds.has(chapter.id)||figureChapters.has(chapter.id))return false
     figureChapters.set(chapter.id,chapter.chapter_id)
   }
 }
 return sectionIds.size===v.sections.length&&Array.isArray(v.materials)&&v.materials.every(m=>record(m)&&selection(m.selection)&&
   (sectionIds.has(m.section_id)||v.kind==='narrative_review'&&isNativeReviewFigure(m.section_id,m.kind,m.selection)||
      m.kind==='figure'&&m.selection.kind==='original'&&m.selection.role==='image_observation'&&
      text(m.section_id)&&text(m.chapter_id)&&figureChapters.get(m.section_id)===m.chapter_id)&&
   text(m.filename)&&!!m.filename.trim()&&(m.kind==='figure'||m.kind==='table')&&text(m.result)&&(m.worksheet_names===undefined||strings(m.worksheet_names)))
}
function validPlanCandidate(v:unknown):v is PaperPlanCandidate{return record(v)&&planToken(v.token)&&integer(v.omitted_count)&&validPaperPlan(v)}
function researchSource(v:unknown){return record(v)&&['research_finding_version','research_figure_version','research_report_version'].includes(String(v.kind))&&id(v.id)&&['user_results','image_observation'].includes(String(v.role))&&text(v.label)&&text(v.sha256)&&/^[a-f0-9]{64}$/.test(v.sha256)&&record(v.locator)&&strings(v.source_file_ids)&&v.source_file_ids.every(id)&&record(v.content)}
function researchInput(v:unknown){return record(v)&&v.schema_version===2&&v.kind==='research_results_methods'&&id(v.candidate_id)&&id(v.delivery_id)&&integer(v.expected_revision)&&text(v.title)&&!!v.title.trim()&&language(v.output_language)&&(v.thesis===null||validThesisInput(v.thesis))}
function projectUrl(v:unknown,projectId:string){return v===null||text(v)&&v.startsWith(`/api/v1/projects/${encodeURIComponent(projectId)}/`)&&!/[?#\\]|(?:^|\/)\.\.(?:\/|$)|%2e|%2f/i.test(v)}
export function validCandidates(v:unknown,projectId:string):v is Candidates{return record(v)&&(v.writing_call_estimate_micro_usd===undefined||integer(v.writing_call_estimate_micro_usd))&&(v.project_type===undefined||v.project_type==='sci'||v.project_type==='thesis')&&(v.thesis===undefined||v.thesis===null||validReadiness(v.thesis))&&(v.project_type!=='thesis'||validReadiness(v.thesis))&&(v.paper_plan===undefined||validPlanCandidate(v.paper_plan)&&(v.project_type===undefined||(v.project_type==='thesis')===(v.paper_plan.kind==='thesis')))&&Array.isArray(v.items)&&v.items.every(s=>record(s)&&sourceKinds.includes(String(s.kind))&&id(s.id)&&id(s.file_id)&&text(s.label)&&(s.version===null||integer(s.version,1))&&Array.isArray(s.allowed_roles)&&s.allowed_roles.length>0&&s.allowed_roles.every(r=>text(r)&&Object.hasOwn(roleLabels,r))&&projectUrl(s.download_url,projectId))&&new Set(v.items.map(s=>sourceKey(s as SourceCandidate))).size===v.items.length&&Array.isArray(v.citation_drafts)&&v.citation_drafts.every(d=>record(d)&&id(d.id)&&integer(d.revision,1)&&text(d.title)&&typeof d.usable==='boolean')&&Array.isArray(v.methods_fields)&&v.methods_fields.every(k=>methodFields.includes(k as MethodField))}
export function validInput(v:unknown):v is ManuscriptInput{return record(v)&&(v.paper_plan_token===undefined||planToken(v.paper_plan_token))&&(v.analysis_handoff_run_ids===undefined||strings(v.analysis_handoff_run_ids)&&v.analysis_handoff_run_ids.every(id=>Array.isArray(v.sources)&&v.sources.some(s=>record(s)&&s.kind==='analysis_run'&&s.id===id)))&&(v.thesis===undefined||validThesisInput(v.thesis))&&text(v.title)&&v.title.trim().length>0&&v.title.length<=200&&language(v.output_language)&&integer(v.expected_revision)&&Array.isArray(v.sources)&&v.sources.length<=50&&v.sources.every(selection)&&record(v.methods)&&methodFields.every(k=>text((v.methods as Record<string,unknown>)[k]))&&record(v.method_source_ids)&&Object.entries(v.method_source_ids).every(([k,ids])=>methodFields.includes(k as MethodField)&&strings(ids))&&Array.isArray(v.method_conflicts)&&v.method_conflicts.every(c=>record(c)&&methodFields.includes(c.field as MethodField)&&strings(c.values)&&c.values.length>=2&&text(c.note))&&Array.isArray(v.results_groups)&&v.results_groups.length<=20&&v.results_groups.every(g=>record(g)&&id(g.id)&&text(g.title)&&strings(g.analysis_run_ids)&&strings(g.figure_ids))&&new Set(v.results_groups.map(g=>(g as ResultsGroup).id)).size===v.results_groups.length&&Array.isArray(v.figure_notes)&&v.figure_notes.every(n=>record(n)&&text(n.figure_id)&&n.figure_id.length>0&&text(n.caption)&&Array.isArray(n.panels)&&n.panels.every(p=>record(p)&&text(p.label)&&text(p.description)))&&(v.citation_draft===null||record(v.citation_draft)&&id(v.citation_draft.id)&&integer(v.citation_draft.revision,1))}
function liveNumber(v:unknown){return record(v)&&integer(v.occurrence)&&text(v.value)&&!!v.value&&(v.kind==='study'||v.kind==='context'?text(v.source_alias)&&!!v.source_alias&&text(v.fact_path)&&!!v.fact_path&&(v.evidence_id===null||v.evidence_id===undefined):v.kind==='literature'&&id(v.evidence_id)&&(v.source_alias===null||v.source_alias===undefined)&&(v.fact_path===null||v.fact_path===undefined))}
function paragraph(v:unknown,live=false):v is Paragraph{return record(v)&&(v.numeric_bindings===undefined||Array.isArray(v.numeric_bindings)&&v.numeric_bindings.every(b=>live&&liveNumber(b)||record(b)&&Object.keys(b).length===2&&text(b.value)&&b.value.length>0&&(text(b.source_id)&&b.source_id.length>0&&!('fact_id'in b)||text(b.fact_id)&&b.fact_id.length>0&&!('source_id'in b))))&&(v.suggested_evidence_aliases===undefined||strings(v.suggested_evidence_aliases))&&text(v.id)&&v.id.length>0&&text(v.text)&&['user_provided','computed_result','literature','image_observation','model_generated'].includes(String(v.origin))&&strings(v.source_ids)&&Array.isArray(v.citations)&&v.citations.every(n=>integer(n,1)||record(n)&&id(n.project_reference_id)&&id(n.reference_id)&&id(n.review_id)&&id(n.metadata_version_id))&&(v.cross_references===undefined||Array.isArray(v.cross_references)&&v.cross_references.every(r=>record(r)&&['figure','table'].includes(String(r.kind))&&text(r.target_id)&&r.target_id.length>0&&integer(r.number,1)&&(r.panel_label===null||r.kind==='figure'&&text(r.panel_label)&&/^[A-Z]$/.test(r.panel_label))))}
export function validJournalDisplayContext(v:unknown,narrativeLanguage?:Locale,themes:readonly PaperPlanSection[]=[],template?:SciTemplate):v is JournalDisplayContext{
 if(!record(v)||v.version!=='journal_display_v1'||!record(v.names)||!Array.isArray(v.order)||v.order[0]!=='title'||!record(v.styles))return false
 const {names,order}=v
 const templateOrder=template?.sections.map(section=>section.id)
 const ids=narrativeLanguage?narrativeSectionOrder(themes.map(section=>section.id),templateOrder):templateOrder??sectionIds
 if(Object.keys(names).length!==ids.length||(!themes.length&&new Set(Object.values(names)).size!==ids.length)||order.length!==ids.length)return false
 if(!ids.every(id=>text(names[id])&&String(names[id]).trim()&&order.filter(value=>value===id).length===1))return false
 const frontiers=v.frontiers_review
 if(frontiers!==undefined&&(!record(frontiers)||narrativeLanguage!=='en'||Object.keys(frontiers).length===0||!Object.entries(frontiers).every(([key,value])=>key==='reference_texts'?strings(value)&&value.length>0:['headings','single_spacing','page_line_numbers','submission_layout'].includes(key)&&value===true)))return false
 const renamed:Record<string,string>=record(frontiers)&&frontiers.headings===true?{introduction:'Introduction',discussion:'Discussion'}:{}
 if(narrativeLanguage&&!ids.every((id,index)=>order[index]===id&&names[id]===(themes.find(section=>section.id===id)?.label??renamed[id]??
  templateSectionHeading(template,id,narrativeLanguage)??articleHeading('narrative_review',id,narrativeLanguage))))return false
 return Object.entries(v.styles).every(([k,n])=>/^(heading|body)_(font_size_pt|line_spacing|space_before_pt|space_after_pt)$/.test(k)&&typeof n==='number'&&Number.isFinite(n)&&n>=(k.endsWith('font_size_pt')?8:k.endsWith('line_spacing')?1:0)&&n<=(k.endsWith('font_size_pt')?36:k.endsWith('line_spacing')?3:72))
}
function userReturnProvenance(v:unknown):v is UserReturnProvenance{return record(v)&&v.schema_version===1&&['return_id','previous_round_id','base_version_id'].every(k=>id(v[k]))&&(v.revision_id===null||id(v.revision_id))&&['input_sha256','preview_sha256'].every(k=>text(v[k])&&/^[a-f0-9]{64}$/.test(v[k] as string))&&record(v.source)&&Array.isArray(v.mappings)&&v.mappings.every(m=>record(m)&&id(m.input_section_id)&&id(m.chapter_id))}
function reviewRevisionProvenance(v:unknown):v is ReviewRevisionProvenance{return record(v)&&['revision_id','round_id','base_version_id'].every(k=>id(v[k]))&&text(v.input_sha256)&&/^[a-f0-9]{64}$/.test(v.input_sha256)&&typeof v.synthetic==='boolean'}
function validArticleSections(v:Record<string,unknown>){
 const kind=v.article_type
 if(kind!==undefined&&(typeof kind!=='string'||!Object.hasOwn(articleStructures,kind)||v.article_structure_version!=='article-scope-v1'))return false
 if(kind===undefined&&v.article_structure_version!==undefined)return false
 const plan=validPaperPlan(v.paper_plan)?v.paper_plan:undefined
 const themes=kind==='narrative_review'&&plan?.kind==='narrative_review'&&!plan.combine_review_topics?plan.sections:[]
 const template=plan?.sci_template?.article_type===kind?plan?.sci_template:undefined
 const order=template?.sections.map(section=>section.id)
 const ids=kind==='narrative_review'?narrativeSectionOrder(themes.map(section=>section.id),order):kind===undefined?sectionIds:order??articleStructures[kind as ArticleType]
 return Array.isArray(v.sections)&&v.sections.length===ids.length&&v.sections.every((s,i)=>{
  if(!record(s)||s.id!==ids[i])return false
  const theme=themes.find(section=>section.id===s.id)
  const expectedLevel=theme?2:template?.sections.find(section=>section.id===s.id)?.level
  if(expectedLevel!==undefined&&s.level!==expectedLevel)return false
  return !theme||s.title===theme.label&&s.parent_id==='themes'&&Array.isArray(s.result_group_ids)&&s.result_group_ids.length===1&&s.result_group_ids[0]===theme.id
 })
}
function validSnapshotDisplay(snapshot:Record<string,unknown>) {
 const display=snapshot.journal_display_context
 if(display===undefined)return true
 if(snapshot.thesis_context!==undefined||!Array.isArray(snapshot.sections))return false
 if(snapshot.article_type==='narrative_review'){
  const review=snapshot.writing_provenance
  const plan=validPaperPlan(snapshot.paper_plan)&&snapshot.paper_plan.kind==='narrative_review'?snapshot.paper_plan:undefined
  const themes=plan?.combine_review_topics?[]:plan?.sections
  return record(review)&&review.schema_version===2&&review.verification_status==='scientific_and_language_reviewed'&&
    language(snapshot.output_language)&&validJournalDisplayContext(display,snapshot.output_language,themes,plan?.sci_template)&&
    (!display.frontiers_review?.reference_texts||Array.isArray(snapshot.references)&&display.frontiers_review.reference_texts.length===snapshot.references.length)
 }
 const plan=validPaperPlan(snapshot.paper_plan)?snapshot.paper_plan:undefined
 const template=snapshot.article_type==='research'?plan?.sci_template:undefined
 return (snapshot.article_type===undefined||snapshot.article_type==='research')&&
   snapshot.sections.length===(template?.sections.length??sectionIds.length)&&
   validJournalDisplayContext(display,undefined,[],template)
}
function retainsSchoolWritingContext(snapshot:Record<string,unknown>){
 const change=snapshot.school_change_provenance,context=snapshot.thesis_context
 return record(change)&&record(context)&&change.schema_version===1&&change.kind==='template_migration'&&
  change.retained_writing_context===1&&id(change.change_id)&&id(change.base_version_id)&&integer(change.base_revision,1)&&
  [change.input_sha256,change.preview_sha256].every(hash=>text(hash)&&/^[a-f0-9]{64}$/.test(hash))&&
  record(change.source)&&id(change.source.target_confirmation_id)&&change.source.target_confirmation_id===context.confirmation_id&&
  Array.isArray(change.mappings)&&change.mappings.every(mapping=>record(mapping)&&
   [mapping.input_section_id,mapping.chapter_id].every(chapter=>text(chapter)&&chapter.length>0&&chapter.length<=300))
}
export function validSnapshot(v:unknown,projectId:string):v is Snapshot{const live=record(v)&&(record(v.writing_provenance)&&v.writing_provenance.schema_version===2||userReturnProvenance(v.user_return_provenance)||reviewRevisionProvenance(v.review_revision_provenance)||retainsSchoolWritingContext(v));return record(v)&&(v.paper_plan===undefined||validPaperPlan(v.paper_plan)&&(v.paper_plan.kind==='thesis')===(v.thesis_context!==undefined)&&(v.article_type===undefined||v.article_type===v.paper_plan.kind))&&(v.article_type===undefined||Array.isArray(v.sections)&&validArticleSections(v))&&(v.article_structure_version===undefined||v.article_type!==undefined)&&(v.user_return_provenance===undefined||userReturnProvenance(v.user_return_provenance))&&(v.review_revision_provenance===undefined||reviewRevisionProvenance(v.review_revision_provenance))&&validSnapshotDisplay(v)&&(v.journal_adaptation_provenance===undefined||record(v.journal_adaptation_provenance)&&id(v.journal_adaptation_provenance.adaptation_id)&&id(v.journal_adaptation_provenance.base_version_id)&&text(v.journal_adaptation_provenance.input_sha256)&&/^[a-f0-9]{64}$/.test(v.journal_adaptation_provenance.input_sha256)&&v.journal_adaptation_provenance.display_version==='journal_display_v1'&&(v.journal_adaptation_provenance.synthetic===undefined||typeof v.journal_adaptation_provenance.synthetic==='boolean'))&&(v.review===undefined||validFrozenReview(v.review,projectId))&&(v.review_provenance===undefined||record(v.review_provenance)&&v.review_provenance.verification_status==='not_verified')&&(v.review_history===undefined||Array.isArray(v.review_history)&&v.review_history.every(h=>record(h)&&record(h.provenance)&&h.applies_to_current_text===false&&h.status==='historical_requires_recheck'&&validFrozenReview(h.review,projectId)))&&(v.thesis_context===undefined||validSchoolContext(v.thesis_context)&&validSchoolReport(v.school_content_report))&&(v.school_content_report===undefined||validSchoolReport(v.school_content_report))&&(v.thesis_context===undefined?(v.sections===undefined||Array.isArray(v.sections)&&validArticleSections(v)&&v.sections.every((s)=>record(s)&&Array.isArray(s.paragraphs)&&s.paragraphs.every(p=>paragraph(p,live)))):(validSchoolContext(v.thesis_context)&&Array.isArray(v.sections)&&v.sections.length===v.thesis_context.chapters.length&&v.sections.every((s,i)=>{const c=(v.thesis_context as ThesisContext).chapters[i];return record(s)&&['id','title','level','purpose','output_language'].every(k=>s[k]===c[k as keyof SchoolChapter])&&JSON.stringify(s.result_group_ids)===JSON.stringify(c.result_group_ids)&&Array.isArray(s.paragraphs)&&s.paragraphs.every(p=>paragraph(p,live))})))&&(v.keywords===undefined||strings(v.keywords))&&(v.acknowledgements===undefined||text(v.acknowledgements))&&(v.writing_provenance===undefined||record(v.writing_provenance)&&text(v.writing_provenance.provider_provenance)&&text(v.writing_provenance.verification_status)&&(v.writing_provenance.schema_version===undefined||v.writing_provenance.schema_version===1||v.writing_provenance.schema_version===2&&['synthetic_fixture','openai_live'].includes(String(v.writing_provenance.provider_provenance)))&&(v.writing_provenance.composition_version===undefined||v.writing_provenance.schema_version===2&&v.writing_provenance.composition_version===2))&&v.schema_version===1&&(v.illustration_check_version===undefined||v.illustration_check_version===1)&&v.workflow_version==='manuscript_fact_draft_v1'&&v.project_id===projectId&&text(v.title)&&language(v.output_language)&&text(v.notice)&&Array.isArray(v.methods)&&v.methods.every(p=>paragraph(p,live))&&Array.isArray(v.results_groups)&&v.results_groups.every(g=>record(g)&&id(g.id)&&text(g.title)&&Array.isArray(g.paragraphs)&&g.paragraphs.every(p=>paragraph(p,live))&&Array.isArray(g.tables)&&g.tables.every(t=>record(t)&&text(t.id)&&t.id.length>0&&(t.number===undefined||integer(t.number,1))&&text(t.title)&&strings(t.columns)&&Array.isArray(t.rows)&&t.rows.every(strings)&&strings(t.source_ids))&&Array.isArray(g.figures)&&g.figures.every(f=>record(f)&&text(f.id)&&f.id.length>0&&integer(f.number,1)&&text(f.title)&&text(f.caption)&&(f.caption_status===undefined||['supplied','source','candidate','missing'].includes(String(f.caption_status)))&&text(f.sha256)&&strings(f.source_ids)&&(f.preview_url===undefined||projectUrl(f.preview_url,projectId))&&(f.download_url===undefined||projectUrl(f.download_url,projectId))&&(f.panels===undefined||Array.isArray(f.panels)&&f.panels.every(p=>record(p)&&text(p.label)&&text(p.description)))))&&Array.isArray(v.references)&&v.references.every(r=>record(r)&&integer(r.number,1)&&text(r.text)&&id(r.project_reference_id))&&Array.isArray(v.issues)&&v.issues.every(i=>record(i)&&text(i.id)&&['missing','conflict','limitation'].includes(String(i.kind))&&text(i.field)&&text(i.message)&&strings(i.values))&&Array.isArray(v.sources)&&v.sources.every(s=>researchSource(s)||selection(s)&&record(s)&&text(s.label)&&text(s.sha256)&&record(s.content)&&projectUrl(s.download_url,projectId))&&(v.citation_snapshot===null||record(v.citation_snapshot))}
export function validExport(v:unknown,projectId:string,manuscriptId:string):v is ManuscriptExport{return record(v)&&(v.presentation===undefined||validPresentationExport(v.presentation))&&(v.school===undefined||validSchoolExportResult(v.school))&&id(v.id)&&id(v.version_id)&&id(v.task_id)&&['queued','running','succeeded','failed'].includes(String(v.status))&&(v.error_code===null||text(v.error_code))&&(v.filename===null||text(v.filename))&&(v.sha256===null||text(v.sha256)&&/^[a-f0-9]{64}$/.test(v.sha256))&&(v.size_bytes===null||integer(v.size_bytes))&&date(v.created_at)&&(v.download_url===null||v.download_url===`${manuscriptBase(projectId)}/${encodeURIComponent(manuscriptId)}/exports/${encodeURIComponent(v.id)}/download`)&&(v.status!=='succeeded'||text(v.download_url)&&text(v.filename)&&integer(v.size_bytes))}
export function validManuscript(v:unknown,projectId:string):v is Manuscript{return record(v)&&id(v.id)&&v.project_id===projectId&&text(v.title)&&integer(v.current_revision,1)&&date(v.created_at)&&date(v.updated_at)&&Array.isArray(v.versions)&&v.versions.every(r=>validManuscriptVersion(r,projectId,String(v.id)))}

export function validManuscriptVersion(r:unknown,projectId:string,manuscriptId:string):r is ManuscriptVersion{return record(r)&&id(r.id)&&integer(r.revision,1)&&(r.parent_version_id===null||id(r.parent_version_id))&&id(r.task_id)&&['pending','published','failed'].includes(String(r.status))&&date(r.created_at)&&(validInput(r.input)||researchInput(r.input))&&validSnapshot(r.snapshot,projectId)&&Array.isArray(r.current_changes)&&r.current_changes.every(c=>record(c)&&text(c.kind)&&id(c.id)&&strings(c.reasons))&&Array.isArray(r.exports)&&r.exports.every(e=>validExport(e,projectId,manuscriptId)&&e.version_id===r.id)}

export type AnalysisSelection={selection_kind?:'analysis'|'collection_report';analysis_run_ids?:string[];results_groups?:ResultsGroup[];collection_id?:string;collection_version_id?:string;report_id?:string;project_id:string;project_type:'sci'|'thesis';file_id:string;analysis_run_id:string;setup_revision:number;report_status:'selected'|'not_selected';sources:FrozenSource[];results_group:ResultsGroup;figure_notes:FigureNote[]}
export function validAnalysisSelection(v:unknown,projectId:string):v is AnalysisSelection{
 if(record(v)&&v.selection_kind==='collection_report')return validCollectionSelection(v,projectId)
 if(!record(v)||v.project_id!==projectId||!['sci','thesis'].includes(String(v.project_type))||!id(v.file_id)||!id(v.analysis_run_id)||!integer(v.setup_revision,1)||!['selected','not_selected'].includes(String(v.report_status))||!Array.isArray(v.sources)||v.sources.length<1||v.sources.length>3||!v.sources.every(s=>selection(s)&&s.file_id===v.file_id&&record(s)&&text(s.label)&&text(s.sha256)&&/^[a-f0-9]{64}$/.test(s.sha256)&&record(s.content)&&projectUrl(s.download_url,projectId)))return false
 const sources=v.sources as FrozenSource[],analysis=sources[0],figure=sources.find(s=>s.kind==='figure'),report=sources.find(s=>s.kind==='analysis_report')
 if(analysis.kind!=='analysis_run'||analysis.id!==v.analysis_run_id||analysis.role!=='computed_results'||analysis.content.id!==analysis.id||analysis.content.setup_revision!==v.setup_revision||new Set(sources.map(s=>s.id)).size!==sources.length||sources.some(s=>!['analysis_run','figure','analysis_report'].includes(s.kind)))return false
 if(figure&&(figure.role!=='image_observation'||figure.content.analysis_run_id!==analysis.id))return false
 if((v.report_status==='selected')!==!!report||report&&(report.role!=='user_results'||report.content.analysis_run_id!==analysis.id||report.content.figure_id!==figure?.id||!text(report.content.text)))return false
 return record(v.results_group)&&v.results_group.id==='analysis-'+analysis.id&&text(v.results_group.title)&&strings(v.results_group.analysis_run_ids)&&v.results_group.analysis_run_ids.length===1&&v.results_group.analysis_run_ids[0]===analysis.id&&strings(v.results_group.figure_ids)&&JSON.stringify(v.results_group.figure_ids)===JSON.stringify(figure?[figure.id]:[])&&Array.isArray(v.figure_notes)&&v.figure_notes.length===(figure?1:0)&&v.figure_notes.every(n=>record(n)&&n.figure_id===figure?.id&&text(n.caption)&&Array.isArray(n.panels)&&n.panels.length===0)
}
export function mergeAnalysisSelection(input:ManuscriptInput,value:AnalysisSelection):ManuscriptInput{
 const sources=[...input.sources]
 for(const source of value.sources)if(!sources.some(s=>sourceKey(s)===sourceKey(source)))sources.push({kind:source.kind,id:source.id,file_id:source.file_id,role:source.role})
 const results_groups=input.results_groups.map(g=>({...g,analysis_run_ids:[...g.analysis_run_ids],figure_ids:[...g.figure_ids]}))
 for(const group of value.results_groups??[value.results_group]){
  const missingRuns=group.analysis_run_ids.filter(id=>!results_groups.some(g=>g.analysis_run_ids.includes(id)))
  const missingFigures=group.figure_ids.filter(id=>!results_groups.some(g=>g.figure_ids.includes(id)))
  if(missingRuns.length||missingFigures.length){
   const target=results_groups.find(g=>g.id===group.id)||(value.selection_kind==='collection_report'?undefined:results_groups.find(g=>group.analysis_run_ids.some(id=>g.analysis_run_ids.includes(id))))
   if(target){target.analysis_run_ids.push(...missingRuns);target.figure_ids.push(...missingFigures)}
   else results_groups.push({...group,analysis_run_ids:missingRuns,figure_ids:missingFigures})
  }
 }

 return {...input,sources,results_groups,analysis_handoff_run_ids:[...new Set([...(input.analysis_handoff_run_ids??[]),...(value.analysis_run_ids??[value.analysis_run_id])])],figure_notes:[...input.figure_notes,...value.figure_notes.filter(n=>!input.figure_notes.some(old=>old.figure_id===n.figure_id))]}
}

function validCollectionSelection(v:Record<string,unknown>,projectId:string):v is AnalysisSelection&Record<string,unknown>{
 if(v.project_id!==projectId||!['sci','thesis'].includes(String(v.project_type))||!id(v.file_id)||!id(v.analysis_run_id)||!integer(v.setup_revision,1)||v.report_status!=='selected'||!id(v.collection_id)||!id(v.collection_version_id)||!id(v.report_id)||!strings(v.analysis_run_ids)||!v.analysis_run_ids.length||!Array.isArray(v.sources)||!v.sources.length||v.sources.length>50||!v.sources.every(s=>selection(s)&&record(s)&&text(s.label)&&text(s.sha256)&&/^[a-f0-9]{64}$/.test(s.sha256)&&record(s.content)&&projectUrl(s.download_url,projectId)))return false
 const sources=v.sources as FrozenSource[],analyses=sources.filter(s=>s.kind==='analysis_run'),figures=sources.filter(s=>s.kind==='figure'),reports=sources.filter(s=>s.kind==='collection_report')
 if(new Set(sources.map(s=>s.id)).size!==sources.length||sources.length!==analyses.length+figures.length+1||reports.length!==1||reports[0].id!==v.report_id||reports[0].role!=='user_results'||!text(reports[0].content.text)||JSON.stringify(analyses.map(s=>s.id))!==JSON.stringify(v.analysis_run_ids)||analyses.some(s=>s.role!=='computed_results'||s.content.id!==s.id)||figures.some(s=>s.role!=='image_observation'||!analyses.some(a=>a.id===s.content.analysis_run_id&&a.file_id===s.file_id)))return false
 return Array.isArray(v.results_groups)&&v.results_groups.length>0&&v.results_groups.every(g=>record(g)&&id(g.id)&&text(g.title)&&strings(g.analysis_run_ids)&&g.analysis_run_ids.every(id=>analyses.some(a=>a.id===id))&&strings(g.figure_ids)&&g.figure_ids.every(id=>figures.some(f=>f.id===id)))&&Array.isArray(v.figure_notes)&&v.figure_notes.length===figures.length&&v.figure_notes.every(n=>record(n)&&figures.some(f=>f.id===n.figure_id)&&text(n.caption)&&Array.isArray(n.panels)&&n.panels.length===0)
}
