import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import InsightResults from './InsightResults'
import {apiFetch} from '../../shared/api/client'
vi.mock('../../shared/api/client',()=>({apiFetch:vi.fn(),getApiUserId:()=> 'owner',captureApiSession:()=>()=>{},onApiSessionChanged:()=>()=>{}}))
vi.mock('./InsightShared',async importOriginal=>{const actual=await importOriginal<typeof import('./InsightShared')>();return{...actual,Members:()=> <p>complete downloads</p>}})
afterEach(cleanup)
it('keeps shared Bulk model arrays and internal codes off screen while retaining methods, samples, correction and exact sources',async()=>{
 const source='24d74dd9-6d76-41cb-951e-0ead26fcfccc',navigate=vi.fn(),contrast_id='contrast_1',select=vi.fn()
 const sample='s'+'e'.repeat(24),row={row_key:'opaque',model_id:'fit_1',contrast_id,feature_id:'GENE', [sample]:'0'}
 const counts={family_size:95,valid_p_values:95,na_p_values:0}
 const result={id:'de',kind:'comparison',inference_scope:'sample_exploratory',
  summary:{actual_units:[{contrast_id,numerator:'treated',denominator:'control',n_numerator:23,n_denominator:10,biological_n:33}],
   family:{global:counts,by_contrast:{[contrast_id]:counts}}},
  methods:{name:'PyDESeq2_0.5.4_shared_Wald_v1',correction:'BH_predeclared_tests_NA_internal_one',
   config:{mode:'bulk_counts',bulk_model:'shared_wald_v1',design:'independent',contrasts:[{contrast_id,groups:[
    {label:'treated',sample_keys:Array.from({length:23},(_,index)=>({processed_version_id:source,sample_id:'TestSample'+index}))},
    {label:'control',sample_keys:[{processed_version_id:source,sample_id:'Control1'}]}]}]},
   model_diagnostics:[{rank:2,residual_degrees_freedom:31,sample_unit_ids:[sample],design_matrix:[['PRIVATE_MATRIX_VALUE']],
    filter:{minimum_total_counts:10,minimum_expressing_samples:10,minimum_sample_counts:1,eligible_feature_count:100}}]},
  manifest:{source_bindings:[{source_kind:'bio_processed_dataset_version',source_id:source,title:'Cohort / processed 3e9a82c8',
    metadata:{assay:'bulk_rna',reference_version:'GRCh38',feature_ids:['PRIVATE_MATRIX_VALUE']}}]},
  task:{id:'t',status:'succeeded'},members:[{id:'m',key:'model_counts',format:'tsv',sha256:'5'.repeat(64)}]}
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(url.includes('/tables/')?
  {columns:Object.keys(row),items:[row],matched_total:1,total:1}:url.includes('/bulk-comparisons')?{contrasts:[],items:[],columns:[],feature_matches:[]}:
  url.endsWith('/figures')?{items:[]}:result))
 render(<InsightResults projectId="p" resultId="de" active compactBulk onResearch={select} onNavigate={navigate}/>)
 const noise=/contrast_1|PRIVATE_MATRIX_VALUE|PyDESeq2_|sample_exploratory|bulk_rna|3e9a82c8|24d74dd9|config|BH_predeclared/
 fireEvent.click(await screen.findByRole('button',{name:'方法与下载'}))
 expect(screen.getByText('PyDESeq2 共享模型 · Wald 检验')).toBeTruthy()
 expect(screen.getByText('treated vs control')).toBeTruthy()
 expect(screen.getByText('33')).toBeTruthy()
 expect(document.body.textContent).not.toMatch(noise)
 expect(screen.queryByText(/TestSample/)).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'模型与过滤设置'}))
 expect(screen.getByText(/总 counts 至少 10/)).toBeTruthy()
 expect(document.body.textContent).not.toMatch(noise)
 fireEvent.click(screen.getByRole('button',{name:'关闭详情'}))
 fireEvent.click(screen.getByRole('button',{name:'方案分组与样本'}))
 expect(screen.getByText(/TestSample19/)).toBeTruthy()
 expect(screen.queryByText(/TestSample20/)).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'最后一页'}))
 expect(screen.getByText(/TestSample22/)).toBeTruthy()
 expect(document.body.textContent).not.toMatch(noise)
 fireEvent.click(screen.getByRole('button',{name:'关闭详情'}))
 fireEvent.click(screen.getByRole('button',{name:'按比较校正情况'}))
 expect(within(screen.getByRole('table',{name:'分比较校正范围'})).getByText('0')).toBeTruthy()
 expect(screen.getByText(/仅在 BH 校正时按 1 处理/)).toBeTruthy()
 expect(document.body.textContent).not.toMatch(noise)
 fireEvent.click(screen.getByRole('button',{name:'来源与限制'}))
 expect(screen.getByText(/GRCh38/)).toBeTruthy()
 expect(document.body.textContent).not.toMatch(noise)
 fireEvent.click(screen.getByRole('button',{name:'查看该来源的质控结果'}))
 expect(navigate).toHaveBeenCalledWith({view:'bio-result',fileId:'',processedId:source,tab:'qc'})
 fireEvent.click(screen.getByRole('button',{name:'完整结果表预览'}))
 const preview=within(await screen.findByRole('table',{name:'完整结果表'}))
 expect(preview.getByRole('columnheader',{name:'模型样本 1'})).toBeTruthy()
 expect(preview.getByText('treated vs control')).toBeTruthy()
 expect(preview.getByText('0')).toBeTruthy()
 expect(document.body.textContent).not.toMatch(noise)
 expect(document.body.textContent).not.toContain(sample)
 expect(document.body.textContent).not.toContain('fit_1')
 fireEvent.click(preview.getByRole('button',{name:'引用此行到研究发现'}))
 expect(select).toHaveBeenCalledWith(expect.objectContaining({locator:{kind:'row',table:'model_counts',row_key:{row_key:'opaque'},column:sample}}))
})
it('presents saved warning text, source counts and paged genes without disclosing serialized identities',async()=>{
 const id='24d74dd9-6d76-41cb-951e-0ead26fcfccc',hash='5'.repeat(64)
 const row={row_key:hash,feature_id:'GENE_01',q_value:'0',support_sources:JSON.stringify([id]),source_counts:JSON.stringify({[id]:37}),
  leading_edge:JSON.stringify(Array.from({length:10001},(_,index)=>'LOC'+index)),parameters:JSON.stringify({source_id:id,sha256:hash,note:'checked'})}
 const result={id:'de',kind:'comparison',inference_scope:'sample_exploratory',summary:{warnings:['sample_exploratory：P/q 为探索性证据，不构成确认性或因果结论。']},
  methods:{},manifest:{},task:{id:'t',status:'succeeded'},members:[{id:'m',key:'comparison_results',format:'tsv',sha256:hash}]}
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(url.includes('/tables/')?
  {columns:Object.keys(row),items:[row],total:1,matched_total:1,page:1,page_size:50}:result))
 render(<InsightResults projectId="p" resultId="de" active onResearch={()=>{}}/>)
 const table=await screen.findByRole('table',{name:'完整结果表'})
 expect(screen.getByText('样本探索结果。P/q 为探索性证据，不能据此作出确认性或因果结论。')).toBeTruthy()
 expect(within(table).getByText('GENE_01')).toBeTruthy()
 expect(within(table).getByText('0')).toBeTruthy()
 expect(within(table).getAllByText('1 个来源')).toHaveLength(2)
 expect(document.body.textContent).not.toMatch(/sample_exploratory|LOC0|support_sources|行标识/)
 for(const raw of [id,hash])expect(document.body.textContent).not.toContain(raw)
 fireEvent.click(within(table).getByRole('button',{name:'查看行明细'}))
 const dialog=within(screen.getByRole('dialog'))
 expect(dialog.getByText('checked')).toBeTruthy()
 expect(dialog.getByText('LOC19')).toBeTruthy()
 expect(dialog.queryByText('LOC20')).toBeNull()
 for(const raw of [id,hash])expect(document.body.textContent).not.toContain(raw)
 fireEvent.change(dialog.getByRole('searchbox'),{target:{value:'LOC10000'}})
 expect(dialog.getByText('LOC10000')).toBeTruthy()
 expect(dialog.queryByText('LOC19')).toBeNull()
})
it.each(['ora','gsea_prerank'])('labels the known derived scope of a saved %s result in both languages',async kind=>{
 const {setLocale}=await import('../../shared/i18n')
 vi.mocked(apiFetch).mockImplementation(async()=>Response.json({id:kind,kind,provenance:'system_computed',inference_scope:'derived',summary:{},methods:{},manifest:{},task:{id:'task',status:'succeeded'},members:[]}))
 render(<InsightResults projectId="p1" resultId={kind} active onResearch={()=>{}}/>)
 await screen.findByText('基于上游固定结果')
 try {
  act(()=>setLocale('en'))
  expect(screen.getByText('Derived from saved upstream results')).toBeTruthy()
  expect(screen.getByRole('heading',{name:'Saved analysis result'})).toBeTruthy()
  expect(screen.getByText(kind==='ora'?/ORA over-representation analysis/:/Preranked GSEA/)).toBeTruthy()
  expect(screen.getByText('Technical replicates do not increase the independent sample size. Check the study design and sources before interpreting the results.')).toBeTruthy()
 } finally {act(()=>setLocale('zh-CN'))}
})
it('labels the verified visualization scope of a saved figure in both languages',async()=>{
 const {setLocale}=await import('../../shared/i18n')
 vi.mocked(apiFetch).mockImplementation(async()=>Response.json({id:'plot',kind:'figure',provenance:'system_computed',inference_scope:'visualization',summary:{},methods:{},manifest:{},task:{id:'task',status:'succeeded'},members:[]}))
 render(<InsightResults projectId="p1" resultId="plot" active onResearch={()=>{}}/>)
 await screen.findByText('固定结果绘图')
 try {
  act(()=>setLocale('en'))
  expect(screen.getByText('Plot of saved results')).toBeTruthy()
 } finally {act(()=>setLocale('zh-CN'))}
})
it('keeps readable feature and contrast identities in new sample comparison row citations',async()=>{
 const hash='b'.repeat(64),select=vi.fn()
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(String(url).includes('/tables/')?
  {key:'comparison_results',columns:['row_key','feature_id','contrast_id','p_value','reason'],items:[{row_key:'opaque-row',feature_id:'bovine',contrast_id:'primary',p_value:'0',reason:'NA'}],page:1,page_size:50,total:1,matched_total:1,sha256:hash,raw_text_values:true}:
  {id:'r2',kind:'comparison',provenance:'system_computed',inference_scope:'sample_exploratory',summary:{},methods:{config:{kind:'comparison',schema_version:2}},manifest:{},manifest_sha256:hash,task_id:'t2',task:{id:'t2',status:'succeeded'},members:[{id:'m2',key:'comparison_results',format:'tsv',role:'table',sha256:hash,size_bytes:12,download_url:'/download'}]}))
 render(<InsightResults projectId="p1" resultId="r2" active onResearch={select}/>)
 const table=await screen.findByRole('table',{name:'完整结果表'})
 expect(within(table).getByText('0')).toBeTruthy();expect(within(table).getByText('NA')).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'引用此行到研究发现'}))
 expect(select).toHaveBeenCalledWith(expect.objectContaining({source_kind:'bio_insight_result_member',source_id:'m2',sha256:hash,locator:{kind:'row',table:'comparison_results',row_key:{row_key:'opaque-row',feature_id:'bovine',contrast_id:'primary'},column:'p_value'}}))
})
it('disables the old result pager until search resolves',async()=>{
 const result={id:'r1',kind:'comparison',task_id:'t1',summary:{},methods:{},manifest:{},task:{id:'t1',status:'succeeded'},
   members:[{id:'m1',key:'example',role:'table',format:'tsv',size_bytes:12,download_url:'/download'}]}
 const rows={key:'example',columns:['name'],items:[{name:'one'}],page:1,page_size:50,total:53,matched_total:53}
 let finish!:(response:Response)=>void
 vi.mocked(apiFetch).mockImplementation(async url=>String(url).includes('search=one')
   ?new Promise<Response>(resolve=>{finish=resolve}):Response.json(String(url).includes('/tables/')?rows:result))
 render(<InsightResults projectId="p1" resultId="r1" active onResearch={vi.fn()}/>)
 const next=await screen.findByRole('button',{name:'下一页'})
 fireEvent.change(screen.getByLabelText('搜索完整结果'),{target:{value:'one'}})
 fireEvent.click(screen.getByRole('button',{name:'搜索'}))
 expect(next).toHaveProperty('disabled',true)
 expect(screen.getByLabelText('跳转到页码')).toHaveProperty('disabled',true)
 await act(async()=>finish(Response.json({...rows,matched_total:1})))
 expect(screen.queryByRole('button',{name:'下一页'})).toBeNull()
 expect(screen.getByText('one')).toBeTruthy()
})
it('keeps raw zero/NA with full-table count, server search and exact B03 row handoff',async()=>{
 const hash='a'.repeat(64),select=vi.fn();vi.mocked(apiFetch).mockImplementation(async url=>Response.json(String(url).includes('/tables/')?{key:'differential',columns:['row_key','feature_id','q_within_contrast','reason'],items:[{row_key:'row0',feature_id:'GENE0',q_within_contrast:'0',reason:'NA'}],page:1,page_size:50,total:2000,matched_total:1,sha256:hash,raw_text_values:true}:{id:'r1',kind:'comparison',provenance:'system_computed',inference_scope:'spot_exploratory',summary:{synthetic:true},methods:{},manifest:{},manifest_sha256:hash,task_id:'t1',task:{id:'t1',status:'succeeded'},members:[{id:'m1',key:'differential',format:'tsv',role:'table',sha256:hash,size_bytes:12,download_url:'/download'}]}));render(<InsightResults projectId="p1" resultId="r1" active onResearch={select}/>);const table=await screen.findByRole('table',{name:'完整结果表'});expect(within(table).getByText('0')).toBeTruthy();expect(within(table).getByText('NA')).toBeTruthy();expect(screen.getByText(/2000/)).toBeTruthy();expect(screen.getByText('区域探索',{exact:true})).toBeTruthy();fireEvent.change(screen.getByLabelText('搜索完整结果'),{target:{value:'GENE0'}});fireEvent.click(screen.getByRole('button',{name:'搜索'}));await waitFor(()=>expect(vi.mocked(apiFetch).mock.calls.some(([url])=>String(url).includes('search=GENE0'))).toBe(true));fireEvent.click(screen.getByRole('button',{name:'引用此行到研究发现'}));expect(select).toHaveBeenCalledWith(expect.objectContaining({source_kind:'bio_insight_result_member',source_id:'m1',locator:expect.objectContaining({kind:'row',table:'differential',row_key:{row_key:'row0'}})}))
})

it('translates the saved result table controls without translating its raw values',async()=>{
 const {setLocale}=await import('../../shared/i18n')
 const sha256='a'.repeat(64),row={row_key:'row1',weight:'0',pseudotime:'NA'}
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(String(url).includes('/tables/')?
  {key:'trajectory_results',columns:Object.keys(row),items:[row],page:1,page_size:50,total:3786,matched_total:3786,sha256}:
  {id:'r1',kind:'integration',provenance:'system_computed',inference_scope:'derived',summary:{},methods:{},manifest:{},task:{id:'task',status:'succeeded'},members:[{id:'m1',key:'trajectory_results',format:'tsv',role:'table',sha256}]}))
 render(<InsightResults projectId="p1" resultId="r1" active onResearch={()=>{}}/>)
 await screen.findByRole('table',{name:'完整结果表'})
 try {
  act(()=>setLocale('en'))
  const table=screen.getByRole('table',{name:'Full results table'})
  expect(screen.getByRole('combobox',{name:'Full results table'})).toBeTruthy()
  expect(screen.getByRole('textbox',{name:'Search full results'})).toBeTruthy()
  expect(screen.getByText('Total rows 3786 · Matches 3786 · Original text values are preserved. 0 and NA remain distinct.')).toBeTruthy()
  expect(within(table).getByText('0')).toBeTruthy()
  expect(within(table).getByText('NA')).toBeTruthy()
 } finally {act(()=>setLocale('zh-CN'))}
})

it('identifies descriptive composition, donor n and cell n while preserving the formal report entry',async()=>{
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(String(url).endsWith('/figures')?{items:[]}:{id:'comp',kind:'comparison',provenance:'system_computed',inference_scope:'sample_exploratory',summary:{total_cells:120,unit_count:4,labels_confirmed:false,inference_status:'descriptive',inference_reason:'donor_missing',actual_units:[{contrast_id:'composition',observation_level:'donor',n_numerator:2,n_denominator:1,spots_numerator:80,spots_denominator:40}]},methods:{config:{schema_version:5,method:'single_cell_composition',mode:'descriptive'}},manifest:{},manifest_sha256:'c'.repeat(64),task:{id:'task',status:'succeeded'},members:[]}))
 render(<InsightResults projectId="p1" resultId="comp" active onResearch={()=>{}}/>)
 await screen.findByText('供者组成仅描述；不生成 P 值。')
 expect(screen.getByText('分母细胞 n = 120 · donor × condition 单元数 = 4')).toBeTruthy()
 expect(screen.getByRole('columnheader',{name:'分子组供者 n'})).toBeTruthy()
 expect(screen.getByRole('columnheader',{name:'分子组细胞 n'})).toBeTruthy()
 expect(screen.getByRole('button',{name:'查看报告材料与费用'})).toHaveProperty('disabled',false)
 expect(screen.queryByRole('link',{name:'下载 Word 分析报告'})).toBeNull()
})

it('opens the saved Propeller table in the regular results and explains the contrast', async () => {
 const manifest = 'c'.repeat(64), tableHash = 'd'.repeat(64)
 const table = {id:'table',key:'composition_results',role:'table',format:'tsv',sha256:tableHash,size_bytes:70,download_url:'/download'}
 const counts = {...table,id:'counts',key:'composition_counts'}
 const result = {id:'comp',kind:'comparison',provenance:'system_computed',inference_scope:'donor_inference',
  summary:{actual_units:[{contrast_id:'composition',observation_level:'donor',numerator:'stim',denominator:'ctrl',n_numerator:4,n_denominator:4}]},
  methods:{name:'speckle_propeller',config:{schema_version:5,method:'single_cell_composition',mode:'donor_unpaired',numerator:'stim',denominator:'ctrl'}},
  manifest:{},manifest_sha256:manifest,task:{id:'task',status:'succeeded'},members:[counts,table]}
 const row = {label_id:'T',mean_proportion_denominator:'0.3300',mean_proportion_numerator:'0.5875',
  proportion_difference:'0.2575',p_adjust:'0.00048353808306252034',inference_status:'tested'}
 vi.mocked(apiFetch).mockImplementation(async url => {
  if (url.includes('/tables/composition_results?')) return Response.json({columns:Object.keys(row),items:[row],total:1,matched_total:1,page:1,page_size:50})
  if (url.includes('/tables/')) return Response.json({columns:[],items:[],total:0,matched_total:0,page:1,page_size:50})
  if (url.endsWith('/figures')) return Response.json({items:[]})
  return Response.json(result)
 })
 render(<InsightResults projectId="p1" resultId="comp" active onResearch={()=>{}}/>)
 const view = await screen.findByRole('table',{name:'完整结果表'})
 expect(screen.getByRole('combobox',{name:'完整结果表'})).toHaveProperty('value','composition_results')
 expect(screen.getByText('差值为分子组减参照组。相对比例的变化不能证明绝对丰度变化或因果关系。')).toBeTruthy()
 expect(screen.getByRole('columnheader',{name:'分子组供者 n'})).toBeTruthy()
 expect(within(view).getByText('0.3300')).toBeTruthy()
 expect(within(view).getByText('0.00048353808306252034')).toBeTruthy()
 expect(screen.queryByRole('button',{name:'查看固定组成解读'})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'查看报告材料与费用'}))
 await waitFor(()=>{
  const request=vi.mocked(apiFetch).mock.calls.find(([url])=>url.endsWith('/prepare'))
  expect(JSON.parse(String(request?.[1]?.body??'{}'))).toMatchObject({
   title:'单细胞组成分析报告',selection:{kind:'insight',result_version_id:'comp'},
  })
 })
})

it('renders donor units from the actual DE methods shape without a config wrapper',async()=>{
 vi.mocked(apiFetch).mockResolvedValue(Response.json({id:'de',kind:'comparison',provenance:'system_computed',inference_scope:'donor_inference',summary:{actual_units:[{contrast_id:'contrast_1',observation_level:'donor',n_numerator:4,n_denominator:4,spots_numerator:60,spots_denominator:70}]},methods:{name:'PyDESeq2_0.5.4_Wald',single_cell_selection:{processed_source_id:'p',annotation_source_id:'ann',label_ids:['T'],labels_confirmed:true,label_basis:'manual'}},manifest:{},manifest_sha256:'d'.repeat(64),task:{id:'task',status:'succeeded'},members:[]}))
 render(<InsightResults projectId="p1" resultId="de" active onResearch={()=>{}}/>)
 await screen.findByText('同类型供者比较与推断边界')
 expect(screen.getByRole('columnheader',{name:'分子组供者 n'})).toBeTruthy()
 expect(screen.getByRole('columnheader',{name:'分子组细胞 n'})).toBeTruthy()
 expect(screen.queryByText('供者组成仅描述；不生成 P 值。')).toBeNull()
})

it('shows a single actual donor and cell column for one-condition description',async()=>{
 vi.mocked(apiFetch).mockResolvedValue(Response.json({id:'one',kind:'comparison',provenance:'system_computed',inference_scope:'sample_exploratory',summary:{total_cells:20,unit_count:1,labels_confirmed:false,actual_units:[{contrast_id:'composition',observation_level:'donor',numerator:'healthy',denominator:'healthy',n_numerator:0,n_denominator:1,spots_numerator:0,spots_denominator:20}]},methods:{config:{schema_version:5,mode:'descriptive',numerator:'healthy',denominator:'healthy'},single_condition_description:true},manifest:{},manifest_sha256:'e'.repeat(64),task:{id:'task',status:'succeeded'},members:[]}))
 render(<InsightResults projectId="p1" resultId="one" active onResearch={()=>{}}/>)
 await screen.findByText('单条件组成描述；相同条件只计数一次，不计算组间差值、比值或 P 值。')
 expect(screen.getByRole('columnheader',{name:'实际供者 n'})).toBeTruthy()
 expect(screen.getByRole('columnheader',{name:'实际细胞 n'})).toBeTruthy()
 expect(screen.queryByRole('columnheader',{name:'分子组供者 n'})).toBeNull()
})

it('defers method details and pages the large manifest only while its view is shown',async()=>{
 const value={id:'lazy1',kind:'comparison',provenance:'system_computed',inference_scope:'spot_exploratory',summary:{note:'VISIBLE SUMMARY'},methods:{note:'METHOD DETAIL'},manifest:{members:Array.from({length:250},(_,i)=>({note:'MANIFEST MEMBER '+i}))},manifest_sha256:'f'.repeat(64),task:{id:'task',status:'succeeded'},members:[]}
 vi.mocked(apiFetch).mockImplementation(async()=>Response.json(value))
 const {container}=render(<InsightResults projectId="p1" resultId="lazy1" active onResearch={()=>{}}/>)
 await screen.findByText('VISIBLE SUMMARY')
 expect(container.querySelector('details, summary, [aria-expanded]')).toBeNull()
 expect(screen.queryByText('METHOD DETAIL')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'结果概况、方法与来源'}))
 expect(screen.getByText('METHOD DETAIL')).toBeTruthy()
 expect(screen.queryByText('MANIFEST MEMBER 249')).toBeNull()
 expect(screen.getByText('complete downloads')).toBeTruthy()
 const views=within(screen.getByRole('navigation',{name:'固定结果详情视图'}))
 fireEvent.click(views.getByRole('button',{name:'完整来源、环境、限制与清单'}))
 expect(screen.getByText('MANIFEST MEMBER 0')).toBeTruthy()
 expect(screen.queryByText('MANIFEST MEMBER 249')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'最后一页'}))
 expect(screen.getByText('MANIFEST MEMBER 249')).toBeTruthy()
 fireEvent.click(views.getByRole('button',{name:'方法、统计单位与校正族'}))
 expect(screen.getByText('METHOD DETAIL')).toBeTruthy()
 expect(screen.queryByText('MANIFEST MEMBER 249')).toBeNull()
})
it('resets the detail view on result changes and supports English controls',async()=>{
 const {setLocale}=await import('../../shared/i18n')
 const value=(id:string)=>({id,kind:'comparison',provenance:'system_computed',inference_scope:'spot_exploratory',summary:{note:'SUMMARY '+id},methods:{note:'METHOD '+id},manifest:{note:'MANIFEST '+id},manifest_sha256:'a'.repeat(64),task:{id:'task',status:'succeeded'},members:[]})
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(value(String(url).includes('/new')?'new':'old')))
 const view=render(<InsightResults projectId="p1" resultId="old" active onResearch={()=>{}}/>)
 await screen.findByText('SUMMARY old')
 fireEvent.click(screen.getByRole('button',{name:'结果概况、方法与来源'}))
 fireEvent.click(screen.getByRole('button',{name:'完整来源、环境、限制与清单'}))
 expect(screen.getByText('MANIFEST old')).toBeTruthy()
 view.rerender(<InsightResults projectId="p1" resultId="new" active onResearch={()=>{}}/>)
 await screen.findByText('SUMMARY new')
 expect(screen.queryByText('MANIFEST old')).toBeNull()
 expect(screen.queryByText('MANIFEST new')).toBeNull()
 expect(screen.queryByRole('dialog')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'结果概况、方法与来源'}))
 expect(screen.getByText('METHOD new')).toBeTruthy()
 act(()=>setLocale('en'))
 fireEvent.click(screen.getByRole('button',{name:'Full sources, environment, limitations, and manifest'}))
 expect(screen.getByText('MANIFEST new')).toBeTruthy()
 expect(screen.getByRole('button',{name:'Full sources, environment, limitations, and manifest'}).getAttribute('aria-pressed')).toBe('true')
 act(()=>setLocale('zh-CN'))
})

it('keeps scientific values and warnings in view and preserves exact source keys in raw details and citations',async()=>{
 const label='24d74dd9-6d76-41cb-951e-0ead26fcfccc',hash='a'.repeat(64),select=vi.fn()
 const row={row_key:hash,label_id:label,p_value:'0',q_within_contrast:'NA',provenance:'full lineage',correction_family_id:'internal family'}
 const result={id:'de',kind:'comparison',inference_scope:'donor_inference',
  summary:{row_count:15620,warnings:['Check the independent donors.']},
  methods:{label_names:{[label]:'CD4 T cells'},warnings:['Check the independent donors.']},
  manifest:{},task:{id:'t',status:'succeeded'},members:[{id:'m',key:'comparison_results',format:'tsv',sha256:hash}]}
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(url.includes('/tables/')?
  {columns:Object.keys(row),items:[row],total:15620,matched_total:15620,page:1,page_size:50}:result))
 render(<InsightResults projectId="p" resultId="de" active onResearch={select}/>)
 const table=await screen.findByRole('table',{name:'完整结果表'})
 expect(screen.getByText('Check the independent donors.')).toBeTruthy()
 expect(within(table).getByText('CD4 T cells')).toBeTruthy()
 expect(within(table).getByText('0')).toBeTruthy()
 expect(within(table).getByText('NA')).toBeTruthy()
 for(const raw of [hash,label,'full lineage','internal family'])expect(screen.queryByText(raw)).toBeNull()
 fireEvent.click(within(table).getByRole('button',{name:'查看行明细'}))
 const dialog=within(screen.getByRole('dialog'))
 for(const raw of [hash,label,'full lineage','internal family'])expect(dialog.queryByText(raw)).toBeNull()
 expect(dialog.getByText('CD4 T cells')).toBeTruthy()
 expect(dialog.getByText('0')).toBeTruthy()
 expect(dialog.getByText('NA')).toBeTruthy()
 fireEvent.click(dialog.getByRole('button',{name:'关闭详情'}))
 fireEvent.change(screen.getByLabelText('引用到研究发现的结果列'),{target:{value:'p_value'}})
 fireEvent.click(within(table).getByRole('button',{name:'引用此行到研究发现'}))
 expect(select).toHaveBeenCalledWith(expect.objectContaining({locator:{kind:'row',table:'comparison_results',row_key:{row_key:hash},column:'p_value'}}))
})
