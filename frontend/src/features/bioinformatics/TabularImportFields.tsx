import {useI18n} from '../../shared/i18n'
import {tabularLabel} from './tabularLabels'
import ModuleViews,{ModuleView} from '../../shared/components/ModuleViews'
import type {TabularAssay, TabularScale, TableRole, TabularSampleMetadataMapping} from './tabularContracts'
import {assayLabels,tabularAssays} from './tabularContracts'
import {format,labels,lines,matrixColumns,roles,sampleMapping,type ImportFile,type TabularDraft} from './tabularImport'

const sheetLabels:Record<TableRole,string>={quantitative_matrix:'定量矩阵工作表名称',sample_metadata:'样本信息工作表名称',feature_metadata:'特征注释工作表名称'}
const sampleMappingLabels = {
 sample_id:'sample_id（必需）',condition:'condition（必需）',biological_unit_id:'biological_unit_id（必需）',
 pair_id:'pair_id（可选）',batch:'batch（可选）',donor:'donor（可选）',sample_role:'sample_role（可选）',
} as const

export default function TabularImportFields({draft,onChange,files,columns=[],metadataColumns=[],bulkOnly=false,guidedBulk=false}:{
 draft:TabularDraft;onChange:(draft:TabularDraft)=>void;files:ImportFile[];columns?:string[];metadataColumns?:string[];bulkOnly?:boolean;guidedBulk?:boolean
}) {
 const {t}=useI18n(),change=<K extends keyof TabularDraft>(key:K,value:TabularDraft[K])=>onChange({...draft,[key]:value}),scale=(value:Partial<TabularScale>)=>change('scale',{...draft.scale,...value}),mapping=(value:Partial<TabularSampleMetadataMapping>)=>change('metadataMapping',{...draft.metadataMapping,...value})
 const choices=draft.assay==='microbiome'?['raw_counts','relative_abundance']:draft.assay==='bulk_rna_counts'?['raw_counts']:draft.assay==='normalized_expression'?['tpm','fpkm','normalized','log2','ln','log10']:['intensity','concentration','relative_abundance','normalized','log2','ln','log10']
 function assay(value:TabularAssay) {onChange({...draft,assay:value,scale:{...draft.scale,kind:value==='microbiome'?'relative_abundance':value==='bulk_rna_counts'?'raw_counts':value==='normalized_expression'?'normalized':'intensity',unit:value==='bulk_rna_counts'?'counts':'',zero_meaning:value==='bulk_rna_counts'?'measured_zero':'unknown',input_origin:value==='bulk_rna_counts'?'bulk_rna':'unknown'}})}
 const tableFiles=files.filter(file=>format(file))
 function fileField(role:TableRole) {
  const workbook=format(tableFiles.find(file=>file.id===draft.files[role]))==='xlsx'
  return <div className={guidedBulk?'intake-fields':undefined} key={role}>
   <label>{t(labels[role])}<select value={draft.files[role]} onChange={e=>change('files',{...draft.files,[role]:e.target.value})}>
    <option value="">{t(role==='feature_metadata'?'不提供特征注释':'请选择原件')}</option>
    {tableFiles.map(file=><option key={file.id} value={file.id}>{file.filename}</option>)}
   </select></label>
   {workbook&&<label>{t(sheetLabels[role])}<input value={draft.sheets[role]} maxLength={200} onChange={e=>change('sheets',{...draft.sheets,[role]:e.target.value})}/></label>}
  </div>
 }
 const mapped=sampleMapping(draft,metadataColumns)
 function mappingField(key:keyof typeof sampleMappingLabels) {
  return <label key={key}>{t(sampleMappingLabels[key])}<input value={mapped[key]??''} maxLength={200} onChange={e=>mapping({[key]:e.target.value})}/></label>
 }
 const reports=['上游质量报告（可选）','第二份上游质量报告（可选）'].map((label,index)=><label key={label}>{t(label)}
    <select value={draft.qualityReports[index]??''} onChange={event=>{
     const reports=[draft.qualityReports[0]??'',draft.qualityReports[1]??'']
     reports[index]=event.target.value
     change('qualityReports',reports[1]?reports:reports[0]?[reports[0]]:[])
    }}>
     <option value="">{t('不提供')}</option>
     {files.filter(file=>!Object.values(draft.files).includes(file.id)&&file.id!==draft.qualityReports[1-index])
      .map(file=><option key={file.id} value={file.id}>{file.filename}</option>)}
    </select>
   </label>)
 const matrix=matrixColumns(draft,columns)
 const feature=<label>{t('特征标识列名')}{columns.length?
  <select value={matrix.feature} onChange={e=>change('featureColumn',e.target.value)}>
   <option value="">{t('请选择特征标识列')}</option>
   {columns.map(column=><option key={column} value={column}>{column}</option>)}
  </select>:<input value={draft.featureColumn??matrix.feature} maxLength={200} onChange={e=>change('featureColumn',e.target.value)}/>}</label>
 const samples=<>
  <label>{t('样本列名（每行一个，保留原始顺序）')}<textarea value={matrix.samples}
   onChange={e=>onChange({...draft,samples:e.target.value,clearedMatrix:!e.target.value&&draft.files.quantitative_matrix||undefined})} rows={6}/></label>
  {matrix.suggested&&matrix.samples!==matrix.suggested&&<button type="button"
   onClick={()=>onChange({...draft,samples:'',clearedMatrix:undefined})}>{t('按表头重新填入')}</button>}
 </>
 const method=<label>{t('上游定量与处理方法')}<textarea value={draft.scale.upstream_method} maxLength={4000} onChange={e=>scale({upstream_method:e.target.value})}/></label>
 const species=<label>{t('物种 Taxon ID（未知留空）')}<input type="number" min={1} value={draft.scale.species_taxon_id??''} onChange={e=>scale({species_taxon_id:e.target.value?Number(e.target.value):null})}/></label>
 const scaleType=<>
  <label>{t('输入数值尺度')}<select value={draft.scale.kind} onChange={e=>scale({kind:e.target.value as TabularScale['kind']})}>{choices.map(key=><option key={key} value={key}>{tabularLabel(key,t)}</option>)}</select></label>
  <label>{t('输入来源/尺度声明')}<select value={draft.scale.input_origin??'unknown'} onChange={e=>scale({input_origin:e.target.value as TabularScale['input_origin']})}>{['bulk_rna','single_cell_expression','tpm','fpkm','log','vst','rlog','z_score','unknown'].map(key=><option key={key} value={key}>{tabularLabel(key,t)}</option>)}</select></label>
  <label>{t('数值单位')}<input value={draft.scale.unit} maxLength={200} onChange={e=>scale({unit:e.target.value})}/></label>
 </>
 const transforms=<label>{t('已有变换（每行一个）')}<textarea value={draft.scale.upstream_transforms.join('\n')} onChange={e=>scale({upstream_transforms:lines(e.target.value)})}/></label>
 const featureReference=<>
  <label>{t('特征标识命名空间')}<input value={draft.scale.namespace} maxLength={200} onChange={e=>scale({namespace:e.target.value})}/></label>
  <label>{t('参考版本')}<input value={draft.scale.reference_version} maxLength={200} onChange={e=>scale({reference_version:e.target.value})}/></label>
 </>
 const parsingOptions=<>
  <label>{t('零值含义')}<select value={draft.scale.zero_meaning} onChange={e=>scale({zero_meaning:e.target.value as TabularScale['zero_meaning']})}><option value="measured_zero">{t('测量零值')}</option><option value="unknown">{t('未知')}</option><option value="below_lod">{t('低于检测限')}</option></select></label>
  <label>{t('缺失标记（每行一个，空单元格始终保留为缺失）')}<textarea value={draft.naTokens} onChange={e=>change('naTokens',e.target.value)}/></label>
   <p>{t('CSV/TSV 使用 UTF-8 和首行表头。XLSX 须指定工作表。Bulk 原件最多 128 MiB，展开后最多 256 MiB，最多 512 个样本列和 500 万矩阵数值。附表另计，导入设置最多 2 MiB。')}</p>
  <p>{t('不自动插补、不把零改为缺失、不添加伪计数。TPM、FPKM、log/VST/rlog/Z-score、单细胞表达和未知尺度必须在来源声明中明确标记，不能进入 Bulk raw-counts 模型。')}</p>
   {draft.assay==='bulk_rna_counts'&&<>
    <p><a download="bulk-rna-counts-matrix-template.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent('feature_id,sample_1,sample_2\nGENE0001,10,15\nGENE0002,8,4\n')}`}>{t('下载 counts 矩阵模板')}</a>{' · '}<a download="bulk-rna-sample-metadata-template.tsv" href={`data:text/tab-separated-values;charset=utf-8,${encodeURIComponent('sample_id\tcondition\tbiological_unit_id\tpair_id\tbatch\tdonor\tsample_role\nsample_1\tcontrol\tdonor_1\t\tbatch_1\tdonor_1\tbiological\nsample_2\ttreatment\tdonor_2\t\tbatch_1\tdonor_2\tbiological\n')}`}>{t('下载样本信息模板')}</a></p>
    <p>{t('示例数据仅用于演示文件格式。')}</p>
   </>}
 </>
 if(guidedBulk)return <div className="bulk-import-settings">
  <ModuleViews label={t('Bulk 导入设置')}>
   <ModuleView id="basic" title={t('基本配置')}>
    <div className="intake-form">
     <fieldset><legend>{t('原始计数文件')}</legend>
      <div className="intake-rows">{fileField('quantitative_matrix')}{fileField('sample_metadata')}</div>
     </fieldset>
     <fieldset><legend>{t('矩阵列名')}</legend>
      <p>{t('CSV 或 TSV 表头可读时，选定特征列后按原顺序填入其余样本列。其他情况请按原表逐行填写。')}</p>
      {feature}{samples}
     </fieldset>
     <fieldset><legend>{t('样本分组与配对')}</legend>
      <p>{t('填写样本表中的对应列名。做配对分析时，映射表中已有的配对编号或供者列。')}</p>
      <div className="intake-rows">{(['sample_id','condition','biological_unit_id','pair_id','donor','sample_role'] as const).map(mappingField)}</div>
     </fieldset>
     <fieldset><legend>{t('计数来源')}</legend>
      <p>{t('按资料如实填写来源和处理方法，未知细节可以注明。')}</p>
      <p>{t('ORA 和 GSEA 会核对物种及 ID 命名空间。原始资料使用 NCBI Gene ID 时填写 entrez_gene_id，无法确认时保留 unknown。')}</p>
      {method}{species}{featureReference}
     </fieldset>
    </div>
   </ModuleView>
   <ModuleView id="extra" title={t('补充设置')}>
    <div className="intake-form">
     {fileField('feature_metadata')}{reports}{mappingField('batch')}
     {scaleType}{transforms}{parsingOptions}
    </div>
   </ModuleView>
  </ModuleViews>
 </div>
 return <div className="intake-form">
  {bulkOnly?<p>{t(assayLabels.bulk_rna_counts)}</p>:<label>{t('数据类型')}<select value={draft.assay} onChange={e=>assay(e.target.value as TabularAssay)}>{tabularAssays.map(key=><option key={key} value={key}>{t(assayLabels[key])}</option>)}</select></label>}
  <p>{t('矩阵每行一个特征、每列一个样本；样本表须有 sample_id 并与矩阵列完整对应。技术重复不能作为独立生物重复。')}</p>
  {roles.map(fileField)}{reports}{feature}{samples}
  {draft.assay==='bulk_rna_counts'&&<fieldset><legend>{t('Bulk 样本元数据列映射')}</legend><p>{t('映射只改 canonical 字段，不改写原始样本表；sample_id、condition、biological_unit_id 为必需列。')}</p>
   {(Object.keys(sampleMappingLabels) as (keyof typeof sampleMappingLabels)[]).map(mappingField)}
  </fieldset>}
  {scaleType}{method}{transforms}{featureReference}{species}{parsingOptions}
 </div>
}
