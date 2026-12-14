import type {TabularAssay, TabularScale, TabularTable, TableRole, TabularImportRequest, TabularSampleMetadataMapping} from './tabularContracts'

export type ImportFile = {id:string;filename:string;file_type:string}
export const BULK_TABULAR_LIMITS={maxFileBytes:128*1024**2,maxExpandedBytes:256*1024**2,maxSamples:512,maxCells:5_000_000,maxImportBytes:2*1024**2}
// Store only explicit column choices, including an intentional blank. Suggestions belong to the current file.
export type TabularDraft = {assay:TabularAssay;files:Record<TableRole,string>;qualityReports:string[];sheets:Record<TableRole,string>;featureColumn?:string;previousFeature?:string;samples:string;clearedMatrix?:string;metadataMapping:Partial<TabularSampleMetadataMapping>;scale:TabularScale;naTokens:string}
export function newTabularDraft():TabularDraft {return {assay:'bulk_rna_counts',files:{quantitative_matrix:'',sample_metadata:'',feature_metadata:''},qualityReports:[],sheets:{quantitative_matrix:'',sample_metadata:'',feature_metadata:''},samples:'',metadataMapping:{},scale:{kind:'raw_counts',unit:'counts',upstream_method:'',upstream_transforms:[],namespace:'unknown',reference_version:'unknown',species_taxon_id:null,zero_meaning:'measured_zero',input_origin:'bulk_rna'},naTokens:'NA\nN/A'}}

export function restoreTabularDraft(saved: (Partial<TabularDraft> & {qualityReport?:string}) | null): TabularDraft {
 const defaults=newTabularDraft()
 const {qualityReport,...fields}=saved??{}
 return {
  ...defaults,...fields,
  files:{...defaults.files,...fields.files},
  sheets:{...defaults.sheets,...fields.sheets},
  metadataMapping:{...defaults.metadataMapping,...fields.metadataMapping},
  scale:{...defaults.scale,input_origin:fields.assay&&fields.assay!=='bulk_rna_counts'?'unknown':'bulk_rna',...fields.scale},
  qualityReports:fields.qualityReports??(qualityReport?[qualityReport]:[]),
 }
}
export const roles:TableRole[]=['quantitative_matrix','sample_metadata','feature_metadata']
export const labels:Record<TableRole,string>={quantitative_matrix:'定量矩阵原件',sample_metadata:'样本信息原件',feature_metadata:'特征注释原件（可选）'}
export const format=(file:ImportFile|undefined)=>file?.filename.toLowerCase().match(/\.(csv|tsv|xlsx)$/)?.[1] as TabularTable['format']|undefined
export const lines=(text:string)=>text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
type ImportPreparation =
 | {body:TabularImportRequest; issue:null}
 | {body:null; issue:{message:string;field?:string}}

const invalidImport=(message:string,field?:string):ImportPreparation=>({body:null,issue:{message,field}})

export function matrixColumns(draft:TabularDraft, columns:string[]) {
 let feature=draft.featureColumn?.trim()
 if(feature===undefined&&draft.assay==='bulk_rna_counts'&&columns.length){
  const candidates=columns.filter(name=>['feature_id','ensgene','gene_id','ensembl_gene_id'].includes(name))
  if(!candidates.length&&draft.previousFeature&&columns.includes(draft.previousFeature))candidates.push(draft.previousFeature)
  feature=candidates.length===1?candidates[0]:''
 }
 feature??='feature_id'
 const recognized=columns.includes(feature)
 const suggested=recognized?columns.filter(column=>column!==feature).join('\n'):''
 const samples=draft.samples||(draft.clearedMatrix===draft.files.quantitative_matrix?'':suggested)
 return {suggested,samples,feature:columns.length&&!recognized?'':feature}
}

export function sampleMapping(draft:TabularDraft, columns:string[]):TabularSampleMetadataMapping {
 const assigned=new Set(Object.values(draft.metadataMapping).map(value=>value?.trim()))
 function match(key:keyof TabularSampleMetadataMapping,required=false) {
  const available=!assigned.has(key)&&(columns.includes(key)||(!columns.length&&required))
  return draft.metadataMapping[key]??(available?key:'')
 }
 return {
  sample_id:match('sample_id',true),condition:match('condition',true),biological_unit_id:match('biological_unit_id',true),
  pair_id:match('pair_id'),donor:match('donor'),batch:match('batch'),sample_role:match('sample_role'),
 }
}

export function prepareTabularImport(draft:TabularDraft, files:ImportFile[], name:string, target:{id:string;revision:number}|null, columns:string[]=[], metadataColumns:string[]=[]):ImportPreparation {
 if(!name.trim())return invalidImport('请填写数据集名称。')
 const tables:TabularTable[]=[]
 for(const role of roles) {
  const fileId=draft.files[role]
  if(!fileId&&role==='feature_metadata'&&draft.assay!=='microbiome')continue
  const kind=format(files.find(f=>f.id===fileId)),sheet=draft.sheets[role].trim()
  if(!kind)return invalidImport('请选择有效的原件（{field}）。',labels[role])
  if(kind==='xlsx'&&!sheet)return invalidImport('请填写工作表名称（{field}）。',labels[role])
  tables.push({file_id:fileId,role,format:kind,sheet:kind==='xlsx'?sheet:null,header_row:1,encoding:'utf-8-sig',delimiter:kind==='csv'?',':kind==='tsv'?'\t':null})
 }
 const matrix=matrixColumns(draft,columns)
 const samples=lines(matrix.samples),qualityIds=draft.qualityReports.map(id=>id.trim()).filter(Boolean)
 const fileIds=[...tables.map(t=>t.file_id),...qualityIds],mapping=sampleMapping(draft,metadataColumns)
 const sampleLimit=draft.assay==='bulk_rna_counts'?BULK_TABULAR_LIMITS.maxSamples:draft.assay==='microbiome'?500:255
 const featureColumn=matrix.feature.trim()
 if(!featureColumn)return invalidImport('请填写特征标识列名。')
 if(!samples.length)return invalidImport('请填写样本列名，每行一个。')
 if(samples.length>sampleLimit)return invalidImport('样本列数超过支持上限。')
 if(samples.includes(featureColumn)||new Set(samples).size!==samples.length)return invalidImport('请移除重复的样本列名和误填的特征标识列名。')
 if(columns.length){
  const selected=new Set([featureColumn,...samples])
  if(selected.size!==columns.length||columns.some(column=>!selected.has(column)))return invalidImport('样本列名与所选矩阵表头不一致，请核对。')
 }
 if(draft.assay==='bulk_rna_counts'&&(!mapping.sample_id.trim()||!mapping.condition?.trim()||!mapping.biological_unit_id?.trim()))return invalidImport('填写样本表中的对应列名。做配对分析时，映射表中已有的配对编号或供者列。')
 if(!draft.scale.upstream_method.trim())return invalidImport('请填写上游定量与处理方法。')
 if(!draft.scale.unit.trim())return invalidImport('请在补充设置中填写数值单位。')
 if(new Set(fileIds).size!==fileIds.length)return invalidImport('请选择不同的矩阵、样本表和补充原件。')
 if(qualityIds.length>2||qualityIds.some(id=>!files.some(file=>file.id===id)))return invalidImport('请在补充设置中重新选择上游质量报告。')

 return {issue:null,body:{
  workflow_version:'bio_import_v3',file_ids:fileIds,assay:draft.assay,name:name.trim(),
  dataset_id:target?.id??null,expected_dataset_revision:target?.revision??0,tables,
  feature_id_column:featureColumn,sample_columns:samples,
  scale:{...draft.scale,unit:draft.scale.unit.trim(),upstream_method:draft.scale.upstream_method.trim()},
  na_values:['',...lines(draft.naTokens)],
  ...(draft.assay==='bulk_rna_counts'?{sample_metadata_mapping:{
   ...mapping,condition:String(mapping.condition??'').trim()||null,biological_unit_id:String(mapping.biological_unit_id??'').trim()||null,
   pair_id:String(mapping.pair_id??'').trim()||null,batch:String(mapping.batch??'').trim()||null,
   donor:String(mapping.donor??'').trim()||null,sample_role:String(mapping.sample_role??'').trim()||null,
  }}:{}),
  ...(qualityIds.length?{quality_reports:qualityIds.map(file_id=>({file_id,source:'user_provided',report_type:'upstream_quality_report'}))}:{}),
 }}
}
