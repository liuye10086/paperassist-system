import {afterEach,expect,it,vi} from 'vitest'
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react'
import {apiFetch} from '../../shared/api/client'
import BioAnalysisResult from './BioAnalysisResult'
import BioAnnotationEditor,{BioAnnotationDetail} from './BioAnnotationEditor'
import {capabilitiesFixture,processedFixture,rawFixture} from './spatialFixtures'
import {fixedContext,fixedExports} from '../bio-reader-reports/testFixtures'
vi.mock('../../shared/api/client',()=>({apiFetch:vi.fn(),getApiUserId:()=> 'owner1',onApiSessionChanged:()=>()=>{}}))
vi.mock('../../shared/components/ProjectDownloadLink',()=>({default:({href,children}:{href:string;children:React.ReactNode})=><a href={href}>{children}</a>}))
const result={...processedFixture,manifest:{assay:'single_cell',params:capabilitiesFixture.default_params}}
const annotation={id:'annv1',set_id:'ann1',name:'My labels',version:1,revision:1,raw_source:rawFixture,processed_dataset_version_id:'processed1',labels:[{id:'label1',name:'T cell',status:'proposed',note:'',cluster_ids:['0'],cell_ids:[]}],regions:[],evidence:[],checks:[],assignments:[],overlap_policy:'ambiguity'}
afterEach(()=>{cleanup();vi.clearAllMocks();sessionStorage.clear()})
it('saves explicit cells with uncertain and manual evidence without starting base computation or drawing regions',async()=>{
 vi.mocked(apiFetch).mockImplementation(async()=>Response.json(annotation))
 render(<BioAnnotationEditor projectId="p1" result={result} onNavigate={()=>{}}/>)
 expect(screen.queryByText('添加多边形区域')).toBeNull()
 fireEvent.click(screen.getByText('添加人工标签'))
 fireEvent.change(screen.getByLabelText('标签名称 1'),{target:{value:'Uncertain T'}})
 fireEvent.change(screen.getByLabelText('标签状态'),{target:{value:'uncertain'}})
 fireEvent.change(screen.getByLabelText('cell ID 列表 1'),{target:{value:'library:AA\nlibrary:BB'}})
 fireEvent.click(screen.getByText('添加标签依据'))
 fireEvent.change(screen.getByLabelText('依据类型'),{target:{value:'manual'}})
 fireEvent.change(screen.getByLabelText('依据与解释范围'),{target:{value:'研究者根据表达判断，待核对'}})
 fireEvent.click(screen.getByText('保存人工注释新版本'))
 await waitFor(()=>expect(vi.mocked(apiFetch).mock.calls.some(c=>c[1]?.method==='POST')).toBe(true))
 const posts=vi.mocked(apiFetch).mock.calls.filter(c=>c[1]?.method==='POST')
 expect(posts).toHaveLength(1);expect(posts[0][0]).toBe('/api/v1/projects/p1/bio-annotation-sets')
 expect(JSON.parse(String(posts[0][1]?.body))).toMatchObject({labels:[{status:'uncertain',cell_ids:['library:AA','library:BB']}],evidence:[{kind:'manual',note:'研究者根据表达判断，待核对'}],regions:[]})
})
it('shows current manual annotations, edits fixed versions and selects a label version for Word',async()=>{
 const navigate=vi.fn()
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(String(url).endsWith('/annotations')?{items:[annotation]}:String(url).endsWith('/annotation-runs')?{items:[]}:String(url).endsWith('/bio-single-cell-references')?{items:[]}:result))
 render(<BioAnalysisResult projectId="p1" processedId="processed1" tab="spatial" onNavigate={navigate}/>)
 expect(await screen.findByRole('button',{name:'细胞注释与亚群'})).toBeTruthy()
 expect(await screen.findByRole('option',{name:'My labels'})).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'编辑 My labels'}))
 expect(navigate).toHaveBeenCalledWith({view:'bio-annotation',fileId:'',annotationSetId:'ann1',annotationVersionId:'annv1'})
 fireEvent.change(screen.getByLabelText('报告使用的人工标签'),{target:{value:'annv1'}})
 const panel=screen.getByRole('region',{name:'带人工标签的报告'})
 fireEvent.click(within(panel).getByRole('button',{name:'查看报告材料与费用'}))
 await waitFor(()=>expect(vi.mocked(apiFetch).mock.calls.some(([url])=>String(url).endsWith('/bio-reader-reports/prepare'))).toBe(true))
 const post=vi.mocked(apiFetch).mock.calls.find(([url])=>String(url).endsWith('/bio-reader-reports/prepare'))
 expect(JSON.parse(String(post?.[1]?.body)).selection).toEqual({
  kind:'processed',processed_version_id:'processed1',annotation_version_id:'annv1',figure_version_ids:[],
 })
})
it('starts only an explicit child subset with a frozen parent source and navigates to its existing run',async()=>{
 const navigate=vi.fn()
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>Response.json(init?.method==='POST'?{id:'childrun',task:{id:'childtask'}}:String(url).endsWith('/annotations')||String(url).endsWith('/annotation-runs')||String(url).endsWith('/bio-single-cell-references')?{items:[]}:result))
 render(<BioAnalysisResult projectId="p1" processedId="processed1" tab="spatial" onNavigate={navigate}/>)
 fireEvent.change(await screen.findByLabelText('父 cluster ID 列表'),{target:{value:'0,2'}})
 fireEvent.click(screen.getByRole('button',{name:'创建亚群并重新聚类'}))
 await waitFor(()=>expect(navigate).toHaveBeenCalledWith({view:'bio-analysis',fileId:'',runId:'childrun'}))
 const posts=vi.mocked(apiFetch).mock.calls.filter(c=>c[1]?.method==='POST')
 expect(posts).toHaveLength(1);expect(posts[0][0]).toBe('/api/v1/projects/p1/bio-single-cell-subsets')
 expect(JSON.parse(String(posts[0][1]?.body))).toMatchObject({parent_processed_source:result.source,cluster_ids:['0','2'],cell_ids:[],params:{doublet:{enabled:false},decontx:{enabled:false}}})
})
it.each(['reload','back'])('reopens the fixed historical annotation and retains the draft on %s',async(transition)=>{
 const second={...annotation,id:'annv2',name:'New labels',version:2,revision:2}
 const fixed=fixedContext({title:'Selected annotation',language:'en',selection:{
  kind:'processed',processed_version_id:'processed1',annotation_version_id:'annv1',figure_version_ids:[],
 }})
 vi.mocked(apiFetch).mockImplementation(async url=>{
  const path=String(url)
  return Response.json(path.endsWith('/context1')?fixed:path.endsWith('/reports?page=1')?fixedExports():
   path.endsWith('/annotations')?{items:[second]}:path.endsWith('/processed1')?result:{items:[]})
 })
 const page=(active:boolean)=><BioAnalysisResult projectId="p1" processedId="processed1" tab="spatial" reportContextId="context1" active={active} onNavigate={()=>{}}/>
 const first=render(page(true))
 await screen.findByRole('link',{name:/下载.*docx/})
 const panel=()=>within(screen.getByRole('region',{name:'带人工标签的报告'}))
 const edit=()=>panel().getByRole('button',{name:'编辑报告选材草稿'})
 const picker=()=>panel().getByLabelText('报告使用的人工标签')
 fireEvent.click(edit())
 fireEvent.change(picker(),{target:{value:'annv2'}})
 if(transition==='back'){
  fireEvent.click(screen.getByRole('button',{name:'新建人工注释'}))
  fireEvent.change(screen.getByLabelText('注释名称'),{target:{value:'Unsaved annotation editor'}})
  first.rerender(page(false))
  first.rerender(page(true))
  expect(screen.getByLabelText('注释名称')).toHaveProperty('value','Unsaved annotation editor')
 }else{
  first.unmount()
  render(page(true))
 }
 await screen.findByRole('region',{name:'带人工标签的报告'})
 expect(picker()).toHaveProperty('value','annv1')
 expect((await screen.findByRole('link',{name:/下载.*docx/})).getAttribute('href')).toContain('/context1/reports/formal1/members/docx/download')
 fireEvent.click(edit())
 expect(picker()).toHaveProperty('value','annv2')
})
it('rejects mismatched annotation processed provenance before exposing an editor and never requests coordinates for single cells',async()=>{
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(String(url).includes('/coordinates')?{coordinate_space:'fullres',points:[],images:[],spatial:{},total:0}:String(url).includes('/bio-annotation-sets/')?{...annotation,processed_dataset_version_id:'different'}:result))
 render(<BioAnnotationDetail projectId="p1" setId="ann1" versionId="annv1" onNavigate={()=>{}}/>)
 expect(await screen.findByText('固定来源身份不匹配，请重新打开。')).toBeTruthy()
 expect(screen.queryByText('保存人工注释新版本')).toBeNull()
 expect(vi.mocked(apiFetch).mock.calls.some(c=>String(c[0]).includes('/coordinates'))).toBe(false)
})
const candidate={...annotation,id:'candidate1',set_id:'candidates',name:'SingleR candidates',origin:'SingleR',labels:[{id:'T',name:'T cell',status:'proposed',note:'',cluster_ids:[],cell_ids:[]}],assignments:[{barcode:'library:AA',label_id:'T',status:'proposed',region_ids:[],candidate_label:'T cell',pruned_label:'T cell',delta_next:0.2,delta_median:0.4},{barcode:'library:BB',label_id:'T',status:'uncertain',region_ids:[],candidate_label:'T cell',pruned_label:null,delta_next:0.01,delta_median:0.02}],algorithm:{tool:'SingleR',candidate_only:true,reference:{source:'Monaco',version:'2024-02-26'}},members:[{id:'log1',key:'tool_log',format:'txt',size_bytes:20,sha256:'a'.repeat(64),download_url:'/api/v1/projects/p1/candidate-log'}]}
it('requires an available reference and starts SingleR as a separate task with the fixed processed source',async()=>{
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>Response.json(init?.method==='POST'?{id:'annotationrun',name:'SingleR',parent_processed_source:result.source,reference_id:'monaco',task:{id:'tann',status:'queued',project_id:'p1',phase:'compute'},result:null}:String(url).endsWith('/bio-single-cell-references')?{items:[{reference_id:'monaco',available:true,species:'human',gene_id_type:'symbol',source:'Monaco',version:'2024-02-26'}]}:String(url).endsWith('/annotations')||String(url).endsWith('/annotation-runs')?{items:[]}:String(url).includes('bio-single-cell-annotation-runs/')?{id:'annotationrun',parent_processed_source:result.source,task:{id:'tann',status:'queued',project_id:'p1',phase:'compute'},result:null}:result))
 render(<BioAnalysisResult projectId="p1" processedId="processed1" tab="spatial" onNavigate={()=>{}}/>)
 const start=await screen.findByRole('button',{name:'运行 SingleR 候选注释'})
 expect((start as HTMLButtonElement).disabled).toBe(true)
 fireEvent.change(await screen.findByLabelText('本地参考'),{target:{value:'monaco'}})
 fireEvent.click(start)
 await waitFor(()=>expect(vi.mocked(apiFetch).mock.calls.some(c=>c[1]?.method==='POST')).toBe(true))
 const posts=vi.mocked(apiFetch).mock.calls.filter(c=>c[1]?.method==='POST')
 expect(posts).toHaveLength(1);expect(posts[0][0]).toBe('/api/v1/projects/p1/bio-single-cell-annotation-runs')
 expect(JSON.parse(String(posts[0][1]?.body))).toMatchObject({parent_processed_source:result.source,reference_id:'monaco',seed:0})
 expect(await screen.findByText(/SingleR · /)).toBeTruthy()
 expect(screen.queryByText(/annotationrun/)).toBeNull()
})
it('keeps SingleR candidates separate and requires explicit selection to create a proposed manual draft preserving pruned uncertainty',async()=>{
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>Response.json(init?.method==='POST'?annotation:String(url).endsWith('/annotations')?{items:[candidate]}:String(url).endsWith('/bio-single-cell-references')||String(url).endsWith('/annotation-runs')?{items:[]}:result))
 render(<BioAnalysisResult projectId="p1" processedId="processed1" tab="spatial" onNavigate={()=>{}}/>)
 const select=await screen.findByLabelText('采纳候选 T cell') as HTMLInputElement
 expect(select.checked).toBe(false)
 expect((screen.getByRole('button',{name:'将所选候选加入人工草稿'}) as HTMLButtonElement).disabled).toBe(true)
 expect(screen.getByText('0.01')).toBeTruthy();expect(screen.getByRole('link',{name:'运行日志.txt'})).toBeTruthy()
 fireEvent.click(select);fireEvent.click(screen.getByRole('button',{name:'将所选候选加入人工草稿'}))
 expect((screen.getAllByLabelText('标签状态')[0] as HTMLSelectElement).value).toBe('proposed')
 expect((screen.getAllByLabelText('标签状态')[1] as HTMLSelectElement).value).toBe('uncertain')
 fireEvent.click(screen.getByRole('button',{name:'保存人工注释新版本'}))
 await waitFor(()=>expect(vi.mocked(apiFetch).mock.calls.some(c=>c[1]?.method==='POST')).toBe(true))
 const post=vi.mocked(apiFetch).mock.calls.find(c=>c[1]?.method==='POST')!
 expect(post[0]).toBe('/api/v1/projects/p1/bio-annotation-sets')
 const body=JSON.parse(String(post[1]?.body));expect(body.labels.map((l:{status:string})=>l.status)).toEqual(['proposed','uncertain'])
 expect(body.labels.map((l:{cell_ids:string[]})=>l.cell_ids)).toEqual([['library:AA'],['library:BB']]);expect(body.evidence[0]).toMatchObject({kind:'reference'})
 expect(body.evidence[0].note).toContain('candidate1')
})
it('withholds foreign candidate labels, report choices and adoption when the processed provenance differs',async()=>{
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(String(url).endsWith('/annotations')?{items:[{...candidate,processed_dataset_version_id:'foreign'}]}:String(url).endsWith('/bio-single-cell-references')||String(url).endsWith('/annotation-runs')?{items:[]}:result))
 render(<BioAnalysisResult projectId="p1" processedId="processed1" tab="spatial" onNavigate={()=>{}}/>)
 expect(await screen.findByText('固定来源身份不匹配，请重新打开。')).toBeTruthy()
 expect(screen.queryByLabelText('采纳候选 T cell')).toBeNull()
 expect(screen.queryByRole('option',{name:/SingleR candidates/})).toBeNull()
})
it('preserves an open human draft when reviewing candidates instead of replacing its labels',async()=>{
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(String(url).endsWith('/annotations')?{items:[candidate]}:String(url).endsWith('/bio-single-cell-references')||String(url).endsWith('/annotation-runs')?{items:[]}:result))
 render(<BioAnalysisResult projectId="p1" processedId="processed1" tab="spatial" onNavigate={()=>{}}/>)
 fireEvent.click(await screen.findByRole('button',{name:'新建人工注释'}));fireEvent.click(screen.getByText('添加人工标签'))
 fireEvent.change(screen.getByLabelText('标签名称 1'),{target:{value:'Keep my draft'}})
 fireEvent.click(await screen.findByLabelText('采纳候选 T cell'))
 expect((screen.getByRole('button',{name:'将所选候选加入人工草稿'}) as HTMLButtonElement).disabled).toBe(true)
 expect((screen.getByLabelText('标签名称 1') as HTMLInputElement).value).toBe('Keep my draft')
})
it('opens the original parent result link from subset provenance',async()=>{
 const navigate=vi.fn(),child={...result,manifest:{...result.manifest,subset:{parent_processed_source:{...result.source,processed_dataset_version_id:'parent1'}}}}
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(String(url).endsWith('/annotations')||String(url).endsWith('/bio-single-cell-references')||String(url).endsWith('/annotation-runs')?{items:[]}:child))
 render(<BioAnalysisResult projectId="p1" processedId="processed1" tab="spatial" onNavigate={navigate}/>)
 fireEvent.click(await screen.findByRole('button',{name:'返回上一级分析结果'}))
 expect(navigate).toHaveBeenCalledWith({view:'bio-result',fileId:'',processedId:'parent1',tab:'spatial'})
})
it('keeps a directly opened machine candidate immutable and returns to its manual-review workspace',async()=>{
 const navigate=vi.fn()
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(String(url).includes('/bio-annotation-sets/')?candidate:result))
 render(<BioAnnotationDetail projectId="p1" setId="candidates" versionId="candidate1" onNavigate={navigate}/>)
 expect(await screen.findByText('这是 SingleR 机器候选，请返回工作区选择采纳并保存独立人工标签。')).toBeTruthy()
 expect(screen.queryByRole('button',{name:'保存人工注释新版本'})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'返回细胞注释与亚群'}))
 expect(navigate).toHaveBeenCalledWith({view:'bio-result',fileId:'',processedId:'processed1',tab:'spatial'})
})
it('opens and versions a real-shaped current manual annotation with object checks without recomputing its parent',async()=>{
 const navigate=vi.fn(),current={...annotation,checks:{assigned:2,unknown:6,coordinate_space:'cell',biological_validation:false}}
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>Response.json(init?.method==='POST'?{...current,id:'annv2',version:2}:String(url).includes('/bio-annotation-sets/')?current:result))
 render(<BioAnnotationDetail projectId="p1" setId="ann1" versionId="annv1" onNavigate={navigate}/>)
 fireEvent.change(await screen.findByLabelText('标签名称 1'),{target:{value:'Reviewed T cell'}})
 fireEvent.click(screen.getByRole('button',{name:'保存人工注释新版本'}))
 await waitFor(()=>expect(navigate).toHaveBeenCalledWith({view:'bio-annotation',fileId:'',annotationSetId:'ann1',annotationVersionId:'annv2'}))
 const posts=vi.mocked(apiFetch).mock.calls.filter(c=>c[1]?.method==='POST');expect(posts).toHaveLength(1)
 expect(posts[0][0]).toBe('/api/v1/projects/p1/bio-annotation-sets/ann1/versions')
 expect(JSON.parse(String(posts[0][1]?.body)).expected_revision).toBe(1)
})
it('generates an annotated UMAP from the selected manual labels through only a figure task',async()=>{
 const navigate=vi.fn()
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>Response.json(init?.method==='POST'?{id:'annotationfigure'}:String(url).endsWith('/annotations')?{items:[annotation]}:String(url).endsWith('/bio-single-cell-references')||String(url).endsWith('/annotation-runs')?{items:[]}:result))
 render(<BioAnalysisResult projectId="p1" processedId="processed1" tab="spatial" onNavigate={navigate}/>)
 await screen.findByRole('option',{name:'My labels'})
 fireEvent.change(screen.getByLabelText('报告使用的人工标签'),{target:{value:'annv1'}})
 fireEvent.click(screen.getByRole('button',{name:'按此标签绘制 UMAP'}))
 await waitFor(()=>expect(navigate).toHaveBeenCalledWith({view:'bio-figure',fileId:'',figureId:'annotationfigure'}))
 const posts=vi.mocked(apiFetch).mock.calls.filter(c=>c[1]?.method==='POST');expect(posts).toHaveLength(1)
 expect(posts[0][0]).toBe('/api/v1/projects/p1/bio-figures')
 expect(JSON.parse(String(posts[0][1]?.body))).toMatchObject({processed_source:result.source,annotation_version_id:'annv1',config:{kind:'annotation',panel:'default'}})
})
it.each([{retained_observations:2368,raw_observations:2700,shape:[2368,16542]},{shape:[2368,16542]}])('shows retained cell count from the real processed-summary shape %j',async shape=>{
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(String(url).endsWith('/annotations')||String(url).endsWith('/bio-single-cell-references')||String(url).endsWith('/annotation-runs')?{items:[]}:{...result,shape}))
 render(<BioAnalysisResult projectId="p1" processedId="processed1" tab="spatial" onNavigate={()=>{}}/>)
 expect(await screen.findByText('选择来源：processed1 · 2368 cells')).toBeTruthy()
})
it('converts actual parent-manifest parameters to the strict subset request without carrying old cluster labels',async()=>{
 const parentParams={...capabilitiesFixture.default_params,min_gene_spots:1,cell_labels:[{cluster:'0',label:'Old parent label',marker_ids:[],evidence_file_ids:[],basis:'parent review',decided_by:'researcher'}],hvg_batch_key:'batch',technical_covariates:['log1p_total_counts'],harmony:{enabled:true,batch_key:'batch',theta:2,lambda:1,max_iter:10}}
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>Response.json(init?.method==='POST'?{id:'childrun',task:{id:'childtask'}}:String(url).endsWith('/annotations')||String(url).endsWith('/bio-single-cell-references')||String(url).endsWith('/annotation-runs')?{items:[]}:{...result,manifest:{...result.manifest,params:parentParams}}))
 render(<BioAnalysisResult projectId="p1" processedId="processed1" tab="spatial" onNavigate={()=>{}}/>)
 fireEvent.change(await screen.findByLabelText('父 cluster ID 列表'),{target:{value:'0'}})
 fireEvent.click(screen.getByRole('button',{name:'创建亚群并重新聚类'}))
 await waitFor(()=>expect(vi.mocked(apiFetch).mock.calls.some(c=>c[1]?.method==='POST')).toBe(true))
 const post=vi.mocked(apiFetch).mock.calls.find(c=>c[1]?.method==='POST')!
 const body=JSON.parse(String(post[1]?.body))
 expect(body.params).not.toHaveProperty('min_gene_spots')
 expect(body.params.cell_labels).toEqual([])
 expect(body.params).toMatchObject({min_spots:parentParams.min_spots,hvg_count:parentParams.hvg_count,hvg_batch_key:'batch',technical_covariates:['log1p_total_counts'],harmony:parentParams.harmony,doublet:{enabled:false},decontx:{enabled:false}})
 expect(parentParams.min_gene_spots).toBe(1);expect(parentParams.cell_labels).toHaveLength(1)
})
it('shows annotation parent loading separately from an unavailable source and then opens the saved labels',async()=>{
 let resolveParent!:(response:Response)=>void
 const parent=new Promise<Response>(resolve=>{resolveParent=resolve})
 vi.mocked(apiFetch).mockImplementation(async url=>String(url).includes('/bio-annotation-sets/')?Response.json(annotation):parent)
 render(<BioAnnotationDetail projectId="p1" setId="ann1" versionId="annv1" onNavigate={()=>{}}/>)
 expect(await screen.findByText('正在读取注释的处理来源……')).toBeTruthy()
 expect(screen.queryByText('注释的处理来源不可用，请核对固定来源。')).toBeNull()
 await act(async()=>resolveParent(Response.json(result)))
 expect((await screen.findByLabelText('标签名称 1') as HTMLInputElement).value).toBe('T cell')
 expect(screen.queryByText('正在读取注释的处理来源……')).toBeNull()
})
