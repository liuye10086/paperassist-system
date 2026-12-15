import {expectCopiedRecord} from './writingRecordTestSupport'
import {webcrypto} from 'node:crypto'
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import WritingBundlePreview from './WritingBundlePreview'
import CustomerWritingConfirm from './CustomerWritingConfirm'
import WritingAuthorization from './WritingAuthorization'
import WritingLive from './WritingLive'
import ProjectManuscripts from './ProjectManuscripts'
import {bundleFixture,authFixture,hash} from './writingLiveFixtures'
import {manuscriptFixture,candidatesFixture,snapshotFixture} from './manuscriptFixtures'
import type {ManuscriptVersion,Snapshot} from './manuscriptTypes'
beforeEach(()=>vi.stubGlobal('crypto',webcrypto))
afterEach(()=>{cleanup();vi.unstubAllGlobals()})
it('shows the signed school chapter plan and last abstract step before submission', async () => {
 const chapters = [{alias:'chapter1',title:'中文摘要'},{alias:'chapter2',title:'研究结果'}]
 const chapter_plan = {version:1,unit:'characters',body_target:1800,steps:[
  {kind:'body',aliases:['chapter2'],target:1800},{kind:'abstracts',aliases:['chapter1'],target:null}]}
 const wire=JSON.stringify({input:JSON.stringify({chapters,chapter_plan})})
 const bundle={...bundleFixture(),execution_contract:{school_chapter_plan_version:1,max_corrections:2},
  wire_json:wire,bundle_sha256:hash(wire),wire_sha256:hash(wire),wire_bytes:new TextEncoder().encode(wire).length}
 render(<WritingBundlePreview bundle={bundle} readableSnapshot={snapshotFixture as Snapshot} materialsOnly/>)
 fireEvent.click(await screen.findByText(/分章写作计划/))
 expect(screen.getByText(/研究结果 · 1800 个汉字/)).toBeTruthy()
 expect(screen.getByText(/根据已完成的正文撰写摘要/)).toBeTruthy()
 expect(screen.getByText(/最多.*2 次/)).toBeTruthy()
})
it('shows the effective length frozen for this preview even on an old manuscript version', async () => {
 const target = {scope:'body' as const, unit:'characters' as const, language:'zh-CN' as const,
  minimum:null, maximum:15000, source_kind:'draft' as const, source:'初稿上限', school_minimum:null, school_maximum:null,
  reference_requirements:[{scope:'body' as const, unit:'characters' as const, language:'zh-CN' as const,
   minimum:30000, maximum:null, source_kind:'school' as const, source:'GS501 正文条款'}]}
 const version = manuscriptFixture.versions[0] as unknown as ManuscriptVersion
 render(<CustomerWritingConfirm bundle={{...bundleFixture(),execution_contract:{school_draft_length:target}}}
  version={version} capabilities={null} customerThesis generated={false} edited={false} unknown={false}
  previewUnknown={false} busy={false} onSubmit={vi.fn()}/>)
 expect(await screen.findByText(/最多 15000/)).toBeTruthy()
 expect(screen.getByText(/GS501 正文条款/)).toBeTruthy()
})
it('displays and downloads the redacted preview with its own hash, refusing a changed SHA',async()=>{
 const original=bundleFixture(),raw=JSON.parse(original.wire_json)
 delete raw.max_output_tokens
 const wire=JSON.stringify(raw)
 const bundle={...original,wire_json:wire,wire_sha256:hash(wire),wire_bytes:new TextEncoder().encode(wire).length}
 const onVerified=vi.fn(),blobs:Blob[]=[];URL.createObjectURL=vi.fn((blob:Blob|MediaSource)=>{blobs.push(blob as Blob);return 'blob:test'});URL.revokeObjectURL=vi.fn();vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{})
 const view=render(<WritingBundlePreview bundle={bundle} onVerified={onVerified}/>);await screen.findByText('已核对预览字节数和摘要。');expect(screen.queryByText(bundle.wire_json)).toBeNull()
 expect(screen.queryByText(bundle.bundle_sha256)).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'核对预览版本'}))
 expect(screen.queryByText(bundle.bundle_sha256)).toBeNull()
 expect(screen.queryByText(bundle.id)).toBeNull()
 await expectCopiedRecord(bundle.id+'\n'+bundle.wire_sha256,1)
 fireEvent.click(screen.getByRole('button',{name:'关闭详情'}))
 fireEvent.click(screen.getByRole('button',{name:'外发请求预览'}))
 expect(screen.queryByText(bundle.wire_json)).toBeNull()
 await expectCopiedRecord(bundle.wire_json,0,'复制外发请求预览')
 fireEvent.click(screen.getByRole('button',{name:'关闭详情'}));expect(screen.queryByText(/US\$|输入 token/)).toBeNull();fireEvent.click(screen.getByRole('button',{name:'下载外发预览'}));expect(blobs[0].size).toBe(bundle.wire_bytes);expect(onVerified).toHaveBeenCalledWith(bundle.bundle_sha256)
 view.rerender(<WritingBundlePreview key="changed" bundle={{...bundle,wire_json:bundle.wire_json+' '}} onVerified={onVerified}/>);await screen.findByRole('alert');expect(screen.getByRole('button',{name:'下载外发预览'}).matches(':disabled')).toBe(true)
})
it('shows the customer the frozen outgoing passages, report, sources and illustration cells before authorization',async()=>{
 const original=bundleFixture()
 const wire=JSON.stringify({input:JSON.stringify({
  context:[{id:'materials_and_methods',paragraphs:[{text:'Fixed study method passage'}]}],
  research_topic:'A research topic distinct from the draft title',
  acknowledgements:'Fixed acknowledgment',
  sources:[{alias:'s1',report_text:'Fixed report passage',methods:[{title:'Recorded method',description:'Fixed method details'}],
    result_tables:[{columns:['Pair','Difference (mm)'],rows:[['R12','+0.190']]}]}],
  numeric_context:[{origin:'user_provided',text:'Fixed reported results'}],
  illustrations:[{kind:'table',number:1,columns:['Group','Ratio'],rows:[['A','50.00%']]},
   {kind:'figure',number:1,title:'Fixed figure title',caption:'Fixed figure caption',panels:[{label:'B',description:'Fixed panel description'}]}],
 })})
 const bundle={...original,wire_json:wire,bundle_sha256:hash(wire),wire_sha256:hash(wire),wire_bytes:new TextEncoder().encode(wire).length}
 const onVerified=vi.fn()
 render(<WritingBundlePreview bundle={bundle} readableSnapshot={snapshotFixture as Snapshot} onVerified={onVerified}/>)
 await screen.findByText('已核对发送材料。此次预览未调用模型。')
 for(const text of ['A research topic distinct from the draft title','Fixed study method passage','Fixed acknowledgment','Fixed report passage','Fixed method details','Fixed reported results','Fixed figure caption','Fixed panel description'])expect(screen.getByText(text)).toBeTruthy()
 expect(screen.getByRole('cell',{name:'50.00%'})).toBeTruthy()
 expect(screen.getByRole('columnheader',{name:'Difference (mm)'})).toBeTruthy()
 expect(screen.getByRole('cell',{name:'+0.190'})).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'未外发材料清单'}))
 expect(screen.getByText('文件附件')).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'外发请求预览'}))
 expect(screen.queryByText(wire)).toBeNull()
 await expectCopiedRecord(wire,0,'复制外发请求预览')
 expect(onVerified).toHaveBeenCalledWith(bundle.bundle_sha256)
})
it.each([
 ['sci_narrative_review','综述写作规则'],
 ['sci_research_article','研究论文写作规则'],
 ['thesis_initial_draft','毕业论文写作规则'],
])('shows the frozen %s rules when they are in the signed wire',async(workflow,label)=>{
 const original=bundleFixture()
 const instructions='Use only the recorded review evidence.'
 const wire=JSON.stringify({instructions:'Base writing instructions.\n\n'+instructions,input:JSON.stringify({sources:[]})})
 const bundle={...original,wire_json:wire,bundle_sha256:hash(wire),wire_sha256:hash(wire),wire_bytes:new TextEncoder().encode(wire).length,
  execution_contract:{skills_snapshot:{schema_version:1,instructions,trace:{workflow}}}}
 const view=render(<WritingBundlePreview bundle={bundle} readableSnapshot={snapshotFixture as Snapshot} materialsOnly/>)
 fireEvent.click(await screen.findByRole('button',{name:label}))
 expect(screen.getByText(instructions)).toBeTruthy()
 expect(screen.queryByRole('button',{name:'外发请求预览'})).toBeNull()
 view.rerender(<WritingBundlePreview bundle={original} readableSnapshot={snapshotFixture as Snapshot} materialsOnly/>)
 expect(screen.queryByRole('button',{name:label})).toBeNull()
 expect(screen.getByRole('button',{name:'发送内容'}).getAttribute('aria-pressed')).toBe('true')
})
it('combines four distinct cross-manuscript tasks and known correction bundles on a single explicit batch action, then closes authorization',async()=>{
 const bundles=[bundleFixture('b1','m1'),bundleFixture('b2','m2'),bundleFixture('b3','m1'),bundleFixture('b4','m2'),bundleFixture('b5','m1')],authorization=authFixture(bundles.slice(0,4)),onSelect=vi.fn()
 const fetcher=vi.fn(async(url:string,init?:RequestInit)=>Response.json(url.endsWith('/manuscripts')?{items:[manuscriptFixture,{...manuscriptFixture,id:'m2',title:'Second manuscript',versions:manuscriptFixture.versions.map(v=>({...v,exports:[]}))}]}:url.endsWith('/writing-previews')?{items:bundles.filter(b=>url.includes('/'+b.manuscript_id+'/'))}:url.endsWith('/close')?{...authorization,status:'closed'}:init?.method==='POST'?authorization:{items:[]}));vi.stubGlobal('fetch',fetcher);render(<WritingAuthorization projectId="p1" onSelect={onSelect}/>)
 fireEvent.click(screen.getByRole('button',{name:'读取同项目稿件与授权'}));await screen.findByRole('option',{name:/Second manuscript/});await waitFor(()=>expect(screen.getByLabelText('读取其他稿件的冻结预览').matches(':disabled')).toBe(false));fireEvent.change(screen.getByLabelText('读取其他稿件的冻结预览'),{target:{value:'m1'}});await screen.findAllByRole('button',{name:'核对完整材料 · 写作预览 1'});await waitFor(()=>expect(screen.getByLabelText('读取其他稿件的冻结预览').matches(':disabled')).toBe(false));fireEvent.change(screen.getByLabelText('读取其他稿件的冻结预览'),{target:{value:'m2'}});await screen.findAllByRole('button',{name:'核对完整材料 · 写作预览 4'});await waitFor(()=>expect(screen.getByLabelText('读取其他稿件的冻结预览').matches(':disabled')).toBe(false))
 const groups=screen.getAllByRole('group',{name:/^逻辑任务 \d$/});const preview=(group:number,id:number)=>{
  const position=[1,4,2,5,3][id-1]
  const box=within(groups[group]).getByRole('checkbox',{name:new RegExp('写作预览 '+position+'$')})
  expect(box).toHaveProperty('value','b'+id)
  return box
 }
 for(let i=0;i<4;i++)fireEvent.click(preview(i,i+1))
 fireEvent.click(preview(0,5))
 expect(preview(1,1).matches(':disabled')).toBe(true);expect(screen.getByRole('button',{name:'明确创建批次授权'}).matches(':disabled')).toBe(false);expect(fetcher.mock.calls.some(([,init])=>init?.method==='POST')).toBe(false)
 expect(screen.queryByLabelText(/我已核对四个逻辑任务/)).toBeNull();fireEvent.click(screen.getByRole('button',{name:'明确创建批次授权'}));await screen.findByRole('button',{name:'关闭此授权'});const post=fetcher.mock.calls.find(([,init])=>init?.method==='POST')!;const body=JSON.parse(String(post[1]?.body));expect(body.tasks).toHaveLength(4);expect(body.tasks[0].bundles).toHaveLength(2);expect(new Set(body.tasks.flatMap((g:{bundles:{bundle_id:string}[]})=>g.bundles.map(b=>b.bundle_id))).size).toBe(5);expect(onSelect).toHaveBeenLastCalledWith(null)
 fireEvent.change(screen.getByLabelText('明确选择已有授权'),{target:{value:'auth1'}});expect(onSelect).toHaveBeenLastCalledWith(authorization);fireEvent.click(screen.getByRole('button',{name:'关闭此授权'}));await waitFor(()=>expect(onSelect).toHaveBeenLastCalledWith(null));expect(screen.getByRole('button',{name:'关闭此授权'}).matches(':disabled')).toBe(true)
})
it('editing requirements invalidates frozen preview and execution while preserving its history',async()=>{
 const bundle=bundleFixture();const fetcher=vi.fn(async(url:string,init?:RequestInit)=>Response.json(url.endsWith('/writing-previews')?init?.method==='POST'?bundle:{items:[],capabilities:{real_calls_enabled:false}}:{items:[]}));vi.stubGlobal('fetch',fetcher);render(<WritingLive projectId="p1" manuscriptId="m1" version={manuscriptFixture.versions[0] as unknown as ManuscriptVersion} onPublished={vi.fn()}/>);await waitFor(()=>expect(screen.getByRole('button',{name:'冻结外发预览'}).matches(':disabled')).toBe(false));fireEvent.click(screen.getByRole('button',{name:'冻结外发预览'}));await screen.findByText('已核对预览字节数和摘要。');fireEvent.change(screen.getByLabelText('本次受控写作要求'),{target:{value:'Different instructions'}});expect(screen.queryByRole('button',{name:'下载外发预览'})).toBeNull();expect(screen.getByRole('button',{name:'提交已授权写作'}).matches(':disabled')).toBe(true);expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1)
})
it('offers generated figure versions as initial sources and includes their identity in result groups',async()=>{
 const source={kind:'figure_language_version',id:'fv1',file_id:'file1',label:'Frozen English figure',version:null,allowed_roles:['image_observation'],download_url:null};const fetcher=vi.fn(async(url:string,init?:RequestInit)=>Response.json(url.endsWith('/candidates')?{...candidatesFixture,items:[source]}:init?.method==='POST'?snapshotFixture:{items:[]}));vi.stubGlobal('fetch',fetcher);render(<ProjectManuscripts projectId="p1" researchTopic="Test" outputLanguage="en" active/>);fireEvent.click(await screen.findByRole('checkbox',{name:'Frozen English figure'}));fireEvent.click(screen.getByRole('button',{name:'添加 Results 分组'}));const group=screen.getByRole('group',{name:'Results 分组 1'});fireEvent.change(within(group).getByLabelText('分组标题'),{target:{value:'Result'}});fireEvent.click(within(group).getByRole('checkbox',{name:'Frozen English figure'}));fireEvent.click(screen.getByRole('button',{name:'预览事实稿'}));await screen.findByText('Local deterministic draft');const body=JSON.parse(String(fetcher.mock.calls.find(([,init])=>init?.method==='POST')![1]?.body));expect(body.sources).toEqual([{kind:'figure_language_version',id:'fv1',file_id:'file1',role:'image_observation'}]);expect(body.results_groups[0].figure_ids).toEqual(['fv1'])
})
it('ignores a late preview after the manuscript scope unmounts',async()=>{
 let finish:(r:Response)=>void=()=>{};vi.stubGlobal('fetch',vi.fn((url:string,init?:RequestInit)=>init?.method==='POST'?new Promise<Response>(resolve=>{finish=resolve}):Promise.resolve(Response.json(url.endsWith('/writing-previews')?{items:[],capabilities:{real_calls_enabled:false}}:{items:[]}))));const view=render(<WritingLive projectId="p1" manuscriptId="m1" version={manuscriptFixture.versions[0] as unknown as ManuscriptVersion} onPublished={vi.fn()}/>);await waitFor(()=>expect(screen.getByRole('button',{name:'冻结外发预览'}).matches(':disabled')).toBe(false));fireEvent.click(screen.getByRole('button',{name:'冻结外发预览'}));view.unmount();await act(async()=>finish(Response.json(bundleFixture())));expect(screen.queryByText('外发内容预览')).toBeNull()
})

it('invalidates a previously selected grant when rereading current authorization status',async()=>{
 const auth=authFixture([bundleFixture(),bundleFixture('b2'),bundleFixture('b3'),bundleFixture('b4')]),onSelect=vi.fn();let loads=0
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.endsWith('/manuscripts')?{items:[manuscriptFixture]}:{items:[{...auth,status:loads++?'revoked':'active'}]})))
 render(<WritingAuthorization projectId="p1" onSelect={onSelect}/>);fireEvent.click(screen.getByRole('button',{name:'读取同项目稿件与授权'}));expect(await screen.findByRole('option',{name:'授权 1 · 有效'})).toHaveProperty('value','auth1');fireEvent.change(screen.getByLabelText('明确选择已有授权'),{target:{value:'auth1'}});expect(onSelect).toHaveBeenLastCalledWith(auth)
 fireEvent.click(screen.getByRole('button',{name:'读取同项目稿件与授权'}));expect(await screen.findByRole('option',{name:'授权 1 · 已撤销'})).toHaveProperty('value','auth1');expect(onSelect).toHaveBeenLastCalledWith(null);expect((screen.getByLabelText('明确选择已有授权') as HTMLSelectElement).value).toBe('')
})
it('allows an explicit new grant with the same materials after a successful creation',async()=>{
 const fixture=bundleFixture()
 const bundle={...fixture,local_manifest:{...fixture.local_manifest,numeric_context:{}}}
 const requests:RequestInit[]=[]
 const fetcher=vi.fn(async(url:string,init?:RequestInit)=>{
  if(init?.method==='POST'){
   requests.push(init)
   return Response.json({...authFixture([bundle]),id:'grant'+requests.length})
  }
  return Response.json({items:url.endsWith('/manuscripts')?[manuscriptFixture]:url.endsWith('/writing-previews')?[bundle]:[]})
 })
 vi.stubGlobal('fetch',fetcher)
 render(<WritingAuthorization projectId="p1" onSelect={vi.fn()}/>)
 fireEvent.click(screen.getByRole('button',{name:'读取同项目稿件与授权'}))
 await screen.findByRole('option',{name:/Saved draft/})
 await waitFor(()=>expect(screen.getByLabelText('读取其他稿件的冻结预览').matches(':disabled')).toBe(false))
 fireEvent.change(screen.getByLabelText('读取其他稿件的冻结预览'),{target:{value:'m1'}})
 const group=within(screen.getByRole('group',{name:'逻辑任务 1'}))
 const first=await group.findByRole('checkbox',{name:/写作预览 1$/})
 expect(first).toHaveProperty('value','b1')
 fireEvent.click(first)
 for(const number of [1,2]){
  expect(screen.queryByLabelText(/我已核对所选逻辑任务/)).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'明确创建批次授权'}))
  await waitFor(()=>expect(screen.getByRole('option',{name:'授权 1 · 有效'})).toHaveProperty('value','grant'+number))
 }
 expect(requests[1].body).toBe(requests[0].body)
 expect(new Headers(requests[1].headers).get('Idempotency-Key')).not.toBe(new Headers(requests[0].headers).get('Idempotency-Key'))
})
