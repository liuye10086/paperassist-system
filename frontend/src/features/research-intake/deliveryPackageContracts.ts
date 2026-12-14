import type {TaskView} from '../tasks/taskTypes'
export type FigureMapping={figure_number:string;panel_order:string[];caption:string;confirmed:boolean}
export type DeliverySelection={kind:'manuscript_export'|'pdf_export'|'research_report_member'|'research_report_figure'|'research_figure_member'|'file';version_id?:string;member_id?:string;export_id?:string;manuscript_id?:string;file_id?:string;figure_mapping?:FigureMapping}
export type SnapshotWrite={stage:'first'|'revision'|'final';parent_snapshot_id:string|null;expected_revision:number;requirement_version_id:string;change_note:string;opinion_round:string;opinion_round_id?:string|null;opinion_round_event_id?:string|null;mode:'complete';required_formats:string[];quality_items:string[];members:DeliverySelection[]}
// Blind delivery was removed (2026-11-19): writes are always `complete`; candidates may still report a historical
// `review_mode:'blind'` export, which is never offered.
export type Candidate={selection:DeliverySelection;label:string;format:string;status:string;created_at?:string;report_title?:string;report_revision?:number;language?:string;review_mode?:string;presentation_id?:string}
export type DeliveryCandidates={items:Candidate[];requirements:{id:string;version:number;sha256:string;created_at?:string}[];opinion_rounds?:{id:string;round_number:number;label:string;events:{id:string;revision:number;kind:string;sha256:string}[]}[]}
export type DeliveryMember={id:string;selection:DeliverySelection;name:string;display_name?:string;format:string;size_bytes:number;sha256:string;download_url?:string;language?:string;review_mode?:string;presentation?:unknown;image?:Record<string,unknown>;source_metadata:Record<string,unknown>}
// Read type: historical snapshots may still be `mode:'blind'`.
export type DeliveryPreview=DeliverySnapshot & {preview_sha256?:string}

export function singleDeliveryTitle(members:Pick<DeliveryMember,'selection'|'display_name'>[]) {
 const first=members[0]
 const version=first?.selection.version_id
 if(members.length>1 && (!version || members.some(m=>m.selection.version_id!==version)))return
 return first?.display_name?.replace(/\.[^.]+$/,'')
}
export type DeliverySnapshot=Omit<SnapshotWrite,'members'|'mode'>&{manual_quality_items?:string[];mode:'complete'|'blind'|(string&{});id:string;sha256:string;revision:number;created_at:string;members:DeliveryMember[];completeness:'complete'|'missing_required'|'quality_unresolved';gaps:string[];quality_items:string[];changes:{added:string[];removed:string[];replaced:unknown[];reason:string};source_notices?:unknown[];opinion_round_binding?:Record<string,unknown>}
export type AcceptanceWrite={snapshot_sha256:string;kind:'accept'|'correction';scope:string;reservations:string;comment:string;customer_reply:string|null;corrects_event_id:string|null}
export type AcceptanceEvent=AcceptanceWrite&{id:string;snapshot_id:string;actor_id:string;actor_kind:'current_user';created_at:string}
export const stageName=(stage:string)=>({first:'首次交付',revision:'修订交付',final:'最终交付阶段'}[stage]??'交付阶段待核对')
export type DeliveryPackage={task_id:string|null;task:TaskView|null;download_url:string|null;progress:{stage:string;completed_members?:number;total_members?:number;attempt_no?:number;stage_elapsed_seconds?:number;stages?:{stage:string;started_at:string;ended_at:string|null;elapsed_seconds:number}[]}|null}
export const deliveryBase=(project:string,delivery:string)=>`/api/v1/projects/${encodeURIComponent(project)}/deliveries/${encodeURIComponent(delivery)}`
export const selectionKey=(s:DeliverySelection)=>JSON.stringify([s.kind,s.version_id,s.member_id,s.export_id,s.manuscript_id,s.file_id])
export const deliveryHref=(project:string,delivery='',snapshot='')=>`#project=${encodeURIComponent(project)}&section=overview&view=deliveries${delivery?'&delivery='+encodeURIComponent(delivery):''}${delivery&&snapshot?'&snapshot='+encodeURIComponent(snapshot):''}`
export const completenessLabels={complete:'所需格式齐备',missing_required:'缺必需格式',quality_unresolved:'质量待核对'}
export const deliveryStageLabels:Record<string,string>={frozen_inputs:'冻结输入',source_verification:'来源核验',organizing_existing_members:'整理已有成员',writing_package:'写包',publishing:'发布',published:'已发布',organizing_report_inputs:'整理报告输入',rendering_report_and_package:'整理报告文档与成果包',render_and_package_complete:'报告与成果包整理完成'}
