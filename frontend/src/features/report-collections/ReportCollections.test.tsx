import {afterEach,expect,test,vi} from 'vitest'
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react'
import ReportCollections from './ReportCollections'
import {correlationResult} from '../analysis/correlationFixtures'
import {setLocale} from '../../shared/i18n'
import {defaultConfig} from '../figure-workbench/config'
import {readerEngine,readerPolicy,readerProjection,wordSha} from '../reports/statisticsReaderFixtures'
const source=correlationResult.source
const config={id:'config-version',source,config:{...defaultConfig('scatter','zh-CN'),style:{...defaultConfig('scatter','zh-CN').style,title:'Study association'}}}
const pending={result:correlationResult,figure:null,explanation:null,configuration:config,projection:{id:'projection1'}}
const request={id:'request1',version_id:'cv1',export_revision:1,status:'waiting',missing:[{figure_config_version_id:'config-version',kind:'figure'}],report:null}
const version={id:'cv1',revision:1,title:'Study report',language:'zh-CN',automatic:true,items:[{...pending,figure_number:1}],requests:[request]}
const collection={id:'collection1',title:'Study report',current_version_id:'cv1',versions:[version]}
const props={projectId:'p1',fileId:'f1',source,language:'zh-CN' as const}
afterEach(()=>{cleanup();vi.unstubAllGlobals();setLocale('zh-CN')})
test('never picks a different explanation by arbitrary identifier when two interpretations share a figure',async()=>{
 const figure={schema_version:5,id:'fig1',analysis_run_id:correlationResult.id,file_id:'f1',setup_revision:correlationResult.setup_revision,
  source,source_sha256:source.source_sha256,sha256:'d'.repeat(64),figure_kind:'scatter',figure_config_version_id:config.id,
  language:'zh-CN',title:'Study',caption:'Frozen',numbering_mode:'external',figure_number:null,verification:{status:'matched'},engine:{id:'openai_figure_workbench_v1'}}
 const choice=(id:string,text:string)=>({...pending,figure,explanation:{schema_version:5,id,figure_id:figure.id,figure_sha256:figure.sha256,
  analysis_run_id:correlationResult.id,language:'zh-CN',verification:{status:'references_checked'},
  sections:['purpose','data','methods','results','interpretation','paper_text'].map(key=>({key,title:key,text})),limitations:[]}})
 const options=[choice('e1','First interpretation'),choice('e2','Second interpretation')]
 const saved={...collection,title:'分析报告',versions:[{...version,title:'分析报告',items:[options[1]],requests:[]}]}
 const fetch=vi.fn(async(url:string,init?:RequestInit)=>Response.json(init?.method==='POST'?saved:url.includes('/candidates')?{items:options}:{items:[]}))
 vi.stubGlobal('fetch',fetch)
 render(<ReportCollections {...props} currentRunId={correlationResult.id} taskLayout/>)
 fireEvent.click(await screen.findByRole('button',{name:'新建报告集合'}))
 const first=screen.getByRole('checkbox',{name:/First interpretation/}) as HTMLInputElement
 const second=screen.getByRole('checkbox',{name:/Second interpretation/}) as HTMLInputElement
 expect(first.checked).toBe(false);expect(second.checked).toBe(false)
 expect((screen.getByRole('button',{name:'保存并启用集合'}) as HTMLButtonElement).disabled).toBe(true)
 fireEvent.click(second);fireEvent.click(screen.getByRole('button',{name:'保存并启用集合'}))
 await waitFor(()=>expect(fetch.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1))
 const body=fetch.mock.calls.find(([,init])=>init?.method==='POST')![1]!.body
 expect(JSON.parse(String(body)).items).toEqual([{figure_id:'fig1',explanation_id:'e2',caption:null}])
})
test('new collection preselects this run only and opens its exact automatic export without a second submission',async()=>{
 const other={...pending,configuration:{...config,id:'other-version',config:{...config.config,style:{...config.config.style,title:'Other result'}}},result:{...correlationResult,id:'other-run'}}
 const fixed={...collection,title:'分析报告',versions:[{...version,title:'分析报告',requests:[{...request,renderer_version:readerEngine,output_policy:readerPolicy}]}]}
 let saved=false
 const fetch=vi.fn(async(url:string,init?:RequestInit)=>{
  if(init?.method==='POST'){saved=true;return Response.json(fixed)}
  return Response.json(url.includes('/candidates')?{items:[other,pending]}:{items:saved?[fixed]:[]})
 })
 vi.stubGlobal('fetch',fetch)
 render(<ReportCollections {...props} currentRunId={correlationResult.id} taskLayout/>)
 fireEvent.click(await screen.findByRole('button',{name:'新建报告集合'}))
 expect((screen.getByLabelText('集合标题') as HTMLInputElement).value).toBe('分析报告')
 expect((screen.getByLabelText('Study association · 图表待生成') as HTMLInputElement).checked).toBe(true)
 expect((screen.getByLabelText('Other result · 图表待生成') as HTMLInputElement).checked).toBe(false)
 expect(fetch.mock.calls.every(([,init])=>!init?.method)).toBe(true)
 const button=screen.getByRole('button',{name:'保存并启用集合'})
 fireEvent.click(button);fireEvent.click(button)
 await screen.findByText(/等待所需图表与解释/)
 expect((screen.getByLabelText('查看集合版本') as HTMLSelectElement).value).toBe('cv1')
 expect((screen.getByRole('button',{name:'生成新版报告'}) as HTMLButtonElement).disabled).toBe(true)
 const posts=fetch.mock.calls.filter(([,init])=>init?.method==='POST')
 expect(posts).toHaveLength(1)
 expect(JSON.parse(String(posts[0][1]?.body)).items).toEqual([{figure_config_version_id:'config-version',explanation_engine:'figure_explanation_v1',caption:null}])
})
test('keeps collection Word and frozen revisions without PDF history requests',async()=>{
 const report={schema_version:1,id:'collection-report1',filename:'saved.docx',collection_id:'collection1',collection_version_id:'cv1',build_request_id:'request1',export_revision:2,language:'zh-CN',sha256:'a'.repeat(64),input_sha256:'b'.repeat(64),size_bytes:100,engine:{id:'collection_word_v1'}}
 const saved={...collection,versions:[{...version,requests:[{...request,export_revision:2,status:'succeeded',missing:[],report}]}]}
 const fetcher=vi.fn(async(url:string,init?:RequestInit)=>url.includes('/pdf-exports')?init?.method==='POST'?Response.json({detail:{code:'pdf_renderer_unavailable'}},{status:503}):Response.json({items:[]}):Response.json(url.includes('/candidates')?{items:[pending]}:{items:[saved]}));vi.stubGlobal('fetch',fetcher)
 render(<ReportCollections {...props}/>);await screen.findByRole('link',{name:'下载此版本 Word'});expect(screen.queryByRole('button',{name:'生成 PDF'})).toBeNull()
 expect(screen.getByRole('button',{name:'排版与公式'})).toBeTruthy();expect(fetcher.mock.calls.some(([url])=>url.includes('/layout-exports'))).toBe(false)
 expect(screen.getByRole('link',{name:'下载此版本 Word'})).toBeTruthy();expect(screen.getByText(/导出版本 2/)).toBeTruthy();expect(fetcher.mock.calls.some(([,i])=>i?.method==='POST')).toBe(false)
 expect(fetcher.mock.calls.some(([url])=>url.includes('/pdf-exports'))).toBe(false);expect(screen.queryByRole('region',{name:/PDF/})).toBeNull()
})

test('shows the detailed body for the selected ordered export and keeps an old Word and waiting policy separate',async()=>{
 const older={schema_version:1,id:'older-word',filename:'saved.docx',collection_id:'collection1',collection_version_id:'cv1',build_request_id:'old-request',export_revision:2,language:'zh-CN',sha256:wordSha,input_sha256:'b'.repeat(64),size_bytes:200,engine:{id:'collection_word_v1'}}
 const baseReport={...older,id:'detailed-word',build_request_id:'new-request',export_revision:3,engine:{id:readerEngine}}
 const newest={...baseReport,...readerProjection('collection_word_report','collection-task','fixed-report',['Second selected panel','First selected panel'])}
 const second={...pending,configuration:{...config,id:'second-config-version'},projection:{id:'projection2'}}
 const fixed={...version,items:[{...second,figure_number:1},{...pending,figure_number:2}],requests:[
  {...request,id:'new-request',task_id:'collection-task',renderer_version:readerEngine,output_policy:readerPolicy,export_revision:3,status:'succeeded',missing:[],report:newest},
  {...request,id:'old-request',renderer_version:'collection_word_v1',output_policy:null,export_revision:2,status:'succeeded',missing:[],report:older},
  {...request,renderer_version:readerEngine,output_policy:readerPolicy},
 ]}
 let requests=fixed.requests
 const server=vi.fn(async(url:string,_init?:RequestInit)=>Response.json(url.includes('/candidates')?{items:[pending,second]}:{items:[{...collection,versions:[{...fixed,requests}]}]}))
 vi.stubGlobal('fetch',server)
 render(<ReportCollections {...props} taskLayout/>)
 fireEvent.click(await screen.findByRole('button',{name:'打开报告集合 Study report'}))
 const narrative=await screen.findByRole('region',{name:'详细报告解读'})
 expect(screen.getByRole('link',{name:'下载 Word 报告'}).getAttribute('href')).toBe(newest.members[0].download_url)
 const inspect=within(narrative).getByRole('button',{name:'查看逐图解读（2 张）'})
 fireEvent.click(inspect)
 const figures=within(screen.getByRole('dialog',{name:'逐图解读'}))
 expect(figures.getAllByRole('heading',{level:6}).map(h=>h.textContent)).toEqual(['图 1 Second selected panel','图 2 First selected panel'])
 fireEvent.click(figures.getByRole('button',{name:'关闭详情'}))
 expect(screen.queryByRole('dialog',{name:'逐图解读'})).toBeNull()
 expect(document.activeElement).toBe(inspect)
 expect(screen.getByRole('button',{name:'预览九类报告内容'})).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'导出与下载'}))
 expect(screen.getByRole('link',{name:'下载 Word 报告'}).getAttribute('href')).toBe(newest.members[0].download_url)
 expect(screen.getByRole('link',{name:'下载 XLSX 结果表'}).getAttribute('href')).toBe(newest.members[1].download_url)
 expect(screen.getByRole('link',{name:'下载复现资料（ZIP）'}).getAttribute('href')).toBe(newest.members[2].download_url)
 expect(screen.getByRole('link',{name:'下载此版本 Word'}).getAttribute('href')).toMatch(/\/reports\/older-word\/download$/)
 expect(screen.getByText(/等待所需图表与解释/)).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'报告内容'}))
 const select=screen.getByLabelText('查看已保存的导出版本') as HTMLSelectElement
 fireEvent.change(select,{target:{value:'old-request'}})
 expect(screen.queryByRole('region',{name:'详细报告解读'})).toBeNull()
 requests=requests.filter(entry=>entry.id!=='old-request')
 fireEvent.click(screen.getByRole('button',{name:'重新读取集合与成果'}))
 await waitFor(()=>expect(screen.getByRole('alert').textContent).toBe('所选导出版本不可用'))
 expect(select.value).toBe('old-request')
 expect(screen.queryByRole('region',{name:'详细报告解读'})).toBeNull()
 expect(server.mock.calls.every(([,init])=>!init?.method)).toBe(true)
})
test('pending figure selection saves an exact configuration dependency without paid work',async()=>{
 const fetch=vi.fn(async(url:string,init?:RequestInit)=>Response.json(init?.method==='POST'?collection:url.includes('/candidates')?{items:[pending]}:{items:[]}));vi.stubGlobal('fetch',fetch)
 render(<ReportCollections {...props}/>)
 await screen.findByText('Study association · 图表待生成')
 fireEvent.change(screen.getByLabelText('集合标题'),{target:{value:'Study report'}})
 fireEvent.click(screen.getByLabelText('Study association · 图表待生成'))
 fireEvent.click(screen.getByRole('button',{name:'保存并启用集合'}))
 await waitFor(()=>expect(fetch.mock.calls.some(([,init])=>init?.method==='POST')).toBe(true))
 const mutation=fetch.mock.calls.find(([,init])=>init?.method==='POST')!
 expect(mutation[0]).toBe('/api/v1/projects/p1/report-collections')
 expect(JSON.parse(String(mutation[1]?.body))).toMatchObject({automatic:true,items:[{figure_config_version_id:'config-version'}]})
 expect(fetch.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1)
})
test('explicit export reuses its key after an uncertain response and GET never creates a report',async()=>{
 const keys:string[]=[]
 vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
  if(init?.method==='POST'){keys.push(new Headers(init.headers).get('Idempotency-Key')!);if(keys.length===1)throw new TypeError('network');return Response.json({...request,export_revision:2})}
  return Response.json(url.includes('/candidates')?{items:[pending]}:{items:[collection]})
 }))
 render(<ReportCollections {...props}/>)
 await screen.findByText('集合版本 1 · 当前版本')
 expect(keys).toEqual([])
 fireEvent.click(screen.getByRole('button',{name:'生成新版报告'}))
 await screen.findByRole('alert')
 fireEvent.click(screen.getByRole('button',{name:'生成新版报告'}))
 await waitFor(()=>expect(keys.length).toBe(2))
 expect(keys[0]).toBe(keys[1])
})
test('English collection interface keeps internal IDs out of visible text',async()=>{
 setLocale('en');const enPending={...pending,configuration:{...config,config:{...config.config,language:'en'}}}
 const enCollection={...collection,versions:[{...version,language:'en',items:[enPending]}]}
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.includes('/candidates')?{items:[enPending]}:{items:[enCollection]})))
 render(<ReportCollections {...props} language='en'/>)
 await screen.findByText('Study association · Figure generation pending')
 expect(screen.getByText('Collection version 1 · Current version')).toBeTruthy()
 expect(document.body.textContent).not.toMatch(/[\u4e00-\u9fff]/)
 expect(document.body.textContent).not.toContain('config-version')
 expect(document.body.textContent).not.toContain(source.dataset_sha256)
})

test('nine-section preview uses readable facts and scoped enum labels while preserving author text',async()=>{
 const keys=['overview','quality','processing','methods','statistics','figures','explanations','findings','summary']
 const content={source:{kind:'prepared_dataset_version',rules_version:'excel_profile_v1',dataset_version:1},record_count:5,valid_count:4,research_request:{question:'confirmed',observation_structure:'independent'},selected_fields:[{name:'confirmed',prepared_unit:{status:'confirmed',value:'confirmed'},type_counts:{number:4}}],method:'pearson_beta_two_sided',statistics:{n:4,p_value:{value:0.2,method:'pearson_beta_two_sided'},warnings:['correlation_not_causation']},rules_version:'analysis_plan_rules_v3',engine:{id:'internal-engine'},missing:true}
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.endsWith('/preview')?{schema_version:1,language:'zh-CN',items:[pending],ready:false,missing:[{figure_id:'pending',kind:'figure'}],sections:keys.map(key=>({key,title:key,content:[content]}))}:url.includes('/candidates')?{items:[pending]}:{items:[collection]})))
 const {container}=render(<ReportCollections {...props}/>);fireEvent.click(await screen.findByRole('button',{name:'预览九类报告内容'}))
 await screen.findByText('九类报告内容预览')
 const preview=container.querySelector('.report-preview')!
 expect(preview.querySelectorAll(':scope > section')).toHaveLength(9)
 expect(preview.querySelectorAll(':scope > details')).toHaveLength(0)
 expect(preview.textContent).toContain('所选字段');expect(preview.textContent).toContain('研究声明')
 expect(preview.textContent).toContain('Pearson双侧Beta检验');expect(preview.textContent).toContain('已确认')
 expect(preview.textContent).toContain('confirmed');expect(preview.textContent).toContain('0.2')
 expect(preview.textContent).not.toMatch(/资料|prepared_dataset_version|excel_profile_v1|analysis_plan_rules_v3|pearson_beta_two_sided|internal-engine/)
})

test('task layout opens a fixed collection version and retains its editor draft behind list navigation',async()=>{
 const fetcher=vi.fn(async(url:string,_init?:RequestInit)=>Response.json(url.includes('/candidates')?{items:[pending]}:{items:[collection]}));vi.stubGlobal('fetch',fetcher)
 render(<ReportCollections {...props} taskLayout/>)
 fireEvent.click(await screen.findByRole('button',{name:'打开报告集合 Study report'}))
 fireEvent.click(screen.getByRole('button',{name:'调整内容与顺序'}))
 fireEvent.change(screen.getByLabelText('集合标题'),{target:{value:'Unsaved collection'}})
 fireEvent.click(screen.getByRole('button',{name:'返回集合列表'}))
 expect(screen.queryByRole('textbox',{name:'集合标题'})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'继续编辑集合草稿'}))
 expect((screen.getByLabelText('集合标题') as HTMLInputElement).value).toBe('Unsaved collection')
 expect(fetcher.mock.calls.filter(([,init])=>(init as RequestInit|undefined)?.method==='POST')).toHaveLength(0)
})

test('collection selection stays on its fixed version after reload and returning through the list',async()=>{
 let updated=false
 const latest={...version,id:'cv2',revision:2,title:'New report',requests:[]}
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.includes('/candidates')?{items:[pending]}:{items:[updated?{...collection,current_version_id:'cv2',versions:[latest,version]}:collection]})))
 render(<ReportCollections {...props} taskLayout/>)
 fireEvent.click(await screen.findByRole('button',{name:'打开报告集合 Study report'}))
 updated=true;fireEvent.click(screen.getByRole('button',{name:'重新读取集合与成果'}))
 await screen.findByText('集合版本 1 · 历史版本')
 expect((screen.getByLabelText('查看集合版本') as HTMLSelectElement).value).toBe('cv1')
 fireEvent.click(screen.getByRole('button',{name:'返回集合列表'}))
 fireEvent.click(screen.getByRole('button',{name:'打开报告集合 Study report'}))
 expect((screen.getByLabelText('查看集合版本') as HTMLSelectElement).value).toBe('cv1')
})

test('finishing a requested collection preview never takes the user back from the list',async()=>{
 let finish!:(r:Response)=>void
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>url.endsWith('/preview')?new Promise<Response>(r=>{finish=r}):Response.json(url.includes('/candidates')?{items:[pending]}:{items:[collection]})))
 render(<ReportCollections {...props} taskLayout/>)
 fireEvent.click(await screen.findByRole('button',{name:'打开报告集合 Study report'}))
 fireEvent.click(screen.getByRole('button',{name:'预览九类报告内容'}))
 await waitFor(()=>expect(finish).toBeTruthy())
 fireEvent.click(screen.getByRole('button',{name:'返回集合列表'}))
 finish(Response.json({schema_version:1,language:'zh-CN',items:[pending],ready:false,missing:[],sections:['overview','quality','processing','methods','statistics','figures','explanations','findings','summary'].map(key=>({key,title:key,content:[]}))}))
 await waitFor(()=>expect(screen.getByRole('button',{name:'打开报告集合 Study report'})).toBeTruthy())
 expect(screen.queryByRole('heading',{name:'九类报告内容预览'})).toBeNull()
})

test('an uncertain collection export permits explicit navigation confirmation instead of permanently blocking the project',async()=>{
 let guard=()=>true
 const register=(next:()=>boolean)=>{guard=next;return()=>{}}
 const confirm=vi.spyOn(window,'confirm').mockReturnValue(true),alert=vi.spyOn(window,'alert').mockImplementation(()=>{})
 vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{if(init?.method==='POST')throw new TypeError('offline');return Response.json(url.includes('/candidates')?{items:[pending]}:{items:[collection]})}))
 render(<ReportCollections {...props} registerLeaveGuard={register}/>)
 fireEvent.click(await screen.findByRole('button',{name:'生成新版报告'}));await screen.findByRole('alert')
 expect(guard()).toBe(true);expect(confirm).toHaveBeenCalledTimes(1);expect(alert).not.toHaveBeenCalled()
 confirm.mockRestore();alert.mockRestore()
})

test('a collection whose current version has another language initially opens its matching frozen historical version',async()=>{
 const englishItem={...pending,configuration:{...config,config:{...config.config,language:'en'}}}
 const otherLanguage={...version,id:'cv2',revision:2,language:'en',items:[englishItem],requests:[]}
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.includes('/candidates')?{items:[pending]}:{items:[{...collection,current_version_id:'cv2',versions:[otherLanguage,version]}]})))
 render(<ReportCollections {...props} taskLayout/>)
 fireEvent.click(await screen.findByRole('button',{name:'打开报告集合 Study report'}))
 expect((screen.getByLabelText('查看集合版本') as HTMLSelectElement).value).toBe('cv1')
 expect(screen.getByText('集合版本 1 · 历史版本')).toBeTruthy()
 expect(screen.getByRole('button',{name:'调整内容与顺序'})).toBeTruthy()
})
