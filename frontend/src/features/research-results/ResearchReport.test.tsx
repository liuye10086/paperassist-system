import {act, cleanup, fireEvent, render, screen} from '@testing-library/react'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {clearApiSession, setApiSession} from '../../shared/api/client'
import {setLocale} from '../../shared/i18n'
import ResearchReport from './ResearchReport'
import type {Report} from './contracts'
import {readerProjection,wordSha} from '../reports/statisticsReaderFixtures'

beforeEach(()=>{setApiSession('csrf','owner');setLocale('zh-CN')})
afterEach(()=>{cleanup();vi.unstubAllGlobals();clearApiSession();setLocale('zh-CN')})

it.each(['statistics figure', 'statistics context without figures'])('keeps a formal report bound to its %s',async(kind)=>{
 const id='formal-statistics',taskId='statistics-task',hasFigure=kind==='statistics figure'
 const {reader_report,members}=readerProjection('word_report',taskId,id,hasFigure?['Fixed statistical panel']:[])
 const sources=hasFigure?[]:[{source_kind:'statistics_report_context',source_id:'fixed-statistics-context',locator:{kind:'object'}}]
 const figures=hasFigure?[{id:'statistics-figure',statistics_source:{
  analysis_run_id:'run1',result_sha256:wordSha,figure_id:'statistics-figure',figure_sha256:wordSha,
  explanation_id:'explanation1',explanation_sha256:wordSha,
 }}]:[]
 const task={id:taskId,project_id:'p1',task_type:'research_report',status:'succeeded'}
 const report={id,root_id:'r',revision:1,task,task_id:taskId,members,content:{
  title:'Fixed statistical report',language:'zh-CN',figures,tables:[],reader_report,
  finding:{content:{facts:[],methods:[],gaps:[],limitations:[],claims:[],sources}},
 }}
 const fetch=vi.fn(async(url:string,_init?:RequestInit)=>Response.json(url.endsWith('/research-reports/'+id)?report:
  url.endsWith('/progress')?{project_id:'p1',task_id:taskId,task_type:task.task_type,status:task.status,progress:null}:{items:[],total:0,page:1,page_size:20}))
 vi.stubGlobal('fetch',fetch)
 const onWriting=vi.fn()
 render(<ResearchReport projectId="p1" active selectedId={id} onSelect={vi.fn()} onWriting={onWriting}/>)
 await screen.findByText('Fixed results for this report.')
 expect(screen.queryByRole('button',{name:'以此报告另存新版本'})).toBeNull()
 expect(screen.queryByRole('link',{name:'以此报告另存新版本'})).toBeNull()
 expect(screen.getByRole('link',{name:'查看任务'}).getAttribute('href')).toBe('#project=p1&section=tasks&task=statistics-task')
 fireEvent.click(screen.getByRole('button',{name:'用于写作'}))
 expect(onWriting).toHaveBeenCalledWith({kind:'research_report_version',id})
 fireEvent.click(screen.getByRole('button',{name:'下载文件'}))
 expect(screen.getByRole('link',{name:/analysis\.docx/}).getAttribute('href')).toBe(members[0].download_url)
 fireEvent.click(screen.getByRole('button',{name:'处理记录'}))
 await screen.findByText('尚无阶段记录')
 expect(fetch.mock.calls.some(([url])=>url===`/api/v1/tasks/${taskId}/progress`)).toBe(true)
 expect(fetch.mock.calls.some(([,init])=>init?.method==='POST')).toBe(false)
})

it.each(['word_report','collection_word_report'])('links the formal report receipt to its actual %s retry and omits the research-only progress route',async(task_type)=>{
 const id='fixed-report',taskId='legacy-export-task'
 const report={id,root_id:'r',revision:1,content:{title:'Fixed statistical report',language:'en',
  finding:{revision:1,content:{facts:[],methods:[],gaps:[],limitations:[],claims:[],sources:[]}},figures:[],tables:[]},
  task:{id:taskId,status:'failed',task_type},task_id:taskId,members:[]}
 const fetch=vi.fn(async(url:string,_init?:RequestInit)=>Response.json(url.endsWith('/research-reports/'+id)?report:{items:[],total:0,page:1,page_size:20}))
 vi.stubGlobal('fetch',fetch)
 render(<ResearchReport projectId="p1" active selectedId={id} onSelect={vi.fn()}/>)
 const task=await screen.findByRole('link',{name:'查看任务'})
 expect(task.getAttribute('href')).toBe('#project=p1&section=tasks&task=legacy-export-task&view=actions')
 fireEvent.click(screen.getByRole('button',{name:'处理记录'}))
 expect(screen.queryByRole('button',{name:'以此报告另存新版本'})).toBeNull()
 expect(fetch.mock.calls.some(([url])=>url.endsWith('/progress'))).toBe(false)
 expect(fetch.mock.calls.some(([,init])=>init?.method==='POST')).toBe(false)
})

it('routes a saved native report back to its frozen selection when copying',async()=>{
 const report={id:'report-old',root_id:'r',revision:2,content:{title:'Fixed report',language:'en',
  finding:{revision:1,content:{facts:[],methods:[],gaps:[],limitations:[],claims:[],
   sources:[{source_kind:'bio_report_context',source_id:'context1'}]}},
  figures:[{id:'native-png',native_source:{source_kind:'bio_analysis_artifact',source_id:'native-png'}}],tables:[]},
  task:{id:'task',status:'succeeded'},members:[]}
 const fetch=vi.fn(async(url:string,_init?:RequestInit)=>Response.json(url.endsWith('/research-reports/report-old')?report:{items:[],total:0,page:1,page_size:20}))
 vi.stubGlobal('fetch',fetch)
 render(<ResearchReport projectId="p1" active selectedId="report-old" onSelect={vi.fn()}/>)
 const link=await screen.findByRole('link',{name:'以此报告另存新版本'})
 expect(link.getAttribute('href')).toContain('reportContext=context1')
 expect(screen.queryByRole('button',{name:'以此报告另存新版本'})).toBeNull()
 expect(fetch.mock.calls.some(([,init])=>init?.method==='POST')).toBe(false)
})

it('uses the fixed native narrative in the preview and retains raw method details in sources',async()=>{
 const raw='{"method":"internal_sample_method","opaque_setting":"private_protocol_parameter"}'
 const report={id:'report-old',root_id:'r',revision:2,content:{title:'Fixed native report',language:'en',
  finding:{revision:1,content:{facts:[],methods:[{id:'m1',title:'Scientific method',description:raw,parameters:{}}],
   gaps:[],limitations:[],claims:[],sources:[{source_kind:'bio_report_context',source_id:'context1'}]}},
  figures:[],tables:[],reader_report:{narrative:{methods_summary:'Normalized retained biological samples.'},figures:[]}},
  task:{id:'task',status:'succeeded'},members:[]}
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.endsWith('/research-reports/report-old')?report:{items:[],total:0,page:1,page_size:20})))
 render(<ResearchReport projectId="p1" active selectedId="report-old" onSelect={vi.fn()}/>)
 const narrative=await screen.findByText('Normalized retained biological samples.')
 const preview=narrative.closest('.result-module-body')!
 expect(preview.textContent).not.toContain('private_protocol_parameter')
 fireEvent.click(screen.getByRole('button',{name:'来源与方法'}))
 const source=screen.getByRole('heading',{name:'完整方法参数与追溯信息'}).closest('section')!
 expect(source.textContent).toContain('private_protocol_parameter')
})

it('loads method parameters on request and preserves all rows across pages and locales',async()=>{
 const observations=Array.from({length:1162},(_,index)=>({processed_version_id:'018e1234-1111-5555-8888-0123456789ab',barcode:`AAACAACGAATAGTTC-${String(index).padStart(4,'0')}`}))
 const groups=[{label:'numerator',observation_keys:observations.slice(0,580)},{label:'denominator',observation_keys:observations.slice(580)}]
 const parameters={plan_config:{groups},executed_config:{groups},primary_q:0,data_driven_grouping:false,missing:null,empty_text:'',empty_list:[],empty_object:{}}
 const raw=JSON.stringify(parameters)
 expect(raw.length).toBeGreaterThan(200000)
 const methods=[{id:'large-method',title:'Fixed comparison',description:'Complete executed method description.',parameters,software:{},executed:true},
  {id:'second-method',title:'Independent method',description:'A separate summary stays readable.',parameters:{zero:0,flag:false,missing:null},software:{},executed:true}]
 const report:Report={id:'report',root_id:'report',revision:1,parent_id:null,content:{title:'Frozen report',language:'zh-CN',finding:{id:'finding',set_id:'set',revision:1,parent_id:null,sha256:'a'.repeat(64),content:{title:'Fixed findings',sources:[],facts:[],methods,claims:[],conflicts:[],reviews:[],limitations:[],gaps:[],warnings:[],notes:''}},figures:[],tables:[]},task_id:'report-task',task:{id:'report-task',status:'succeeded'},members:[],manifest:null}
 const frozen=JSON.stringify(report)
 const fetch=vi.fn(async(url:string)=>Response.json(url.endsWith('/progress')?{project_id:'p1',task_id:'report-task',task_type:'research_report',status:'succeeded',progress:null}:url.endsWith('/research-reports/report')?report:{items:[report],total:1,page:1,page_size:20}))
 vi.stubGlobal('fetch',fetch)
 render(<ResearchReport projectId="p1" active selectedId="report" onSelect={vi.fn()}/>)
 await screen.findByRole('heading',{name:'Frozen report'})
 expect(document.body.textContent).not.toContain('AAACAACGAATAGTTC-')
 for(const method of methods){
  const description=screen.getByText(`${method.title} · ${method.description}`,{exact:false})
  expect(description.closest('details')).toBeNull()
 }
 fireEvent.click(screen.getByRole('button',{name:'来源与方法'}))
 const headings=screen.getAllByRole('heading',{name:'完整方法参数与追溯信息'})
 expect(headings).toHaveLength(2)
 const sections=headings.map(heading=>heading.parentElement!)
 expect(document.querySelector('details')).toBeNull()
 const methodParameters=sections[0].querySelector('dl')!
 function shownBarcodes(){
  const pages=Array.from(methodParameters.querySelectorAll<HTMLElement>('nav.record-pages'))
  expect(pages).toHaveLength(4)
  return pages.flatMap(nav=>{
   const next=nav.querySelectorAll('button')[2]
   const values:(string|null)[]=[]
   do {
    if(values.length)fireEvent.click(next)
    const cells=Array.from(nav.nextElementSibling!.querySelectorAll('dd > span'),cell=>cell.textContent)
     .filter(value=>value?.startsWith('AAACAACGAATAGTTC-'))
    expect(cells.length).toBeGreaterThan(0)
    expect(cells.length).toBeLessThanOrEqual(20)
    values.push(...cells)
   }while(!next.disabled&&values.length<=observations.length)
   fireEvent.click(nav.querySelector('button')!)
   return values
  })
 }
 const expectedBarcodes=[...observations,...observations].map(observation=>observation.barcode)
 expect(sections[0].querySelector('pre,code')).toBeNull()
 expect(methodParameters.textContent).not.toContain('sha256')
 expect(methodParameters.textContent).toContain('条码')
 expect(shownBarcodes()).toEqual(expectedBarcodes)
 expect(JSON.stringify(report)).toBe(frozen)
 const reportReads=()=>fetch.mock.calls.filter(([url])=>url.includes('/research-reports')).length
 const callsBeforeLocale=reportReads()
 act(()=>setLocale('en'))
 expect(screen.getAllByRole('heading',{name:'Complete method parameters and provenance'})).toHaveLength(2)
 expect(methodParameters.textContent).toContain('Barcode')
 expect(methodParameters.textContent).not.toContain('条码')
 expect(shownBarcodes()).toEqual(expectedBarcodes)
 expect(JSON.stringify(report)).toBe(frozen)
 expect(reportReads()).toBe(callsBeforeLocale)
 expect(sections[1].querySelector('pre,code')).toBeNull();expect(sections[1].textContent).toContain('0');expect(sections[1].textContent).toContain('No');expect(sections[1].textContent).toContain('Unavailable')
})

it('offers the selected successful report as a fixed writing source without creating a task',async()=>{
 const report={id:'report-old',root_id:'r',revision:2,content:{title:'Fixed report',finding:{revision:1,content:{facts:[],methods:[],gaps:[],limitations:[],claims:[]}},tables:[],included_pdf:false},task:{id:'task',status:'succeeded'},members:[]}
 const fetch=vi.fn(async(url:string,_init?:RequestInit)=>Response.json(url.endsWith('/research-reports/report-old')?report:{items:[],total:0,page:1,page_size:20}));vi.stubGlobal('fetch',fetch)
 const onWriting=vi.fn();render(<ResearchReport projectId="p1" active selectedId="report-old" onSelect={vi.fn()} onWriting={onWriting}/>);await screen.findByRole('heading',{name:'Fixed report'});screen.getByRole('button',{name:'用于写作'}).click();expect(onWriting).toHaveBeenCalledWith({kind:'research_report_version',id:'report-old'});expect(fetch.mock.calls.every(([,init])=>!init?.method||init.method==='GET')).toBe(true)
})

it.each(['succeeded','running','failed'])('keeps %s report content separate from processing history',async status=>{
 const report={id:'report-old',root_id:'r',revision:2,content:{title:'Fixed report',finding:{revision:1,content:{facts:[],methods:[],gaps:[],limitations:[],claims:[]}},tables:[{key:'source-table',expected_rows:8}],included_pdf:false},task:{id:'task',status},members:[{id:'docx',key:'analysis',format:'docx',size_bytes:100,download_url:'/api/v1/projects/p1/research-reports/report-old/members/docx/download',properties:{tables:'Source table metadata'}}]}
 const stamp='2026-11-05T09:58:05.167769+08:00'
 const progress={project_id:'p1',task_id:'task',task_type:'research_report',status,progress:{stage:'published',stage_started_at:stamp,stage_ended_at:stamp,stage_elapsed_seconds:0,observed_at:stamp,stages:[{stage:'source_verification',started_at:stamp,ended_at:stamp,elapsed_seconds:1.4}]}}
 const fetch=vi.fn(async(url:string,_init?:RequestInit)=>Response.json(url.endsWith('/progress')?progress:url.endsWith('/research-reports/report-old')?report:{items:[],total:0,page:1,page_size:20}));vi.stubGlobal('fetch',fetch)
 render(<ResearchReport projectId="p1" active selectedId="report-old" onSelect={vi.fn()}/>);
 await screen.findByRole('heading',{name:'Fixed report'})
 expect(screen.queryByRole('heading',{name:'已记录阶段与耗时'})).toBeNull()
 expect(fetch.mock.calls.some(([url])=>url.endsWith('/progress'))).toBe(false)
 fireEvent.click(screen.getByRole('button',{name:'下载文件'}))
 expect(screen.getByRole('link',{name:'下载 analysis.docx'})).toBeTruthy()
 expect(screen.queryByText('Source table metadata')).toBeNull()
 expect(screen.queryByRole('heading',{name:'原始结果表与行数'})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'处理记录'}))
 expect(await screen.findByRole('heading',{name:'已记录阶段与耗时'})).toBeTruthy()
 expect(screen.queryByRole('link',{name:'下载 analysis.docx'})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'来源与方法'}))
 expect(screen.queryByRole('heading',{name:'已记录阶段与耗时'})).toBeNull()
 expect(screen.getByRole('heading',{name:'原始结果表与行数'})).toBeTruthy()
 expect(screen.getByText('Source table metadata')).toBeTruthy()
 expect(document.querySelector('details')).toBeNull()
 expect(fetch.mock.calls.every(([,init])=>!init?.method||init.method==='GET')).toBe(true)
})

it.each(['queued','running','failed'])('does not offer a %s report for writing',async status=>{
 const report={id:'report-old',root_id:'r',revision:2,content:{title:'Fixed report',finding:{revision:1,content:{facts:[],methods:[],gaps:[],limitations:[],claims:[]}},tables:[],included_pdf:false},task:{id:'task',status},members:[]}
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.endsWith('/research-reports/report-old')?report:{items:[],total:0,page:1,page_size:20})))
 render(<ResearchReport projectId="p1" active selectedId="report-old" onSelect={vi.fn()} onWriting={vi.fn()}/>);await screen.findByRole('heading',{name:'Fixed report'});expect(screen.queryByRole('button',{name:'用于写作'})).toBeNull()
})

it('keeps saved report Word and tables without PDF history or a ZIP containing PDF',async()=>{
 const member=(format:string)=>({id:format,key:format==='docx'?'report':'saved',format,sha256:'a'.repeat(64),size_bytes:100,download_url:`/api/v1/projects/p1/research-reports/report-old/members/${format}/download`})
 const report={id:'report-old',root_id:'r',revision:2,content:{title:'Fixed report',finding:{revision:1,content:{facts:[],methods:[],gaps:[],limitations:[],claims:[]}},tables:[],included_pdf:true},task:{id:'task',status:'succeeded'},members:[member('docx'),member('pdf'),member('xlsx'),member('zip')]}
 const fetch=vi.fn(async(url:string)=>Response.json(url.endsWith('/research-reports/report-old')?report:{items:[],total:0,page:1,page_size:20}));vi.stubGlobal('fetch',fetch)
 render(<ResearchReport projectId="p1" active selectedId="report-old" onSelect={vi.fn()}/>)
 fireEvent.click(await screen.findByRole('button',{name:'下载文件'}));expect(await screen.findByRole('link',{name:'下载 report.docx'})).toBeTruthy();expect(screen.getByRole('link',{name:'下载 saved.xlsx'})).toBeTruthy()
 expect(screen.queryByRole('link',{name:'下载 saved.pdf'})).toBeNull();expect(screen.queryByRole('link',{name:'下载 saved.zip'})).toBeNull()
 expect(screen.queryByRole('region',{name:/PDF/})).toBeNull();expect(fetch.mock.calls.some(([url])=>url.includes('/pdf-exports'))).toBe(false)
})

it('hides a legacy report ZIP whose package manifest includes figure PDF even without an included PDF export',async()=>{
 const member=(format:string)=>({id:format,key:'saved',format,sha256:'a'.repeat(64),size_bytes:100,download_url:`/api/v1/projects/p1/research-reports/report-old/members/${format}/download`})
 const report={id:'report-old',root_id:'r',revision:2,content:{title:'Fixed report',finding:{revision:1,content:{facts:[],methods:[],gaps:[],limitations:[],claims:[]}},tables:[],included_pdf:null},task:{id:'task',status:'succeeded'},members:[member('docx'),member('zip')],manifest:{package_manifest:{members:[{name:'report.docx'},{name:'figures/figure_01/plot.pdf'}]}}}
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.endsWith('/research-reports/report-old')?report:{items:[],total:0,page:1,page_size:20})))
 render(<ResearchReport projectId="p1" active selectedId="report-old" onSelect={vi.fn()}/>)
 expect((await screen.findByRole('link',{name:'下载 saved.docx'})).getAttribute('href')).toBe(member('docx').download_url)
 expect(screen.queryByRole('link',{name:'下载 saved.zip'})).toBeNull()
 fireEvent.click(await screen.findByRole('button',{name:'下载文件'}));expect(await screen.findByRole('link',{name:'下载 saved.docx'})).toBeTruthy();expect(screen.queryByRole('link',{name:'下载 saved.zip'})).toBeNull()
})
