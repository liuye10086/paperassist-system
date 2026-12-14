import {BULK_TABULAR_LIMITS,newTabularDraft,prepareTabularImport} from './tabularImport'
import {afterEach, expect, it, vi} from 'vitest'
import {act,cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react'
import {apiFetch} from '../../shared/api/client'
import BioImports from './BioImports'
import TabularImportFields from './TabularImportFields'

vi.mock('../../shared/api/client', () => ({apiFetch:vi.fn(), getApiUserId:()=>'owner1', onApiSessionChanged:()=>()=>{}}))
afterEach(()=>{cleanup();vi.clearAllMocks();sessionStorage.clear()})
it('builds a complete Bulk mapping request at the B01 512-sample limit',()=>{
 const draft=newTabularDraft();draft.files.quantitative_matrix='matrix';draft.files.sample_metadata='samples';draft.samples=Array.from({length:BULK_TABULAR_LIMITS.maxSamples},(_,i)=>`S${i+1}`).join('\n');draft.scale.upstream_method='featureCounts raw integer counts'
 const {body}=prepareTabularImport(draft,[{id:'matrix',filename:'counts.csv',file_type:'bio_component'},{id:'samples',filename:'samples.tsv',file_type:'bio_component'},{id:'qc',filename:'multiqc.html',file_type:'bio_component'}],'Bulk counts',null)
 expect(body).toMatchObject({file_ids:['matrix','samples'],sample_metadata_mapping:{sample_id:'sample_id',condition:'condition',biological_unit_id:'biological_unit_id'},scale:{kind:'raw_counts',input_origin:'bulk_rna'}});expect(body?.sample_columns).toHaveLength(BULK_TABULAR_LIMITS.maxSamples);expect(body?.sample_columns.slice(0,2)).toEqual(['S1','S2'])
 draft.qualityReports=['qc','qc2']
 expect(prepareTabularImport(draft,[{id:'matrix',filename:'counts.csv',file_type:'bio_component'},{id:'samples',filename:'samples.tsv',file_type:'bio_component'},{id:'qc',filename:'multiqc.html',file_type:'bio_component'},{id:'qc2',filename:'other-qc.json',file_type:'bio_component'}],'Bulk counts',null).body?.quality_reports)
  .toEqual(['qc','qc2'].map(file_id=>({file_id,source:'user_provided',report_type:'upstream_quality_report'})))
 draft.samples+='\nS513';expect(prepareTabularImport(draft,[{id:'matrix',filename:'counts.csv',file_type:'bio_component'},{id:'samples',filename:'samples.tsv',file_type:'bio_component'},{id:'qc',filename:'multiqc.html',file_type:'bio_component'}],'Bulk counts',null).body).toBeNull()
})
const files = [
 {id:'matrix',filename:'measured.xlsx',file_type:'bio_component'},
 {id:'samples',filename:'samples.tsv',file_type:'bio_component'},
 {id:'features',filename:'features.csv',file_type:'bio_component'},
]
function mockRequests(failPost=false) {
 vi.mocked(apiFetch).mockImplementation(async(url, init)=>{
  if(init?.method==='POST') {if(failPost)throw Error('connection lost');return Response.json({id:'import-new'})}
  if(String(url).includes('/bio-requests/'))return Response.json({kind:'import',id:'import-new',root_id:'dataset-new',request_digest:'a'.repeat(64)})
  return Response.json(String(url).endsWith('/files')?files:{items:[],total:0})
 })
}

it('opens the analyst Bulk import form from a saved dataset tab and explains missing required settings', async () => {
 const key='paperassist.research-draft.v1:owner1:p1:bio-import:bulk-workflow'
 const draft=newTabularDraft()
 draft.files.quantitative_matrix='matrix'
 draft.files.sample_metadata='samples'
 draft.sheets.quantitative_matrix='Counts'
 draft.metadataMapping.pair_id='pair_id'
 sessionStorage.setItem(key+':tabular',JSON.stringify(draft))
 sessionStorage.setItem(key+':name',JSON.stringify('Airway counts'))
 sessionStorage.setItem(key+':view',JSON.stringify('datasets'))
 mockRequests()

 const navigation={view:'bio-datasets',fileId:'',bulkView:'data',intent:'bulk_import',entry:{
  requirementVersionId:'r1',scopeItemId:'customer.type.bulk',
 }} as const
 const props={projectId:'p1',analysisOnly:true,sectioned:true,qualityMode:false,navigation,onNavigate:vi.fn()}
 const {rerender}=render(<BioImports {...props} active/>)
 expect(await screen.findByRole('textbox',{name:'数据集名称'})).toHaveProperty('value','Airway counts')
 expect(screen.getByRole('textbox',{name:'pair_id（可选）'})).toHaveProperty('value','pair_id')
 expect(screen.getByRole('textbox',{name:'特征标识命名空间'})).toHaveProperty('value','unknown')
 expect(screen.getByRole('textbox',{name:'参考版本'})).toHaveProperty('value','unknown')
 expect(screen.getByText(/ORA 和 GSEA.*entrez_gene_id/)).toBeTruthy()
 fireEvent.change(screen.getByRole('textbox',{name:'特征标识命名空间'}),{target:{value:'entrez_gene_id'}})
 expect(screen.queryByRole('combobox',{name:'特征注释原件（可选）'})).toBeNull()
 const submit=screen.getByRole('button',{name:'开始定量矩阵核对'})
 expect(await screen.findByText('请填写样本列名，每行一个。')).toBeTruthy()
 expect(submit).toHaveProperty('disabled',true)
 fireEvent.change(screen.getByRole('textbox',{name:/样本列名/}),{target:{value:'S1\nS2'}})
 expect(screen.getByText('请填写上游定量与处理方法。')).toBeTruthy()
 fireEvent.change(screen.getByRole('textbox',{name:'上游定量与处理方法'}),{target:{value:'Source counts from the experiment'}})
 expect(submit).toHaveProperty('disabled',false)

 fireEvent.click(screen.getByRole('button',{name:'补充设置'}))
 expect(screen.getByRole('combobox',{name:'特征注释原件（可选）'})).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'已发布数据集'}))
 expect(screen.queryByRole('textbox',{name:'数据集名称'})).toBeNull()
 rerender(<BioImports {...props} active={false}/>)
 rerender(<BioImports {...props} active/>)
 expect(screen.getByRole('textbox',{name:'数据集名称'})).toHaveProperty('value','Airway counts')
 fireEvent.click(screen.getByRole('button',{name:'基本配置'}))
 expect(screen.getByRole('textbox',{name:'特征标识命名空间'})).toHaveProperty('value','entrez_gene_id')
 expect(vi.mocked(apiFetch).mock.calls.some(([,init])=>init?.method==='POST')).toBe(false)
})

it('restores a pre-Bulk tabular draft and submits its saved file and sample choices',async()=>{
 mockRequests()
 const draft=newTabularDraft()
 const saved:Record<string,unknown>={...draft,files:{...draft.files,quantitative_matrix:'matrix',sample_metadata:'samples'},
  sheets:{...draft.sheets,quantitative_matrix:'Counts'},samples:'S1\nS2',scale:{...draft.scale,upstream_method:'old counts'}}
 delete saved.qualityReport;delete saved.qualityReports;delete saved.metadataMapping
 const key='paperassist.research-draft.v1:owner1:p1:bio-import:analysis'
 sessionStorage.setItem(key+':tabular',JSON.stringify(saved))
 sessionStorage.setItem(key+':name',JSON.stringify('Old saved draft'))
 sessionStorage.setItem(key+':workflow',JSON.stringify('v3'))
 render(<BioImports projectId="p1" active navigation={{view:'bio-datasets',fileId:''}} onNavigate={()=>{}}/>)
 expect(screen.getByLabelText('样本列名（每行一个，保留原始顺序）')).toHaveProperty('value','S1\nS2')
 expect(screen.getByLabelText('sample_id（必需）')).toHaveProperty('value','sample_id')
 const submit=screen.getByText('开始定量矩阵核对')
 await waitFor(()=>expect(submit).toHaveProperty('disabled',false))
 fireEvent.click(submit)
 await waitFor(()=>expect(vi.mocked(apiFetch).mock.calls.some(c=>c[1]?.method==='POST')).toBe(true))
 const request=JSON.parse(String(vi.mocked(apiFetch).mock.calls.find(c=>c[1]?.method==='POST')?.[1]?.body))
 expect(request).toMatchObject({sample_columns:['S1','S2'],name:'Old saved draft',file_ids:['matrix','samples']})
})

it('downloads Bulk templates with matching sample axes',()=>{
 render(<TabularImportFields draft={newTabularDraft()} files={[]} onChange={()=>{}}/>)
 const template=(label:string)=>decodeURIComponent(screen.getByRole('link',{name:label}).getAttribute('href')!.split(',')[1])
 const counts=template('下载 counts 矩阵模板').trim().split('\n')[0].split(',').slice(1)
 const samples=template('下载样本信息模板').trim().split('\n').slice(1).map(row=>row.split('\t')[0])
 expect(samples).toEqual(counts)
})
async function fill() {
 await screen.findByText('measured.xlsx')
 fireEvent.change(screen.getByLabelText('导入核对流程'),{target:{value:'v3'}})
 fireEvent.change(screen.getByLabelText('数据类型'),{target:{value:'metabolomics'}})
 fireEvent.change(screen.getByLabelText('数据集名称'),{target:{value:'Measured metabolites'}})
 fireEvent.change(screen.getByLabelText('定量矩阵原件'),{target:{value:'matrix'}})
 fireEvent.change(screen.getByLabelText('定量矩阵工作表名称'),{target:{value:'Quantification'}})
 fireEvent.change(screen.getByLabelText('样本信息原件'),{target:{value:'samples'}})
 fireEvent.change(screen.getByLabelText('特征注释原件（可选）'),{target:{value:'features'}})
 fireEvent.change(screen.getByLabelText('样本列名（每行一个，保留原始顺序）'),{target:{value:'S1\nS2\nS3\nS4'}})
 fireEvent.change(screen.getByLabelText('输入数值尺度'),{target:{value:'log10'}})
 fireEvent.change(screen.getByLabelText('数值单位'),{target:{value:'log10 normalized intensity'}})
 fireEvent.change(screen.getByLabelText('上游定量与处理方法'),{target:{value:'LC-HRMS, drift and osmolarity normalization, log10'}})
}
it('submits a frozen nonspatial request with explicit sheet, scale and sample axis',async()=>{
 mockRequests();const navigate=vi.fn()
 render(<BioImports projectId="p1" active navigation={{view:'bio-datasets',fileId:''}} onNavigate={navigate}/>)
 await fill();fireEvent.click(screen.getByText('开始定量矩阵核对'))
 await waitFor(()=>expect(navigate).toHaveBeenCalledWith({view:'bio-import',fileId:'',importId:'import-new'}))
 const request=JSON.parse(String(vi.mocked(apiFetch).mock.calls.find(c=>c[1]?.method==='POST')?.[1]?.body))
 expect(request).toMatchObject({workflow_version:'bio_import_v3',assay:'metabolomics',file_ids:['matrix','samples','features'],sample_columns:['S1','S2','S3','S4'],feature_id_column:'feature_id',scale:{kind:'log10',unit:'log10 normalized intensity'},tables:[{file_id:'matrix',role:'quantitative_matrix',format:'xlsx',sheet:'Quantification'},{file_id:'samples',role:'sample_metadata',format:'tsv'},{file_id:'features',role:'feature_metadata',format:'csv'}]})
 expect(request).not.toHaveProperty('roles');expect(request).not.toHaveProperty('matrix_representation')
})
it('requires a declared worksheet and distinct originals before submitting',async()=>{
 mockRequests();render(<BioImports projectId="p1" active navigation={{view:'bio-datasets',fileId:''}} onNavigate={()=>{}}/>)
 await fill();fireEvent.change(screen.getByLabelText('定量矩阵工作表名称'),{target:{value:''}})
 expect((screen.getByText('开始定量矩阵核对') as HTMLButtonElement).disabled).toBe(true)
 fireEvent.change(screen.getByLabelText('定量矩阵工作表名称'),{target:{value:'Quantification'}})
 fireEvent.change(screen.getByLabelText('样本信息原件'),{target:{value:'matrix'}})
 expect((screen.getByText('开始定量矩阵核对') as HTMLButtonElement).disabled).toBe(true)
 expect(vi.mocked(apiFetch).mock.calls.filter(c=>c[1]?.method==='POST')).toHaveLength(0)
})
it('preserves the unknown request identity and resolves it without a second POST',async()=>{
 mockRequests(true);const navigate=vi.fn()
 render(<BioImports projectId="p1" active navigation={{view:'bio-datasets',fileId:''}} onNavigate={navigate}/>)
 await fill();fireEvent.click(screen.getByText('开始定量矩阵核对'))
 const lookup=await screen.findByText('按原请求身份核对')
 expect((screen.getByText('开始定量矩阵核对') as HTMLButtonElement).disabled).toBe(true)
 fireEvent.click(lookup)
 await waitFor(()=>expect(navigate).toHaveBeenCalledWith({view:'bio-import',fileId:'',importId:'import-new'}))
 expect(vi.mocked(apiFetch).mock.calls.filter(c=>c[1]?.method==='POST')).toHaveLength(1)
})
it('protects sample-axis-only and scale-only drafts before any original or name is selected',async()=>{
 mockRequests();let dirty=()=>false
 render(<BioImports projectId="p1" active navigation={{view:'bio-datasets',fileId:''}} onNavigate={()=>{}} registerLeaveGuard={(_guard,isDirty)=>{dirty=isDirty??(()=>false);return()=>{}}}/>)
 await screen.findByText('measured.xlsx');fireEvent.change(screen.getByLabelText('导入核对流程'),{target:{value:'v3'}})
 expect(dirty()).toBe(false)
 fireEvent.change(screen.getByLabelText('样本列名（每行一个，保留原始顺序）'),{target:{value:'S1\nS2'}})
 expect(dirty()).toBe(true)
 fireEvent.change(screen.getByLabelText('样本列名（每行一个，保留原始顺序）'),{target:{value:''}})
 expect(dirty()).toBe(false)
 fireEvent.change(screen.getByLabelText('上游定量与处理方法'),{target:{value:'Measured original counts'}})
 expect(dirty()).toBe(true)
 fireEvent.change(screen.getByLabelText('导入核对流程'),{target:{value:'v1'}})
 expect(dirty()).toBe(true)
})

async function selectMatrix(load:(id:string)=>Promise<Response>) {
 const originals=[...files,{id:'counts',filename:'公开数据.tsv',file_type:'bio_component'}]
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{
  if(init?.method==='POST')return Response.json({id:'import-new'})
  const id=String(url).match(/\/files\/([^/]+)\/tabular-header$/)?.[1]
  if(id)return load(id)
  return Response.json(String(url).endsWith('/files')?originals:{items:[],total:0})
 })
 const navigation={view:'bio-datasets',fileId:'',bulkView:'data',intent:'bulk_import'} as const
 render(<BioImports projectId="p1" analysisOnly sectioned active qualityMode={false} navigation={navigation} onNavigate={vi.fn()}/>)
 const matrix=await screen.findByRole('combobox',{name:'定量矩阵原件'})
 await within(matrix).findByRole('option',{name:'公开数据.tsv'})
 fireEvent.change(matrix,{target:{value:'counts'}})
 return {matrix,samples:screen.getByRole('textbox',{name:/样本列名/}),name:screen.getByRole('textbox',{name:'数据集名称'})}
}

it('uses a matching identifier column and the original sample order for preview and submission', async()=>{
 const load=vi.fn(async(id:string)=>Response.json({columns:id==='counts'?['S9','feature_id','S2']:['sample_id','condition','biological_unit_id']}))
 const {samples,name}=await selectMatrix(load)
 await waitFor(()=>expect(samples).toHaveProperty('value','S9\nS2'))
 expect(name).toHaveProperty('value','公开数据')
 fireEvent.change(screen.getByRole('combobox',{name:'样本信息原件'}),{target:{value:'samples'}})
 fireEvent.change(screen.getByRole('textbox',{name:'上游定量与处理方法'}),{target:{value:'Recorded source'}})
 const submit=screen.getByRole('button',{name:'开始定量矩阵核对'})
 await waitFor(()=>expect(submit).toHaveProperty('disabled',false))
 fireEvent.click(submit)
 await waitFor(()=>expect(vi.mocked(apiFetch).mock.calls.filter(([,i])=>i?.method==='POST')).toHaveLength(1))
 const init=vi.mocked(apiFetch).mock.calls.find(([,i])=>i?.method==='POST')![1]!
 expect(JSON.parse(String(init.body))).toMatchObject({name:'公开数据',feature_id_column:'feature_id',sample_columns:['S9','S2']})
 expect(load.mock.calls).toEqual([['counts'],['samples']])
})

it('uses the clear airway headers without inferring species, namespace or pairing decisions',async()=>{
 const columns=['SRR1039508','SRR1039509','SRR1039512','SRR1039513','SRR1039516','SRR1039517','SRR1039520','SRR1039521']
 const metadata=['sample_id','condition','biological_unit_id','donor','pair_id','sample_role','geo_id']
 const {samples}=await selectMatrix(async id=>Response.json({columns:id==='counts'?['ensgene',...columns]:metadata}))
 expect(await screen.findByRole('combobox',{name:'特征标识列名'})).toHaveProperty('value','ensgene')
 expect(samples).toHaveProperty('value',columns.join('\n'))
 fireEvent.change(screen.getByRole('combobox',{name:'样本信息原件'}),{target:{value:'samples'}})
 await waitFor(()=>expect(screen.getByLabelText('pair_id（可选）')).toHaveProperty('value','pair_id'))
 for(const field of ['donor','sample_role'])expect(screen.getByLabelText(field+'（可选）')).toHaveProperty('value',field)
 expect(screen.getByLabelText('特征标识命名空间')).toHaveProperty('value','unknown')
 expect(screen.getByLabelText('物种 Taxon ID（未知留空）')).toHaveProperty('value','')
 fireEvent.change(screen.getByLabelText('上游定量与处理方法'),{target:{value:'Public counts'}})
 fireEvent.change(screen.getByLabelText('donor（可选）'),{target:{value:''}})
 fireEvent.click(screen.getByRole('button',{name:'开始定量矩阵核对'}))
 await waitFor(()=>expect(vi.mocked(apiFetch).mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1))
 const submission=vi.mocked(apiFetch).mock.calls.find(([,init])=>init?.method==='POST')![1]!
 expect(JSON.parse(String(submission.body))).toMatchObject({
  feature_id_column:'ensgene',sample_columns:columns,
  scale:{namespace:'unknown',species_taxon_id:null},
  sample_metadata_mapping:{sample_id:'sample_id',condition:'condition',biological_unit_id:'biological_unit_id',donor:null,pair_id:'pair_id',sample_role:'sample_role',batch:null},
 })
})

it('keeps explicit mappings while loading and discards automatic mappings from a different sample table',async()=>{
 let finish!:(response:Response)=>void
 const core=['sample_id','condition','biological_unit_id']
 await selectMatrix(id=>id==='samples'?new Promise(resolve=>{finish=resolve}):
  Promise.resolve(Response.json({columns:id==='counts'?['feature_id','A','B']:[...core,'batch','person','group_label']})))
 await screen.findByRole('combobox',{name:'特征标识列名'})
 const metadata=screen.getByRole('combobox',{name:'样本信息原件'})
 fireEvent.change(metadata,{target:{value:'samples'}})
 fireEvent.change(screen.getByLabelText('上游定量与处理方法'),{target:{value:'Public counts'}})
 expect(screen.getByRole('button',{name:'开始定量矩阵核对'})).toHaveProperty('disabled',true)
 fireEvent.change(screen.getByLabelText('pair_id（可选）'),{target:{value:'paired_subject'}})
 finish(Response.json({columns:[...core,'pair_id','paired_subject','donor','sample_role']}))
 await waitFor(()=>expect(screen.getByLabelText('donor（可选）')).toHaveProperty('value','donor'))
 expect(screen.getByLabelText('pair_id（可选）')).toHaveProperty('value','paired_subject')
 fireEvent.change(screen.getByLabelText('pair_id（可选）'),{target:{value:'donor'}})
 expect(screen.getByLabelText('donor（可选）')).toHaveProperty('value','')
 fireEvent.change(metadata,{target:{value:'features'}})
 await waitFor(()=>expect(screen.getByRole('button',{name:'开始定量矩阵核对'})).toHaveProperty('disabled',false))
 for(const field of ['pair_id','donor','sample_role'])expect(screen.getByLabelText(field+'（可选）')).toHaveProperty('value','')
 fireEvent.click(screen.getByRole('button',{name:'补充设置'}))
 expect(screen.getByLabelText('batch（可选）')).toHaveProperty('value','batch')
})

it('requires manual identification when a matrix contains competing identifier headers',async()=>{
 const {samples}=await selectMatrix(async()=>Response.json({columns:['feature_id','ensgene','S2']}))
 const feature=await screen.findByRole('combobox',{name:'特征标识列名'})
 expect(feature).toHaveProperty('value','')
 expect(samples).toHaveProperty('value','')
 fireEvent.change(feature,{target:{value:'feature_id'}})
 expect(samples).toHaveProperty('value','ensgene\nS2')
})

it('does not infer research roles from unknown headers or a late response for the previous table',async()=>{
 let finish!:(response:Response)=>void
 await selectMatrix(id=>id==='samples'?new Promise(resolve=>{finish=resolve}):
  Promise.resolve(Response.json({columns:id==='counts'?['ensgene','A','B']:['sample_id','treatment','subject','sample_role']})))
 await screen.findByRole('combobox',{name:'特征标识列名'})
 const metadata=screen.getByRole('combobox',{name:'样本信息原件'})
 fireEvent.change(metadata,{target:{value:'samples'}})
 fireEvent.change(metadata,{target:{value:'features'}})
 await waitFor(()=>expect(screen.getByLabelText('sample_role（可选）')).toHaveProperty('value','sample_role'))
 await act(async()=>finish(Response.json({columns:['sample_id','condition','biological_unit_id','donor']})))
 expect(screen.getByLabelText('condition（必需）')).toHaveProperty('value','')
 expect(screen.getByLabelText('biological_unit_id（必需）')).toHaveProperty('value','')
 expect(screen.getByLabelText('donor（可选）')).toHaveProperty('value','')
 fireEvent.change(screen.getByLabelText('上游定量与处理方法'),{target:{value:'Public counts'}})
 const submit=screen.getByRole('button',{name:'开始定量矩阵核对'})
 expect(submit).toHaveProperty('disabled',true)
 fireEvent.change(screen.getByLabelText('condition（必需）'),{target:{value:'treatment'}})
 fireEvent.change(screen.getByLabelText('biological_unit_id（必需）'),{target:{value:'subject'}})
 expect(submit).toHaveProperty('disabled',false)
})

it('replaces the previous spreadsheet sample axis when switching to a new matrix',async()=>{
 const {matrix,samples}=await selectMatrix(async()=>Response.json({columns:['ensgene','A','B']}))
 await waitFor(()=>expect(samples).toHaveProperty('value','A\nB'))
 fireEvent.change(matrix,{target:{value:'matrix'}})
 fireEvent.change(screen.getByRole('textbox',{name:'特征标识列名'}),{target:{value:'feature_id'}})
 fireEvent.change(samples,{target:{value:'Old1\nOld2'}})
 fireEvent.change(matrix,{target:{value:'counts'}})
 await waitFor(()=>expect(samples).toHaveProperty('value','A\nB'))
})

it('requires explicit identification for a different header and does not carry automatic samples to another matrix', async()=>{
 const {matrix,samples,name}=await selectMatrix(async id=>Response.json({columns:id==='counts'?['case','ID','control']:['ID','Z']}))
 const feature=await screen.findByRole('combobox',{name:'特征标识列名'})
 expect(samples).toHaveProperty('value','')
 expect(feature).toHaveProperty('value','')
 fireEvent.change(feature,{target:{value:'ID'}})
 expect(samples).toHaveProperty('value','case\ncontrol')
 fireEvent.change(name,{target:{value:'原有研究名称'}})
 fireEvent.change(matrix,{target:{value:'features'}})
 await waitFor(()=>expect(samples).toHaveProperty('value','Z'))
 expect(name).toHaveProperty('value','原有研究名称')
 expect(vi.mocked(apiFetch).mock.calls.some(([,init])=>init?.method==='POST')).toBe(false)
})

it('keeps manual input when the header arrives after the analyst types',async()=>{
 let resolve!:(r:Response)=>void
 const {samples}=await selectMatrix(()=>new Promise(done=>{resolve=done}))
 fireEvent.change(samples,{target:{value:'manual'}})
 resolve(Response.json({columns:['feature_id','A','B']}))
 await screen.findByRole('combobox',{name:'特征标识列名'})
 expect(samples).toHaveProperty('value','manual')
 fireEvent.change(samples,{target:{value:''}})
 expect(samples).toHaveProperty('value','')
 fireEvent.click(screen.getByRole('button',{name:'按表头重新填入'}))
 expect(samples).toHaveProperty('value','A\nB')
})
