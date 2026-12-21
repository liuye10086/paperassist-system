import {afterEach,expect,it,vi} from 'vitest'
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react'
import {apiFetch} from '../../shared/api/client'
import BioNewAnalysis from './BioNewAnalysis'
import BioAnalysisSetup from './BioAnalysisSetup'
import {DesignVersionPicker} from './TabularAnalysisSetup'
import BioAnalysisResult from './BioAnalysisResult'
import BioDatasetDetail from './BioDatasetDetail'
import BioFigureDetail from './BioFigureDetail'
import {BioSpatialMembers} from './BioSpatialShared'
import {rawFixture} from './spatialFixtures'
import type {TabularCapabilities,TabularProcessed,TabularSetup} from './tabularContracts'

vi.mock('../../shared/api/client',()=>({apiFetch:vi.fn(),getApiUserId:()=> 'owner1',onApiSessionChanged:()=>()=>{},captureApiSession:()=>()=>{}}))
afterEach(()=>{cleanup();vi.clearAllMocks();sessionStorage.clear()})

it('keeps the displayed design options disabled until the next page arrives',async()=>{
 let resolve!:(response:Response)=>void
 vi.mocked(apiFetch).mockImplementation(async()=>new Promise<Response>(done=>{resolve=done}))
 render(<DesignVersionPicker projectId="p1" value="" onChange={vi.fn()} disabled={false}/>)
 const page=(n:number)=>Response.json({items:[{id:'option'+n,operation:'confirm',created_at:'2026-01-01'}],page:n,total:6})
 await act(async()=>resolve(page(1)))
 fireEvent.click(screen.getByText('下一页'))
 const select=screen.getByLabelText('关联实验设计') as HTMLSelectElement
 expect(select.options[1].value).toBe('option1')
 expect(select.disabled).toBe(true)
 await act(async()=>resolve(page(2)))
 expect(select.options[1].value).toBe('option2')
 expect(select.disabled).toBe(false)
})

it('labels figure downloads by plot and format and searches all pages without exposing keys',()=>{
 const files=['qc_missing','correlation_heatmap','distance_heatmap','expression_distribution','sample_clustering']
  .flatMap(plot=>['png','svg','tiff'].map(format=>({
   key:plot+'_'+format,format,id:plot+'-'+format,size_bytes:16,sha256:'a'.repeat(64),
   download_url:'/api/v1/projects/p1/figures/'+plot+'/'+format,
  })))
 render(<BioSpatialMembers projectId="p1" members={files}/>)
 expect(screen.getAllByRole('link')).toHaveLength(12)
 expect(screen.getByRole('link',{name:'样本距离热图.svg'}).getAttribute('href')).toBe('/api/v1/projects/p1/figures/distance_heatmap/svg')
 fireEvent.change(screen.getByRole('searchbox'),{target:{value:'样本聚类图.tiff'}})
 expect(screen.getByRole('link',{name:'样本聚类图.tiff'}).getAttribute('href')).toBe('/api/v1/projects/p1/figures/sample_clustering/tiff')
 expect(document.body.textContent).not.toMatch(/sample_clustering|分析成果\./)
})
it('keeps quantitative QC results in the pre-analysis flow',async()=>{
 vi.mocked(apiFetch).mockImplementation(async(url)=>Response.json(String(url).includes('/tables/')?{key:'sample_qc',columns:[],items:[],total:0,page:1,page_size:50}:processed))
 render(<BioAnalysisResult projectId="p1" processedId="processed1" tab="qc" qualityMode onNavigate={()=>{}}/>)
 await screen.findByText('定量分析处理结果')
 expect(screen.queryByRole('button',{name:'差异与功能分析'})).toBeNull()
 expect(screen.queryByRole('button',{name:'整理研究发现与报告'})).toBeNull()
})
const raw={...rawFixture,parser_version:'tabular_assay_import_v1',source_file_ids:['matrix','samples']}
const capability:TabularCapabilities={raw_source:raw,available:true,blockers:[],limits:{memory_bytes:2147483648},recipes:['tabular_quantitative_v1'],design_gaps:[],assay:'metabolomics',scale:{kind:'log10',unit:'log10 intensity',upstream_method:'LC-HRMS, normalized and log10',upstream_transforms:['log10'],namespace:'HMDB',reference_version:'sacurine',species_taxon_id:9606,zero_meaning:'measured_zero'},default_params:{normalization:'already_normalized',transform:'none',scaling:'none',exclude_samples:[],exclude_features:[],pca_components:3,seed:0,output_language:'en'}}
const setup:TabularSetup={id:'setup1',name:'Measured metabolites',revision:1,raw_source:raw,current_recipe_version_id:'recipe1',current_recipe:{id:'recipe1',setup_id:'setup1',version:1,revision:1,raw_source:raw,observation_map_version_id:null,design_version_id:null,recipe_code:'tabular_quantitative_v1',params:capability.default_params}}
const processed:TabularProcessed={id:'processed1',source:{kind:'bio_processed_dataset_version',schema_version:2,project_id:'p1',processed_dataset_version_id:'processed1',analysis_run_id:'run1',raw_source:raw,recipe_version_id:'recipe1',setup_id:'setup1',manifest_sha256:'a'.repeat(64),engine_version:'tabular_quantitative_v1.0.0',environment_digest:'b'.repeat(64),assay:'metabolomics',observation_level:'sample'},manifest_sha256:'a'.repeat(64),shape:{observations:8,features:3},steps:[{key:'pca',status:'not_computable',reason:'insufficient_complete_features',params:{}}],tables:[{key:'sample_qc',label:'样本QC',status:'completed',reason:null}],members:[],figures:[],manifest:{assay:'metabolomics',scale:capability.scale,summary:{raw_observations:8,retained_observations:8,excluded_observations:0,raw_features:3,retained_features:3,excluded_features:0}}}

it('creates the tabular recipe from the fixed raw version without a spatial mapping',async()=>{
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>Response.json(init?.method==='POST'?setup.current_recipe:String(url).endsWith('/setup1')?setup:capability))
 const nav=vi.fn();render(<BioNewAnalysis projectId="p1" source={raw} onNavigate={nav}/>)
 fireEvent.click(await screen.findByText('新建定量分析配置'))
 await waitFor(()=>expect(nav).toHaveBeenCalledWith({view:'bio-analysis-setup',fileId:'',setupId:'setup1'}))
 const body=JSON.parse(String(vi.mocked(apiFetch).mock.calls.find(c=>c[1]?.method==='POST')?.[1]?.body))
 expect(body).toMatchObject({recipe_code:'tabular_quantitative_v1',raw_source:raw,observation_map_version_id:null,params:capability.default_params})
 expect(body.params).not.toHaveProperty('in_tissue_only')
})
it('preserves a frozen log scale while allowing final start to save a changed recipe',async()=>{
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>Response.json(init?.method==='POST'?{...setup.current_recipe,version:2}:String(url).includes('/bio-analysis-capabilities')?capability:setup))
 render(<BioAnalysisSetup projectId="p1" setupId="setup1" onNavigate={()=>{}}/>)
 await screen.findByText('定量分析配置')
 const transform=await screen.findByLabelText('数值变换') as HTMLSelectElement
 await waitFor(()=>expect(transform.disabled).toBe(true))
 expect(transform.value).toBe('none')
 expect(Array.from(transform.options).map(option=>option.value)).not.toContain('log1p')
 fireEvent.change(screen.getByLabelText('排除样本 ID（每行一个）'),{target:{value:'sample-outlier'}})
 expect((screen.getByText('开始分析') as HTMLButtonElement).disabled).toBe(false)
 fireEvent.click(screen.getByText('保存新配方版本'))
 await waitFor(()=>expect(vi.mocked(apiFetch).mock.calls.some(c=>c[1]?.method==='POST')).toBe(true))
 const body=JSON.parse(String(vi.mocked(apiFetch).mock.calls.find(c=>c[1]?.method==='POST')?.[1]?.body))
 expect(body).toMatchObject({recipe_code:'tabular_quantitative_v1',expected_revision:1,params:{exclude_samples:['sample-outlier'],transform:'none'}})
 expect(screen.queryByText('空间位点和组织片段不能作为独立供者。标记基因仅提示与区域或聚类的探索性关联。')).toBeNull()
})
it('offers an explicit counts-only ln(1+x) display transform and saves its fixed offset',async()=>{
 const counts={...capability,assay:'bulk_rna_counts',scale:{...capability.scale,kind:'raw_counts'},default_params:{...capability.default_params,normalization:'display_library_size',log1p_offset:1}}
 const initial={...setup,current_recipe:{...setup.current_recipe,params:counts.default_params}}
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>Response.json(init?.method==='POST'?{...initial.current_recipe,id:'recipe2'}:String(url).includes('/bio-analysis-capabilities')?counts:initial))
 render(<BioAnalysisSetup projectId="p1" setupId="setup1" onNavigate={()=>{}}/>);expect(await screen.findByRole('option',{name:'ln(1+x)'})).toHaveProperty('value','log1p')
 fireEvent.change(screen.getByLabelText('数值变换'),{target:{value:'log1p'}});expect(screen.getByText(/显式 counts 展示变换 ln/)).toBeTruthy()
 fireEvent.click(screen.getByText('保存新配方版本'));await waitFor(()=>expect(vi.mocked(apiFetch).mock.calls.some(c=>c[1]?.method==='POST')).toBe(true))
 const body=JSON.parse(String(vi.mocked(apiFetch).mock.calls.find(c=>c[1]?.method==='POST')?.[1]?.body));expect(body.params).toMatchObject({transform:'log1p',log1p_offset:1,normalization:'display_library_size'})
})
it('shows sample QC, unavailable PCA and the actual quantitative layers without spatial controls',async()=>{
 vi.mocked(apiFetch).mockImplementation(async(url)=>Response.json(String(url).includes('/tables/')?{key:'sample_qc',columns:['sample_id','missing_count'],items:[{sample_id:'S1',missing_count:1}],total:1,page:1,page_size:50}:processed))
 render(<BioAnalysisResult projectId="p1" processedId="processed1" tab="qc" onNavigate={()=>{}}/>)
 await screen.findByText('定量分析处理结果')
 expect(screen.queryByText('S1')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'结果表'}))
 expect(await screen.findByText('S1')).toBeTruthy()
 expect(screen.getAllByText('完整特征数量不足').length).toBeGreaterThan(0)
 fireEvent.click(screen.getByRole('button',{name:'矩阵预览'}))
 const options=Array.from((screen.getByLabelText('矩阵数据层') as HTMLSelectElement).options).map(o=>o.value)
 expect(options).toEqual(['analysis','display'])
 expect(screen.queryByText('空间与人工注释')).toBeNull()
 expect(screen.queryByText('探索性 marker')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'查看报告材料与费用'}))
 const report=vi.mocked(apiFetch).mock.calls.find(([url])=>String(url).endsWith('/bio-reader-reports/prepare'))
 expect(JSON.parse(String(report?.[1]?.body)).selection).toEqual({
  kind:'processed',processed_version_id:processed.id,annotation_version_id:null,figure_version_ids:[],
 })
})

it('shows B03 QC metrics, explicit normalized/VST layers, heatmap outputs and manual outlier review',async()=>{
 const b03={...processed,source:{...processed.source,recipe_version_id:'recipe1',setup_id:'setup1'},manifest:{...processed.manifest,layers:{raw:'raw_counts',filtered:'filtered_counts',normalized:'normalized_counts',vst:'vst'},
  summary:{raw_observations:4,retained_observations:4,excluded_observations:0,raw_features:3,retained_features:3,excluded_features:0,
   qc_metrics:{total_counts:{S1:100,S2:200},detected_features:{S1:2,S2:3},zero_fraction:{S1:0.2,S2:0.1},expression_distribution:{quantiles:{p50:2,p90:8}}},
   outlier_advisories:[{sample_id:'S2',reasons:['library_size_low']}],
   layers:{raw:'raw_counts',filtered:'filtered_counts',normalized:'normalized_counts',vst:'vst'},analysis_object:{format:'paperassist_tabular_object_v1',round_trip:'verified'}}},
  tables:[{key:'sample_qc',label:'样本 QC',status:'completed',reason:null}],
  figures:[{id:'corr',config:{kind:'sample_correlation_heatmap',title:'样本相关性热图'},members:[]},{id:'dist',config:{kind:'expression_distribution',title:'表达分布'},members:[]}]} as TabularProcessed
 vi.mocked(apiFetch).mockImplementation(async(url)=>Response.json(String(url).includes('/tables/')?{key:'sample_qc',columns:[],items:[],total:0,page:1,page_size:50}:b03))
 const nav=vi.fn();render(<BioAnalysisResult projectId="p1" processedId="processed1" tab="qc" onNavigate={nav}/>)
 await screen.findByText('定量分析处理结果')
 expect(screen.getAllByText('总计数').length).toBe(2)
 expect(screen.getAllByText('检测特征数').length).toBe(2)
 expect(screen.getAllByText('零比例').length).toBe(2)
 expect(screen.getByText('表达分布')).toBeTruthy()
 expect(screen.queryByText('样本表达分布图')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'图表预览'}))
 expect(screen.getByText('样本表达分布图')).toBeTruthy()
 expect(screen.getAllByRole('button',{name:'打开固定单图版本'})).toHaveLength(1)
 expect(screen.getByText('样本相关性热图')).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'QC 概况'}))
 expect(within(screen.getByRole('region',{name:'矩阵层语义'})).getByText('VST')).toBeTruthy()
 expect(screen.getByText('疑似异常样本')).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'进入人工排除'}))
 expect(nav).toHaveBeenCalledWith({view:'bio-analysis-setup',fileId:'',setupId:'setup1'})
})

it('opens the paginated sample QC table for a result with a compact Bulk summary',async()=>{
 const bulk={
  ...processed,
  source:{...processed.source,assay:'bulk_rna_counts'},
  manifest:{...processed.manifest,summary:{sample_qc_table:'sample_qc'}},
  tables:[{key:'samples',label:'samples',status:'completed',reason:null},...processed.tables],
 } as TabularProcessed
 vi.mocked(apiFetch).mockImplementation(async(url)=>Response.json(String(url).includes('/tables/')
  ?{key:'sample_qc',columns:['sample_id','total_counts'],items:[{sample_id:'S1',total_counts:123}],total:1,page:1,page_size:50}:bulk))
 render(<BioAnalysisResult projectId="p1" processedId="processed1" tab="qc" onNavigate={()=>{}}/>)
 expect(await screen.findByText('可在结果表中分页查看样本质控明细。')).toBeTruthy()
 expect(vi.mocked(apiFetch).mock.calls.some(call=>String(call[0]).includes('/tables/sample_qc?'))).toBe(false)
 fireEvent.click(screen.getByRole('button',{name:'结果表'}))
 expect(await screen.findByText('123')).toBeTruthy()
 expect(vi.mocked(apiFetch).mock.calls.some(call=>String(call[0]).includes('/tables/sample_qc?'))).toBe(true)
 expect(screen.queryByRole('button',{name:'查看固定 QC/PCA 预览'})).toBeNull()
})
it.each([
 ['qc','sample_qc','样本质控','qc_missing_data','样本缺失比例数据.json'],
 ['embedding','pca_scores','样本 PCA 得分','pca_data','样本 PCA 图数据.json'],
] as const)('shows saved %s tables and plot data on the regular results page',async(tab,key,title,dataKey,filename)=>{
 const path='/api/v1/projects/p1/bio-processed-datasets/processed1/members/plot-data/download'
 const bulk={...processed,source:{...processed.source,assay:'bulk_rna_counts'},
  tables:[...(tab==='embedding'?[{key:'pca_feature_selection',label:'PCA 特征选择',status:'completed',reason:null}]:[]),
   {key,label:title,status:'completed',reason:null}],
  members:[{id:'plot-data',key:dataKey,format:'json',sha256:'a'.repeat(64),size_bytes:10,download_url:path},
   {id:'private',key:'pca_tool_versions',format:'json',sha256:'b'.repeat(64),size_bytes:10,download_url:path.replace('plot-data','private')}],
 }
 vi.mocked(apiFetch).mockImplementation(async(url)=>Response.json(String(url).includes(`/tables/${key}?`)
  ?{key,columns:['sample_id'],items:[{sample_id:'S1'}],total:1,page:1,page_size:50}:bulk))
 render(<BioAnalysisResult projectId="p1" processedId="processed1" tab={tab} onNavigate={()=>{}}/>)
 if(tab==='qc')fireEvent.click(await screen.findByRole('button',{name:'结果表'}))
 const table=await screen.findByRole('table',{name:title})
 expect(within(table).getByText('S1')).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'结果文件'}))
 expect(screen.getByRole('link',{name:filename}).getAttribute('href')).toBe(path)
 expect(screen.queryByRole('link',{name:'分析记录.json'})).toBeNull()
 expect(screen.queryByRole('button',{name:'查看固定 QC/PCA 预览'})).toBeNull()
})
it('keeps an uncomputed PCA result uncomputed in the normal tab',async()=>{
 const bulk={...processed,source:{...processed.source,assay:'bulk_rna_counts'},
  tables:[{key:'pca_scores',label:'pca_scores',status:'not_computable',reason:'insufficient_complete_features'}]}
 vi.mocked(apiFetch).mockImplementation(async()=>Response.json(bulk))
 render(<BioAnalysisResult projectId="p1" processedId="processed1" tab="embedding" onNavigate={()=>{}}/>)
 expect(await screen.findByText('条件不足，未计算此结果表。')).toBeTruthy()
 expect(screen.queryByRole('link',{name:'样本 PCA 图数据.json'})).toBeNull()
 expect(screen.queryByText('PCA 用于探索样本分布，组间差异需另行检验。')).toBeNull()
})
it('opens a nonspatial raw version without requesting coordinates or calling its values raw counts',async()=>{
 vi.mocked(apiFetch).mockImplementation(async(url)=>Response.json(String(url).includes('/bio-analysis-capabilities')?capability:{id:'v1',dataset_id:'d1',version:1,manifest_sha256:'a'.repeat(64),shape:{features:3,observations:8,stored_entries:24},checks:[],members:[],source:raw,summary:{assay:'metabolomics',scale:capability.scale}}))
 render(<BioDatasetDetail projectId="p1" datasetId="d1" versionId="v1" onNavigate={()=>{}}/>)
 await screen.findByText('新建定量分析配置')
 expect(screen.queryByText(/原始 counts 固定保存/)).toBeNull()
 expect(vi.mocked(apiFetch).mock.calls.some(call=>String(call[0]).includes('coordinate'))).toBe(false)
})
it('opens a fixed quantitative figure deep link with its source and downloads',async()=>{
 const figure={id:'figure-tabular',root_id:'figure-root',version:1,processed_source:processed.source,annotation_version_id:null,config:{kind:'qc_missing',title:'Sample missing values',output_language:'en'},manifest_sha256:'c'.repeat(64),members:[]}
 vi.mocked(apiFetch).mockImplementation(async(url)=>Response.json(String(url).includes('/bio-figures/')?figure:processed))
 const nav=vi.fn();render(<BioFigureDetail projectId="p1" figureId="figure-tabular" onNavigate={nav}/>)
 await screen.findByText('此图来自已保存的定量分析。')
 fireEvent.click(screen.getByText('查看来源处理版本与方法'))
 expect(nav).toHaveBeenCalledWith({view:'bio-result',fileId:'',processedId:'processed1',tab:'methods'})
 expect(screen.queryByText('空间基因表达')).toBeNull()
 expect(vi.mocked(apiFetch).mock.calls.filter(call=>call[1]?.method==='POST')).toHaveLength(0)
})
it('resolves a restored recipe request from another setup by navigating to its original setup',async()=>{
 sessionStorage.setItem('paperassist.bio-request.v1:owner1:p1:recipe','1a234567-1234-1234-1234-123456789abc')
 vi.mocked(apiFetch).mockImplementation(async(url)=>Response.json(String(url).includes('/bio-requests/')?{kind:'recipe',id:'recipe-other',root_id:'setup-other',request_digest:'e'.repeat(64)}:String(url).includes('capabilities')?capability:setup))
 const nav=vi.fn();render(<BioAnalysisSetup projectId="p1" setupId="setup1" onNavigate={nav}/>)
 await screen.findByText('定量分析配置');fireEvent.click(screen.getByText('按原请求身份核对'))
 await waitFor(()=>expect(nav).toHaveBeenCalledWith({view:'bio-analysis-setup',fileId:'',setupId:'setup-other'}))
 expect(vi.mocked(apiFetch).mock.calls.filter(call=>call[1]?.method==='POST')).toHaveLength(0)
})
it('allows explicit recovery when a concurrent recipe advances past the saved version',async()=>{
 let saved=false
 const newer={...setup,revision:3,current_recipe_version_id:'recipe3',current_recipe:{...setup.current_recipe,id:'recipe3',version:3,revision:3,params:{...capability.default_params,pca_components:4}}}
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{
  if(init?.method==='POST'){saved=true;return Response.json(String(url).endsWith('/bio-analysis-runs')?{id:'run3'}:{...setup.current_recipe,id:'recipe2',version:2,revision:2})}
  return Response.json(String(url).includes('capabilities')?capability:saved?newer:setup)
 })
 render(<BioAnalysisSetup projectId="p1" setupId="setup1" onNavigate={()=>{}}/>)
 await screen.findByText('定量分析配置');fireEvent.change(screen.getByLabelText('PCA 成分数'),{target:{value:'5'}});fireEvent.click(screen.getByText('保存新配方版本'))
 const recover=await screen.findByText('核对并采用当前配方版本')
 expect((screen.getByText('开始分析') as HTMLButtonElement).disabled).toBe(true)
 fireEvent.click(recover);await waitFor(()=>expect((screen.getByText('开始分析') as HTMLButtonElement).disabled).toBe(false))
 expect((screen.getByLabelText('PCA 成分数') as HTMLInputElement).value).toBe('4')
 fireEvent.click(screen.getByText('开始分析'))
 await waitFor(()=>expect(vi.mocked(apiFetch).mock.calls.some(call=>String(call[0]).endsWith('/bio-analysis-runs')&&call[1]?.method==='POST')).toBe(true))
 expect(JSON.parse(String(vi.mocked(apiFetch).mock.calls.find(call=>String(call[0]).endsWith('/bio-analysis-runs'))?.[1]?.body))).toMatchObject({recipe_version_id:'recipe3',expected_setup_revision:3})
})
it('navigates from a quantitative result figure to its fixed detail page',async()=>{
 const result={...processed,figures:[{id:'qc-figure',config:{kind:'qc_missing',title:'Missing values'},members:[]}]}
 vi.mocked(apiFetch).mockImplementation(async(url)=>Response.json(String(url).includes('/tables/')?{key:'sample_qc',columns:[],items:[],total:0,page:1,page_size:50}:result))
 const nav=vi.fn();render(<BioAnalysisResult projectId="p1" processedId="processed1" tab="qc" onNavigate={nav}/>)
 fireEvent.click(await screen.findByRole('button',{name:'图表预览'}))
 fireEvent.click(await screen.findByText('打开固定单图版本'))
 expect(nav).toHaveBeenCalledWith({view:'bio-figure',fileId:'',figureId:'qc-figure'})
})
it.each([
 ['bulk_rna_counts','qc_missing','qc_missing'],
 ['bulk_rna_counts','expression_distribution','qc_ecdf'],
 ['normalized_expression','expression_distribution','qc_ecdf'],
 ['normalized_expression','pca','pca_scores'],
 ['bulk_rna_counts','sample_clustering','sample_clustering'],
 ['bulk_rna_counts','correlation_heatmap','sample_correlation'],
 ['bulk_rna_counts','distance_heatmap','sample_distance'],
])('opens the correct plotting settings for %s %s',async(assay,kind,bulkPanel)=>{
 const figure={id:'default-plot',root_id:'default-plot',version:1,processed_source:{...processed.source,assay},
  config:{kind,output_language:'en'},members:[],manifest_sha256:'c'.repeat(64)}
 vi.mocked(apiFetch).mockResolvedValue(Response.json(figure))
 const nav=vi.fn();render(<BioFigureDetail projectId="p1" figureId={figure.id} onNavigate={nav}/>)
 fireEvent.click(await screen.findByRole('button',{name:'调整此图的绘图参数'}))
 expect(nav).toHaveBeenCalledWith({view:'bio-insight-result',fileId:'',processedId:'processed1',bulkPanel})
})
it('preserves quantitative recipe drafts across modules and keeps save actions outside the scroll area',async()=>{
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(String(url).includes('/research-designs')?{items:[],total:0}:String(url).includes('capabilities')?capability:setup))
 render(<BioAnalysisSetup projectId="p1" setupId="setup1" onNavigate={()=>{}}/>)
 const input=await screen.findByLabelText('PCA 成分数')
 fireEvent.change(input,{target:{value:'7'}})
 fireEvent.click(screen.getByRole('button',{name:'能力与来源'}))
 expect(screen.queryByRole('region',{name:'分析参数'})).toBeNull()
 expect(screen.getByRole('region',{name:'能力与来源'})).toBeTruthy()
 const save=screen.getByRole('button',{name:'保存新配方版本'})
 expect(save.closest('.module-view-content')).toBeNull()
 expect((save as HTMLButtonElement).disabled).toBe(false)
 expect((screen.getByRole('button',{name:'开始分析'}) as HTMLButtonElement).disabled).toBe(false)
 fireEvent.click(screen.getByRole('button',{name:'分析参数'}))
 expect((screen.getByLabelText('PCA 成分数') as HTMLInputElement).value).toBe('7')
 expect(document.querySelector('details,summary')).toBeNull()
})
it('selects a readable experimental design version and sends its exact internal identity',async()=>{
 const designs=[{id:'design-internal-uuid',version:3,operation:'confirm',created_at:'2026-11-05T00:00:00Z'}]
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>Response.json(init?.method==='POST'?setup.current_recipe:String(url).includes('/research-designs')?{items:designs,total:1}:String(url).includes('capabilities')?capability:setup))
 render(<BioAnalysisSetup projectId="p1" setupId="setup1" onNavigate={()=>{}}/>)
 fireEvent.click(await screen.findByRole('button',{name:'实验设计'}))
 const design=await screen.findByLabelText('关联实验设计')
 await screen.findByRole('option',{name:/已确认 · /})
 expect(screen.queryByText('design-internal-uuid')).toBeNull()
 fireEvent.change(design,{target:{value:'design-internal-uuid'}})
 fireEvent.click(screen.getByRole('button',{name:'保存新配方版本'}))
 await waitFor(()=>expect(vi.mocked(apiFetch).mock.calls.some(([,init])=>init?.method==='POST')).toBe(true))
 const call=vi.mocked(apiFetch).mock.calls.find(([,init])=>init?.method==='POST')
 expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({design_version_id:'design-internal-uuid',expected_revision:1,raw_source:raw})
})

it('starts from the fixed raw version with edited parameters and no intermediate setup page',async()=>{
 const nav=vi.fn(),posts:{url:string;body:Record<string,unknown>}[]=[]
 const params={...capability.default_params,pca_components:5}
 const recipe={...setup.current_recipe,params}
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{
  if(init?.method==='POST'){
   posts.push({url:String(url),body:JSON.parse(String(init.body))})
   return Response.json(String(url).endsWith('/bio-analysis-setups')?recipe:{id:'run1'})
  }
  return Response.json(String(url).endsWith('/setup1')?{...setup,current_recipe:recipe}:capability)
 })
 const props={projectId:'p1',source:raw,onNavigate:nav}
 const page=render(<BioNewAnalysis {...props}/>)
 fireEvent.change(await screen.findByLabelText('PCA 成分数'),{target:{value:'5'}})
 expect(posts).toEqual([])
 const start=screen.getByRole('button',{name:'开始分析'})
 fireEvent.click(start)
 fireEvent.click(start)
 await waitFor(()=>expect(nav).toHaveBeenCalledWith({view:'bio-analysis',fileId:'',runId:'run1'}))
 expect(nav).toHaveBeenCalledTimes(1)
 expect(posts).toHaveLength(2)
 expect(posts[0]).toMatchObject({url:'/api/v1/projects/p1/bio-analysis-setups',body:{raw_source:raw,params,expected_revision:0}})
 expect(posts[1]).toEqual({url:'/api/v1/projects/p1/bio-analysis-runs',body:{raw_source:raw,recipe_version_id:'recipe1',expected_setup_revision:1}})
 page.unmount()
 render(<BioNewAnalysis {...props}/>)
 await waitFor(()=>expect(screen.getByLabelText('PCA 成分数')).toHaveProperty('value','5'))
 fireEvent.click(screen.getByRole('button',{name:'开始分析'}))
 await waitFor(()=>expect(nav).toHaveBeenCalledTimes(2))
 expect(posts).toHaveLength(3)
 expect(posts[2]).toEqual(posts[1])
})

it('does not start or remember an unrelated setup after a new quantitative save',async()=>{
 const nav=vi.fn()
 const api=vi.mocked(apiFetch).mockImplementation(async(_url,init)=>Response.json(init?.method==='POST'?
  {...setup.current_recipe,raw_source:{...raw,dataset_version_id:'other'}}:capability))
 render(<BioNewAnalysis projectId="p1" source={raw} onNavigate={nav}/>)
 fireEvent.click(await screen.findByRole('button',{name:'开始分析'}))
 expect(await screen.findByText('固定来源身份不匹配，请重新打开。')).toBeTruthy()
 expect(nav).not.toHaveBeenCalled()
 expect(api.mock.calls.filter(([,i])=>i?.method==='POST')).toHaveLength(1)
 expect(sessionStorage.length).toBe(0)
})
