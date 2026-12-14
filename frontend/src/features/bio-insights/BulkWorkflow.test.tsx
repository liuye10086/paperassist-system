import {sensitivityCompatible} from './bulkSelection'
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react'
import {setLocale} from '../../shared/i18n'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {apiFetch} from '../../shared/api/client'
import type {ProjectFile} from '../files/fileLibraryApi'
import {bulkWorkflowViews,type BulkWorkflowView} from '../projects/analysisViews'
import {fixedContext,fixedExports} from '../bio-reader-reports/testFixtures'
import {ReportDeliveryContext} from '../analyst/reportDelivery'
import {parseNavigation} from '../projects/projectNavigation'
import BulkWorkflowWorkspace,{BulkWorkflowNav} from './BulkWorkflowWorkspace'
import {bulkRoute,type BulkWorkflowComparison,type BulkWorkflowDescendant,type BulkWorkflowOverview} from './bulkWorkflow'

vi.mock('../../shared/api/client',()=>({apiFetch:vi.fn(),getApiUserId:()=> 'owner',onApiSessionChanged:()=>()=>{},captureApiSession:()=>()=>{}}))

const hash='a'.repeat(64)
const comparison=(id:string,contrast_id='treated-control'):BulkWorkflowComparison=>({
  kind:'comparison',label:`Comparison ${id}`,refs:{result_version_id:id,processed_version_id:'qc-v2'},
  contrasts:[{contrast_id,numerator:'treated',denominator:'control'}],status:'succeeded',stale:false,stale_reasons:[],
  sensitivity_lineage:[['dataset','raw']],sensitivity_samples:[['sample-hash','treated']],sensitivity_identity:[9606,'ensembl','v1'],
})
const baseline=comparison('de-v2')
it('filters sensitivity alternatives by raw lineage, identity and shared samples',()=>{
  const fixed={...baseline,sensitivity_lineage:[['dataset','raw']],sensitivity_samples:[['s1','treated'],['s2','other']],
    sensitivity_identity:[9606,'ensembl','v1']} as BulkWorkflowComparison
  const compatible={...fixed,refs:{result_version_id:'other'},sensitivity_samples:[['s1','control'],['s2','other']]}
  const contrast=fixed.contrasts[0]
  expect(sensitivityCompatible(fixed,compatible,contrast)).toBe(true)
  expect(sensitivityCompatible(fixed,{...compatible,sensitivity_lineage:[['dataset','different']]},contrast)).toBe(false)
  expect(sensitivityCompatible(fixed,{...compatible,sensitivity_samples:[['s2','other']]},contrast)).toBe(false)
  expect(sensitivityCompatible(fixed,{...compatible,sensitivity_identity:[10090,'ensembl','v1']},contrast)).toBe(false)
})
const alternate={...comparison('de-v1','variant-treated-control'),stale:true,
  stale_reasons:[{kind:'dataset_version',version_id:'raw-v1',current_version_id:'raw-v2'}]}
const descendant=(id:string,parent:string,kind='ora'):BulkWorkflowDescendant=>({
  kind,label:`Published ${id}`,refs:{result_version_id:id},comparison_version_ids:[parent],direct_comparison_version_ids:[parent],
  stale:false,stale_reasons:[],status:'succeeded',delivery_eligible:true,
})
const empty={refs:{},stale:false,stale_reasons:[],depends_on:[],items:[],status:'ready'}
const overview:BulkWorkflowOverview={project_id:'p1',comparisons:[baseline,alternate],descendants:[descendant('ora-v2','de-v2'),descendant('wrong-lineage','de-v1'),
  {...descendant('unsupported-candidate','de-v2','candidate'),delivery_eligible:false}],
  stages:bulkWorkflowViews.map(key=>key==='differential'?{...empty,key,refs:{...baseline.refs,task_id:'de-task'},status:'succeeded',items:[{...baseline,steps:[{key:'差异检验',status:'succeeded'}]},alternate]}:{...empty,key})}
const files=[{id:'experiment-1',filename:'qpcr-confirmation.pdf'}] as ProjectFile[]
const selection={contrast_id:'treated-control',q_column:'q_within_contrast',q_threshold:0.05,minimum_absolute_effect:1,direction:'both'}
const mockFetch=vi.mocked(apiFetch)
const downloadNames:string[]=[]
const originalCreate=Object.getOwnPropertyDescriptor(URL,'createObjectURL')
const originalRevoke=Object.getOwnPropertyDescriptor(URL,'revokeObjectURL')

beforeEach(()=>{
  downloadNames.length=0
  Object.defineProperty(URL,'createObjectURL',{configurable:true,value:vi.fn(()=> 'blob:bulk-report')})
  Object.defineProperty(URL,'revokeObjectURL',{configurable:true,value:vi.fn()})
  vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(function(this:HTMLAnchorElement){downloadNames.push(this.download)})
  mockFetch.mockImplementation(async (url,init)=>{
    const path=String(url)
    if(path.includes('/sources?'))return Response.json({items:[{source_id:'de-v2',sha256:hash,kind:'comparison',title:'Primary'},
      {source_id:'qpcr-v3',sha256:hash,kind:'comparison',title:'qPCR fixed comparison'}],total:2})
    if(path.endsWith('/bulk-workflow'))return Response.json(overview)
    if(path.endsWith('/delivery/preview')) {
      const input=JSON.parse(String(init?.body))
      return Response.json({project_id:'p1',language:input.language,comparison_version_id:input.comparison_version_id,processed_version_id:'qc-v2',
        facts_digest:hash,design:{formula:'~ condition',rank:2,residual_df:4},qc:{summary:{raw_observations:6,retained_observations:5,
          analysis_object:{format:'h5ad',round_trip:{status:'verified'}}}},
        contrasts:[{...baseline.contrasts[0],selection,counts:{total:50,tested:48,deg:2}}],figures:[],candidates:[],enrichments:[],
        sensitivity:null,evidence:input.evidence,references:{},resource_version_ids:[],selected_result_version_ids:input.result_version_ids,
        result_version_ids:input.result_version_ids,limitations:['Local fixture only']})
    }
    if(path.endsWith('/sensitivity')) {
      const input=JSON.parse(String(init?.body))
      const independent=input.baseline_version_id!==input.scenario_version_id
      const side=(id:string,value:unknown)=>({version_id:id,run_id:`run-${id}`,plan_version_id:`plan-${id}`,numerator:'treated',denominator:'control',selection:value})
      return Response.json({comparison_type:independent?'alternate_run':'threshold_only',baseline:side(input.baseline_version_id,input.baseline_selection),
        scenario:side(input.scenario_version_id,input.scenario_selection),sample_changes:{added:[],removed:independent?['S6']:[],shared:independent?5:6,reassigned:[]},
        parameter_changes:independent?['minimum_total_counts']:[],counts:{stable_up:1,lost:0},items:[{feature_id:'ENSG0001',symbol:'GENE1',
          baseline_class:'up',scenario_class:'up',change:'stable_up',baseline_q:0.01,scenario_q:0.01,baseline_effect:2,scenario_effect:2}],total:1,page:1,page_size:50})
    }
    if(path.endsWith('/bio-reader-reports/prepare'))return Response.json(fixedContext(JSON.parse(String(init?.body))))
    if(path.endsWith('/bio-reader-reports/context1/reports?page=1'))return Response.json(fixedExports())
    if(path.endsWith('/bulk-reproduction/prepare'))return Response.json({download_url:path.replace(/prepare$/,hash),artifact_id:hash,facts_digest:hash})
    throw new Error(path)
  })
})
afterEach(()=>{
  cleanup();setLocale('zh-CN');sessionStorage.clear();vi.restoreAllMocks();mockFetch.mockReset()
  if(originalCreate)Object.defineProperty(URL,'createObjectURL',originalCreate);else Reflect.deleteProperty(URL,'createObjectURL')
  if(originalRevoke)Object.defineProperty(URL,'revokeObjectURL',originalRevoke);else Reflect.deleteProperty(URL,'revokeObjectURL')
})

function workspace(view:BulkWorkflowView,initialId?:string,onNavigate=vi.fn()) {
  return <BulkWorkflowWorkspace projectId="p1" navigation={bulkRoute(view,initialId)} active allowNewAnalysis files={files}
    onNavigate={onNavigate} onUpload={vi.fn()}/>
}
const bodyFor=(suffix:string)=>mockFetch.mock.calls.filter(([url,init])=>String(url).endsWith(suffix)&&init?.method==='POST')
  .map(([,init])=>JSON.parse(String(init?.body)))

it('reopens the fixed Bulk attachments and language with the separate edited draft available',async()=>{
 const fixed=fixedContext({title:'Bulk RNA-seq analysis report',language:'en',selection:{kind:'bulk',delivery:{
  comparison_version_id:'de-v2',result_version_ids:['ora-v2'],language:'en',selections:[],sensitivity:null,evidence:[],facts_digest:hash,
 }}})
 const fetch=mockFetch.getMockImplementation()!
 mockFetch.mockImplementation((url,init)=>String(url).endsWith('/bio-reader-reports/context1')?Promise.resolve(Response.json(fixed)):fetch(url,init))
 const page=<BulkWorkflowWorkspace projectId="p1" navigation={{...bulkRoute('delivery','de-v2'),reportContextId:'context1'}}
  active allowNewAnalysis files={files} onNavigate={vi.fn()}/>
 const first=render(page)
 await screen.findByRole('link',{name:'打开正式报告'})
 const edit=()=>screen.getByRole('button',{name:'编辑报告选材草稿'})
 fireEvent.click(edit())
 fireEvent.click(screen.getByRole('checkbox',{name:/ora-v2/}))
 fireEvent.change(screen.getByLabelText('报告语言'),{target:{value:'zh'}})
 first.unmount()
 render(page)
 await screen.findByRole('link',{name:'打开正式报告'})
 expect(screen.getByRole('checkbox',{name:/ora-v2/})).toHaveProperty('checked',true)
 expect(screen.getByLabelText('报告语言')).toHaveProperty('value','en')
 fireEvent.click(edit())
 expect(screen.getByRole('checkbox',{name:/ora-v2/})).toHaveProperty('checked',false)
 expect(screen.getByLabelText('报告语言')).toHaveProperty('value','zh')
 expect(bodyFor('/bio-reader-reports/prepare')).toHaveLength(0)
})

it('opens delivery with the exact report pair and current requirement, without a second generic entry',async()=>{
 render(<ReportDeliveryContext.Provider value={{project:'p1',requirement:'r2'}}>
  <BulkWorkflowWorkspace projectId="p1" navigation={bulkRoute('delivery','de-v2')} active allowNewAnalysis files={files}
   onNavigate={vi.fn()} onUpload={vi.fn()} deliveryTarget={{assignmentRevision:4,onDeliveries:vi.fn()}}/>
 </ReportDeliveryContext.Provider>)
 fireEvent.click(await screen.findByRole('button',{name:'预览报告事实'}))
 fireEvent.click(await screen.findByRole('button',{name:'查看报告材料与费用'}))
 const link=await screen.findByRole('link',{name:'打开分析交付'})
 expect(parseNavigation(link.getAttribute('href')!)?.reportDelivery).toEqual({
  report:'formal1',word:'member-docx',sheet:'member-xlsx',forRequirement:'r2',
 })
 expect(screen.queryByRole('button',{name:'打开分析交付'})).toBeNull()
 expect(screen.queryByRole('link',{name:'交付 Word 和配套表格'})).toBeNull()
})

it('opens the existing delivery candidates without rendering or publishing another Word',async()=>{
  const deliveries=vi.fn()
  render(<BulkWorkflowWorkspace projectId="p1" navigation={bulkRoute('delivery','de-v2')} active allowNewAnalysis files={files}
    onNavigate={vi.fn()} onUpload={vi.fn()} deliveryTarget={{assignmentRevision:4,onDeliveries:deliveries}}/>)
  const preview=await screen.findByRole('button',{name:'预览报告事实'})
  expect(screen.queryByRole('button',{name:'查看报告材料与费用'})).toBeNull()
  fireEvent.click(preview)
  fireEvent.click(await screen.findByRole('button',{name:'查看报告材料与费用'}))
  fireEvent.click(await screen.findByRole('button',{name:'打开分析交付'}))
  expect(deliveries).toHaveBeenCalledOnce()
  expect(bodyFor('/bio-reader-reports/prepare')).toEqual([expect.objectContaining({selection:{
    kind:'bulk',delivery:expect.objectContaining({comparison_version_id:'de-v2',facts_digest:hash}),
  }})])
  expect(bodyFor('/analyst-workspace/delivery-artifacts')).toHaveLength(0)
  expect(bodyFor('/analyst-workspace/publish')).toHaveLength(0)
  expect(downloadNames).toHaveLength(0)
})

it('recovers the original Bulk report preparation key and selection after reload',async()=>{
  const fetch=mockFetch.getMockImplementation()!
  let attempts=0,body:unknown
  mockFetch.mockImplementation(async(url,init)=>{
    if(String(url).endsWith('/bio-reader-reports/prepare')&&++attempts===1){
      body=JSON.parse(String(init?.body))
      return Response.json({detail:{code:'internal_error'}},{status:503})
    }
    if(String(url).includes('/bio-reader-reports/requests/'))return Response.json(fixedContext(body as Parameters<typeof fixedContext>[0]))
    return fetch(url,init)
  })
  const view=<BulkWorkflowWorkspace projectId="p1" navigation={bulkRoute('delivery','de-v2')} active allowNewAnalysis files={files}
    onNavigate={vi.fn()} onUpload={vi.fn()} deliveryTarget={{assignmentRevision:4}}/>
  const mounted=render(view)
  fireEvent.click(await screen.findByRole('button',{name:'预览报告事实'}))
  fireEvent.click(await screen.findByRole('button',{name:'查看报告材料与费用'}))
  await screen.findByRole('button',{name:'查询原请求结果'})
  mounted.unmount()
  render(view)
  fireEvent.click(await screen.findByRole('button',{name:'查询原请求结果'}))
  await screen.findByRole('link',{name:'打开正式报告'})
  expect(bodyFor('/delivery/preview')).toHaveLength(1)
  const calls=mockFetch.mock.calls.filter(([url])=>String(url).endsWith('/bio-reader-reports/prepare'))
  expect(calls).toHaveLength(1)
  const key=new Headers(calls[0][1]?.headers).get('Idempotency-Key')
  expect(mockFetch.mock.calls.some(([url])=>String(url).endsWith('/bio-reader-reports/requests/'+key))).toBe(true)
})

it('keeps every step and direct return available from a compact result header',()=>{
  const navigate=vi.fn()
  render(<BulkWorkflowNav view="qc" nested onNavigate={navigate}/>)
  const nav=within(screen.getByRole('navigation',{name:'Bulk RNA-seq 工作流'}))
  const steps=nav.getByRole('combobox',{name:'切换分析步骤'})
  expect(steps).toHaveProperty('value','qc')
  expect(nav.getAllByRole('option')).toHaveLength(6)
  fireEvent.click(nav.getByRole('button',{name:'返回步骤概览'}))
  expect(navigate).toHaveBeenLastCalledWith(bulkRoute('qc'))
  fireEvent.change(steps,{target:{value:'delivery'}})
  expect(navigate).toHaveBeenLastCalledWith(bulkRoute('delivery'))
})

it('links every main view and preserves fixed history alongside live task navigation',async()=>{
  const navigate=vi.fn()
  render(<><BulkWorkflowNav view="differential" nested={false} onNavigate={navigate}/>{workspace('differential',undefined,navigate)}</>)
  const nav=within(screen.getByRole('navigation',{name:'Bulk RNA-seq 工作流'}))
  for(const [index,label] of ['研究设计','数据与样本','质控','差异分析','功能分析','报告与下载'].entries()) {
    fireEvent.click(nav.getByRole('button',{name:label}))
    expect(navigate).toHaveBeenLastCalledWith(bulkRoute(bulkWorkflowViews[index]))
  }
  expect((await screen.findByRole('link',{name:'查看任务进度与恢复'})).getAttribute('href')).toBe('#project=p1&section=tasks&task=de-task')
  expect(document.querySelector('details, summary')).toBeNull()
  fireEvent.click(within(screen.getByRole('navigation',{name:'步骤状态视图'})).getByRole('button',{name:'固定版本与历史记录 · 1'}))
  const history=within(screen.getByRole('region',{name:'固定版本与历史记录 · 1'}))
  expect(history.getByText('此历史版本使用旧依赖，固定结果仍可读取。')).toBeTruthy()
  fireEvent.click(history.getByRole('button',{name:'查看固定结果'}))
  expect(navigate).toHaveBeenLastCalledWith({view:'bio-insight-result',fileId:'',bulkView:'differential',resultVersionId:'de-v1'})
  fireEvent.click(within(screen.getByRole('navigation',{name:'步骤状态视图'})).getByRole('button',{name:'实际步骤状态和缺口'}))
  expect(within(screen.getByRole('region',{name:'实际步骤状态和缺口'})).getByText(/差异检验 · /)).toBeTruthy()
  expect(screen.queryByRole('link',{name:'查看任务进度与恢复'})).toBeNull()
  fireEvent.click(within(screen.getByRole('navigation',{name:'步骤状态视图'})).getByRole('button',{name:'当前版本'}))
  expect(screen.getByRole('link',{name:'查看任务进度与恢复'})).toBeTruthy()
  expect(mockFetch.mock.calls.every(([,init])=>!init?.method)).toBe(true)
})

it('reviews two fixed sensitivity modes and restores the selected alternative after reopening',async()=>{
  const element=workspace('differential')
  const mounted=render(element)
  const open=await screen.findByRole('button',{name:'稳健性与样本处理前后对照'})
  expect(open.getAttribute('aria-expanded')).toBe('false')
  expect(screen.queryByLabelText('基线固定比较版本')).toBeNull()
  fireEvent.click(open)
  fireEvent.change(await screen.findByLabelText('基线固定比较版本'),{target:{value:'de-v2'}})
  fireEvent.change(within(screen.getByRole('group',{name:'基线筛选'})).getByLabelText('固定比较方向'),{target:{value:'treated-control'}})
  fireEvent.change(within(screen.getByRole('group',{name:'变体筛选'})).getByLabelText('q 阈值'),{target:{value:'0.02'}})
  fireEvent.click(screen.getByRole('button',{name:'核对并比较固定结果'}))
  await screen.findByRole('table',{name:'基因稳健性对照结果'})
  expect(bodyFor('/sensitivity')[0]).toMatchObject({baseline_version_id:'de-v2',scenario_version_id:'de-v2',
    baseline_selection:selection,scenario_selection:{...selection,q_threshold:0.02}})
  fireEvent.change(screen.getByLabelText('稳健性对照类型'),{target:{value:'run'}})
  fireEvent.change(screen.getByLabelText('另一个固定比较版本'),{target:{value:'de-v1'}})
  fireEvent.change(within(screen.getByRole('group',{name:'变体筛选'})).getByLabelText('固定比较方向'),{target:{value:'variant-treated-control'}})
  fireEvent.click(screen.getByRole('button',{name:'核对并比较固定结果'}))
  const removed=await screen.findByRole('button',{name:'变体移除样本 · 1'})
  expect(screen.queryByText('S6')).toBeNull()
  fireEvent.click(removed)
  expect(within(screen.getByRole('dialog',{name:'变体移除样本 · 1'})).getByText('S6')).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'关闭详情'}))
  expect(screen.getByText('科学参数差异 · 最低总计数')).toBeTruthy()
  fireEvent.click(open)
  expect(screen.queryByRole('table',{name:'基因稳健性对照结果'})).toBeNull()
  fireEvent.click(open)
  expect(screen.getByRole('table',{name:'基因稳健性对照结果'})).toBeTruthy()
  expect(bodyFor('/sensitivity')[1]).toMatchObject({baseline_version_id:'de-v2',scenario_version_id:'de-v1'})
  mounted.unmount()
  const reopened=render(element)
  fireEvent.click(await screen.findByRole('button',{name:'稳健性与样本处理前后对照'}))
  expect((await screen.findByLabelText('另一个固定比较版本') as HTMLSelectElement).value).toBe('de-v1')
  expect(bodyFor('/sensitivity')).toHaveLength(2)
  reopened.unmount()
  render(workspace('delivery','de-v2'))
  fireEvent.click(await screen.findByRole('checkbox',{name:/附上已核对的稳健性对照/}))
  fireEvent.click(screen.getByRole('button',{name:'预览报告事实'}))
  await screen.findByText('Local fixture only')
  expect(bodyFor('/delivery/preview')[0].sensitivity).toEqual({baseline_version_id:'de-v2',scenario_version_id:'de-v1',
    baseline_selection:selection,scenario_selection:{...selection,contrast_id:'variant-treated-control'}})
})

it('requires exact preview before both native downloads and separates evidence from compatible results',async()=>{
  render(workspace('delivery','de-v2'))
  expect((await screen.findByLabelText('报告主比较固定版本') as HTMLSelectElement).value).toBe('de-v2')
  const checkbox=screen.getByRole('checkbox',{name:/ora-v2/})
  expect(screen.queryByRole('checkbox',{name:/wrong-lineage/})).toBeNull()
  expect(screen.queryByRole('checkbox',{name:/unsupported-candidate/})).toBeNull()
  expect(screen.queryByRole('button',{name:'查看报告材料与费用'})).toBeNull()
  fireEvent.click(checkbox)
  fireEvent.change(screen.getByLabelText('佐证类型'),{target:{value:'independent_analysis'}})
  await screen.findByRole('option',{name:/qPCR fixed comparison/})
  fireEvent.change(screen.getByLabelText('选择独立分析版本'),{target:{value:'qpcr-v3'}})
  fireEvent.click(screen.getByRole('button',{name:'添加佐证引用'}))
  fireEvent.change(screen.getByLabelText('佐证类型'),{target:{value:'experimental_material'}})
  fireEvent.change(screen.getByLabelText('选择实验材料原件'),{target:{value:'experiment-1'}})
  fireEvent.click(screen.getByRole('button',{name:'添加佐证引用'}))
  fireEvent.click(screen.getByRole('button',{name:'预览报告事实'}))
  expect(await screen.findByText('Local fixture only')).toBeTruthy()
  const facts=screen.getByRole('region',{name:'固定报告事实预览'})
  expect(within(facts).getByText('保留样本数')).toBeTruthy()
  expect(within(facts).getByText('~ condition')).toBeTruthy()
  expect(facts.querySelector('details, summary')).toBeNull()
  fireEvent.click(within(within(facts).getByRole('navigation',{name:'报告事实视图'})).getByRole('button',{name:'方法、来源与佐证详情'}))
  expect(within(within(facts).getByRole('region',{name:'方法、来源与佐证详情'})).getByRole('heading',{name:'确认设计与方法'})).toBeTruthy()
  const request={comparison_version_id:'de-v2',result_version_ids:['ora-v2'],language:'zh',selections:[],sensitivity:null,
    evidence:[{kind:'independent_analysis',source_id:'qpcr-v3',note:''},{kind:'experimental_material',source_id:'experiment-1',note:''}]}
  expect(bodyFor('/delivery/preview')).toEqual([request])
  fireEvent.click(screen.getByRole('button',{name:'查看报告材料与费用'}))
  fireEvent.click(await screen.findByRole('button',{name:'下载 Bulk 完整分析复现包'}))
  await waitFor(()=>expect(downloadNames).toEqual(['Bulk 完整分析复现资料.zip']))
  expect(bodyFor('/bio-reader-reports/prepare')).toEqual([{title:'Bulk RNA-seq 分析报告',language:'zh-CN',selection:{
    kind:'bulk',delivery:{...request,facts_digest:hash},
  }}])
  const archive=mockFetch.mock.calls.find(([url])=>String(url).endsWith('/bulk-reproduction/prepare'))
  expect(archive?.[0]).toBe('/api/v1/projects/p1/bio-reader-reports/context1/reports/formal1/bulk-reproduction/prepare')
  expect(archive?.[1]).toMatchObject({method:'POST'})
  expect(archive?.[1]?.body).toBeUndefined()
  expect(bodyFor('/prepare/archive')).toHaveLength(0)
  fireEvent.change(screen.getByLabelText('报告语言'),{target:{value:'en'}})
  expect(screen.queryByRole('button',{name:'查看报告材料与费用'})).toBeNull()
})

it('offers one link to an identical reusable QC result and a direct route forward without new configuration',async()=>{
  mockFetch.mockImplementation(async()=>Response.json({
    ...overview,stages:overview.stages.map(stage=>stage.key==='qc'?{
      ...stage,status:'succeeded',refs:{processed_version_id:'qc-v2'},reusable_processed_refs:{processed_version_id:'qc-v2'},
    }:stage),
  }))
  const navigate=vi.fn()
  render(workspace('qc',undefined,navigate))
  expect(await screen.findAllByRole('button',{name:'打开固定质控结果'})).toHaveLength(1)
  fireEvent.click(screen.getByRole('button',{name:'继续到差异分析'}))
  expect(navigate).toHaveBeenCalledWith(bulkRoute('differential'))
  expect(mockFetch.mock.calls.every(([,init])=>!init?.method)).toBe(true)
})
it('continues differential analysis from the server-designated reusable QC result',async()=>{
  const original=mockFetch.getMockImplementation()!
  mockFetch.mockImplementation((url,init)=>String(url).endsWith('/bulk-workflow')?Promise.resolve(Response.json({
    ...overview,stages:overview.stages.map(stage=>stage.key==='qc'?{
      ...stage,refs:{recipe_version_id:'new-display-recipe'},reusable_processed_refs:{processed_version_id:'qc-v2'},
    }:stage),
  })):original(url,init))
  const navigate=vi.fn()
  render(workspace('differential',undefined,navigate))
  fireEvent.click(await screen.findByRole('button',{name:'从当前质控版本配置差异分析'}))
  expect(navigate).toHaveBeenCalledWith({view:'bio-insights',fileId:'',bulkView:'differential',processedId:'qc-v2'})
})

it.each([
  ['waiting_confirmation',{import_id:'import-v1'},'继续核对本次导入',{view:'bio-import',fileId:'',bulkView:'data',importId:'import-v1'}],
  ['succeeded',{dataset_id:'dataset1',dataset_version_id:'raw-v2'},'继续到样本质控',bulkRoute('qc')],
] as const)('resumes an analyst Bulk data stage with status %s',async(status,refs,button,route)=>{
  mockFetch.mockImplementation(async()=>Response.json({
    ...overview,stages:overview.stages.map(stage=>stage.key==='data'?{...stage,status,refs}:stage),
  }))
  const navigate=vi.fn()
  render(<BulkWorkflowWorkspace projectId="p1" navigation={{...bulkRoute('data'),
    entry:{requirementVersionId:'req-1',scopeItemId:'customer.type.bulk'}}}
    analysisOnly active allowNewAnalysis files={files} onNavigate={navigate}/>)
  const next=await screen.findByRole('button',{name:button})
  expect(next.className).toBe('button-primary')
  fireEvent.click(next)
  expect(navigate).toHaveBeenCalledWith(route)
  expect(screen.getByRole('button',{name:'导入并核对 Bulk 矩阵'}).className).toBe('button-quiet')
})

it('previews only settled selections and distinguishes retained samples from modelling exclusions',async()=>{
 const fetch=mockFetch.getMockImplementation()!
 mockFetch.mockImplementation(async(url,init)=>{
  const res=await fetch(url,init)
  if(!String(url).endsWith('/delivery/preview'))return res
  const saved=await res.json()
  return Response.json({...saved,design:{...saved.design,samples:[{}, {}, {}, {}],group_sizes:{control:2,treated:2},
   exclusions:[{sample_id:'S5',reason:'unassigned_to_any_contrast'}]},figures:[{version_id:'f',figure_type:'expression_distribution'}]})
 })
 render(workspace('delivery'))
 expect(await screen.findByLabelText('报告主比较固定版本')).toHaveProperty('value','de-v2')
 const check=screen.getByRole('checkbox',{name:/ora-v2/})
 fireEvent.click(check)
 fireEvent.click(check)
 const facts=await screen.findByRole('region',{name:'固定报告事实预览'})
 expect(within(facts).getByText(/最终纳入样本.*4/)).toBeTruthy()
 expect(within(facts).getByText(/control \(2\), treated \(2\)/)).toBeTruthy()
 expect(within(facts).queryByText('S5')).toBeNull()
 fireEvent.click(within(facts).getByRole('button',{name:'排除样本及原因 · 1'}))
 const exclusions=within(screen.getByRole('dialog',{name:'排除样本及原因'}))
 expect(exclusions.getByText('S5').nextElementSibling?.textContent).toBe('未纳入任何指定比较')
 fireEvent.click(exclusions.getByRole('button',{name:'关闭详情'}))
 expect(within(facts).getByText('样本表达分布图')).toBeTruthy()
 expect(facts.querySelector('details,summary')).toBeNull()
 expect(bodyFor('/delivery/preview')).toHaveLength(1)
 expect(bodyFor('/delivery/preview')[0].result_version_ids).toEqual([])
 expect(screen.getByRole('button',{name:'生成完整报告'})).toBeTruthy()
 fireEvent.click(check)
 expect(screen.queryByRole('button',{name:'生成完整报告'})).toBeNull()
 await screen.findByRole('button',{name:'生成完整报告'})
 expect(bodyFor('/delivery/preview')).toHaveLength(2)
 expect(bodyFor('/delivery/preview')[1].result_version_ids).toEqual(['ora-v2'])
 expect(bodyFor('/bio-reader-reports/prepare')).toHaveLength(0)
 expect(bodyFor('/research-report-narratives')).toHaveLength(0)
})

it('leaves multiple live comparisons unselected and makes no automatic choices',async()=>{
 const fetch=mockFetch.getMockImplementation()!
 mockFetch.mockImplementation(async(url,init)=>String(url).endsWith('/bulk-workflow')
  ?Response.json({...overview,comparisons:[baseline,comparison('also-current')]}):fetch(url,init))
 render(workspace('delivery'))
 expect(await screen.findByLabelText('报告主比较固定版本')).toHaveProperty('value','')
 expect(screen.queryByLabelText('报告语言')).toBeNull()
 expect(bodyFor('/delivery/preview')).toHaveLength(0)
})

it('allows changing language during a large preview and never uses the superseded response',async()=>{
 const fetch=mockFetch.getMockImplementation()!
 let firstSignal:AbortSignal|null|undefined
 let finish!:()=>void
 const gate=new Promise<void>(resolve=>{finish=resolve})
 mockFetch.mockImplementation(async(url,init)=>{
  if(String(url).endsWith('/delivery/preview')&&JSON.parse(String(init?.body)).language==='zh'){
   firstSignal=init?.signal
   await gate
  }
  return fetch(url,init)
 })
 render(workspace('delivery'))
 await waitFor(()=>expect(bodyFor('/delivery/preview').map(body=>body.language)).toEqual(['zh']))
 expect(firstSignal?.aborted).toBe(false)
 expect(screen.getByText(/正在核验固定来源/)).toBeTruthy()
 const language=screen.getByLabelText('报告语言') as HTMLSelectElement
 expect(language.matches(':disabled')).toBe(false)
 fireEvent.change(language,{target:{value:'en'}})
 await waitFor(()=>expect(firstSignal?.aborted).toBe(true))
 expect(await screen.findByRole('button',{name:'生成完整报告'})).toBeTruthy()
 finish()
 fireEvent.click(screen.getByRole('button',{name:'查看报告材料与费用'}))
 await waitFor(()=>expect(bodyFor('/bio-reader-reports/prepare')).toHaveLength(1))
 expect(bodyFor('/delivery/preview').map(body=>body.language)).toEqual(['zh','en'])
 expect(bodyFor('/bio-reader-reports/prepare')[0]).toMatchObject({language:'en',selection:{delivery:{language:'en'}}})
 expect(bodyFor('/research-report-narratives')).toHaveLength(0)
})

it('retains exact version identities but keeps full internal UUIDs out of comparison labels',async()=>{
 const uuid='50e8efd2-ca28-4401-b846-a7d3a5e07031'
 const current={...comparison(uuid),label:'Frozen result',created_at:'2026-06-12T09:16:27Z'}
 const fetch=mockFetch.getMockImplementation()!
 mockFetch.mockImplementation(async(url,init)=>String(url).endsWith('/bulk-workflow')
  ?Response.json({...overview,comparisons:[current]}):fetch(url,init))
 render(workspace('delivery'))
 const source=await screen.findByLabelText('报告主比较固定版本') as HTMLSelectElement
 expect(source.value).toBe(uuid)
 expect(source.selectedOptions[0].textContent).toContain('treated vs control')
 expect(source.selectedOptions[0].textContent).toContain('2026')
 expect(source.selectedOptions[0].textContent).not.toContain(uuid)
 expect(source.selectedOptions[0].textContent).not.toContain(uuid.slice(0,8))
 expect(source.selectedOptions[0].textContent).not.toContain('treated-control')
 expect(screen.getAllByText(/Frozen result/)).toHaveLength(1)
})

it('keeps matching comparison versions and directions distinct without rendering technical identifiers',async()=>{
 const fetch=mockFetch.getMockImplementation()!
 const first={...comparison('50e8efd2-ca28-4401-b846-a7d3a5e07031','contrast_1'),label:'Airway',created_at:'2026-06-12T09:16:27Z'}
 first.contrasts.push({...first.contrasts[0],contrast_id:'contrast_2'})
 const second={...first,refs:{result_version_id:'06397cd1-9d84-47c4-a3df-ea5977a3e004'}}
 mockFetch.mockImplementation(async(url,init)=>String(url).endsWith('/bulk-workflow')
  ?Response.json({...overview,comparisons:[first,second]}):fetch(url,init))
 render(workspace('differential',second.refs.result_version_id))
 const select=await screen.findByLabelText('基线固定比较版本') as HTMLSelectElement
 expect(select.value).toBe(second.refs.result_version_id)
 expect(select.options[1].text).toMatch(/Airway.*2026.*\(1\/2\)$/)
 expect(select.options[2].text).toMatch(/Airway.*2026.*\(2\/2\)$/)
 expect(select.textContent).not.toMatch(/50e8efd2|06397cd1|contrast_[12]/)
 const fixed=screen.getByLabelText('固定比较方向')
 expect(within(fixed).getByRole('option',{name:'treated vs control (1/2)'})).toHaveProperty('value','contrast_1')
 expect(within(fixed).getByRole('option',{name:'treated vs control (2/2)'})).toHaveProperty('value','contrast_2')
 expect(bodyFor('/sensitivity')).toHaveLength(0)
})

it('localizes the QC steps used by the Bulk workflow and hides unmapped codes',async()=>{
 const fetch=mockFetch.getMockImplementation()!
 const refs={processed_version_id:'qc-v2'}
 const steps=['qc','filter','transform','pca','sample_clustering','unknown_step'].map(key=>({key,status:'succeeded'}))
 const skipped={key:'sample_distance',status:'not_applicable',reason:'insufficient_complete_nonconstant_features_or_samples'}
 const stages=[{...empty,key:'qc',refs,items:[{...empty,kind:'analysis',refs,steps:[...steps,skipped]}]}]
 mockFetch.mockImplementation(async(url,init)=>String(url).endsWith('/bulk-workflow')
   ?Response.json({...overview,stages}):fetch(url,init))
 render(workspace('qc'))
 fireEvent.click(await screen.findByRole('button',{name:'实际步骤状态和缺口'}))
 const region=screen.getByRole('region',{name:'实际步骤状态和缺口'})
 for(const label of ['质量控制','样本与特征过滤','数值变换','PCA','样本聚类','其他处理步骤']){
   expect(within(region).getByText(label+' · 已完成')).toBeTruthy()
 }
 expect(region.textContent).not.toMatch(/_step|sample_clustering|insufficient_complete/)
 expect(region.textContent).toContain('样本不足，或没有足够的非恒定完整特征。')
 act(()=>setLocale('en'))
 for(const label of ['Quality control','Sample and feature filtering','Numerical transformation','PCA','Sample clustering']){
   expect(region.textContent).toContain(label)
 }
})

it('loads excluded samples and changed samples on demand with cross-page search and translated parameters',async()=>{
 const fetch=mockFetch.getMockImplementation()!
 const samples=Array.from({length:10001},(_,index)=>'specimen-'+(index+1))
 mockFetch.mockImplementation(async(url,init)=>{
   const response=await fetch(url,init)
   if(!String(url).endsWith('/delivery/preview'))return response
   const facts=await response.json()
   const side={...baseline.contrasts[0],selection}
   facts.design.exclusions=samples.map(sample_id=>({sample_id,processed_version_id:'qc-v2',reason:'not_retained'}))
   facts.sensitivity={comparison_type:'alternate_run',baseline:side,scenario:side,counts:{},parameter_changes:['environment_digest','code_digest'],
     sample_changes:{added:[],removed:[],shared:6,reassigned:samples}}
   return Response.json(facts)
 })
 render(workspace('delivery','de-v2'))
 fireEvent.click(await screen.findByRole('button',{name:'预览报告事实'}))
 const facts=await screen.findByRole('region',{name:'固定报告事实预览'})
 expect(facts.textContent).not.toMatch(/specimen-|environment_digest|code_digest|q_within_contrast|treated-control/)
 expect(within(facts).getByText('科学参数差异 · 运行环境, 程序版本')).toBeTruthy()
 for(const name of ['排除样本及原因 · 10001','样本分配变化 · 10001']){
   fireEvent.click(within(facts).getByRole('button',{name}))
   const dialog=within(screen.getByRole('dialog'))
   expect(dialog.getByText('specimen-20')).toBeTruthy()
   expect(dialog.queryByText('specimen-21')).toBeNull()
   fireEvent.change(dialog.getByRole('searchbox'),{target:{value:'specimen-10001'}})
   expect(dialog.getByText('specimen-10001')).toBeTruthy()
   if(name.startsWith('排除'))expect(dialog.getByText('未通过保留条件')).toBeTruthy()
   fireEvent.click(dialog.getByRole('button',{name:'关闭详情'}))
 }
 expect(bodyFor('/delivery/preview')).toHaveLength(1)
})
