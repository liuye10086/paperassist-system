import { AuthIdentityContext } from '../auth/AuthIdentityContext'
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import ManuscriptWriting from './ManuscriptWriting'
import {manuscriptFixture} from './manuscriptFixtures'
import type {ManuscriptVersion} from './manuscriptTypes'
import {setApiSession} from '../../shared/api/client'
import {webcrypto} from 'node:crypto'
import {authFixture,bundleFixture,hash,liveRequest,unsubmittedRequest} from './writingLiveFixtures'
import WritingLive from './WritingLive'
import WritingBundlePreview from './WritingBundlePreview'
import {ManuscriptDraftProvider} from './ManuscriptDraftProvider'
import {workspaceFixture} from '../tasks/taskFixtures'
const props={projectId:'p1',manuscriptId:'m1',version:manuscriptFixture.versions[0] as unknown as ManuscriptVersion,onPublished:vi.fn()}
afterEach(()=>{cleanup();sessionStorage.clear();vi.unstubAllGlobals()})
it('shows the exact outgoing uploaded text and discloses a shortened excerpt', async () => {
 vi.stubGlobal('crypto', webcrypto)
 const input = {sources: [{alias: 's1', document_excerpt: 'A saved paragraph.', document_excerpt_truncated: true}]}
 const wire = JSON.stringify({input: JSON.stringify(input)})
 const bundle = {...bundleFixture(), wire_json: wire, wire_bytes: new TextEncoder().encode(wire).length, bundle_sha256: hash(wire), wire_sha256: hash(wire)}
 render(<WritingBundlePreview bundle={bundle} readableSnapshot={props.version.snapshot} materialsOnly/>)
 expect(await screen.findByText('A saved paragraph.')).toBeTruthy()
 expect(screen.getByText('本次仅发送该文档的部分正文。')).toBeTruthy()
})
it.each([
 {status:'failed',reason:'task_worker_interrupted',actions:['retry'],button:'重试原任务',operation:'retry'},
 {status:'waiting_confirmation',reason:'observation_expired',actions:['resume'],button:'查询原回执一次',operation:'resume'},
])('uses the scoped task action in the customer writing record for $reason',async({status,reason,actions,button,operation})=>{
 const task={...liveRequest.task,revision:3,status,display_status:status,error_code:reason,reason_code:reason}
 const wait=operation==='resume'?{...workspaceFixture.wait,kind:'remote_observation',input_version:task.input_version}:null
 const url='/api/v1/tasks/'+task.id
 const fetcher=vi.fn(async(path:string,init?:RequestInit)=>{
  if(path===url+'/workspace')return Response.json({...workspaceFixture,task,wait,allowed_actions:actions,
   source:{file_id:null,filename:'Saved draft',analysis_run_id:null,is_current:true}})
  if(path===url+'/resume')return Response.json({...task,status:'queued',display_status:'queued',revision:task.revision+1})
  if(init?.method==='POST')throw Error('Unrelated action')
  return Response.json(path.endsWith('/writing-requests')?{items:[{...liveRequest,task,candidate:null}]}:
   {items:[],capabilities:{real_calls_enabled:false}})
 })
 vi.stubGlobal('fetch',fetcher)
 render(<WritingLive {...props} customerSci={null}/>)
 fireEvent.click(await screen.findByRole('button',{name:'核对原写作任务'}))
 fireEvent.click(await screen.findByRole('button',{name:button}))
 await waitFor(()=>expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1))
 const [path,init]=fetcher.mock.calls.find(([,init])=>init?.method==='POST')!
 expect(path).toBe(url+'/resume')
 expect(JSON.parse(String(init?.body))).toMatchObject({operation,wait_id:wait?.id??null,
  expected_task_revision:task.revision,input_version:task.input_version})
})
it.each(['受控写作关键词（每行一项）','受控写作致谢'])('keeps cached %s dirty after switching to a section rewrite',async label=>{
 const guards=new Map<()=>boolean,()=>boolean>();const register=(guard:()=>boolean,dirty?:()=>boolean)=>{guards.set(guard,dirty??(()=>false));return ()=>{guards.delete(guard)}}
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.endsWith('/writing-previews')?{items:[],capabilities:{real_calls_enabled:false}}:{items:[]})))
 render(<ManuscriptDraftProvider register={register}><WritingLive {...props} version={{...props.version,snapshot:{...props.version.snapshot,sections:[]}}}/></ManuscriptDraftProvider>)
 await waitFor(()=>expect(screen.getByLabelText('受控写作方式').matches(':disabled')).toBe(false))
 expect([...guards.values()].some(dirty=>dirty())).toBe(false)
 fireEvent.change(screen.getByLabelText(label),{target:{value:'Keep full draft field'}})
 fireEvent.change(screen.getByLabelText('受控写作方式'),{target:{value:'rewrite_section'}})
 expect([...guards.values()].some(dirty=>dirty())).toBe(true)
 fireEvent.change(screen.getByLabelText('受控写作方式'),{target:{value:'full_draft'}})
 expect(screen.getByLabelText(label)).toHaveProperty('value','Keep full draft field')
})
it('opens controlled writing without authorizing or executing, and invalidates it on a session change',async()=>{
 const fetcher=vi.fn(async(url:string,_init?:RequestInit)=>Response.json(url.endsWith('/manuscripts')?{items:[manuscriptFixture]}:url.endsWith('/writing-previews')?{items:[],capabilities:{real_calls_enabled:false,credential_status:'missing'}}:{items:[]}));vi.stubGlobal('fetch',fetcher)
 render(<ManuscriptWriting {...props}/>);fireEvent.click(screen.getByRole('button',{name:'受控写作与人工审核'}))
 fireEvent.click(await screen.findByText('批量写作与已有授权'))
 await screen.findByText('尚未授权',{selector:'p'})
 expect(screen.getByRole('button',{name:'提交已授权写作'}).matches(':disabled')).toBe(true)
 expect(fetcher.mock.calls.every(c=>c.length===1||!(c[1] as RequestInit)?.method)).toBe(true)
 act(()=>setApiSession('changed-live-session'))
 await waitFor(()=>expect(screen.getByRole('button',{name:'受控写作与人工审核'}).matches(':disabled')).toBe(true))
 const count=fetcher.mock.calls.length;fireEvent.click(screen.getByRole('button',{name:'受控写作与人工审核'}));expect(screen.queryByRole('region',{name:'受控写作工作区'})).toBeNull();expect(fetcher.mock.calls).toHaveLength(count)
})
it.each([false,true])('requires an explicit original-key retry for an unconfirmed writing request (%s)',async interrupted=>{
 vi.stubGlobal('crypto',webcrypto);const bundle=bundleFixture(),authorization=authFixture([bundle,bundleFixture('b2'),bundleFixture('b3'),bundleFixture('b4')]);const failed={...liveRequest,candidate:null,task:{...liveRequest.task,status:'waiting_confirmation',display_status:'waiting_confirmation',reason_code:'submission_unknown'},model_calls:[{id:'call1',model:'gpt-5.4-2026-03-05',status:'submission_unknown',provider_provenance:'openai_live',bundle_id:'b1',authorization_id:'auth1',logical_task_id:'task-1',estimated_cost_micro_usd:null}]}
 const posts:RequestInit[]=[]
 const fetcher=vi.fn(async(url:string,init?:RequestInit)=>{
  if(init?.method==='POST'){
   posts.push(init)
   if(interrupted&&posts.length===1)throw new TypeError('Synthetic network interruption')
   return Response.json(failed)
  }
  return Response.json(url.endsWith('/manuscripts')?{items:[manuscriptFixture]}:url.endsWith('/writing-previews')?{items:[bundle],capabilities:{real_calls_enabled:true}}:url.endsWith('/writing-authorizations')?{items:[authorization]}:{items:[]})
 });vi.stubGlobal('fetch',fetcher)
 render(<WritingLive {...props}/>);await screen.findByRole('option',{name:/写作预览 1 · 完整七部分初稿/});await waitFor(()=>expect(screen.getByLabelText('选择已冻结预览').matches(':disabled')).toBe(false));fireEvent.change(screen.getByLabelText('选择已冻结预览'),{target:{value:'b1'}});await screen.findByText('已核对预览字节数和摘要。');fireEvent.click(screen.getByText('批量写作与已有授权'));fireEvent.click(screen.getByRole('button',{name:'读取同项目稿件与授权'}));await screen.findByRole('option',{name:'授权 1 · 有效'});fireEvent.change(screen.getByLabelText('明确选择已有授权'),{target:{value:'auth1'}});fireEvent.change(screen.getByLabelText('授权逻辑任务'),{target:{value:'task-1'}});expect(screen.getByRole('button',{name:'提交已授权写作'}).matches(':disabled')).toBe(false);expect(screen.queryByLabelText(/我确认执行当前精确/)).toBeNull()
 const run=within(screen.getByRole('group',{name:'明确执行一个已授权任务'}))
 expect(run.getByText(/将写作材料.*发给/)).toBeTruthy()
 expect(run.getByText('查看发送范围和费用说明')).toBeTruthy()
 fireEvent.click(run.getByRole('button',{name:'提交已授权写作'}))
 if(interrupted){
  await screen.findByRole('alert')
  expect(posts).toHaveLength(1)
  fireEvent.click(screen.getByRole('button',{name:'使用原写作请求重试'}))
 }
 await screen.findByText(/本次写作回执/)
 expect(screen.queryByText('实际费用未知，请核对原始回执。')).toBeNull()
 expect(posts).toHaveLength(interrupted?2:1)
 expect(JSON.parse(String(posts[0].body))).toEqual({schema_version:2,bundle_id:'b1',bundle_sha256:bundle.bundle_sha256,authorization_id:'auth1',logical_task_id:'task-1'})
 if(interrupted){
  expect(posts[1].body).toBe(posts[0].body)
  expect(new Headers(posts[1].headers).get('Idempotency-Key')).toBe(new Headers(posts[0].headers).get('Idempotency-Key'))
 }
 expect(screen.getByRole('button',{name:'提交已授权写作'}).matches(':disabled')).toBe(true)
 expect(screen.queryByRole('button',{name:'使用原写作请求重试'})).toBeNull()
})

it.each(['reserved','released'] as const)('shows a %s call as not submitted without an executed provider receipt',async status=>{
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.endsWith('/writing-previews')?{items:[],capabilities:{real_calls_enabled:false}}:{items:[unsubmittedRequest(status)]})))
 render(<AuthIdentityContext.Provider value={{ id: 'staff', email: 'staff@example.test', role: 'admin' }}><WritingLive {...props}/></AuthIdentityContext.Provider>);fireEvent.click(await screen.findByRole('button',{name:'审核此原始候选'}));expect(screen.getByText(/尚未提交；没有供应商回执。/)).toBeTruthy();expect(screen.queryByText(/真实 provider 回执|离线模拟回执/)).toBeNull();expect(screen.getByText(status==='released'?'调用已释放，无执行回执。':'尚未提交，等待执行。')).toBeTruthy()
})

it('uses the article contract and sends explicit article scope fields',async()=>{
 const fetcher=vi.fn(async(url:string,init?:RequestInit)=>init?.method==='POST'?Response.json({}):Response.json(url.endsWith('/writing-previews')?{items:[],capabilities:{real_calls_enabled:false}}:{items:[]}));vi.stubGlobal('fetch',fetcher)
 const sections=[{id:'discussion',paragraphs:[{id:'discussion:1',text:'Saved discussion',origin:'model_generated',source_ids:[],citations:[],numeric_bindings:[]}]}]
 render(<WritingLive {...props} version={{...props.version,snapshot:{...props.version.snapshot,article_type:'methods',sections}} as unknown as ManuscriptVersion}/>);await waitFor(()=>expect(screen.getByLabelText('受控写作方式').matches(':disabled')).toBe(false))
 expect(screen.getByLabelText('文章类型与范围编辑')).toHaveProperty('checked',true)
 fireEvent.change(screen.getByLabelText('文章类型'),{target:{value:'methods'}})
 fireEvent.change(screen.getByLabelText('受控写作方式'),{target:{value:'polish'}})
 const targetSections=screen.getByLabelText('目标章节') as HTMLSelectElement;targetSections.options[0].selected=true;fireEvent.change(targetSections)
 const targetParagraphs=screen.getByLabelText('目标段落') as HTMLSelectElement;targetParagraphs.options[0].selected=true;fireEvent.change(targetParagraphs)
 fireEvent.click(screen.getByRole('button',{name:'冻结外发预览'}));await waitFor(()=>expect(fetcher.mock.calls.some(([,init])=>init?.method==='POST')).toBe(true))
 const post=fetcher.mock.calls.find(([,init])=>init?.method==='POST')!;expect(JSON.parse(String(post[1]?.body))).toMatchObject({schema_version:4,document_kind:'sci',article_type:'methods',mode:'polish',target_sections:['discussion'],target_paragraph_ids:['discussion:1'],paragraph_plan:[]})
})

it('reopens a nonresearch root in its article structure without a legacy writing switch',async()=>{
 const fetcher=vi.fn(async(url:string,init?:RequestInit)=>Response.json(init?.method==='POST'?{}:url.endsWith('/writing-previews')?{items:[bundleFixture()],capabilities:{real_calls_enabled:false}}:{items:[]}));vi.stubGlobal('fetch',fetcher)
 render(<WritingLive {...props} version={{...props.version,snapshot:{...props.version.snapshot,article_type:'narrative_review'}}}/> )
 await waitFor(()=>expect(screen.getByLabelText('受控写作方式').matches(':disabled')).toBe(false))
 expect(screen.getByLabelText('文章类型')).toHaveProperty('value','narrative_review')
 expect(screen.getByLabelText('文章类型与范围编辑').matches(':disabled')).toBe(true)
 expect(screen.queryByRole('option',{name:/写作预览 1 · 完整七部分初稿/})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'冻结外发预览'}))
 await waitFor(()=>expect(fetcher.mock.calls.some(([,init])=>init?.method==='POST')).toBe(true))
 expect(JSON.parse(String(fetcher.mock.calls.find(([,init])=>init?.method==='POST')![1]?.body))).toMatchObject({schema_version:4,article_type:'narrative_review',mode:'full_draft'})
})

it('serializes an explicit W1 paragraph lineage plan for restructure',async()=>{
 const fetcher=vi.fn(async(url:string,init?:RequestInit)=>init?.method==='POST'?Response.json({}):Response.json(url.endsWith('/writing-previews')?{items:[],capabilities:{real_calls_enabled:false}}:{items:[]}));vi.stubGlobal('fetch',fetcher)
 const sections=[{id:'discussion',paragraphs:[{id:'discussion:1',text:'Saved discussion',origin:'model_generated',source_ids:[],citations:[],numeric_bindings:[]}]}]
 render(<WritingLive {...props} version={{...props.version,snapshot:{...props.version.snapshot,sections}} as unknown as ManuscriptVersion}/>);await waitFor(()=>expect(screen.getByLabelText('受控写作方式').matches(':disabled')).toBe(false))
 fireEvent.click(screen.getByLabelText('文章类型与范围编辑'));fireEvent.change(screen.getByLabelText('受控写作方式'),{target:{value:'expand_restructure'}})
 const targetSections=screen.getByLabelText('目标章节') as HTMLSelectElement;targetSections.options[0].selected=true;fireEvent.change(targetSections)
 const sources=screen.getByLabelText('来源段落 1') as HTMLSelectElement;expect(sources.value).toBe('discussion:1')
 fireEvent.click(screen.getByRole('button',{name:'冻结外发预览'}));await waitFor(()=>expect(fetcher.mock.calls.some(([,init])=>init?.method==='POST')).toBe(true))
 const post=fetcher.mock.calls.find(([,init])=>init?.method==='POST')!;expect(JSON.parse(String(post[1]?.body))).toMatchObject({schema_version:4,mode:'expand_restructure',target_sections:['discussion'],paragraph_plan:[{id:expect.stringMatching(/^rewrite-/),section_id:'discussion',source_paragraph_ids:['discussion:1']}]})
})


it('retains separate article and legacy drafts while switching modes and protocol',async()=>{
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.endsWith('/writing-previews')?{items:[],capabilities:{real_calls_enabled:false}}:{items:[]})))
 const sections=[{id:'discussion',paragraphs:[{id:'discussion:1',text:'Saved discussion',origin:'user_provided',source_ids:[],citations:[]}]}]
 render(<WritingLive {...props} version={{...props.version,snapshot:{...props.version.snapshot,sections}} as ManuscriptVersion}/>)
 await waitFor(()=>expect(screen.getByLabelText('受控写作方式').matches(':disabled')).toBe(false))
 fireEvent.change(screen.getByLabelText('本次受控写作要求'),{target:{value:'Legacy full'}})
 fireEvent.click(screen.getByLabelText('文章类型与范围编辑'))
 fireEvent.change(screen.getByLabelText('本次受控写作要求'),{target:{value:'Article full'}})
 fireEvent.change(screen.getByLabelText('受控写作方式'),{target:{value:'polish'}})
 fireEvent.change(screen.getByLabelText('本次受控写作要求'),{target:{value:'Polish only'}})
 fireEvent.change(screen.getByLabelText('受控写作方式'),{target:{value:'full_draft'}})
 expect(screen.getByLabelText('本次受控写作要求')).toHaveProperty('value','Article full')
 fireEvent.click(screen.getByLabelText('文章类型与范围编辑'))
 expect(screen.getByLabelText('本次受控写作要求')).toHaveProperty('value','Legacy full')
 fireEvent.click(screen.getByLabelText('文章类型与范围编辑'))
 expect(screen.getByLabelText('本次受控写作要求')).toHaveProperty('value','Article full')
 fireEvent.change(screen.getByLabelText('受控写作方式'),{target:{value:'polish'}})
 expect(screen.getByLabelText('本次受控写作要求')).toHaveProperty('value','Polish only')
})
it('matches a recovered controlled request by exact call identity without posting',async()=>{
 const key='paperassist.research-draft.v1:anonymous:p1:manuscript-request:m1:v1:controlled-writing'
 sessionStorage.setItem(key,JSON.stringify({key:'original',url:'/api/v1/projects/p1/manuscripts/m1/writing-requests',body:JSON.stringify({schema_version:2,bundle_id:'b1',bundle_sha256:'sha',authorization_id:'auth1',logical_task_id:'task-1'}),phase:'unknown'}))
 const matched={...liveRequest,model_calls:[{id:'call1',model:'model',status:'submission_unknown',provider_provenance:'openai_live',bundle_id:'b1',authorization_id:'auth1',logical_task_id:'task-1',estimated_cost_micro_usd:null}]}
 const fetcher=vi.fn(async(url:string,_init?:RequestInit)=>Response.json(url.endsWith('/writing-previews')?{items:[],capabilities:{real_calls_enabled:true}}:{items:[{schema_version:1,base_revision:1},matched]}));vi.stubGlobal('fetch',fetcher);render(<WritingLive {...props}/>);await screen.findByRole('button',{name:'审核此原始候选'});await waitFor(()=>expect(JSON.parse(sessionStorage.getItem(key)??'null')).toBeNull());expect(fetcher.mock.calls.every(call=>call.length===1||!(call[1] as RequestInit)?.method)).toBe(true)
})
it('links controlled writing tasks to their fixed task workspace',async()=>{
 const failed={...liveRequest,task:{...liveRequest.task,status:'failed',display_status:'failed'}};vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.endsWith('/writing-previews')?{items:[],capabilities:{real_calls_enabled:false}}:{items:[failed]})));render(<WritingLive {...props}/>);expect((await screen.findByRole('link',{name:'查看写作任务'})).getAttribute('href')).toBe('#project=p1&section=tasks&task=w1')
})

it.each(['research','narrative_review'] as const)('prepares the SCI customer %s preview by itself with schema 4, project keywords and no implicit source selection', async article_type => {
 const fetcher=vi.fn(async(url:string,_init?:RequestInit)=>Response.json(url.endsWith('/writing-previews')?{items:[bundleFixture()],capabilities:{real_calls_enabled:true}}:{items:[]}))
 vi.stubGlobal('fetch',fetcher)
 const sciSettings={article_type,keywords:['cell fate','lineage'],main_results:'Customer reported result',figure_plan:[{title:'Fig. 1',description:'A plan only'}],target_journal:{choice:'science',name:null}} as const
 render(<WritingLive {...props} customerSci={{...sciSettings,keywords:[...sciSettings.keywords],figure_plan:[...sciSettings.figure_plan]}}/>)
 await waitFor(()=>expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1))
 expect(screen.getByLabelText('写作关键词（每行一项）')).toHaveProperty('value','cell fate\nlineage')
 expect(screen.queryByLabelText('受控写作关键词（每行一项）')).toBeNull()
 expect(screen.queryByRole('option',{name:/写作预览 1 · 完整七部分初稿/})).toBeNull()
 const post=fetcher.mock.calls.find(([,init])=>init?.method==='POST')!
 expect(post[0].endsWith('/writing-previews')).toBe(true)
 expect(JSON.parse(String(post[1]?.body))).toMatchObject({schema_version:4,document_kind:'sci',article_type,keywords:['cell fate','lineage'],selected_source_ids:[],selected_evidence_ids:[]})
 for(const name of ['冻结外发预览','提交已授权写作','核对受控写作记录','明确创建批次授权'])expect(screen.queryByRole('button',{name})).toBeNull()
 expect(screen.queryByLabelText('选择已冻结预览')).toBeNull()
})

// B03 task 7: returning from adding a source reopens the same writing record; drafts never block leaving.
it('opens a submitted manuscript directly for review without preparing a second writing request', async () => {
 const fetcher=vi.fn(async(path:string)=>Response.json(path.endsWith('/writing-requests/w1') ? liveRequest : {items:[]}))
 vi.stubGlobal('fetch',fetcher)
 render(<WritingLive {...props} customerSci={null} initialWritingRequest="w1"/>)
 expect(await screen.findByRole('region',{name:'科学核对'})).toBeTruthy()
 expect(screen.queryByRole('region',{name:'生成正文确认'})).toBeNull()
 expect(fetcher.mock.calls.some(([path])=>path.includes('writing-previews'))).toBe(false)
})
function serveCustomerRecords(){
 vi.stubGlobal('crypto',webcrypto)
 const fetcher=vi.fn(async(path:string)=>Response.json(path.endsWith('/writing-requests')?{items:[liveRequest]}:
  path.endsWith('/writing-previews')?{items:[],capabilities:{real_calls_enabled:false}}:{items:[]}))
 vi.stubGlobal('fetch',fetcher);return fetcher
}
it('opens the writing record named in the address after returning to the paragraph',async()=>{
 const fetcher=serveCustomerRecords()
 render(<WritingLive {...props} customerSci={null} initialWritingRequest="w1" initialParagraph="discussion:1"/>)
 expect(await screen.findByRole('region',{name:'科学核对'})).toBeTruthy()
 await waitFor(()=>expect(fetcher.mock.calls.some(([url])=>String(url).endsWith('/writing-requests/w1/review-context'))).toBe(true))
 expect(screen.queryByText('原位置已不可用，已回到逐段核对。')).toBeNull()
})
it('says the original place is gone when the writing record is no longer listed',async()=>{
 serveCustomerRecords()
 render(<WritingLive {...props} customerSci={null} initialWritingRequest="w-gone" initialParagraph="discussion:1"/>)
 expect(await screen.findByText('原位置已不可用，已回到逐段核对。')).toBeTruthy()
})
it('does not ask before leaving when only the persisted writing draft changed',async()=>{
 serveCustomerRecords()
 const guards=new Map<unknown,()=>boolean>()
 const register=(guard:(preserve?:boolean)=>boolean,isDirty?:()=>boolean)=>{guards.set(guard,isDirty??(()=>true));return ()=>{guards.delete(guard)}}
 const confirm=vi.fn(()=>false);vi.stubGlobal('confirm',confirm)
 render(<ManuscriptDraftProvider register={register}><WritingLive {...props} customerSci={null}/></ManuscriptDraftProvider>)
 fireEvent.change(await screen.findByLabelText('本次写作要求'),{target:{value:'Keep this request'}})
 expect([...guards.values()].some(isDirty=>isDirty())).toBe(false)
 expect([...guards.keys()].every(guard=>(guard as (preserve?:boolean)=>boolean)(false))).toBe(true)
 expect(confirm).not.toHaveBeenCalled()
})
