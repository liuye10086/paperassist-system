import {act, cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react'
import {StrictMode} from 'react'
import {clearApiSession,setApiSession} from '../../shared/api/client'
import {afterEach, expect, it, vi} from 'vitest'
import type {Result} from '../analysis/StatisticsResults'
import {correlationResult} from '../analysis/correlationFixtures'
import {prepareReportNarrative,reportNarrativeResponse} from '../research-results/reportNarrativeFixtures'
import RunReport from './RunReport'

const project = '/api/v1/projects/p1', base = project + '/files/f1'
const result = {...correlationResult,analysis_context:undefined} as unknown as Result
const selection = {kind:'analysis',file_id:'f1',analysis_run_id:result.id,figure_id:null,explanation_id:null}
const title = '统计分析报告', language = 'zh-CN'
const report = {schema_version:1,title,language,finding_version_id:'finding',figure_version_ids:[],root_id:null,expected_revision:0,reader_narrative_id:null}
const context = {id:'c1',selection,title,language,report,local_reuse:{available:false},
  source:{source_kind:'statistics_report_context',source_id:'c1',sha256:'a'.repeat(64),supporting_sources:[{id:result.id,sha256:'b'.repeat(64)}]}}
const endpoint = project+'/statistics-reader-reports'
const link = endpoint+'/c1/reports/v1/members/docx/download'
const item = {id:'v1',task_id:'t1',task:{id:'t1',task_type:'research_report',project_id:'p1',status:'succeeded'},
  members:[{role:'docx',format:'docx',id:'m1',key:'docx',size_bytes:1024,download_url:link}]}
const summaryContext={...context,selection:{kind:'statistics_summary',file_id:'f1',analysis_run_id:result.id,setup_revision:result.setup_revision},
  title:'统计结果摘要',report:{...report,title:'统计结果摘要'},report_question:null,
  local_reuse:{available:true,origin:'statistics_summary',adapter_version:'statistics_summary_v1'}}
afterEach(()=>{cleanup();clearApiSession();sessionStorage.clear();vi.unstubAllGlobals()})

function setup(mode:'create'|'mismatch'|'saved'|'lost'|'invalid'){
  let saved = mode==='saved'||mode==='invalid'
  const fetch = vi.fn(async(url:string,init?:RequestInit)=>{
    if(url===endpoint+'/prepare'&&mode==='lost')throw new TypeError()
    if(url===endpoint+'/prepare'||url===endpoint+'/c1'||url.startsWith(endpoint+'/requests/'))
      return Response.json(mode==='mismatch'?{...context,selection:{...selection,analysis_run_id:'other'}}:context)
    if(url===endpoint+'/c1/reports?page=1')return Response.json({items:saved?[mode==='invalid'?{...item,task:{...item.task,project_id:'p2'}}:item]:[],total:saved?1:0,page_size:20,page:1})
    if(url===project+'/research-reports'&&init?.method==='POST'){saved=true;return Response.json(item)}
    return reportNarrativeResponse(url)??Response.json({}, {status:404})
  })
  vi.stubGlobal('fetch',fetch)
  render(<RunReport base={base} result={result} disabled={false}/>)
  expect(fetch).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button',{name:'查看报告材料与费用'}))
  return fetch
}
it('freezes just this run, discloses before the paid action, then exports once and links the verified Word file',async()=>{
  const fetch = setup('create')
  await screen.findByRole('button',{name:'生成详细解读'})
  expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({title,language,selection})
  expect(fetch.mock.calls.some(([url])=>url===project+'/research-report-narratives')).toBe(false)
  await prepareReportNarrative()
  const button = screen.getByRole('button',{name:'生成 Word 与成果包'})
  fireEvent.click(button);fireEvent.click(button)
  expect((await screen.findByRole('link',{name:/统计分析报告\.docx/})).getAttribute('href')).toBe(link)
  expect(fetch.mock.calls.filter(([url])=>url===project+'/research-report-narratives')).toHaveLength(1)
  const submissions=fetch.mock.calls.filter(([url])=>url===project+'/research-reports')
  expect(submissions).toHaveLength(1)
  expect(JSON.parse(String(submissions[0][1]?.body))).toEqual({...report,reader_narrative_id:'prepared-narrative'})
  expect(screen.queryByText('生成 Word 与成果包')).toBeNull()
})
it.each(['mismatch','invalid'] as const)('rejects a different source or project (%s)',async mode=>{
  const fetch=setup(mode)
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(screen.queryByRole('link',{name:/docx/})).toBeNull()
  expect(fetch.mock.calls.every(([url])=>url.startsWith(endpoint))).toBe(true)
})
it('keeps saved report rows inert during pagination without starting another export',async()=>{
  const fetch=vi.fn(async(url:string)=>{
    if(url===endpoint+'/prepare')return Response.json(context)
    const next=url.endsWith('page=2')
    const row=next?{...item,id:'v2',task:{...item.task,status:'failed'},members:[]}:item
    return Response.json({items:[row],total:2,page:next?2:1,page_size:1})
  })
  vi.stubGlobal('fetch',fetch)
  render(<RunReport base={base} result={result} disabled={false}/>)
  fireEvent.click(screen.getByRole('button',{name:'查看报告材料与费用'}))
  const saved=await screen.findByRole('link',{name:/统计分析报告\.docx/})
  fireEvent.click(screen.getByRole('button',{name:'下一页'}))
  expect(saved.isConnected).toBe(true)
  expect(saved.closest('[inert]')).toBeTruthy()
  expect(screen.getByLabelText('跳转到页码')).toHaveProperty('value','1')
  await screen.findByText(/执行失败/)
  expect(screen.getByLabelText('跳转到页码')).toHaveProperty('value','2')
  expect(fetch.mock.calls.map(([url])=>url)).toEqual([endpoint+'/prepare',endpoint+'/c1/reports?page=1',endpoint+'/c1/reports?page=2'])
})
it('restores saved downloads without starting a model or exporting again',async()=>{
  const fetch=setup('saved')
  expect(await screen.findByRole('link',{name:/统计分析报告\.docx/})).toBeTruthy()
  expect(fetch.mock.calls.every(([url])=>url.startsWith(endpoint))).toBe(true)
})
it('looks up lost preparation by the same key before allowing any new request',async()=>{
  const fetch=setup('lost')
  const key=new Headers(fetch.mock.calls[0][1]?.headers).get('Idempotency-Key')
  fireEvent.click(await screen.findByRole('button',{name:'查询原请求结果'}))
  await waitFor(()=>expect(fetch.mock.calls.map(([url])=>url)).toContain(endpoint+'/requests/'+key))
  expect(await screen.findByRole('button',{name:'生成详细解读'})).toBeTruthy()
  expect(fetch.mock.calls.filter(([url])=>url.endsWith('/prepare'))).toHaveLength(1)
})

it.each(['create','saved','wrong-revision','wrong-origin','bad-member'] as const)('exports a local summary of exactly one run, without a model (%s)',async mode=>{
  const summary = {kind:'statistics_summary',file_id:'f1',analysis_run_id:result.id,setup_revision:result.setup_revision}
  const title = '统计结果摘要'
  const data = {...context,selection:mode==='wrong-revision'?{...summary,setup_revision:9}:summary,
    title,report:{...report,title},report_question:null,
    local_reuse:{available:true,origin:mode==='wrong-origin'?'saved_explanation_reuse':'statistics_summary',adapter_version:'statistics_summary_v1'}}
  let saved = mode==='saved'||mode==='bad-member'
  const row = mode==='bad-member'?{...item,members:[{...item.members[0],download_url:link.replace('/c1/', '/other/')}]}:item
  const fetch = vi.fn(async(url:string,init?:RequestInit)=>{
    if(url===endpoint+'/prepare')return Response.json(data)
    if(url===endpoint+'/c1/reports?page=1')return Response.json({items:saved?[row]:[],total:saved?1:0,page_size:20,page:1})
    if(url===project+'/research-reports'&&init?.method==='POST'){saved=true;return Response.json(row)}
    return Response.json({},{status:404})
  })
  vi.stubGlobal('fetch',fetch)
  render(<RunReport base={base} result={result} disabled={false}/>)
  expect(fetch).not.toHaveBeenCalled()
  const action = screen.getByRole('button',{name:'生成统计摘要 Word'})
  fireEvent.click(action)
  fireEvent.click(action)
  expect(fetch.mock.calls.filter(([url])=>url===endpoint+'/prepare')).toHaveLength(1)
  expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({title,language,selection:summary})
  if(mode==='create'||mode==='saved') {
    expect((await screen.findByRole('link',{name:/统计结果摘要\.docx/})).getAttribute('href')).toBe(link)
  } else {
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.queryByRole('link',{name:/docx/})).toBeNull()
  }
  const calls=fetch.mock.calls.filter(([url])=>url===project+'/research-reports')
  expect(calls).toHaveLength(mode==='create'?1:0)
  if(mode==='create')expect(JSON.parse(String(calls[0][1]?.body))).toEqual(data.report)
  expect(fetch.mock.calls.some(([url])=>url.includes('narratives'))).toBe(false)
})

it('restores the verified summary using only reads after remount and never shares it with a different run, revision, project or user', async()=>{
  setApiSession('fixture-token','analyst')
  let resolveContext!: (response:Response)=>void
  const fetch=vi.fn(async(url:string,init?:RequestInit)=>{
    if(url===endpoint+'/prepare')return Response.json(summaryContext)
    if(url===endpoint+'/c1')return new Promise<Response>(resolve=>{resolveContext=resolve})
    if(url===endpoint+'/c1/reports?page=1')return Response.json({items:[item],total:1,page_size:20,page:1})
    throw new Error('Unexpected call '+init?.method+' '+url)
  })
  vi.stubGlobal('fetch',fetch)
  const panel=(run=result,path=base,disabled=false)=><StrictMode>
    <RunReport base={path} result={run} disabled={disabled} summaryOnly/>
  </StrictMode>
  const button={name:'生成统计摘要 Word'}
  const initial=render(panel())
  fireEvent.click(screen.getByRole('button',button))
  await screen.findByRole('link',{name:/统计结果摘要\.docx/})
  initial.unmount()
  fetch.mockClear()
  const view=render(panel({...result,id:'another-run'}))
  view.rerender(panel({...result,setup_revision:result.setup_revision+1}))
  view.rerender(panel(result,base.replace('p1','p2')))
  expect(fetch).not.toHaveBeenCalled()
  expect(screen.getByRole('button',button)).toBeTruthy()
  view.rerender(panel(result,base,true))
  expect(fetch).not.toHaveBeenCalled()
  view.rerender(panel())
  expect(fetch.mock.calls.map(([url])=>url)).toEqual([endpoint+'/c1'])
  expect(screen.queryByRole('button',button)).toBeNull()
  await act(async()=>resolveContext(Response.json(summaryContext)))
  expect((await screen.findByRole('link',{name:/统计结果摘要\.docx/})).getAttribute('href')).toBe(link)
  // StrictMode aborts the first history load before replaying its mount effect.
  const reports=endpoint+'/c1/reports?page=1'
  expect(fetch.mock.calls.map(([url])=>url)).toEqual([endpoint+'/c1',reports,reports])
  expect(fetch.mock.calls[1][1]?.signal?.aborted).toBe(true)
  expect(fetch.mock.calls[2][1]?.signal?.aborted).toBe(false)
  expect(fetch.mock.calls.every(([,init])=>(init?.method??'GET')==='GET')).toBe(true)
  view.unmount()
  fetch.mockClear()
  clearApiSession()
  setApiSession('new-token','other-analyst')
  render(panel())
  expect(fetch).not.toHaveBeenCalled()
  expect(screen.getByRole('button',button)).toBeTruthy()
  expect(Object.keys(sessionStorage).some(key=>key.includes('statistics-summary:'))).toBe(false)
})

it.each(['new','cached','saved','mismatch','wrong-task','disabled','local-failure'] as const)(
  'generates a complete report from the selected run once, stopping on unsafe state (%s)',async mode=>{
  let saved=mode==='saved'
  const {reportNarrativeStatus:status}=await import('../research-results/reportNarrativeFixtures')
  const narrative=project+'/research-report-narratives'
  const fetch=vi.fn(async(url:string,init?:RequestInit)=>{
    if(url===endpoint+'/prepare')return Response.json(mode==='mismatch'?{...context,selection:{...selection,file_id:'other'}}:context)
    if(url===endpoint+'/c1/reports?page=1')return Response.json({items:saved?[item]:[],total:saved?1:0,page_size:20,page:1})
    if(url===narrative+'/preview'){
      const reuse=mode==='cached'||mode==='wrong-task'
      return Response.json({bundle_sha256:status.bundle_sha256,binding_sha256:status.binding_sha256,model:'fixture',
        fact_count:1,figures:[],real_calls_enabled:!reuse&&mode!=='disabled',cached:reuse,
        reusable:reuse?{id:status.id,task_id:mode==='wrong-task'?'wrong':status.task.id,bundle_sha256:status.bundle_sha256}:null})
    }
    if(url===narrative)return Response.json({...status,task:{...status.task,status:'queued'},result:null})
    if(url===narrative+'/'+status.id){
      if(mode==='new')saved=true
      return Response.json({...status,export:mode==='new'?{report_id:item.id,root_id:null,expected_revision:0}:
        mode==='local-failure'?{error_code:'research_revision_conflict'}:null})
    }
    if(url===project+'/research-reports'&&init?.method==='POST'){saved=true;return Response.json(item)}
    return Response.json({},{status:404})
  })
  vi.stubGlobal('fetch',fetch)
  render(<RunReport base={base} result={result} disabled={false}/>)
  const button=screen.getByRole('button',{name:'生成完整报告'})
  expect(screen.getByText(/使用项目额度/)).toBeTruthy()
  fireEvent.click(button);fireEvent.click(button)
  if(mode==='mismatch'||mode==='wrong-task')await screen.findByRole('alert')
  else if(mode==='disabled')await screen.findByText('当前未启用真实模型调用。')
  else if(mode==='local-failure')await screen.findByText(/解读已保留/)
  else expect((await screen.findByRole('link',{name:/统计分析报告\.docx/})).getAttribute('href')).toBe(link)
  const posts=fetch.mock.calls.filter(([,init])=>init?.method==='POST')
  expect(posts.filter(([url])=>url===endpoint+'/prepare')).toHaveLength(1)
  const paid=posts.filter(([url])=>url===narrative)
  expect(paid).toHaveLength(mode==='new'||mode==='local-failure'?1:0)
  if(paid.length)expect(JSON.parse(String(paid[0][1]?.body))).toEqual({report,confirmed_external_processing:true,
    bundle_sha256:status.bundle_sha256,export_when_ready:true})
  expect(posts.filter(([url])=>url===project+'/research-reports')).toHaveLength(mode==='cached'?1:0)
})

it('shows a finished queued export within eight seconds and stops polling without resubmission',async ()=>{
  vi.useFakeTimers()
  try{
    let reads=0,finished=false
    const fetch=vi.fn(async(url:string,init?:RequestInit)=>{
      if(url===endpoint+'/prepare')return Response.json(summaryContext)
      if(url===endpoint+'/c1/reports?page=1'){
        reads++
        return Response.json({items:[finished?item:{...item,task:{...item.task,status:'queued'},members:[]}],total:1,page_size:20,page:1})
      }
      throw new Error('Unexpected call '+init?.method+' '+url)
    })
    vi.stubGlobal('fetch',fetch)
    render(<RunReport base={base} result={result} disabled={false}/>)
    await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'生成统计摘要 Word'}))})
    await act(async()=>{await vi.advanceTimersByTimeAsync(9000)})
    expect(reads).toBe(3)
    finished=true
    await act(async()=>{await vi.advanceTimersByTimeAsync(8000)})
    expect(screen.getByRole('link',{name:/统计结果摘要\.docx/}).getAttribute('href')).toBe(link)
    const count=reads
    await act(async()=>{await vi.advanceTimersByTimeAsync(30000)})
    expect(reads).toBe(count)
    expect(fetch.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1)
  }finally{vi.useRealTimers()}
})
