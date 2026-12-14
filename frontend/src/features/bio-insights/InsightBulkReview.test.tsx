import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import InsightPlanEditor from './InsightPlanEditor'
import BioInsightsWorkspace from './BioInsightsWorkspace'
import {apiFetch} from '../../shared/api/client'
import {setLocale} from '../../shared/i18n'
import {defaultBulkConfig} from './quantitative'
import type {Plan,PlanBody,Design,Source} from './contracts'

vi.mock('../../shared/api/client',()=>({apiFetch:vi.fn(),getApiUserId:()=> 'owner',onApiSessionChanged:()=>()=>{}}))
const source:Source={source_kind:'bio_processed_dataset_version',source_id:'fixed',sha256:'a'.repeat(64),
 role:'processed',locator:{kind:'object'},title:'Fixed Bulk source',assay:'bulk_rna_counts'}
const config={...defaultBulkConfig(),namespace:'Ensembl',reference_version:'fixed',design_basis:'Prespecified',
 contrasts:[{contrast_id:'contrast_1',name:'B/A',groups:['B','A'].map(label=>({
  label,sample_keys:[0,1].map(i=>({processed_version_id:'fixed',sample_id:label+i})),
 }))}]}
const review:Design={executable:true,blocking_reasons:[],
 actual_units:[{observation_level:'sample',group_sizes:{B:2,A:2},contrast_id:'contrast_1'}],
 exclusions:[{sample_id:'D1',processed_version_id:'fixed',reason:'unassigned_to_any_contrast'}],
 warnings:['sample_exploratory：P/q 为探索性证据，不构成确认性或因果结论。'],
 reviewed_design_sha256:'e'.repeat(64),
 bulk_model:{formula:'~ condition',condition_reference:'A',condition_levels:['A','B'],
  terms:[{term:'condition',field:'condition',kind:'categorical',reference_level:'A'}],
  contrasts:[{contrast_id:'contrast_1',numerator:'B',denominator:'A'}],size_factor_method:'ratio',
  filter:{minimum_total_counts:10,minimum_sample_counts:1,minimum_expressing_samples:2,eligible_feature_count:8},
  samples:[{processed_version_id:'fixed',sample_id:'A0',condition:'A',donor:'',batch:'',biological_unit_id:'A0',covariates:{}}]}}
const draft:Plan={id:'v1',plan_id:'plan',version:1,revision:1,current_revision:1,parent_id:null,
 kind:'comparison',name:'Bulk',decision:'draft',config,config_sha256:'b'.repeat(64),sources:[source],
 source_digest:'c'.repeat(64),design:review}
const posts=()=>vi.mocked(apiFetch).mock.calls.filter(([,init])=>init?.method==='POST')
afterEach(()=>{cleanup();setLocale('zh-CN');sessionStorage.clear();vi.clearAllMocks()})

it('adopts raw counts when opening a new plan from a fixed Bulk result',async()=>{
 vi.mocked(apiFetch).mockImplementation(async()=>Response.json({items:[source],total:1}))
 render(<InsightPlanEditor projectId="p" kind="comparison" active initialProcessedId="fixed" onSaved={vi.fn()} onRun={vi.fn()}/>)
 const adopt=screen.getByRole('button',{name:'采用入口的固定处理版本'})
 await waitFor(()=>expect(adopt).toHaveProperty('disabled',false))
 fireEvent.click(adopt)
 fireEvent.click(screen.getByRole('button',{name:'配置分析'}))
 expect(screen.getByLabelText('定量统计路径')).toHaveProperty('value','bulk_counts')
 expect(screen.getByLabelText('比较数值层')).toHaveProperty('value','raw_counts')
})

it('shows only the practical analyst Bulk inputs and submits an exact paired design for review',async()=>{
 const observations=[
  {sample_id:'T1',condition:'treated',retained:true},
  {sample_id:'T2',condition:'treated',retained:false},
  {sample_id:'C1',condition:'control',retained:true},
 ]
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{
  if(init?.method==='POST')return Response.json(review)
  if(String(url).includes('/observations?'))return Response.json({items:observations,total:observations.length,observation_level:'sample',
   scale:{namespace:'unknown',reference_version:'unknown',species_taxon_id:9606}})
  return Response.json({items:[source],total:1})
 })
 render(<BioInsightsWorkspace projectId="p" analysisOnly active navigation={{view:'bio-insights',fileId:'',processedId:'fixed'}} onNavigate={vi.fn()}/>)
 await screen.findByRole('combobox',{name:'样本比较设计'})
 expect(screen.queryByRole('button',{name:'采用入口的固定处理版本'})).toBeNull()
 expect(screen.getByRole('button',{name:'配置分析'}).getAttribute('aria-current')).toBe('step')
 const catalog=vi.mocked(apiFetch).mock.calls.find(([url])=>url.includes('source_id=fixed'))
 expect(catalog?.[0]).toContain('page_size=1')
 expect(posts()).toHaveLength(0)

 for(const name of ['新计划类型','比较数据类型','定量统计路径','统计方法','比较数值层','重复单位']){
  expect(screen.queryByRole('combobox',{name})).toBeNull()
 }
 expect(screen.queryByRole('spinbutton',{name:'总 counts 预过滤门槛'})).toBeNull()
 fireEvent.change(screen.getByRole('combobox',{name:'样本比较设计'}),{target:{value:'paired'}})
 expect(screen.getByRole('combobox',{name:'固定配对字段'})).toHaveProperty('value','pair_id')
 fireEvent.change(await screen.findByRole('combobox',{name:'分子组（比较组）'}),{target:{value:'treated'}})
 expect(vi.mocked(apiFetch).mock.calls.filter(([url])=>url.includes('/observations?'))).toHaveLength(1)
 expect(screen.getByRole('checkbox',{name:'已核对分组和生物学重复依据'})).toHaveProperty('checked',false)
 fireEvent.change(screen.getByRole('combobox',{name:'分母组（参照组）'}),{target:{value:'control'}})
 fireEvent.change(screen.getByRole('textbox',{name:'样本设计与重复依据'}),{target:{value:'Same donors, paired by pair_id'}})
 fireEvent.click(screen.getByRole('checkbox',{name:'已核对分组和生物学重复依据'}))
 fireEvent.click(screen.getByRole('button',{name:'补充设置'}))
 expect(screen.getByRole('spinbutton',{name:'总 counts 预过滤门槛'})).toHaveProperty('value','10')
 fireEvent.click(screen.getByRole('button',{name:'分析参数'}))
 expect(screen.getByRole('combobox',{name:'分子组（比较组）'})).toHaveProperty('value','treated')
 expect(screen.getByRole('button',{name:'检查与运行'})).toHaveProperty('disabled',false)
 fireEvent.click(screen.getByRole('button',{name:'检查与运行'}))
 await screen.findByRole('region',{name:'Bulk 模型确认摘要'})
 expect(posts()).toHaveLength(1)
 expect(JSON.parse(String(posts()[0][1]?.body))).toMatchObject({
  sources:[{source_id:'fixed',role:'processed'}],
  config:{
   design:'paired',pairing_field:'pair_id',mode:'bulk_counts',method:'deseq2_wald',analysis_layer:'raw_counts',
   namespace:'unknown',reference_version:'unknown',species_taxon_id:9606,
   independence_confirmed:true,independence_basis:'Same donors, paired by pair_id',design_basis:'Same donors, paired by pair_id',
   contrasts:[{groups:[
    {label:'treated',sample_keys:[{processed_version_id:'fixed',sample_id:'T1'}]},
    {label:'control',sample_keys:[{processed_version_id:'fixed',sample_id:'C1'}]},
   ]}],
  },
 })
})

it('previews on entry, launches once, and rechecks only after the plan changes',async()=>{
 let confirmedRevision=1, directionReview=review
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{
  if(init?.method!=='POST')return Response.json({items:[],total:0})
  const body=JSON.parse(String(init.body)) as PlanBody
  if(String(url).endsWith('/preview')){
   const [numerator,denominator]=(body.config.contrasts as typeof config.contrasts)[0].groups
   directionReview={...review,reviewed_design_sha256:(numerator.label==='B'?'e':'f').repeat(64),
    bulk_model:{...review.bulk_model!,contrasts:[{contrast_id:'contrast_1',numerator:numerator.label,denominator:denominator.label}]}}
   return Response.json(directionReview)
  }
  if(String(url).endsWith('/bio-insight-runs'))return Response.json({id:`run${confirmedRevision}`,task:{id:`task${confirmedRevision}`,status:'queued'}})
  const version=++confirmedRevision
  return Response.json({...draft,id:`v${version}`,version,revision:version,current_revision:version,
   decision:body.decision,config:body.config,design:directionReview})
 })
 const onRun=vi.fn()
 render(<InsightPlanEditor projectId="p" kind="comparison" active initial={draft} onSaved={vi.fn()} onRun={onRun}/>)
 fireEvent.click(screen.getByRole('button',{name:'检查与运行'}))
 expect(screen.getByRole('button',{name:'核对并运行'})).toHaveProperty('disabled',true)
 const model=await screen.findByRole('region',{name:'Bulk 模型确认摘要'})
 expect(model.textContent).toContain('~ condition')
 expect(model.textContent).toContain('B vs A')
 expect(model.textContent).toContain('未纳入任何指定比较')
 expect(model.textContent).not.toContain('unassigned_to_any_contrast')
 expect(screen.getByRole('table',{name:'实际统计单位与重复数'}).textContent).toContain('B (2), A (2)')
 expect(screen.getByText('样本探索结果。P/q 为探索性证据，不能据此作出确认性或因果结论。')).toBeTruthy()
 expect(model.querySelector('details, summary')).toBeNull()
 expect(within(model).getByRole('table',{name:'最终纳入样本'})).toBeTruthy()
 expect(posts()).toHaveLength(1)
 fireEvent.click(screen.getByRole('button',{name:'配置分析'}))
 fireEvent.click(screen.getByRole('button',{name:'下一步：检查与运行'}))
 expect(posts()).toHaveLength(1)
 expect(screen.queryByRole('button',{name:'确认并保存 Bulk 模型'})).toBeNull()
 const start=screen.getByRole('button',{name:'核对并运行'})
 expect(start.closest('footer')).toBeTruthy()
 fireEvent.click(start)
 fireEvent.click(start)
 await waitFor(()=>expect(onRun).toHaveBeenCalledOnce())
 expect(posts()).toHaveLength(3)
 expect(JSON.parse(String(posts()[1][1]?.body))).toMatchObject({decision:'confirmed',reviewed_design_sha256:'e'.repeat(64)})
 expect(JSON.parse(String(posts()[2][1]?.body))).toMatchObject({plan_version_id:'v2',expected_plan_revision:2})

 fireEvent.click(screen.getByRole('button',{name:'配置分析'}))
 fireEvent.click(screen.getByRole('button',{name:'检查与运行'}))
 expect(screen.getByRole('region',{name:'Bulk 模型确认摘要'})).toBeTruthy()
 expect(posts()).toHaveLength(3)
 fireEvent.click(screen.getByRole('button',{name:'核对并运行'}))
 await waitFor(()=>expect(posts()).toHaveLength(4))
 expect(String(posts()[3][0])).toMatch(/\/bio-insight-runs$/)
 expect(JSON.parse(String(posts()[3][1]?.body))).toMatchObject({plan_version_id:'v2',expected_plan_revision:2})

 await waitFor(()=>expect(screen.getByRole('button',{name:'配置分析'})).toHaveProperty('disabled',false))
 fireEvent.click(screen.getByRole('button',{name:'配置分析'}))
 fireEvent.click(screen.getByRole('button',{name:'交换比较方向（保存后产生新版）'}))
 fireEvent.click(screen.getByRole('button',{name:'检查与运行'}))
 expect(screen.getByRole('button',{name:'核对并运行'})).toHaveProperty('disabled',true)
 expect((await screen.findByRole('region',{name:'Bulk 模型确认摘要'})).textContent).toContain('A vs B')
 expect(posts()).toHaveLength(5)
 fireEvent.click(screen.getByRole('button',{name:'核对并运行'}))
 await waitFor(()=>expect(onRun).toHaveBeenLastCalledWith(expect.objectContaining({id:'run3'})))
 expect(JSON.parse(String(posts()[5][1]?.body))).toMatchObject({reviewed_design_sha256:'f'.repeat(64)})
 expect(JSON.parse(String(posts()[6][1]?.body))).toMatchObject({plan_version_id:'v3',expected_plan_revision:3})
})

it('retains the exact preflight after reopening the draft, and saving alone creates no run',async()=>{
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{
  if(init?.method!=='POST')return Response.json({items:[],total:0})
  if(String(url).endsWith('/preview'))return Response.json(review)
  const body=JSON.parse(String(init.body)) as PlanBody
  return Response.json({...draft,id:'v2',decision:body.decision,name:body.name,version:2,revision:2,current_revision:2})
 })
 const onSaved=vi.fn(),onRun=vi.fn(),editor=<InsightPlanEditor projectId="p" kind="comparison" active initial={draft} onSaved={onSaved} onRun={onRun}/>
 const first=render(editor)
 fireEvent.click(screen.getByRole('button',{name:'配置分析'}))
 fireEvent.click(screen.getByRole('button',{name:'命名与输出'}))
 fireEvent.change(screen.getByRole('textbox',{name:'计划名称'}),{target:{value:'Bulk draft edit'}})
 fireEvent.click(screen.getByRole('button',{name:'检查与运行'}))
 await screen.findByRole('region',{name:'Bulk 模型确认摘要'})
 first.unmount()
 render(editor)
 fireEvent.click(screen.getByRole('button',{name:'检查与运行'}))
 expect(screen.getByRole('region',{name:'Bulk 模型确认摘要'})).toBeTruthy()
 expect(posts()).toHaveLength(1)
 fireEvent.click(screen.getByRole('button',{name:'保存不可变草稿版本'}))
 await waitFor(()=>expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({decision:'draft',name:'Bulk draft edit'})))
 expect(posts()).toHaveLength(2)
 expect(String(posts()[1][0])).toMatch(/\/bio-insight-plans\/plan\/versions$/)
 expect(JSON.parse(String(posts()[1][1]?.body))).toMatchObject({decision:'draft'})
 expect(onRun).not.toHaveBeenCalled()
})

it('shows the reason for a blocked Bulk design and sends no confirmation or run',async()=>{
 vi.mocked(apiFetch).mockImplementation(async(url)=>String(url).endsWith('/preview')
  ?Response.json({executable:false,blocking_reasons:[
   {code:'incomplete_or_duplicate_pairs',message:'配对键必须非空、组内唯一且两侧完全一致。',contrast_id:'contrast_1'},
   {code:'condition_group_mismatch',message:'counts 条件必须与原元数据完全相符。',contrast_id:'contrast_1'},
   {code:'empty_common_features',message:'不存在共同稳定特征。'},
  ]})
  :Response.json({items:[],total:0}))
 render(<InsightPlanEditor projectId="p" kind="comparison" active initial={draft} onSaved={vi.fn()} onRun={vi.fn()}/>)
 fireEvent.click(screen.getByRole('button',{name:'检查与运行'}))
 expect(await screen.findByText(/请检查固定配对字段/)).toBeTruthy()
 expect(screen.getByText(/请检查分子组和分母组/)).toBeTruthy()
 expect(screen.getByText(/共同基因 ID/)).toBeTruthy()
 const start=screen.getByRole('button',{name:'核对并运行'})
 expect(start).toHaveProperty('disabled',true)
 fireEvent.click(start)
 expect(posts().map(([url])=>String(url))).toEqual(['/api/v1/projects/p/bio-insight-plans/preview'])
})

it('previews edited settings on reopening a confirmed plan link without launching',async()=>{
 const confirmed:Plan={...draft,decision:'confirmed'}
 const reversed={...config,contrasts:[{...config.contrasts[0],groups:[...config.contrasts[0].groups].reverse()}]}
 const savedDesign={...review,bulk_model:{...review.bulk_model!,contrasts:[{contrast_id:'contrast_1',numerator:'A',denominator:'B'}]}}
 const onRun=vi.fn()
 sessionStorage.setItem('paperassist.bio-insight.draft:owner:p:plan:v1',JSON.stringify({name:confirmed.name,config:reversed,sources:[source]}))
 vi.mocked(apiFetch).mockImplementation(async(url)=>Response.json(String(url).endsWith('/preview')?savedDesign:{items:[],total:0}))
 render(<InsightPlanEditor projectId="p" kind="comparison" active initial={confirmed} onSaved={vi.fn()} onRun={onRun}/>)
 expect((await screen.findByRole('region',{name:'Bulk 模型确认摘要'})).textContent).toContain('A vs B')
 expect(posts()).toHaveLength(1)
 expect(onRun).not.toHaveBeenCalled()
})

it('honors the fresh latest revision when reopening an older cached confirmation',async()=>{
 const confirmed:Plan={...draft,decision:'confirmed'}
 sessionStorage.setItem('paperassist.bio-insight.draft:owner:p:plan:v1',
  JSON.stringify({name:confirmed.name,config,sources:[source],savedPlan:confirmed}))
 vi.mocked(apiFetch).mockImplementation(async()=>Response.json({items:[],total:0}))
 render(<InsightPlanEditor projectId="p" kind="comparison" active initial={{...confirmed,current_revision:2}} onSaved={vi.fn()} onRun={vi.fn()}/>)
 expect(screen.getByText(/当前查看历史版本/)).toBeTruthy()
 expect(screen.getByRole('region',{name:'Bulk 模型确认摘要'})).toBeTruthy()
 expect(screen.getByRole('button',{name:'核对并运行'})).toHaveProperty('disabled',true)
 expect(posts()).toHaveLength(0)
})

it('keeps the same model preflight when the unnamed draft switches interface language',async()=>{
 sessionStorage.setItem('paperassist.bio-insight.draft:owner:p:plan:v1',JSON.stringify({name:'',config,sources:[source]}))
 vi.mocked(apiFetch).mockImplementation(async(url)=>Response.json(String(url).endsWith('/preview')?review:{items:[],total:0}))
 render(<InsightPlanEditor projectId="p" kind="comparison" active initial={draft} onSaved={vi.fn()} onRun={vi.fn()}/>)
 fireEvent.click(screen.getByRole('button',{name:'检查与运行'}))
 await screen.findByRole('region',{name:'Bulk 模型确认摘要'})
 act(()=>setLocale('en'))
 expect(screen.getByRole('region',{name:'Bulk model review summary'})).toBeTruthy()
 expect(screen.getByRole('button',{name:'Confirm and run'})).toHaveProperty('disabled',false)
 expect(posts()).toHaveLength(1)
})

it('looks up the original queued run after the reply is lost and the editor is reopened',async()=>{
 const queued={id:'run1',task:{id:'task1',status:'queued'}}
 let requestKey=''
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{
  if(init?.method==='POST'){
   if(String(url).endsWith('/preview'))return Response.json(review)
   if(String(url).endsWith('/bio-insight-runs')){
    requestKey=new Headers(init.headers).get('Idempotency-Key')??''
    throw new TypeError('Lost network reply')
   }
   return Response.json({...draft,id:'v2',revision:2,current_revision:2,decision:'confirmed'})
  }
  if(String(url).includes('/bio-insight-requests/')){
   expect(String(url)).toContain(`/bio-insight-requests/${requestKey}?kind=run`)
   return Response.json(queued)
  }
  return Response.json({items:[],total:0})
 })
 const onRun=vi.fn(),editor=<InsightPlanEditor projectId="p" kind="comparison" active initial={draft} onSaved={vi.fn()} onRun={onRun}/>
 const first=render(editor)
 fireEvent.click(screen.getByRole('button',{name:'检查与运行'}))
 await screen.findByRole('region',{name:'Bulk 模型确认摘要'})
 fireEvent.click(screen.getByRole('button',{name:'核对并运行'}))
 await screen.findByRole('button',{name:'查询原请求'})
 expect(requestKey).toBeTruthy()
 expect(posts()).toHaveLength(3)
 first.unmount()
 render(editor)
 fireEvent.click(await screen.findByRole('button',{name:'查询原请求'}))
 await waitFor(()=>expect(onRun).toHaveBeenCalledExactlyOnceWith(queued))
 expect(posts()).toHaveLength(3)
})

it('keeps an analyst draft and asks before adding the fixed entry when manual fields already exist',async()=>{
 const draft={name:'Unfinished',config:{...defaultBulkConfig(),design_basis:'Keep these decisions'},sources:[]}
 sessionStorage.setItem('paperassist.bio-insight.draft:owner:p:plan:comparison:fixed',JSON.stringify(draft))
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(url.includes('/observations?')
  ?{items:[],total:0,observation_level:'sample'}:{items:[source],total:1}))
 render(<InsightPlanEditor projectId="p" kind="comparison" analysisOnly active initialProcessedId="fixed" onSaved={vi.fn()} onRun={vi.fn()}/>)
 const adopt=screen.getByRole('button',{name:'采用入口的固定处理版本'})
 await waitFor(()=>expect(adopt).toHaveProperty('disabled',false))
 expect(vi.mocked(apiFetch).mock.calls.some(([url])=>url.includes('/observations?'))).toBe(false)
 fireEvent.click(adopt)
 fireEvent.click(screen.getByRole('button',{name:'配置分析'}))
 expect(screen.getByRole('textbox',{name:'样本设计与比较依据'})).toHaveProperty('value','Keep these decisions')
 await waitFor(()=>expect(vi.mocked(apiFetch).mock.calls.filter(([url])=>url.includes('/observations?'))).toHaveLength(1))
 expect(posts()).toHaveLength(0)
})

it.each(['fresh','history','mismatched'] as const)('opens the result once only for a matching new run (%s)',async mode=>{
 const id='run-ui'
 const marker='paperassist.research-draft.v1:owner:p:bio-insight-follow'
 if(mode!=='history') sessionStorage.setItem(marker,JSON.stringify(id))
 const nav=vi.fn()
 const run={id:mode==='mismatched'?'other':id,run_id:id,kind:'comparison',task_id:'task1',
  task:{id:'task1',status:'succeeded'},result_version_id:'result1',plan_id:'plan',plan_version_id:'v1'}
 const api=vi.mocked(apiFetch).mockImplementation(async url=>Response.json(String(url).endsWith('/'+id)?run:{items:[],total:0}))
 const page=render(<BioInsightsWorkspace projectId="p" analysisOnly active navigation={{view:'bio-insight-plan',fileId:'',runId:id}} onNavigate={nav}/>)
 if(mode==='mismatched'){
  await screen.findByText('固定来源身份不匹配，请重新打开。')
  expect(screen.queryByText('打开已发布固定结果')).toBeNull()
 }else{
  expect(await screen.findByText('固定设计差异比较')).toBeTruthy()
 }
 if(mode==='fresh'){
  await waitFor(()=>expect(nav).toHaveBeenCalledWith(expect.objectContaining({view:'bio-insight-result',resultVersionId:'result1'})))
  expect(nav).toHaveBeenCalledTimes(1)
  expect(JSON.parse(sessionStorage.getItem(marker)!)).toBe('')
 }else expect(nav).not.toHaveBeenCalled()
 if(mode==='history'){
  fireEvent.click(screen.getByText('打开已发布固定结果'))
  expect(nav).toHaveBeenCalledWith(expect.objectContaining({view:'bio-insight-result',resultVersionId:'result1'}))
 }
 expect(api.mock.calls.some(([,init])=>init?.method==='POST')).toBe(false)
 page.unmount()
})
