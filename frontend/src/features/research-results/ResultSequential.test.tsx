import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {clearApiSession,setApiSession} from '../../shared/api/client'
import ResearchFigureComposer from './ResearchFigureComposer'
import ResearchReport from './ResearchReport'
import type {Report,Source} from './contracts'

beforeEach(()=>{setApiSession('csrf','owner');sessionStorage.clear()})
afterEach(()=>{cleanup();vi.unstubAllGlobals();clearApiSession();sessionStorage.clear()})
it.each(['figure','report'])('opens %s history without presenting a creation form or submitting work',async kind=>{
 const fetch=vi.fn(async(_url:string,_init?:RequestInit)=>Response.json({items:[],total:0,page:1,page_size:20}));vi.stubGlobal('fetch',fetch)
 render(kind==='figure'?<ResearchFigureComposer projectId="p1" active selectedId="" onSelect={vi.fn()}/>:<ResearchReport projectId="p1" active selectedId="" onSelect={vi.fn()}/>);
 expect(screen.queryByLabelText(kind==='figure'?'图标题':'报告标题')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:kind==='figure'?'新建研究图':'新建研究报告'}))
 expect(screen.getByRole('button',{name:kind==='figure'?'2. 图注与排版':'2. 材料与生成'})).toHaveProperty('disabled',true)
 expect(screen.queryByRole('button',{name:kind==='figure'?'生成固定研究图版本':'生成固定报告与成果包'})).toBeNull()
 expect(fetch.mock.calls.every(call=>!call[1]||(call[1] as RequestInit).method!=='POST')).toBe(true)
})
it.each(['figure','report'])('keeps the last %s page visible and inert while the next page loads',async kind=>{
 const page=(n:number)=>Response.json({page:n,total:21,page_size:20,items:[{
  id:'row-'+n,task:{status:'succeeded'},config:{title:'版本 '+n},content:{title:'版本 '+n},revision:n,
 }]})
 let release!:(value:Response)=>void
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>url.includes('page=2')?new Promise<Response>(resolve=>{release=resolve}):page(1)))
 const Panel=kind==='figure'?ResearchFigureComposer:ResearchReport
 render(<Panel projectId="p1" active selectedId="" onSelect={vi.fn()}/>)
 const row=await screen.findByRole('button',{name:/版本 1/})
 fireEvent.click(screen.getByRole('button',{name:'下一页'}))
 expect(screen.getByRole('button',{name:/版本 1/})).toBe(row)
 expect(row.closest('[inert]')).toBeTruthy()
 expect(screen.queryByRole('status')).toBeNull()
 expect(screen.getByLabelText('跳转到页码')).toHaveProperty('value','1')
 await act(async()=>release(page(2)))
 expect(screen.getByRole('button',{name:/版本 2/}).closest('[inert]')).toBeNull()
 expect(screen.getByLabelText('跳转到页码')).toHaveProperty('value','2')
})
it.each(['figure','report'])('automatically restores an interrupted %s request and keeps its editor mounted',async kind=>{
 const key=`paperassist.research-request.v1:owner:p1:${kind}:new`
 sessionStorage.setItem(key,JSON.stringify({key:'original-request',url:`/api/v1/projects/p1/research-${kind==='figure'?'figures':'reports'}`,body:{retained:true}}))
 const fetch=vi.fn(async(_url:string,_init?:RequestInit)=>Response.json({items:[],total:0,page:1,page_size:20}));vi.stubGlobal('fetch',fetch)
 render(kind==='figure'?<ResearchFigureComposer projectId="p1" active selectedId="" onSelect={vi.fn()}/>:<ResearchReport projectId="p1" active selectedId="" onSelect={vi.fn()}/>);
 await screen.findByRole('button',{name:'查询原请求结果'})
 await waitFor(()=>expect(screen.getByRole('button',{name:kind==='figure'?'返回图版本列表':'返回报告版本列表'})).toHaveProperty('disabled',true))
 expect(JSON.parse(sessionStorage.getItem(key)!).key).toBe('original-request')
 expect(fetch.mock.calls.every(([,init])=>!init?.method)).toBe(true)
})
it('shows a source verification conflict without claiming the result list is empty',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json({detail:{code:'research_source_conflict'}},{status:409})))
 render(<ResearchFigureComposer projectId="p1" active selectedId="" onSelect={vi.fn()}/>);
 expect(await screen.findByRole('alert')).toHaveProperty('textContent','研究来源、数值或版本需要重新核对；原有成果仍保留。')
 expect(screen.queryByText('暂无研究图，可复用已有图像创建。')).toBeNull()
})
it('chooses an existing figure by its purpose while keeping the stored member key',async()=>{
 const sourceId='figure-internal', memberKey='umap'
 const fetch=vi.fn(async(url:string,init?:RequestInit)=>{
  if(init?.method==='POST')return Response.json({id:'saved-figure'})
  if(url.endsWith('/bio-figures/'+sourceId))return Response.json({members:[
   {id:'internal-one',key:memberKey,role:'figure',format:'png'},{id:'internal-two',key:'marker_dotplot',role:'figure',format:'png'},
  ]})
  if(url.includes('source_kind=bio_figure_version'))return Response.json({items:[{
   source_kind:'bio_figure_version',source_id:sourceId,title:'单细胞图件',created_at:'2026-11-13T05:00:00Z',version:7,
  }],total:1,page:1,page_size:25})
  return Response.json({items:[],total:0,page:1,page_size:20})
 })
 vi.stubGlobal('fetch',fetch)
 const view=render(<ResearchFigureComposer projectId="p1" active readerView selectedId="" onSelect={vi.fn()}/>)
 fireEvent.click(screen.getByRole('button',{name:'新建研究图'}))
 fireEvent.change(screen.getAllByLabelText('来源类型')[0],{target:{value:'bio_figure_version'}})
 await screen.findByRole('option',{name:/单细胞图件.*2026/})
 fireEvent.change(screen.getAllByLabelText('选用资料')[0],{target:{value:sourceId}})
 fireEvent.click(screen.getAllByRole('button',{name:'加入固定来源'})[0])
 await screen.findByRole('option',{name:/UMAP 聚类图\.png/})
 expect(screen.getByRole('button',{name:'下一步：图注与排版'})).toHaveProperty('disabled',true)
 expect(screen.getByRole('button',{name:'生成固定研究图版本'})).toHaveProperty('disabled',true)
 expect(fetch.mock.calls.filter(([,options])=>options?.method==='POST')).toHaveLength(0)
 fireEvent.change(screen.getByLabelText('选用图件'),{target:{value:memberKey}})
 expect(view.container.textContent).not.toContain('v7')
 expect(screen.getByRole('button',{name:'下一步：图注与排版'})).toHaveProperty('disabled',false)
 expect(screen.queryByRole('button',{name:/确认生成/})).toBeNull()
 const create=screen.getByRole('button',{name:'生成固定研究图版本'})
 fireEvent.click(create);fireEvent.click(create)
 expect(fetch.mock.calls.filter(([,options])=>options?.method==='POST')).toHaveLength(1)
 const post=fetch.mock.calls.find(([,options])=>options?.method==='POST')
 expect(JSON.parse(post?.[1]?.body as string).panels[0]).toMatchObject({source:{source_id:sourceId},member_key:memberKey})
})
function savedReport(sources:Source[]=[]):Report {
 const title='Saved report'
 return {id:'old',root_id:'root',revision:2,parent_id:'initial',task_id:'export1',
  content:{title,language:'en',finding:{id:'finding',set_id:'set1',revision:1,parent_id:null,sha256:'a'.repeat(64),
   content:{title,sources,facts:[],methods:[],claims:[],conflicts:[],reviews:[],limitations:[],gaps:[],warnings:[],notes:''}},
   figures:[],tables:[]},task:{id:'export1',status:'succeeded',task_type:'research_report'},members:[],manifest:null}
}

it.each(['context1','unrelated'])('uses advisory return navigation only for the saved native source (%s)',async(reportContextId)=>{
 const report=savedReport([{source_kind:'bio_report_context',source_id:'context1',locator:{kind:'object'}}])
 const fetch=vi.fn(async(url:string)=>Response.json(url.endsWith('/research-reports/old')?report:{items:[],total:0,page:1,page_size:20}))
 vi.stubGlobal('fetch',fetch)
 const reportReturn={view:'bio-reader-report' as const,fileId:'',reportContextId,processedId:'data1',
  entry:{requirementVersionId:'req1',scopeItemId:'customer.delivery.word'},intent:'report' as const}
 render(<ResearchReport projectId="p1" onSelect={vi.fn()} active selectedId="old" reportReturn={reportReturn}/>)
 const link=await screen.findByRole('link',{name:'以此报告另存新版本'})
 const route=new URLSearchParams(link.getAttribute('href')!.slice(1))
 expect(route.get('reportContext')).toBe('context1')
 expect(route.get('requirement')).toBe(reportContextId==='context1'?'req1':null)
 expect(route.get('processed')).toBe(reportContextId==='context1'?'data1':null)
 expect(fetch.mock.calls.filter(([url])=>url.endsWith('/research-reports/old'))).toHaveLength(1)
})

it('retains an old-version pending editor across result module switches',async()=>{
 const key='paperassist.research-request.v1:owner:p1:report:old'
 const report=savedReport()
 const url='/api/v1/projects/p1/research-reports/root/versions'
 const body={title:report.content.title,finding_version_id:report.content.finding.id,figure_version_ids:[],
  language:report.content.language,root_id:report.root_id,expected_revision:report.revision,reader_narrative_id:'saved-narrative'}
 sessionStorage.setItem(key,JSON.stringify({key:'old-request',url,body}))
 const fetch=vi.fn(async(url:string,init?:RequestInit)=>{
  if(url.endsWith('/research-reports/old'))return Response.json(report)
  if(url.endsWith('/research-findings/set1/versions/finding'))return Response.json(report.content.finding)
  if(url.endsWith('/research-requests/old-request?kind=report'))return new Response('',{status:404})
  if(init?.method==='POST')return Response.json({...report,id:'new-version'})
  return Response.json({items:[],total:0,page:1,page_size:20})
 })
 vi.stubGlobal('fetch',fetch)
 const props={projectId:'p1',onSelect:vi.fn()};const view=render(<ResearchReport {...props} active selectedId="old"/>);
 await screen.findByRole('button',{name:'查询原请求结果'})
 view.rerender(<ResearchReport {...props} active={false} selectedId=""/>);
 view.rerender(<ResearchReport {...props} active selectedId=""/>);
 expect(screen.getByRole('button',{name:'查询原请求结果'})).toBeTruthy()
 expect(screen.getByRole('button',{name:'返回报告版本列表'})).toHaveProperty('disabled',true)
 expect(JSON.parse(sessionStorage.getItem(key)!).key).toBe('old-request')
 fireEvent.click(screen.getByRole('button',{name:'查询原请求结果'}))
 fireEvent.click(await screen.findByRole('button',{name:'用原键重试固定请求'}))
 await waitFor(()=>expect(props.onSelect).toHaveBeenCalledWith('new-version'))
 const [postedUrl,request]=fetch.mock.calls.find(([,init])=>init?.method==='POST')!
 expect(postedUrl).toBe(url)
 expect(new Headers(request?.headers).get('Idempotency-Key')).toBe('old-request')
 expect(JSON.parse(String(request?.body))).toEqual(body)
})
