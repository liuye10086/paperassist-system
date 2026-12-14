import type {TabularAssay, TabularScale, TabularTable, TableRole, TabularImportRequest, TabularSampleMetadataMapping} from './tabularContracts'

export type ImportFile = {id:string;filename:string;file_type:string}
export const BULK_TABULAR_LIMITS={maxFileBytes:128*1024**2,maxExpandedBytes:256*1024**2,maxSamples:512,maxCells:5_000_000,maxImportBytes:2*1024**2}
export type TabularDraft = {assay:TabularAssay;files:Record<TableRole,string>;qualityReports:string[];sheets:Record<TableRole,string>;featureColumn:string;samples:string;clearedMatrix?:string;metadataMapping:TabularSampleMetadataMapping;scale:TabularScale;naTokens:string}
export function newTabularDraft():TabularDraft {return {assay:'bulk_rna_counts',files:{quantitative_matrix:'',sample_metadata:'',feature_metadata:''},qualityReports:[],sheets:{quantitative_matrix:'',sample_metadata:'',feature_metadata:''},featureColumn:'feature_id',samples:'',metadataMapping:{sample_id:'sample_id',condition:'condition',biological_unit_id:'biological_unit_id',pair_id:'',batch:'',donor:'',sample_role:''},scale:{kind:'raw_counts',unit:'counts',upstream_method:'',upstream_transforms:[],namespace:'unknown',reference_version:'unknown',species_taxon_id:null,zero_meaning:'measured_zero',input_origin:'bulk_rna'},naTokens:'NA\nN/A'}}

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
 const feature=draft.featureColumn.trim()
 const recognized=columns.includes(feature)
 const suggested=recognized?columns.filter(column=>column!==feature).join('\n'):''
 const samples=draft.samples||(draft.clearedMatrix===draft.files.quantitative_matrix?'':suggested)
 return {suggested,samples,feature:columns.length&&!recognized?'':draft.featureColumn}
}

export function prepareTabularImport(draft:TabularDraft, files:ImportFile[], name:string, target:{id:string;revision:number}|null, columns:string[]=[]):ImportPreparation {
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
 const fileIds=[...tables.map(t=>t.file_id),...qualityIds],mapping=draft.metadataMapping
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
