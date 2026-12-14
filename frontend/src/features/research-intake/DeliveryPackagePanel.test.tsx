import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import DeliveryPackagePanel from './DeliveryPackagePanel'
import {singleDeliveryTitle} from './deliveryPackageContracts'
import {clearApiSession,setApiSession} from '../../shared/api/client'
import {parseNavigation,serializeNavigation} from '../projects/projectNavigation'
import {isTask,isWorkspace,sameInputVersion} from '../tasks/taskTypes'
import {taskFixture} from '../tasks/taskFixtures'
import userEvent from '@testing-library/user-event'

it('uses a single report title only for files from that same version',()=>{
 const word={selection:{kind:'research_report_member' as const,version_id:'v2'},display_name:'Welch v2.docx'}
 const sheet={...word,display_name:'Welch v2.xlsx'}
 const other={selection:{...word.selection,version_id:'v3'},display_name:'Pearson v3.docx'}
 expect(singleDeliveryTitle([word,sheet])).toBe('Welch v2')
 expect(singleDeliveryTitle([word,sheet,other])).toBeUndefined()
 expect(singleDeliveryTitle([other,word])).toBeUndefined()
})

const selection={kind:'file',file_id:'f1'}
const member={id:'member1',selection,name:'plot.png',format:'png',size_bytes:25,sha256:'b'.repeat(64),image:{mapping_status:'pending_verification',dpi:null},source_metadata:{source_notices:['region-enriched only','license unknown']},download_url:'/api/v1/projects/p1/deliveries/d1/snapshots/s1/members/member1/download'}
const snapshot={id:'s1',sha256:'a'.repeat(64),revision:1,parent_snapshot_id:null,requirement_version_id:'r1',stage:'first',mode:'complete',required_formats:['docx'],change_note:'first scope',opinion_round:'not applicable',members:[member],gaps:['required_format:pdf'],quality_items:['字体核对：未知'],completeness:'missing_required',changes:{added:['member1'],removed:[],replaced:[],reason:'first scope'},created_at:'2026-11-02T00:00:00Z'}
const candidates={items:[{selection,label:'plot.png',format:'png',status:'existing_upload'},{selection:{kind:'pdf_export',export_id:'failed'},label:'failed.pdf',format:'pdf',status:'failed'},{selection:{kind:'manuscript_export',manuscript_id:'m1',version_id:'v1',export_id:'e1'},label:'draft.docx',format:'docx',status:'succeeded',review_mode:'identified'},{selection:{kind:'manuscript_export',manuscript_id:'m1',version_id:'v1',export_id:'e2'},label:'blind.docx',format:'docx',status:'succeeded',review_mode:'blind'}],requirements:[{id:'r1',version:1,sha256:'c'.repeat(64)}],opinion_rounds:[{id:'round1',round_number:1,label:'review',events:[{id:'event1',revision:1,kind:'saved',sha256:'d'.repeat(64)}]}]}
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.restoreAllMocks();sessionStorage.clear()})
it('shows the originating report and version next to each frozen figure',async()=>{
 const image={kind:'research_report_figure',version_id:'report2',member_id:'figure_01',
  figure_mapping:{figure_number:'1',panel_order:[],caption:'',confirmed:false}}
 const available={...candidates,items:[{selection:image,label:'图 1 - 组间差异.png',format:'png',status:'succeeded',
  report_title:'随访分析',report_revision:2,created_at:'2026-11-02T00:00:00Z'}]}
 const fallback=mockApi({history:false})
 vi.stubGlobal('fetch',vi.fn((url:string,init?:RequestInit)=>url.endsWith('/candidates')?Promise.resolve(Response.json(available)):fallback(url,init)))
 render(<DeliveryPackagePanel {...props} analysisOnly requiredVersionId="r1"/>)
 const checkbox=await screen.findByRole('checkbox',{name:/图 1 - 组间差异\.png.*随访分析.*版本 2/})
 expect(checkbox.closest('label')?.textContent).toContain('随访分析 · 版本 2')
 fireEvent.click(checkbox)
 expect((screen.getByLabelText('图号') as HTMLInputElement).value).toBe('1')
})
function mockApi({lost=false,conflict=false,history=true}={}){
 let saved=false
 const fetcher=vi.fn(async(url:string,init?:RequestInit)=>{
  if(init?.method==='POST'){
   if(url.endsWith('/preview'))return Response.json({...snapshot,id:undefined,sha256:undefined,stage:'final'})
   if(url.endsWith('/snapshots')){if(conflict)return Response.json({detail:{code:'research_revision_conflict'}},{status:409});saved=true;if(lost)throw Error('lost');return Response.json({...snapshot,id:'s2',revision:2,stage:'final'})}
   if(url.endsWith('/acceptances'))return Response.json({id:'accept1',...JSON.parse(String(init.body)),actor_id:'user1',actor_kind:'current_user',created_at:'2026-11-02T01:00:00Z'})
  }
  if(url.includes('/requests/'))return saved?Response.json({...snapshot,id:'s2',revision:2,stage:'final'}):Response.json({detail:{}},{status:404})
  if(url.endsWith('/candidates'))return Response.json(candidates)
  if(url.endsWith('/snapshots'))return Response.json({items:history?[snapshot]:[]})
  if(url.endsWith('/package'))return Response.json({task:null,task_id:null,download_url:null,progress:null})
  if(url.endsWith('/acceptances'))return Response.json({items:[]})
  return Response.json(snapshot)
 });vi.stubGlobal('fetch',fetcher);return fetcher
}
const props={projectId:'p1',deliveryId:'d1',active:true,onSelect:vi.fn()}
const fromReport={report:'report2',word:'word2',sheet:'sheet2',forRequirement:'r2'}
const revisionEntry={...props,analysisOnly:true,publishedSnapshotId:'s1',requiredVersionId:'r2',reportDelivery:fromReport}
const reportFiles=['docx','xlsx'].map((format,index)=>({
 selection:{kind:'research_report_member',version_id:'report2',member_id:index?'sheet2':'word2'},
 format,label:'Bulk.'+format,status:'succeeded',
}))
const delivered={...snapshot,completeness:'complete',gaps:[],quality_items:['Old request only'],required_formats:['png']}
function mockRevision(history=[delivered],items=reportFiles){
 const fallback=mockApi()
 const fetcher=vi.fn(async(url:string,init?:RequestInit)=>{
  if(url.endsWith('/snapshots')&&init?.method!=='POST')return Response.json({items:history})
  if(url.endsWith('/candidates'))return Response.json({items:[...candidates.items,...items],requirements:[
   ...candidates.requirements,{id:'r2',version:2,sha256:'d'.repeat(64)}]})
  return fallback(url,init)
 })
 vi.stubGlobal('fetch',fetcher)
 return ()=>fetcher.mock.calls.filter(([,init])=>init?.method==='POST')
}
it('suggests only the linked report pair under a new requirement and keeps the published parent immutable',async()=>{
 const posts=mockRevision()
 render(<DeliveryPackagePanel {...revisionEntry}/>)
 const word=await screen.findByRole('checkbox',{name:/Bulk\.docx/})
 expect(word.matches(':disabled')).toBe(false)
 expect(word).toHaveProperty('checked',true)
 expect(screen.getByRole('checkbox',{name:/Bulk\.xlsx/})).toHaveProperty('checked',true)
 expect(screen.getByRole('checkbox',{name:/plot\.png/})).toHaveProperty('checked',false)
 fireEvent.click(screen.getByRole('button',{name:'下一步：核对交付内容'}))
 expect(screen.getByLabelText('关联客户需求')).toHaveProperty('value','r2')
 expect(screen.getByLabelText('交付阶段')).toHaveProperty('value','revision')
 expect(screen.getByLabelText('本次修改说明')).toHaveProperty('value','')
 expect(posts()).toHaveLength(0)
 fireEvent.change(screen.getByLabelText('本次修改说明'),{target:{value:'Revised report'}})
 fireEvent.click(screen.getByRole('button',{name:'核对所选成员与缺口'}))
 await waitFor(()=>expect(posts()).toHaveLength(1))
 const [url,init]=posts()[0]
 expect(url).toMatch(/\/snapshots\/preview$/)
 expect(JSON.parse(String(init?.body))).toMatchObject({
  stage:'revision',parent_snapshot_id:'s1',expected_revision:1,requirement_version_id:'r2',
  required_formats:[],quality_items:[],change_note:'Revised report',members:reportFiles.map(f=>f.selection),
 })
})
it('reuses the single published selection for the same requirement without overwriting subsequent local choices',async()=>{
 const posts=mockRevision()
 const view=render(<DeliveryPackagePanel {...revisionEntry} requiredVersionId="r1" reportDelivery={undefined}/>)
 const existing=await screen.findByRole('checkbox',{name:/plot\.png/})
 expect(existing.matches(':disabled')).toBe(false)
 expect(existing).toHaveProperty('checked',true)
 fireEvent.click(screen.getByRole('checkbox',{name:/Bulk\.docx/}))
 view.unmount()
 render(<DeliveryPackagePanel {...revisionEntry}/>)
 expect(await screen.findByRole('checkbox',{name:/plot\.png/})).toHaveProperty('checked',true)
 expect(screen.getByRole('checkbox',{name:/Bulk\.docx/})).toHaveProperty('checked',true)
 expect(screen.getByRole('checkbox',{name:/Bulk\.xlsx/})).toHaveProperty('checked',false)
 expect(posts()).toHaveLength(0)
})
it.each([
 ['unpublished',undefined,[delivered]],
 ['other publication','different',[delivered]],
 ['pending revision','s1',[{...delivered,id:'s2',revision:2},delivered]],
 ['multiple records','s2',[{...delivered,id:'s2',revision:2},delivered]],
 ['historical blind package','s1',[{...delivered,mode:'blind'}]],
] as const)('does not silently choose a parent with %s',async(_,publishedSnapshotId,history)=>{
 const posts=mockRevision([...history])
 render(<DeliveryPackagePanel {...revisionEntry} publishedSnapshotId={publishedSnapshotId}/>)
 const word=await screen.findByRole('checkbox',{name:/Bulk\.docx/})
 expect(word.matches(':disabled')).toBe(true)
 expect(word).toHaveProperty('checked',false)
 expect(posts()).toHaveLength(0)
})
it('does not mix members across report versions or fall back to selecting old files',async()=>{
 const [word,sheet]=reportFiles
 const posts=mockRevision([delivered],[word,{...sheet,selection:{...sheet.selection,version_id:'other'}}])
 render(<DeliveryPackagePanel {...revisionEntry}/>)
 expect(await screen.findByRole('checkbox',{name:/Bulk\.docx/})).toHaveProperty('checked',false)
 expect(screen.getByRole('checkbox',{name:/Bulk\.xlsx/})).toHaveProperty('checked',false)
 expect(screen.getByRole('checkbox',{name:/plot\.png/})).toHaveProperty('checked',false)
 expect(posts()).toHaveLength(0)
})
it('keeps an acceptance write mounted when refreshing the surrounding delivery and awaits its receipt',async()=>{
 const fallback=mockApi()
 const alert=vi.spyOn(window,'alert').mockImplementation(()=>{})
 let finish!:(response:Response)=>void
 let signal:AbortSignal|null|undefined
 const fetcher=vi.fn((url:string,init?:RequestInit)=>{
  if(url.endsWith('/acceptances')&&init?.method==='POST'){
   signal=init.signal
   return new Promise<Response>(done=>{finish=done})
  }
  return fallback(url,init)
 })
 vi.stubGlobal('fetch',fetcher)
 render(<DeliveryPackagePanel {...props} snapshotId="s1"/>)
 await screen.findByRole('button',{name:'从此快照派生新版本'})
 fireEvent.click(screen.getByRole('button',{name:'封包与接受'}))
 fireEvent.click(screen.getByRole('button',{name:'追加接受或纠正记录'}))
 fireEvent.change(screen.getByLabelText('明确接受范围'),{target:{value:'Current version only'}})
 fireEvent.change(screen.getByLabelText('接受或纠正意见'),{target:{value:'Reviewed'}})
 fireEvent.click(screen.getByRole('button',{name:'追加本次记录'}))
 await waitFor(()=>expect(finish).toBeTypeOf('function'))
 fireEvent.click(screen.getByRole('button',{name:'读取服务器历史并保留草稿'}))
 expect(signal?.aborted).toBe(false)
 expect(alert).toHaveBeenCalledTimes(1)
 expect(fetcher.mock.calls.filter(([url])=>url.endsWith('/candidates'))).toHaveLength(1)
 const receipt={id:'event',snapshot_id:'s1',snapshot_sha256:snapshot.sha256,scope:'Current version only',kind:'accept',comment:'Reviewed',created_at:snapshot.created_at}
 await act(async()=>finish(Response.json(receipt)))
 expect(screen.getByLabelText('明确接受范围')).toHaveProperty('value','')
 fireEvent.click(screen.getByRole('button',{name:'接受记录'}))
 expect(screen.getByText('Current version only')).toBeTruthy()
})
it('does not treat a background delivery read as a pending save or discard an acceptance reservation',async()=>{
 const fallback=mockApi(),dirty=new Set<()=>boolean>()
 const guard=vi.fn((_guard:unknown,check?:()=>boolean)=>{if(check)dirty.add(check);return()=>{if(check)dirty.delete(check)}})
 let resolve!:(r:Response)=>void
 vi.stubGlobal('fetch',vi.fn((url:string,init?:RequestInit)=>url.endsWith('/candidates')?new Promise<Response>(done=>{resolve=done}):fallback(url,init)))
 render(<DeliveryPackagePanel {...props} registerLeaveGuard={guard} snapshotId="s1"/>)
 expect([...dirty].some(check=>check())).toBe(false)
 await act(async()=>{resolve(Response.json(candidates))})
 fireEvent.click(await screen.findByRole('button',{name:'封包与接受'}))
 fireEvent.click(await screen.findByRole('button',{name:'追加接受或纠正记录'}))
 fireEvent.change(screen.getByLabelText('保留项'),{target:{value:'Reserved scope'}})
 expect([...dirty].some(check=>check())).toBe(true)
})
it('rejects a snapshot whose response belongs to a different delivery record',async()=>{
 const fetcher=mockApi()
 render(<DeliveryPackagePanel {...props} snapshotId="s2"/>)
 await screen.findByRole('alert')
 expect(screen.queryByRole('link',{name:'此快照的固定链接'})).toBeNull()
 expect(fetcher.mock.calls.some(([u])=>u.endsWith('/snapshots/s1/package'))).toBe(false)
})
it('invalidates the reviewed preview when server history is refreshed without discarding edits',async()=>{
 const fetcher=mockApi()
 render(<DeliveryPackagePanel {...props} snapshotId="s1"/>)
 fireEvent.click(await screen.findByRole('button',{name:'从此快照派生新版本'}))
 fireEvent.change(screen.getByLabelText('本次修改说明'),{target:{value:'Keep my changes'}})
 fireEvent.click(screen.getByRole('button',{name:'核对所选成员与缺口'}))
 await screen.findByRole('button',{name:'冻结本次交付快照'})
 fireEvent.click(screen.getByRole('button',{name:'读取服务器历史并保留草稿'}))
 await waitFor(()=>expect(fetcher.mock.calls.filter(([u])=>u.endsWith('/candidates'))).toHaveLength(2))
 await waitFor(()=>expect(screen.getByRole('button',{name:'核对所选成员与缺口'})).toHaveProperty('disabled',false))
 expect(screen.queryByRole('button',{name:'冻结本次交付快照'})).toBeNull()
 expect(screen.getByLabelText('本次修改说明')).toHaveProperty('value','Keep my changes')
})
it('drops an old ZIP and acceptance history when the next package read revokes access',async()=>{
 const fallback=mockApi()
 let denied=false
 vi.stubGlobal('fetch',vi.fn((url:string,init?:RequestInit)=>{
  if(url.endsWith('/package'))return Promise.resolve(denied?Response.json({detail:{}},{status:403}):Response.json({task:{id:'t1',status:'succeeded'},download_url:'/api/v1/projects/p1/deliveries/d1/snapshots/s1/download'}))
  if(url.endsWith('/acceptances'))return Promise.resolve(Response.json({items:[{id:'a1',scope:'Private acceptance',created_at:snapshot.created_at}]}))
  return fallback(url,init)
 }))
 render(<DeliveryPackagePanel {...props} snapshotId="s1"/>)
 await screen.findByRole('button',{name:'从此快照派生新版本'})
 fireEvent.click(screen.getByRole('button',{name:'封包与接受'}))
 await screen.findByRole('link',{name:'下载此固定交付 ZIP'})
 denied=true
 fireEvent.click(screen.getByRole('button',{name:'读回原封包与接受记录'}))
 await screen.findByRole('alert')
 expect(screen.queryByRole('link',{name:'下载此固定交付 ZIP'})).toBeNull()
 expect(screen.queryByText('Private acceptance')).toBeNull()
})
it('groups identical source notices by file and fact range without dropping different statuses or legacy details',async()=>{
 const repeat=[0,1,2].flatMap(index=>[
  {path:'$.finding.content.facts['+index+'].limitations',value:['只作描述，不能推断因果。']},
  {path:'$.finding.content.facts['+index+'].observation_level',value:index===2?'sample_inference':'unknown'},
  {path:'$.finding.content.facts['+index+'].verification_status',value:index===2?'unverified':'verified'},
 ])
 const reports=['报告.docx','结果表.xlsx'].map((name,index)=>({...member,id:'m'+index,display_name:name,
  source_metadata:{source_notices:repeat,source_quality_unresolved:true}}))
 const source_notices=reports.map(m=>({member_id:m.id,notices:repeat}))
 const value={...snapshot,members:[...reports,member],source_notices}
 const fallback=mockApi()
 vi.stubGlobal('fetch',vi.fn((url:string,init?:RequestInit)=>url.endsWith('/snapshots/s1')?Promise.resolve(Response.json(value)):fallback(url,init)))
 render(<DeliveryPackagePanel {...props} analysisOnly snapshotId="s1" requiredVersionId="r1"/>)
 await screen.findByText('来源限制与材料声明')
 expect(screen.getAllByText('只作描述，不能推断因果。')).toHaveLength(1)
 expect(screen.queryByText('事实 1–3')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:/查看来源依据/}))
 expect(within(screen.getByRole('dialog')).getAllByText('只作描述，不能推断因果。')).toHaveLength(1)
 expect(screen.getByText('报告.docx、结果表.xlsx')).toBeTruthy()
 expect(screen.getByText('事实 1–3')).toBeTruthy()
 expect(screen.getByText('未知，待核对')).toBeTruthy()
 expect(screen.getByText('已核对')).toBeTruthy()
 expect(screen.getByText('未核对')).toBeTruthy()
 expect(screen.queryByText('数值')).toBeNull()
 expect(screen.queryByText('notices')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'关闭详情'}))
 fireEvent.click(screen.getByRole('button',{name:'质量与限制'}))
 expect(screen.getAllByText('只作描述，不能推断因果。')).toHaveLength(1)
 expect(screen.getByText('license unknown')).toBeTruthy()
})
it('separates a generated ZIP from a publication to the customer',async()=>{
 const fallback=mockApi()
 const downloads:string[]=[]
 vi.stubGlobal('URL',class extends URL {static createObjectURL=()=> 'blob:test';static revokeObjectURL=()=>{}})
 vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(function(this:HTMLAnchorElement){downloads.push(this.download)})
 const filename='分析交付 - 首次交付 - 2026-11-02 00-00-01.zip'
 vi.stubGlobal('fetch',vi.fn((url:string,init?:RequestInit)=>url.endsWith('/download')?Promise.resolve(new Response('zip',{
  headers:{'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(filename)}
 })):url.endsWith('/package')?Promise.resolve(Response.json({
  task:{id:'t1',status:'succeeded'},progress:{stage:'published',stages:[]},download_url:'/api/v1/projects/p1/deliveries/d1/snapshots/s1/download'}
 )):fallback(url,init)))
 render(<DeliveryPackagePanel {...props} analysisOnly snapshotId="s1" requiredVersionId="r1"/>)
 await screen.findByRole('link',{name:'下载此固定交付 ZIP'})
 expect(screen.queryByRole('button',{name:'生成和下载 ZIP'})).toBeNull()
 expect(screen.queryByRole('button',{name:'创建此快照的统一 ZIP'})).toBeNull()
 expect(vi.mocked(fetch).mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(0)
 expect(screen.getByText(/已完成 · ZIP 已生成/)).toBeTruthy()
 expect(screen.queryByText(/已完成 · 已发布/)).toBeNull()
 fireEvent.click(screen.getByRole('link',{name:'下载此固定交付 ZIP'}))
 await waitFor(()=>expect(downloads).toEqual([filename]))
})
it('round trips exact delivery history and rejects incomplete or unrelated snapshot identities',()=>{
 const hash='#project=p1&section=overview&view=deliveries&delivery=d1&snapshot=s1',route=parseNavigation(hash)
 expect(route).not.toBeNull();expect(serializeNavigation(route!)).toBe(hash)
 for(const bad of ['#project=p1&section=overview&view=deliveries&snapshot=s1','#project=p1&section=overview&view=requirements&delivery=d1','#project=p1&section=files&delivery=d1'])expect(parseNavigation(bad)).toBeNull()
})
it('accepts only exact offline delivery tasks and the normal failed-task recovery workspace',()=>{
 const input={kind:'delivery_package',schema_version:1,workflow_version:'delivery_package_v1',source_sha256:'a'.repeat(64),output_language:'zh-CN',real_model_calls:false,real_network_calls:false}
 const task={...taskFixture,task_type:'delivery_package',phase:'export',status:'failed',input_version:input}
 const workspace={task,source:{file_id:null,filename:'Frozen delivery',analysis_run_id:null,is_current:true},wait:null,allowed_actions:['retry'],artifacts:{figure:null,explanation:null,report:null}}
 expect(isTask(task,'p1')).toBe(true);expect(isWorkspace(workspace,'p1','t1')).toBe(true)
 expect(isTask({...task,input_version:{...input,real_model_calls:true}},'p1')).toBe(false)
 expect(isWorkspace({...workspace,source:{...workspace.source,file_id:'cross-file'}},'p1','t1')).toBe(false)
 expect(sameInputVersion(input as never,{...input,source_sha256:'b'.repeat(64)} as never)).toBe(false)
})
it('derives an explicit final snapshot and freezes identifiers after showing server gaps and quality',async()=>{
 const fetcher=mockApi();render(<DeliveryPackagePanel {...props} snapshotId="s1"/>);fireEvent.click(await screen.findByRole('button',{name:'从此快照派生新版本'}))
 fireEvent.change(screen.getByLabelText('交付阶段'),{target:{value:'final'}});fireEvent.change(screen.getByLabelText('本次修改说明'),{target:{value:'Reuse existing files; PDF remains missing'}})
 fireEvent.click(screen.getByLabelText('draft.docx · Word 文档 · 署名版'))
 fireEvent.click(screen.getByRole('button',{name:'核对所选成员与缺口'}));await screen.findByText('缺必需格式')
 expect(screen.getAllByText(/字体核对：未知/).length).toBeGreaterThan(0);expect(screen.queryByLabelText('failed.pdf')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'冻结本次交付快照'}));await waitFor(()=>expect(props.onSelect).toHaveBeenCalledWith('s2'))
 const post=fetcher.mock.calls.find(([u,i])=>u.endsWith('/snapshots')&&i?.method==='POST')!,body=JSON.parse(String(post[1]?.body))
 expect(body).toMatchObject({stage:'final',parent_snapshot_id:'s1',expected_revision:1,requirement_version_id:'r1',required_formats:['docx'],mode:'complete'})
 expect(body.members[0]).toEqual(selection);expect(body.members[0].sha256).toBeUndefined();expect(body.members).toHaveLength(2)
 expect(fetcher.mock.calls.filter(([u,i])=>i?.method==='POST'&&!u.includes('/snapshots'))).toHaveLength(0)
})
it('recovers an unknown freeze through the original key without posting a new snapshot',async()=>{
 const fetcher=mockApi({lost:true});render(<DeliveryPackagePanel {...props} snapshotId="s1"/>);fireEvent.click(await screen.findByRole('button',{name:'从此快照派生新版本'}));fireEvent.change(screen.getByLabelText('本次修改说明'),{target:{value:'Known input'}})
 fireEvent.click(screen.getByRole('button',{name:'核对所选成员与缺口'}));await screen.findByRole('button',{name:'冻结本次交付快照'});fireEvent.click(screen.getByRole('button',{name:'冻结本次交付快照'}));fireEvent.click(await screen.findByRole('button',{name:'查询原请求结果'}));await waitFor(()=>expect(fetcher.mock.calls.some(([u])=>u.includes('/requests/'))).toBe(true))
 const posts=fetcher.mock.calls.filter(([u,i])=>u.endsWith('/snapshots')&&i?.method==='POST');expect(posts).toHaveLength(1);expect(fetcher.mock.calls.some(([u])=>u.endsWith('/requests/'+new Headers(posts[0][1]?.headers).get('Idempotency-Key')))).toBe(true)
})
it('preserves the conflicting input after a version conflict',async()=>{
 mockApi({conflict:true});render(<DeliveryPackagePanel {...props} snapshotId="s1"/>);fireEvent.click(await screen.findByRole('button',{name:'从此快照派生新版本'}));fireEvent.change(screen.getByLabelText('本次修改说明'),{target:{value:'Private retained input'}})
 fireEvent.click(screen.getByRole('button',{name:'核对所选成员与缺口'}));await screen.findByRole('button',{name:'冻结本次交付快照'});fireEvent.click(screen.getByRole('button',{name:'冻结本次交付快照'}));await screen.findByText('版本冲突：草稿已保留。读取服务器历史，明确比较父快照与修订号后重新预览。')
 expect((screen.getByLabelText('本次修改说明') as HTMLTextAreaElement).value).toBe('Private retained input')
})
it('clears sensitive delivery drafts on session change',async()=>{
 mockApi();render(<DeliveryPackagePanel {...props} snapshotId="s1"/>);fireEvent.click(await screen.findByRole('button',{name:'从此快照派生新版本'}));fireEvent.change(screen.getByLabelText('本次修改说明'),{target:{value:'Private retained input'}})
 act(()=>clearApiSession());expect(screen.queryByDisplayValue('Private retained input')).toBeNull();expect(Object.values(sessionStorage).join('')).not.toContain('Private retained input')
})
// B04 task 0.5f: blind delivery is removed. Historical blind snapshots stay readable but cannot be derived from.
it('offers no delivery mode, excludes historical blind candidates and always freezes complete deliveries',async()=>{
 const fetcher=mockApi();render(<DeliveryPackagePanel {...props} snapshotId="s1"/>);fireEvent.click(await screen.findByRole('button',{name:'从此快照派生新版本'}))
 expect(screen.queryByLabelText('交付模式')).toBeNull();expect(screen.queryByText(/盲审派生件/)).toBeNull()
 expect(screen.getByLabelText('draft.docx · Word 文档 · 署名版')).toBeTruthy();expect(screen.queryByLabelText(/blind\.docx/)).toBeNull()
 fireEvent.change(screen.getByLabelText('本次修改说明'),{target:{value:'Complete only'}});fireEvent.click(screen.getByRole('button',{name:'核对所选成员与缺口'}))
 await waitFor(()=>expect(fetcher.mock.calls.some(([u,i])=>u.endsWith('/snapshots/preview')&&i?.method==='POST')).toBe(true))
 expect(JSON.parse(String(fetcher.mock.calls.find(([u,i])=>u.endsWith('/snapshots/preview')&&i?.method==='POST')![1]?.body)).mode).toBe('complete')
})
it('keeps a historical blind snapshot readable but offers no derivation from it',async()=>{
 const blindSnapshot={...snapshot,mode:'blind',members:[{...member,review_mode:'blind'}]}
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.endsWith('/candidates')?candidates:url.endsWith('/snapshots/s1')?blindSnapshot:url.endsWith('/snapshots')?{items:[blindSnapshot]}:url.endsWith('/package')?{task:null,task_id:null,download_url:null,progress:null}:{items:[]})))
 render(<DeliveryPackagePanel {...props} snapshotId="s1"/>);await screen.findByRole('link',{name:'下载已有成员 plot.png'})
 expect(screen.getAllByText(/盲审交付/).length).toBeGreaterThan(0)
 expect(screen.queryByRole('button',{name:'从此快照派生新版本'})).toBeNull()
})
it.each(['preview','freeze'])('names mismatched files when %s rejects a delivery and keeps the draft',async phase=>{
 const fallback=mockApi()
 const mock=vi.fn(async(url:string,init?:RequestInit)=>{
  const affected=phase==='preview'?url.endsWith('/snapshots/preview'):url.endsWith('/snapshots')
  if(init?.method==='POST'&&affected)return Response.json({detail:{code:'delivery_source_mismatch',params:{file:'中文分析报告.docx',other_file:'English analysis.docx'}}},{status:409})
  return fallback(url,init)
 })
 vi.stubGlobal('fetch',mock)
 render(<DeliveryPackagePanel {...props} snapshotId="s1"/>)
 fireEvent.click(await screen.findByRole('button',{name:'从此快照派生新版本'}))
 fireEvent.change(screen.getByLabelText('本次修改说明'),{target:{value:'Keep both selected reports'}})
 fireEvent.click(screen.getByRole('button',{name:'核对所选成员与缺口'}))
 if(phase==='freeze')fireEvent.click(await screen.findByRole('button',{name:'冻结本次交付快照'}))
 expect((await screen.findByRole('alert')).textContent).toMatch(/中文分析报告\.docx.+English analysis\.docx.+来源不一致/)
 expect(screen.getByLabelText('本次修改说明')).toHaveProperty('value','Keep both selected reports')
 expect(screen.queryByRole('button',{name:'冻结本次交付快照'})).toBeNull()
 if(phase==='freeze'){
  fireEvent.click(screen.getByRole('button',{name:'核对所选成员与缺口'}))
  expect(await screen.findByRole('button',{name:'冻结本次交付快照'})).toHaveProperty('disabled',false)
  expect(screen.queryByRole('alert')).toBeNull()
 }
})
it('discards a previously successful preview when the same draft no longer passes verification',async()=>{
 const fallback=mockApi()
 let checks=0
 vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
  if(init?.method==='POST'&&url.endsWith('/snapshots/preview')&&++checks===2){
   return Response.json({detail:{code:'delivery_member_file_changed',params:{file:'plot.png'}}},{status:409})
  }
  return fallback(url,init)
 }))
 render(<DeliveryPackagePanel {...props} snapshotId="s1"/>)
 fireEvent.click(await screen.findByRole('button',{name:'从此快照派生新版本'}))
 fireEvent.change(screen.getByLabelText('本次修改说明'),{target:{value:'Keep the original draft'}})
 fireEvent.click(screen.getByRole('button',{name:'核对所选成员与缺口'}))
 await screen.findByRole('button',{name:'冻结本次交付快照'})
 fireEvent.click(screen.getByRole('button',{name:'核对所选成员与缺口'}))
 expect((await screen.findByRole('alert')).textContent).toContain('plot.png')
 expect(screen.queryByRole('button',{name:'冻结本次交付快照'})).toBeNull()
 expect(screen.getByLabelText('本次修改说明')).toHaveProperty('value','Keep the original draft')
})
it('keeps the analyst draft and disables freeze when the latest customer requirement changes',async()=>{
 const fetcher=mockApi()
 const view=render(<DeliveryPackagePanel {...props} snapshotId="s1" analysisOnly requiredVersionId="r1"/>)
 fireEvent.click(await screen.findByRole('button',{name:'沿用这次交付进行修订'}))
 fireEvent.click(screen.getByRole('button',{name:'下一步：核对交付内容'}))
 fireEvent.change(screen.getByLabelText('本次修改说明'),{target:{value:'Retain selected files and note'}})
 fireEvent.click(screen.getByRole('button',{name:'核对所选成员与缺口'}))
 await screen.findByRole('button',{name:'确认交付内容'})
 view.rerender(<DeliveryPackagePanel {...props} snapshotId="s1" analysisOnly requiredVersionId="r2"/>)
 expect(screen.queryByRole('button',{name:'确认交付内容'})).toBeNull()
 expect(screen.getByRole('button',{name:'核对所选成员与缺口'})).toHaveProperty('disabled',true)
 expect(screen.getByLabelText('本次修改说明')).toHaveProperty('value','Retain selected files and note')
 expect(fetcher.mock.calls.filter(([u,i])=>u.endsWith('/snapshots')&&i?.method==='POST')).toHaveLength(0)
})
it('records an explicit current-user acceptance bound to the historical SHA without packaging or assuming customer login',async()=>{
 const fetcher=mockApi();render(<DeliveryPackagePanel {...props} snapshotId="s1"/>);await screen.findByRole('button',{name:'从此快照派生新版本'});fireEvent.click(screen.getByRole('button',{name:'封包与接受'}));fireEvent.click(screen.getByRole('button',{name:'追加接受或纠正记录'}));const form=screen.getByRole('group',{name:'追加接受或纠正记录'})
 fireEvent.change(within(form).getByLabelText('明确接受范围'),{target:{value:'Engineering scope only'}});fireEvent.change(within(form).getByLabelText('接受或纠正意见'),{target:{value:'Fixture check'}});fireEvent.click(within(form).getByRole('button',{name:'追加本次记录'}))
 await waitFor(()=>expect(fetcher.mock.calls.some(([u,i])=>u.endsWith('/acceptances')&&i?.method==='POST')).toBe(true));const body=JSON.parse(String(fetcher.mock.calls.find(([u,i])=>u.endsWith('/acceptances')&&i?.method==='POST')![1]?.body))
 expect(body).toMatchObject({snapshot_sha256:snapshot.sha256,scope:'Engineering scope only',kind:'accept',customer_reply:null,corrects_event_id:null});expect(body.actor_id).toBeUndefined();fireEvent.click(screen.getByRole('button',{name:'接受记录'}));expect(screen.getByText('由当前有权用户记录；客户回复为所提供文本，不代表客户本人登录。')).toBeTruthy()
 expect(fetcher.mock.calls.filter(([u,i])=>u.endsWith('/package')&&i?.method==='POST')).toHaveLength(0)
})
it('allows ordinary keyboard entry of multiple required formats and stops an in-flight preview on unmount',async()=>{
 const user=userEvent.setup();const fetcher=mockApi();const view=render(<DeliveryPackagePanel {...props} snapshotId="s1"/>);await user.click(await screen.findByRole('button',{name:'从此快照派生新版本'}));const formats=screen.getByLabelText('本次必需格式（逗号分隔）')
 await user.clear(formats);await user.type(formats,'docx,png');expect((formats as HTMLInputElement).value).toBe('docx,png')
 fireEvent.change(screen.getByLabelText('本次修改说明'),{target:{value:'Pending preview'}});let signal:AbortSignal|undefined
 fetcher.mockImplementation(async(_url,init)=>{signal=init?.signal??undefined;return new Promise<Response>(()=>{})});fireEvent.click(screen.getByRole('button',{name:'核对所选成员与缺口'}));view.unmount();expect(signal?.aborted).toBe(true)
})

it('presents saved delivery facts without technical identities while retaining downloads',async()=>{
 mockApi();render(<DeliveryPackagePanel {...props} snapshotId="s1"/>);await screen.findByRole('button',{name:'从此快照派生新版本'});expect(document.body.textContent).not.toContain(snapshot.sha256);expect(document.body.textContent).not.toContain(member.sha256);expect(document.body.textContent).not.toContain('SHA256');expect(document.querySelector('pre')).toBeNull();expect(document.body.textContent).toContain('region-enriched only');expect(document.body.textContent).toContain('license unknown');fireEvent.click(screen.getByRole('button',{name:'从此快照派生新版本'}));expect((screen.getByLabelText('固定需求版本') as HTMLSelectElement).value).toBe('r1');expect(document.body.textContent).not.toContain(candidates.requirements[0].sha256);fireEvent.click(screen.getByRole('button',{name:'固定交付快照'}));expect(screen.getByRole('link',{name:'下载已有成员 plot.png'}).getAttribute('href')).toContain('/members/member1/download');
})

it.each([true,false])('preserves historical PDF facts without delivery when its candidate exists: %s',async candidateExists=>{
 const retiredSelection={kind:'research_figure_member',version_id:'old-figure',member_id:'old-pdf'},retiredMember={...member,id:'old-pdf',selection:retiredSelection,name:'old-figure.pdf',format:'pdf'},historic={...snapshot,members:[retiredMember,member,{...member,id:'zip',name:'old-package.zip',format:'zip',source_metadata:{inner_members:[{name:'analysis.docx'}]}}]}
 const available={...candidates,items:[...candidates.items,...(candidateExists?[{selection:retiredSelection,label:'generated-figure.pdf',format:'pdf',status:'succeeded'}]:[]),{selection:{kind:'pdf_export',export_id:'pdf1'},label:'generated-report.pdf',format:'pdf',status:'succeeded'},{selection:{kind:'file',file_id:'original-pdf'},label:'original-material.pdf',format:'pdf',status:'existing_upload'}]}
 const fetcher=vi.fn(async(url:string)=>Response.json(url.endsWith('/candidates')?available:url.endsWith('/snapshots/s1')?historic:url.endsWith('/snapshots')?{items:[historic]}:url.endsWith('/package')?{task:{id:'package1',status:'succeeded'},progress:null,task_id:'package1',download_url:'/api/v1/projects/p1/deliveries/d1/snapshots/s1/package/download'}:{items:[]}));vi.stubGlobal('fetch',fetcher)
 render(<DeliveryPackagePanel {...props} snapshotId="s1"/>);await screen.findByRole('link',{name:'下载已有成员 plot.png'});expect(screen.queryByRole('link',{name:'下载已有成员 old-figure.pdf'})).toBeNull();expect(screen.queryByRole('link',{name:'下载此固定交付 ZIP'})).toBeNull();expect(screen.getByRole('link',{name:'下载已有成员 old-package.zip'})).toBeTruthy();fireEvent.click(await screen.findByRole('button',{name:'从此快照派生新版本'}));fireEvent.change(screen.getByLabelText('本次修改说明'),{target:{value:'Keep other draft inputs'}})
 expect(screen.queryByLabelText(/generated-figure.pdf/)).toBeNull();expect(screen.queryByLabelText(/generated-report.pdf/)).toBeNull();expect(screen.queryByLabelText(/original-material.pdf/)).toBeNull()
 expect(screen.getByText(/新交付不再支持 PDF 成果/)).toBeTruthy();expect(screen.getByRole('button',{name:'核对所选成员与缺口'}).hasAttribute('disabled')).toBe(true)
 fireEvent.click(screen.getByRole('button',{name:'移除此原选择'}));expect((screen.getByLabelText('本次修改说明') as HTMLTextAreaElement).value).toBe('Keep other draft inputs');expect(screen.queryByRole('link',{name:'下载已有成员 old-figure.pdf'})).toBeNull()
})

it('blocks a PDF required format until explicit removal while keeping delivery inputs',async()=>{
 mockApi();render(<DeliveryPackagePanel {...props} snapshotId="s1"/>);fireEvent.click(await screen.findByRole('button',{name:'从此快照派生新版本'}));fireEvent.change(screen.getByLabelText('本次修改说明'),{target:{value:'Retained note'}})
 fireEvent.change(screen.getByLabelText('本次必需格式（逗号分隔）'),{target:{value:'docx,PDF,png'}})
 expect(screen.getByRole('button',{name:'核对所选成员与缺口'})).toHaveProperty('disabled',true)
 fireEvent.click(screen.getByRole('button',{name:'移除 PDF 格式'}))
 expect(screen.getByLabelText('本次必需格式（逗号分隔）')).toHaveProperty('value','docx,png');expect(screen.getByLabelText('本次修改说明')).toHaveProperty('value','Retained note');expect(screen.getByRole('button',{name:'核对所选成员与缺口'})).toHaveProperty('disabled',false)
})

const nestedSelection={kind:'research_report_member',version_id:'report1',member_id:'zip1'}
const nestedCandidate={selection:nestedSelection,label:'legacy-report.zip',format:'zip',status:'succeeded'}
const nestedPdf={...member,id:'nested',selection:nestedSelection,name:'legacy-report.zip',format:'zip',source_metadata:{inner_members:[{name:'figures/figure_01/analysis.PDF'},{name:'report.docx'}]}}
it.each([false,true])('blocks an existing PDF-containing ZIP from selection and packaging, saved package: %s',async packaged=>{
 const historic={...snapshot,members:[nestedPdf,member]},available={...candidates,items:[...candidates.items,nestedCandidate]}
 const fetch=vi.fn(async(url:string)=>Response.json(url.endsWith('/candidates')?available:url.endsWith('/snapshots')?{items:[historic]}:url.endsWith('/snapshots/s1')?historic:url.endsWith('/package')?{task:packaged?{id:'pack1',status:'succeeded'}:null,download_url:packaged?'/api/v1/projects/p1/deliveries/d1/snapshots/s1/download':null}:{items:[]}));vi.stubGlobal('fetch',fetch)
 render(<DeliveryPackagePanel {...props} snapshotId="s1"/>);await screen.findByRole('link',{name:'下载已有成员 plot.png'});expect(screen.queryByRole('link',{name:'下载已有成员 legacy-report.zip'})).toBeNull();expect(screen.queryByRole('link',{name:'下载此固定交付 ZIP'})).toBeNull();expect(screen.queryByRole('button',{name:'创建此快照的统一 ZIP'})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'从此快照派生新版本'}));expect(screen.queryByLabelText(/legacy-report.zip/)).toBeNull();expect(screen.getByText(/新交付不再支持 PDF 成果/)).toBeTruthy()
})
it('requires removal when preview first reveals PDF inside a selected ZIP and never offers freeze',async()=>{
 const fetch=vi.fn(async(url:string,_init?:RequestInit)=>Response.json(url.endsWith('/preview')?{...snapshot,members:[member,nestedPdf]}:url.endsWith('/candidates')?{...candidates,items:[...candidates.items,nestedCandidate]}:url.endsWith('/snapshots')?{items:[snapshot]}:url.endsWith('/snapshots/s1')?snapshot:{items:[],task:null,download_url:null}));vi.stubGlobal('fetch',fetch)
 render(<DeliveryPackagePanel {...props} snapshotId="s1"/>);fireEvent.click(await screen.findByRole('button',{name:'从此快照派生新版本'}));fireEvent.change(screen.getByLabelText('本次修改说明'),{target:{value:'Retained ZIP draft'}});fireEvent.click(screen.getByLabelText(/legacy-report.zip/));fireEvent.click(screen.getByRole('button',{name:'核对所选成员与缺口'}))
 await waitFor(()=>expect(fetch.mock.calls.some(([url])=>url.endsWith('/preview'))).toBe(true));await screen.findByText(/新交付不再支持 PDF 成果/);expect(screen.queryByRole('button',{name:'冻结本次交付快照'})).toBeNull();expect(screen.getByLabelText('本次修改说明')).toHaveProperty('value','Retained ZIP draft')
})

it.each(['pdf_export','file','nested'])('retains an original %s freeze request for lookup without offering a new POST',async kind=>{
 setApiSession('csrf','owner');const pdfFile={...member,id:'pdf-file',selection:{kind:'file',file_id:'pdf-file'},name:'source.pdf',format:'pdf'},historic={...snapshot,members:[member,nestedPdf,pdfFile]},selection=kind==='pdf_export'?{kind:'pdf_export',export_id:'pdf1'}:kind==='file'?pdfFile.selection:nestedSelection
 const pending={key:'original-freeze',operation:'freeze',url:'/api/v1/projects/p1/deliveries/d1/snapshots',lookup:'/api/v1/projects/p1/deliveries/d1/snapshots/requests/original-freeze',body:{...snapshot,members:[selection]}}
 const storage='paperassist.research-request.v1:owner:p1:delivery:d1:freeze',raw=JSON.stringify(pending);sessionStorage.setItem(storage,raw)
 const fetch=vi.fn(async(url:string,_init?:RequestInit)=>url.includes('/requests/')?Response.json({detail:{}},{status:404}):Response.json(url.endsWith('/candidates')?candidates:url.endsWith('/snapshots')?{items:[historic]}:url.endsWith('/snapshots/s1')?historic:{items:[],task:null,download_url:null}));vi.stubGlobal('fetch',fetch)
 render(<DeliveryPackagePanel {...props} snapshotId="s1"/>);fireEvent.click(await screen.findByRole('button',{name:'查询原请求结果'}));await screen.findByText('尚无原请求回执；可显式使用原键和固定输入重试。');expect(screen.queryByRole('button',{name:'用原键重试固定请求'})).toBeNull();expect(sessionStorage.getItem(storage)).toBe(raw);expect(fetch.mock.calls.some(([,init])=>init?.method==='POST')).toBe(false)
})
it.each([true,false])('allows an unresolved package retry only for a snapshot without PDF: %s',async containsPdf=>{
 setApiSession('csrf','owner');const historic={...snapshot,members:containsPdf?[nestedPdf]:[member]},base='/api/v1/projects/p1/deliveries/d1/snapshots/s1/package',pending={key:'original-package',operation:'package',url:base,lookup:base,body:{}}
 const storage='paperassist.research-request.v1:owner:p1:delivery:d1:package:s1',raw=JSON.stringify(pending);sessionStorage.setItem(storage,raw)
 const fetch=vi.fn(async(url:string,_init?:RequestInit)=>Response.json(url.endsWith('/candidates')?candidates:url.endsWith('/snapshots')?{items:[historic]}:url.endsWith('/snapshots/s1')?historic:{items:[],task:null,task_id:null,download_url:null}));vi.stubGlobal('fetch',fetch)
 render(<DeliveryPackagePanel {...props} snapshotId="s1"/>);await screen.findByRole('button',{name:'从此快照派生新版本'});fireEvent.click(screen.getByRole('button',{name:'封包与接受'}));fireEvent.click(await screen.findByRole('button',{name:'查询原请求结果'}));await screen.findByText('原快照尚无封包任务，可用原键重试固定请求。');expect(!!screen.queryByRole('button',{name:'用原键重试固定请求'})).toBe(!containsPdf);expect(sessionStorage.getItem(storage)).toBe(raw);expect(fetch.mock.calls.some(([,init])=>init?.method==='POST')).toBe(false)
})

it.each([true,false])('checks the original unresolved freeze body before retry when no historical ZIP metadata exists, PDF: %s',async containsPdf=>{
 setApiSession('csrf','owner');const body={stage:'first',parent_snapshot_id:null,expected_revision:0,requirement_version_id:'r1',change_note:'Original input',opinion_round:'not applicable',mode:'complete',required_formats:['docx'],quality_items:[],members:[nestedSelection]},pending={key:'old-freeze',operation:'freeze',url:'/api/v1/projects/p1/deliveries/d1/snapshots',lookup:'/api/v1/projects/p1/deliveries/d1/snapshots/requests/old-freeze',body}
 const storage='paperassist.research-request.v1:owner:p1:delivery:d1:freeze',raw=JSON.stringify(pending);sessionStorage.setItem(storage,raw)
 const checked={...snapshot,members:[{...nestedPdf,source_metadata:{inner_members:[{name:containsPdf?'figure.pdf':'report.docx'}]}}]}
 const fetch=vi.fn(async(url:string,init?:RequestInit)=>url.includes('/requests/')?Response.json({detail:{}},{status:404}):Response.json(url.endsWith('/preview')?checked:url.endsWith('/candidates')?{...candidates,items:[nestedCandidate]}:url.endsWith('/snapshots')&&init?.method==='POST'?checked:{items:[]}));vi.stubGlobal('fetch',fetch)
 render(<DeliveryPackagePanel {...props}/>);fireEvent.click(await screen.findByRole('button',{name:'查询原请求结果'}));await waitFor(()=>expect(fetch.mock.calls.some(([url])=>url.endsWith('/preview'))).toBe(true))
 const preview=fetch.mock.calls.find(([url])=>url.endsWith('/preview'))!;expect(JSON.parse(String(preview[1]?.body))).toEqual(body)
 if(containsPdf){await screen.findByText('此历史交付包含 PDF，仅保留状态与原请求查询。');expect(screen.queryByRole('button',{name:'用原键重试固定请求'})).toBeNull();expect(sessionStorage.getItem(storage)).toBe(raw)}
 else{fireEvent.click(await screen.findByRole('button',{name:'用原键重试固定请求'}));await waitFor(()=>expect(fetch.mock.calls.some(([url,init])=>url===pending.url&&init?.method==='POST')).toBe(true));const post=fetch.mock.calls.find(([url,init])=>url===pending.url&&init?.method==='POST')!;expect(JSON.parse(String(post[1]?.body))).toEqual(body);expect(new Headers(post[1]?.headers).get('Idempotency-Key')).toBe('old-freeze')}
})

it('rechecks the original Word freeze after a transient preview failure and another explicit lookup',async()=>{
 setApiSession('csrf','owner');const pending={key:'recover-preview',operation:'freeze',url:'/api/v1/projects/p1/deliveries/d1/snapshots',lookup:'/api/v1/projects/p1/deliveries/d1/snapshots/requests/recover-preview',body:{...snapshot,members:[selection]}}
 sessionStorage.setItem('paperassist.research-request.v1:owner:p1:delivery:d1:freeze',JSON.stringify(pending));let previews=0
 const fetch=vi.fn(async(url:string)=>url.includes('/requests/')?Response.json({detail:{}},{status:404}):url.endsWith('/preview')?++previews===1?Response.json({detail:{}},{status:503}):Response.json(snapshot):Response.json(url.endsWith('/candidates')?candidates:{items:[]}));vi.stubGlobal('fetch',fetch)
 render(<DeliveryPackagePanel {...props}/>);fireEvent.click(await screen.findByRole('button',{name:'查询原请求结果'}));await waitFor(()=>expect(previews).toBe(1));await screen.findAllByRole('alert');expect(screen.queryByRole('button',{name:'用原键重试固定请求'})).toBeNull();fireEvent.click(screen.getByRole('button',{name:'查询原请求结果'}));expect(await screen.findByRole('button',{name:'用原键重试固定请求'})).toBeTruthy();expect(previews).toBe(2)
})

it('keeps acceptance and snapshot drafts while switching delivery modules',async()=>{
 const fetcher=mockApi();const {container}=render(<DeliveryPackagePanel {...props} snapshotId="s1"/>);fireEvent.click(await screen.findByRole('button',{name:'从此快照派生新版本'}));fireEvent.change(screen.getByLabelText('本次修改说明'),{target:{value:'保留交付草稿'}});
 fireEvent.click(screen.getByRole('button',{name:'封包与接受'}));fireEvent.click(screen.getByRole('button',{name:'追加接受或纠正记录'}));fireEvent.change(screen.getByLabelText('明确接受范围'),{target:{value:'尚未提交的范围'}});
 fireEvent.click(screen.getByRole('button',{name:'交付草稿'}));expect(screen.getByLabelText('本次修改说明')).toHaveProperty('value','保留交付草稿');fireEvent.click(screen.getByRole('button',{name:'封包与接受'}));expect(screen.getByLabelText('明确接受范围')).toHaveProperty('value','尚未提交的范围');expect(container.querySelector('details')).toBeNull();expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(0)
})

it('keeps verbatim human review notes separate from freshly computed member checks on revision', async () => {
 const fallback=mockApi()
 const notes=['Check unknown units', 'source_quality: belongs to a quotation']
 const value={...snapshot, quality_items:[...notes,'figure_mapping:member1'],manual_quality_items:notes}
 vi.stubGlobal('fetch',vi.fn((url:string,init?:RequestInit)=>url.endsWith('/snapshots/s1')?Promise.resolve(Response.json(value)):fallback(url,init)))
 render(<DeliveryPackagePanel {...props} snapshotId="s1"/>)
 fireEvent.click(await screen.findByRole('button',{name:'从此快照派生新版本'}))
 const input=screen.getByLabelText('人工未决质量项（每行一项）') as HTMLTextAreaElement
 expect(input.value).toBe(notes.join('\n'))
 fireEvent.change(input,{target:{value:'unknown\n\nNew manual note'}})
 expect(input.value).toBe('unknown\n\nNew manual note')
 fireEvent.change(screen.getByLabelText('本次修改说明'),{target:{value:'Revising figure'}})
 fireEvent.click(screen.getByRole('button',{name:'核对所选成员与缺口'}))
 await waitFor(()=>expect(fallback.mock.calls.some(([url])=>url.endsWith('/preview'))).toBe(true))
 const req=fallback.mock.calls.find(([url])=>url.endsWith('/preview'))![1]
 expect(JSON.parse(String(req?.body)).quality_items.filter(Boolean)).toEqual(['unknown','New manual note'])
})

it('combines the same finding and source fact ranges and names the distinct source with a different value',async()=>{
 const fallback=mockApi()
 const notices=['', '.sources[0].content', '.sources[1].content'].flatMap((scope, i)=>
   [0,1].map(n=>({path:'$.finding.content'+scope+'.facts['+n+'].limitations',value:i===2?'Separate evidence':'Shared evidence'})))
 const value={...snapshot,source_notices:[{member_id:member.id,notices}]}
 vi.stubGlobal('fetch',vi.fn((url:string,init?:RequestInit)=>url.endsWith('/snapshots/s1')?Promise.resolve(Response.json(value)):fallback(url,init)))
 render(<DeliveryPackagePanel {...props} analysisOnly snapshotId="s1" requiredVersionId="r1"/>)
 await screen.findByText('来源限制与材料声明')
 expect(screen.getAllByText('Shared evidence')).toHaveLength(1)
 expect(screen.getAllByText('Separate evidence')).toHaveLength(1)
 fireEvent.click(screen.getByRole('button',{name:/查看来源依据/}))
 const detail=within(screen.getByRole('dialog'))
 expect(detail.getAllByText('Shared evidence')).toHaveLength(1)
 expect(detail.getAllByText('Separate evidence')).toHaveLength(1)
 expect(screen.getAllByText('事实 1–2')).toHaveLength(2)
 expect(screen.getByText('研究成果、来源 1')).toBeTruthy()
 expect(screen.getByText('来源 2')).toBeTruthy()
})

it('queues one ZIP from the visible analysis snapshot without opening another tab or publishing', async () => {
 const fallback=mockApi()
 let submitted=false
 const fetcher=vi.fn(async (url:string,init?:RequestInit)=>{
  if (!url.endsWith('/package'))return fallback(url,init)
  if(init?.method==='POST')submitted=true
  return Response.json(submitted?{task:{id:'z',status:'succeeded'},progress:{stage:'published'},download_url:url.replace('/package','/download')}:
   {task:null,download_url:null,progress:null})
 })
 vi.stubGlobal('fetch',fetcher)
 render(<DeliveryPackagePanel {...props} analysisOnly snapshotId="s1" requiredVersionId="r1"/>)
 const start=await screen.findByRole('button',{name:'创建此快照的统一 ZIP'})
 await waitFor(()=>expect(start).toHaveProperty('disabled',false))
 expect(submitted).toBe(false)
 fireEvent.click(start)
 fireEvent.click(start)
 expect((await screen.findByRole('link',{name:'下载此固定交付 ZIP'})).getAttribute('href')).toBe('/api/v1/projects/p1/deliveries/d1/snapshots/s1/download')
 expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST').map(([url])=>url))
  .toEqual(['/api/v1/projects/p1/deliveries/d1/snapshots/s1/package'])
 expect(fetcher.mock.calls.some(([url])=>url.endsWith('/acceptances'))).toBe(false)
})
