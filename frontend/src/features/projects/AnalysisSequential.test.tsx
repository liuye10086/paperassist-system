import {cleanup,fireEvent,render,screen,within} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import AnalysisGuide from './AnalysisGuide'
import {entryMethods} from './analysisEntryState'
import {singleCellMtxFiles} from '../bioinformatics/singleCellMtxFiles'
import type {Version} from '../research-intake/contracts'

afterEach(()=>{cleanup();sessionStorage.clear()})
const version:Version={id:'r1',version:1,operation:'save',created_at:'',sha256:'x',content:{schema_version:1,scope_items:['multiomics','candidates'].map(kind=>({id:'questionnaire.analysis.'+kind,title:kind,delivery_kind:'analysis',status:'planned'}))}}
const props={version,files:[],loading:false,error:'',filesLoading:false,filesError:'',imports:[],importsUnknown:false,importsError:'',onRefresh:vi.fn(),onReloadFiles:vi.fn(),onNavigate:vi.fn(),onFile:vi.fn()}
it('shows one starting point for the four-file single-cell workflow and resumes a matching import',()=>{
 const files=['matrix.mtx.gz','features.tsv.gz','barcodes.tsv.gz','cell_mapping.csv'].map((filename,i)=>({
   id:'f'+i,filename,file_type:'bio_component',size_bytes:1024,uploaded_at:'',error:null,parse_status:'stored' as const}))
 const matrixIds=singleCellMtxFiles(files).map(file=>file.id)
 expect(matrixIds).toEqual(['f0','f1','f2'])
 expect(singleCellMtxFiles([...files,{...files[0],id:'other'}])).toEqual([])
 const submitted={...version,operation:'confirm' as const,content:{...version.content,scope_items:['customer.type.single_cell','customer.figure.single_cell.umap','customer.delivery.word'].map(id=>({id,title:id,delivery_kind:'analysis',status:'planned'}))}}
 const act={...props,files,version:submitted,assigned:true,guidedRna:true,guidedOverview:true,quality:<p>独立质控工具</p>}
 const view=render(<AnalysisGuide {...act}/>)
 expect(screen.getByRole('button',{name:'导入并核对单细胞矩阵'})).toBeTruthy()
 expect(screen.queryByText(/matrix\.mtx\.gz/)).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'查看步骤说明'}))
 const steps=within(screen.getByRole('dialog',{name:'单细胞分析流程'}))
 expect(steps.getByText('matrix.mtx.gz + features.tsv.gz + barcodes.tsv.gz')).toBeTruthy()
 fireEvent.click(steps.getByRole('button',{name:'关闭详情'}))
 expect(screen.queryByText(/matrix\.mtx\.gz/)).toBeNull()
 expect(screen.queryByRole('button',{name:'查看 UMAP 来源'})).toBeNull()
 expect(screen.queryByRole('button',{name:/组学与生信数据/})).toBeNull()
 expect(screen.queryByText('独立质控工具')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'其他分析工具'}))
 expect(screen.getByText('独立质控工具')).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'本次任务'}))
 view.rerender(<AnalysisGuide {...act} imports={[{parser:'single_cell_import_v1',id:'import1',status:'succeeded',datasetId:'d1',versionId:'v1',fileIds:matrixIds,createdAt:''}]}/>)
 fireEvent.click(screen.getByRole('button',{name:'继续使用已发布矩阵'}))
 expect(act.onNavigate).toHaveBeenCalledWith({view:'bio-dataset',datasetId:'d1',versionId:'v1',fileId:'',intent:'single_cell_import',entry:{requirementVersionId:'r1',scopeItemId:'customer.type.single_cell'}})
})
it('focuses one saved task and separates existing analyses without new computation',()=>{
 render(<AnalysisGuide {...props}/>);
 expect(screen.getByRole('article',{name:'multiomics'})).toBeTruthy()
 expect(screen.queryByRole('article',{name:'candidates'})).toBeNull()
 expect(screen.queryByRole('button',{name:/表格数据与统计/})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'candidates'}))
 expect(screen.getByRole('article',{name:'candidates'})).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'已有分析'}))
 expect(screen.queryByRole('article',{name:'candidates'})).toBeNull()
 expect(screen.getByRole('button',{name:/统计结果/})).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'本次任务'}))
 expect(screen.getByRole('article',{name:'candidates'})).toBeTruthy()
 expect(props.onNavigate).not.toHaveBeenCalled()
})
it('restores the selected method after switching task, tool view and reopening the project',()=>{
 const next={...version,content:{...version.content,scope_items:['enrichment','candidates'].map(kind=>({
   id:'questionnaire.analysis.'+kind,title:kind,delivery_kind:'analysis',status:'planned',
 }))}}
 const guide=<AnalysisGuide {...props} version={next}/>
 const view=render(guide)
 fireEvent.change(screen.getByRole('combobox',{name:'分析方式'}),{target:{value:'gsea_prerank'}})
 fireEvent.click(screen.getByRole('button',{name:'candidates'}))
 expect(screen.queryByRole('combobox',{name:'分析方式',hidden:true})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'enrichment'}))
 expect(screen.getByRole('combobox',{name:'分析方式'})).toHaveProperty('value','gsea_prerank')
 fireEvent.click(screen.getByRole('button',{name:'已有分析'}))
 view.unmount()
 render(guide)
 expect(screen.getByRole('button',{name:'已有分析',pressed:true})).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'本次任务'}))
 expect(screen.getByRole('combobox',{name:'分析方式'})).toHaveProperty('value','gsea_prerank')
})
it('starts new table comparisons and validation with configuration rather than skipping to results',()=>{
 for(const kind of ['differential','validation'])expect(entryMethods(kind).find(m=>m.id==='table')?.navigation.view).toBe('setup')
})

it('offers the existing table workflow for the submitted Excel scope and each requested output',()=>{
 const excel='customer.type.excel_statistics'
 const scopes=[excel,'customer.analysis.excel_statistics.descriptive','customer.analysis.excel_statistics.comparison',
   'customer.figure.excel_statistics.boxplot','customer.delivery.word']
 const submitted:Version={...version,id:'excel-version',operation:'confirm',content:{schema_version:1,
   scope_items:scopes.map(id=>({id,title:id,delivery_kind:'analysis',status:'planned'}))}}
 const navigate=vi.fn()
 const view=render(<AnalysisGuide {...props} assigned version={submitted} onNavigate={navigate}/>)
 const panel=within(screen.getByRole('article',{name:'普通 Excel 统计'}))
 expect(screen.queryByRole('button',{name:'进入 Bulk RNA-seq 工作流'})).toBeNull()
 for(const [name,index,destination,intent] of [
   ['配置表格统计',0,'setup','table'],['配置描述统计',1,'setup','table'],['配置组间比较',2,'setup','table'],
   ['打开表格图表工作台',3,'figure','figure'],['打开表格报告',4,'report','report'],
 ] as const){
   fireEvent.click(panel.getByRole('button',{name}))
   expect(navigate).toHaveBeenLastCalledWith({view:destination,intent,fileId:'',entry:{requirementVersionId:'excel-version',scopeItemId:scopes[index]}})
 }
 view.rerender(<AnalysisGuide {...props} assigned version={submitted} scopeId={scopes[1]} onNavigate={navigate}/>)
 expect(screen.getByRole('button',{name:'配置描述统计'})).toBeTruthy()
 expect(screen.queryByRole('button',{name:'配置组间比较'})).toBeNull()
})
it('asks for an analysis method before deciding that source material is missing',()=>{
 const differential={...version,content:{...version.content,scope_items:[{id:'questionnaire.analysis.differential',title:'差异分析',delivery_kind:'analysis' as const,status:'planned' as const}]}}
 render(<AnalysisGuide {...props} version={differential} onRequirements={vi.fn()}/>);
 expect(screen.getByText('需选择分析方式')).toBeTruthy()
 expect(screen.queryByRole('button',{name:'补充材料关联'})).toBeNull()
 expect(screen.getByRole('button',{name:'进入配置'})).toHaveProperty('disabled',true)
 fireEvent.change(screen.getByLabelText('分析方式'),{target:{value:'table'}})
 expect(screen.getByRole('button',{name:'补充材料关联'})).toHaveProperty('disabled',false)
})

it('keeps bioinformatics history reachable independently of the current task',()=>{
 const navigate=vi.fn();render(<AnalysisGuide {...props} onNavigate={navigate}/>);
 fireEvent.click(screen.getByRole('button',{name:'已有分析'}))
 fireEvent.click(screen.getByRole('button',{name:/生信计划与运行/}))
 expect(navigate).toHaveBeenCalledWith({view:'bio-insight-plan',fileId:''})
})

it('routes both submitted RNA assays and their selected outputs from the same requirement',()=>{
 const scopes=[
  ['customer.type.single_cell','单细胞 RNA 测序数据分析'],
  ['customer.analysis.single_cell.differential','单细胞差异表达'],
  ['customer.analysis.single_cell.pseudotime','单细胞拟时分析'],
  ['customer.figure.single_cell.umap','单细胞 UMAP'],
  ['customer.type.bulk','RNA 转录组学分析（Bulk RNA-seq）'],
  ['customer.analysis.bulk.enrichment','Bulk 富集'],
  ['customer.figure.bulk.volcano','Bulk 火山图'],
  ['customer.delivery.word','Word 报告'],
  ['customer.delivery.package','交付包'],
 ]
 const submitted:Version={...version,id:'submitted',operation:'confirm',content:{...version.content,scope_items:scopes.map(([id,title])=>({id,title,delivery_kind:'analysis',status:'planned'}))}}
 const navigate=vi.fn(),deliveries=vi.fn()
 render(<AnalysisGuide {...props} assigned version={submitted} onNavigate={navigate} onDeliveries={deliveries}/>)
 const single=within(screen.getByRole('article',{name:'单细胞 RNA 测序数据分析'}))
 const bulk=within(screen.getByRole('article',{name:'RNA 转录组学分析（Bulk RNA-seq）'}))
 const check=(panel:ReturnType<typeof within>,name:string,scopeItemId:string,expected:Record<string,unknown>)=>{
  fireEvent.click(panel.getByRole('button',{name}))
  expect(navigate).toHaveBeenLastCalledWith({fileId:'',entry:{requirementVersionId:'submitted',scopeItemId},...expected})
 }
 check(single,'导入并核对单细胞矩阵','customer.type.single_cell',{view:'bio-datasets',intent:'single_cell_import'})
 check(single,'配置单细胞差异表达','customer.analysis.single_cell.differential',{view:'bio-insights',intent:'single_cell_differential'})
 check(single,'核对拟时分析前提','customer.analysis.single_cell.pseudotime',{view:'bio-datasets',intent:'single_cell_results'})
 check(single,'查看 UMAP 来源','customer.figure.single_cell.umap',{view:'bio-datasets',intent:'single_cell_results'})
 check(single,'准备单细胞 Word','customer.delivery.word',{view:'bio-datasets',intent:'single_cell_results'})
 check(bulk,'进入 Bulk RNA-seq 工作流','customer.type.bulk',{view:'bulk-workflow',bulkView:'design'})
 check(bulk,'核对 Bulk 富集来源','customer.analysis.bulk.enrichment',{view:'bulk-workflow',bulkView:'functional'})
 check(bulk,'查看 Bulk 火山图来源','customer.figure.bulk.volcano',{view:'bulk-workflow',bulkView:'differential'})
 check(bulk,'准备 Bulk Word','customer.delivery.word',{view:'bulk-workflow',bulkView:'delivery'})
 fireEvent.click(screen.getByRole('button',{name:'打开分析交付'}))
 expect(deliveries).toHaveBeenCalledOnce()
 expect(screen.queryByRole('button',{name:'进入配置'})).toBeNull()
})

it('carries the sole ready Excel file through setup, figure and report entry only when unambiguous',()=>{
 const file={id:'known',filename:'study.xlsx',file_type:'xlsx',size_bytes:1024,uploaded_at:'',error:null,parse_status:'parsed' as const}
 const submitted:Version={...version,operation:'confirm',content:{schema_version:1,scope_items:[
   'customer.type.excel_statistics','customer.analysis.excel_statistics.descriptive',
   'customer.analysis.excel_statistics.comparison','customer.figure.excel_statistics.boxplot','customer.delivery.word',
 ].map(id=>({id,title:id,delivery_kind:'analysis',status:'planned'}))}}
 const navigate=vi.fn()
 const data={...props,version:submitted,assigned:true,onNavigate:navigate,files:[file]}
 const view=render(<AnalysisGuide {...data}/>)
 function open(name:string,fileId:string){
   fireEvent.click(screen.getByRole('button',{name}))
   expect(navigate).toHaveBeenLastCalledWith(expect.objectContaining({fileId,entry:expect.objectContaining({requirementVersionId:'r1'})}))
 }
 for(const name of ['配置表格统计','配置描述统计','配置组间比较','打开表格图表工作台','打开表格报告'])open(name,'known')
 view.rerender(<AnalysisGuide {...data} version={{...submitted,material_refs:[{file_id:'deleted',purpose:'data',availability:'provided'}]}}/>)
 open('配置描述统计','')
 for(const partial of [{files:[file,{...file,id:'other'}]},{filesLoading:true},{filesError:'offline'},
   {files:[file,{...file,id:'other',parse_status:'parsing' as const}]},{files:[{...file,parse_status:'failed' as const}]}]){
   view.rerender(<AnalysisGuide {...data} {...partial}/>);open('配置描述统计','')
 }
})

it('offers external-material requests to the project owner while assigned analysts keep the formal request path', () => {
 const onNavigate = vi.fn()
 const view = render(<AnalysisGuide {...props} projectId="p1" onNavigate={onNavigate}/>)
 fireEvent.click(screen.getByRole('button',{name:'已有分析'}))
 fireEvent.click(screen.getByRole('button',{name:'从外部材料补充统计需求'}))
 expect(onNavigate).toHaveBeenCalledWith({view:'research-request',fileId:''})
 view.rerender(<AnalysisGuide {...props} projectId="p1" assigned onNavigate={onNavigate}/>)
 fireEvent.click(screen.getByRole('button',{name:'已有分析'}))
 expect(screen.queryByRole('button',{name:'从外部材料补充统计需求'})).toBeNull()
})

it('hands only the requested statistical targets to the assigned analyst with their original IDs',()=>{
  const scopes=['customer.type.excel_statistics',...['paired','correlation','regression','roc','survival']
    .map(key=>'customer.analysis.excel_statistics.'+key)]
  const submitted:Version={...version,id:'visits',operation:'confirm',content:{schema_version:1,
    scope_items:scopes.map(id=>({id,title:id,delivery_kind:'analysis',status:'planned'}))}}
  const navigate=vi.fn()
  render(<AnalysisGuide {...props} assigned version={submitted} onNavigate={navigate}/>)
  const panel=within(screen.getByRole('article',{name:'普通 Excel 统计'}))
  expect(panel.queryByRole('button',{name:'配置组间比较'})).toBeNull()
  const actions=['配置配对分析','配置相关性分析','配置回归分析','配置 ROC 分析','配置生存分析']
  actions.forEach((name,i)=>{
    fireEvent.click(panel.getByRole('button',{name}))
    expect(navigate).toHaveBeenLastCalledWith({view:'setup',intent:'table',fileId:'',
      entry:{requirementVersionId:'visits',scopeItemId:scopes[i+1]}})
  })
})
