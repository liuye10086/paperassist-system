import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import ReviewDocuments from './ReviewDocuments'
import {taskFixture} from '../tasks/taskFixtures'
afterEach(()=>{cleanup();vi.unstubAllGlobals()})
const row={item_id:'i1',source_id:'s1',source_label:'Reviewer 1',number:1,original_number:'1.',original_text:'Add an experiment.',translation:null,status:'waiting_material',reason:'实验未完成',actual_changes:[],evidence:[],locations:[],text:'The requested experiment remains pending.'}
const doc={id:'d1',project_id:'p1',revision_id:'rev1',round_id:'r1',kind:'reply',version:1,language:'en',confirmed_at:null,created_at:'2026-10-23T00:00:00Z',latest_version:1,snapshot:{title:'Reply',project_type:'sci',synthetic:true,language:'en',kind:'reply',revision_id:'rev1',result_sha256:'a'.repeat(64),output:{manuscript_id:'m1',version_id:'v2',revision:2},items:[row],location_notice:'固定位置，无可核验PDF页码'}}
const revision={id:'rev1',round_id:'r1',output_status:'published'} as never
it('keeps history pageable and inspectable while locking edits, and resets pages without losing drafts',async()=>{
 const evidence={id:'e1',kind:'document_version',sha256:'b'.repeat(64),content:{filename:'evidence.docx',excerpt:'Prior evidence.'}}
 const items=Array.from({length:6},(_,index)=>({...row,item_id:'i'+(index+1),number:index+1,original_number:(index+1)+'.',
  original_text:'Request '+(index+1),evidence:index===5?[evidence]:[]}))
 const old={...doc,latest_version:2,snapshot:{...doc.snapshot,items}}
 const latest={...old,id:'d2',version:2}
 const requests=vi.fn(async(url:string,init?:RequestInit)=>{
  if(init?.method==='POST')throw new Error('No edits expected')
  return Response.json(url.endsWith('/documents')?{items:[latest,old]}:{items:[]})
 })
 vi.stubGlobal('fetch',requests)
 render(<ReviewDocuments projectId="p1" revision={revision} projectType="sci" outputLanguage="en" active onOpenTask={vi.fn()}/>)
 await screen.findByText('Request 1')
 const choose=(value:string)=>fireEvent.change(screen.getByLabelText('选择固定成果版本'),{target:{value}})
 const next=()=>screen.getByRole('button',{name:'下一页'})
 fireEvent.change(screen.getByLabelText('逐条回复或说明 1'),{target:{value:'Keep this draft'}})
 fireEvent.click(next())
 expect(screen.getByText('Request 6')).toBeTruthy()
 choose(old.id)
 expect(next().matches(':disabled')).toBe(false)
 expect(screen.getByText('Request 1')).toBeTruthy()
 fireEvent.click(next())
 expect(screen.getByText('Request 6')).toBeTruthy()
 for(const label of ['逐条回复或说明 6','此版本回复语言'])expect(screen.getByLabelText(label).matches(':disabled')).toBe(true)
 for(const name of ['保存为新成果版本','确认此回复版本'])expect(screen.getByRole('button',{name}).matches(':disabled')).toBe(true)
 const details=screen.getByRole('button',{name:'evidence.docx'})
 expect(details.matches(':disabled')).toBe(false)
 fireEvent.click(details)
 expect(screen.getByRole('dialog').textContent).toContain('Prior evidence.')
 fireEvent.click(screen.getByRole('button',{name:'关闭详情'}))
 expect(document.activeElement).toBe(details)
 choose(latest.id)
 expect(screen.getByLabelText('逐条回复或说明 1')).toHaveProperty('value','Keep this draft')
 expect(screen.getByRole('button',{name:'保存为新成果版本'}).matches(':disabled')).toBe(false)
 expect(requests.mock.calls.some(([,init])=>init?.method==='POST')).toBe(false)
})
it('uses original paragraph positions to review reordered content without exposing frozen keys',async()=>{
 const change={kind:'reorder_paragraphs',before:['paragraph_a','paragraph_b'],after:['paragraph_b','paragraph_a']}
 const fixed={...doc,snapshot:{...doc.snapshot,items:[{...row,actual_changes:[change]}]}}
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json({items:url.endsWith('/documents')?[fixed]:[]})))
 render(<ReviewDocuments projectId="p1" revision={revision} projectType="sci" outputLanguage="en" active onOpenTask={vi.fn()}/>)
 expect(await screen.findByText('段落 1 → 段落 2')).toBeTruthy()
 expect(screen.getByText('段落 2 → 段落 1')).toBeTruthy()
 expect(document.body.textContent).not.toMatch(/paragraph_[ab]/)
})
it('keeps independent review DOCX downloadable without mounting PDF history',async()=>{
 const saved={id:'export1',project_id:'p1',size_bytes:100,created_at:doc.created_at,task:{...taskFixture,id:'task1',task_type:'review_document_export',status:'succeeded',display_status:'succeeded',phase:'export',input_version:{kind:'review_document_export',document_id:'d1',revision_id:'rev1',round_id:'r1',export_id:'export1',document_sha256:'a'.repeat(64),workflow_version:'review_document_export_v1'}},document_id:'d1',status:'succeeded',task_id:'task1',sha256:'b'.repeat(64),filename:'reply.docx',download_url:'/api/v1/projects/p1/reviews/document-exports/export1/download'}
 const fetch=vi.fn(async(url:string)=>Response.json(url.endsWith('/documents')?{items:[doc]}:url.includes('/pdf-exports')?{items:[]}:{items:[saved]}));vi.stubGlobal('fetch',fetch)
 render(<ReviewDocuments projectId="p1" revision={revision} projectType="sci" outputLanguage="en" active onOpenTask={vi.fn()}/>);
 expect(await screen.findByRole('link',{name:'下载此版本 DOCX'})).toBeTruthy();expect(fetch.mock.calls.some(([url])=>url.includes('/pdf-exports'))).toBe(false);expect(screen.queryByRole('region',{name:/PDF/})).toBeNull()
 expect(document.body.textContent).not.toMatch(/SHA256|[a-f0-9]{64}/)
})
it('saves independent reply language and exact text version before whole-document confirmation',async()=>{
 const posts:{url:string;body:Record<string,unknown>}[]=[];vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{const body=init?.body?JSON.parse(String(init.body)):{};if(init?.method==='POST')posts.push({url,body});return Response.json(url.endsWith('/versions')?{...doc,id:'d2',version:2,latest_version:2,snapshot:{...doc.snapshot,items:[{...row,text:'Experiment remains pending; data are unavailable.'}]}}:url.endsWith('/confirm')?{...doc,id:'d2',version:2,latest_version:2,confirmed_at:doc.created_at}:url.endsWith('/documents')?{items:[doc]}:{items:[]})}))
 render(<ReviewDocuments projectId="p1" revision={revision} projectType="sci" outputLanguage="zh-CN" active onOpenTask={vi.fn()}/>);await screen.findByText('Add an experiment.');expect(screen.getByLabelText('回复语言')).toHaveProperty('value','');fireEvent.change(screen.getByLabelText('逐条回复或说明 1'),{target:{value:'Experiment remains pending; data are unavailable.'}});fireEvent.click(screen.getByRole('button',{name:'保存为新成果版本'}));await screen.findByText(/版本 2/);expect(posts[0].body).toEqual({expected_version:1,language:'en',items:[{item_id:'i1',text:'Experiment remains pending; data are unavailable.'}]});fireEvent.click(screen.getByRole('button',{name:'确认此回复版本'}));await waitFor(()=>expect(posts).toHaveLength(2));expect(posts[1].body).toEqual({expected_version:2});expect(screen.getByText('实验未完成')).toBeTruthy()
})
it('offers school comparison without any journal or reply requirement',async()=>{vi.stubGlobal('fetch',vi.fn(async()=>Response.json({items:[]})));render(<ReviewDocuments projectId="p1" revision={revision} projectType="thesis" outputLanguage="zh-CN" active onOpenTask={vi.fn()}/>);await screen.findByRole('button',{name:'生成独立逐条对照'});expect(screen.queryByLabelText('回复语言')).toBeNull();expect(screen.queryByRole('button',{name:'生成独立回复草稿'})).toBeNull()})
it('shows thesis comparison actions and notes without reply or version terminology for customers', async () => {
 const comparison = {...doc, kind:'comparison', version:7, latest_version:7,
  snapshot:{...doc.snapshot, title:'毕业论文修改对照', project_type:'thesis', kind:'comparison'}}
 vi.stubGlobal('fetch', vi.fn(async (url:string) => Response.json(url.endsWith('/documents') ? {items:[comparison]} : {items:[]})))
 const {container} = render(<ReviewDocuments customer projectId="p1" revision={revision} projectType="thesis"
  outputLanguage="zh-CN" active onOpenTask={vi.fn()} view="comparison" initialDocument={comparison.id} />)
 await screen.findByRole('heading', {name:'毕业论文修改对照'})
 expect(screen.getByRole('textbox', {name:'修改说明 1'})).toHaveProperty('value', row.text)
 expect(screen.getByRole('button', {name:'另存说明'})).toBeTruthy()
 expect(screen.getByRole('button', {name:'确认对照稿'})).toBeTruthy()
 expect(screen.getByRole('button', {name:'生成 Word'})).toBeTruthy()
 expect(screen.getByLabelText('查看已保存文档')).toHaveProperty('value', comparison.id)
 expect(container.textContent).not.toMatch(/回复|版本/)
})
it('collapses full evidence and structured binding diffs while keeping actual prose and output actions readable',async()=>{const e={id:'e1',kind:'document_version',sha256:'b'.repeat(64),content:{filename:'fixed-evidence.docx',internal_marker:'Complete source detail '.repeat(100),url:'https://example.invalid/source',optional:null}},binding=[{project_reference_id:'fixed-reference',review_id:'verified-review'}],change={item_id:'i1',kind:'bind_citation',location:{kind:'paragraph',id:'target'},before:[],after:binding,reason:'Same verified claim',evidence:[e]},fixed={...doc,snapshot:{...doc.snapshot,items:[{...row,evidence:[e],actual_changes:[change]}]}},before=JSON.stringify(fixed);vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.endsWith('/documents')?{items:[fixed]}:{items:[]})));render(<ReviewDocuments projectId="p1" revision={revision} projectType="sci" outputLanguage="en" active onOpenTask={vi.fn()}/>);await screen.findByText('Add an experiment.');
 expect(screen.queryByRole('dialog')).toBeNull()
 expect(document.body.textContent).not.toMatch(/internal_marker|project_reference_id|fixed-reference|verified-review|Complete source detail|SHA256/)
 fireEvent.click(screen.getByRole('button',{name:'fixed-evidence.docx'}))
 const details=screen.getByRole('dialog')
 expect(details.textContent).toContain(e.content.internal_marker)
 expect(details.textContent).not.toContain(e.sha256)
 fireEvent.click(screen.getByRole('button',{name:'关闭详情'}))
 fireEvent.click(screen.getByRole('button',{name:/已关联核验引用/}))
 expect(screen.getByRole('dialog').textContent).toContain('已关联核验引用')
 expect(screen.getByRole('dialog').textContent).not.toMatch(/project_reference_id|fixed-reference|verified-review/)
 fireEvent.click(screen.getByRole('button',{name:'关闭详情'}))
 expect(screen.getByRole('button',{name:'确认回复并生成 Word'})).toHaveProperty('disabled',false);expect(screen.getByLabelText('逐条回复或说明 1')).toHaveProperty('value',row.text);expect(JSON.stringify(fixed)).toBe(before)})
it.each(['text','language'])('confirms the unchanged document after a %s edit is manually restored',async field=>{const posts:{url:string;body:unknown}[]=[];vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{if(init?.method==='POST'){posts.push({url,body:JSON.parse(String(init.body))});return Response.json({...doc,confirmed_at:doc.created_at})}return Response.json(url.endsWith('/documents')?{items:[doc]}:{items:[]})}));render(<ReviewDocuments projectId="p1" revision={revision} projectType="sci" outputLanguage="en" active onOpenTask={vi.fn()}/>);await screen.findByText('Add an experiment.');const input=screen.getByLabelText(field==='text'?'逐条回复或说明 1':'此版本回复语言');fireEvent.change(input,{target:{value:field==='text'?'An unsaved edit.':'zh-CN'}});expect(screen.getByRole('button',{name:'确认此回复版本'})).toHaveProperty('disabled',true);fireEvent.change(input,{target:{value:field==='text'?row.text:'en'}});expect(screen.getByRole('button',{name:'保存为新成果版本'})).toHaveProperty('disabled',true);expect(screen.getByRole('button',{name:'确认此回复版本'})).toHaveProperty('disabled',false);fireEvent.click(screen.getByRole('button',{name:'确认此回复版本'}));await waitFor(()=>expect(posts).toHaveLength(1));expect(posts[0]).toEqual({url:'/api/v1/projects/p1/reviews/documents/d1/confirm',body:{expected_version:1}})})
it('shows final paragraph anchors with source role and never invents PDF page numbers',async()=>{vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.endsWith('/documents')?{items:[{...doc,snapshot:{...doc.snapshot,items:[{...row,source_role:'reviewer',locations:[{kind:'paragraph',id:'opaque-id',section_title:'Methods',paragraph_number:2}]}]}}]}:{items:[]})));render(<ReviewDocuments projectId="p1" revision={revision} projectType="sci" outputLanguage="en" active onOpenTask={vi.fn()}/>);expect(await screen.findByText('Methods · 段落 2')).toBeTruthy();expect(screen.queryByText('PDF 第 2 页')).toBeNull()})

it('uses the bound round default by omission and sends only an explicit document language',async()=>{
 const posts:{url:string;body:Record<string,unknown>}[]=[];const fetch=vi.fn(async(url:string,init?:RequestInit)=>{if(init?.method==='POST'){const body=JSON.parse(String(init.body));posts.push({url,body});return Response.json({...doc,kind:body.kind,language:body.language??'en',snapshot:{...doc.snapshot,kind:body.kind,language:body.language??'en'}})}return Response.json({items:[]})});vi.stubGlobal('fetch',fetch)
 render(<ReviewDocuments projectId="p1" revision={revision} projectType="sci" outputLanguage="zh-CN" documentDefaults={{language:'en',document_version:'review-documents-v1'}} active onOpenTask={vi.fn()}/>);
 await screen.findByText('本轮默认文档语言：英语');fireEvent.click(screen.getByRole('button',{name:'生成独立逐条对照'}));await waitFor(()=>expect(posts).toHaveLength(1));expect(posts[0].body).toEqual({kind:'comparison'});
 fireEvent.change(screen.getByLabelText('回复语言'),{target:{value:'zh-CN'}});fireEvent.click(screen.getByRole('button',{name:'生成独立回复草稿'}));await waitFor(()=>expect(posts).toHaveLength(2));expect(posts[1].body).toEqual({kind:'reply',language:'zh-CN'});expect(fetch.mock.calls.some(([url])=>url.includes('/admin/configurations'))).toBe(false)
})
it('separates reply and comparison views and keeps per-document drafts across history selection',async()=>{
 const comparison={...doc,id:'c1',kind:'comparison',snapshot:{...doc.snapshot,title:'Comparison',kind:'comparison'}},second={...doc,id:'d2',version:2,latest_version:2,snapshot:{...doc.snapshot,title:'Reply 2'}};vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.endsWith('/documents')?{items:[doc,comparison,second]}:{items:[]})));
 const onSelectDocument=vi.fn(),props={projectId:'p1',revision,projectType:'sci' as const,outputLanguage:'en' as const,active:true,onOpenTask:vi.fn(),onSelectDocument};const ui=render(<ReviewDocuments {...props} view="response" initialDocument="d1"/>);
 await screen.findByText('Add an experiment.');expect(screen.queryByRole('button',{name:'生成独立逐条对照'})).toBeNull();fireEvent.change(screen.getByLabelText('逐条回复或说明 1'),{target:{value:'unsaved original reply'}});
 fireEvent.change(screen.getByLabelText('选择固定成果版本'),{target:{value:'d2'}});expect(onSelectDocument).toHaveBeenCalledWith('d2');
 fireEvent.change(screen.getByLabelText('选择固定成果版本'),{target:{value:'d1'}});expect(screen.getByLabelText('逐条回复或说明 1')).toHaveProperty('value','unsaved original reply');
 ui.rerender(<ReviewDocuments {...props} view="comparison" initialDocument="c1"/>);await screen.findByRole('heading',{name:/Comparison/});expect(screen.queryByRole('button',{name:'生成独立回复草稿'})).toBeNull();
 ui.rerender(<ReviewDocuments {...props} view="response" initialDocument="d1"/>);expect(await screen.findByLabelText('逐条回复或说明 1')).toHaveProperty('value','unsaved original reply');
})
it.each(['missing','c1'])('keeps an explicit unavailable or wrong-kind document %s without substituting another version',async requested=>{
 const comparison={...doc,id:'c1',kind:'comparison',snapshot:{...doc.snapshot,kind:'comparison'}};vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.endsWith('/documents')?{items:[doc,comparison]}:{items:[]})));
 const props={projectId:'p1',revision,projectType:'sci' as const,outputLanguage:'en' as const,active:true,onOpenTask:vi.fn(),view:'response' as const};const ui=render(<ReviewDocuments {...props} initialDocument="d1"/>);await screen.findByText('Add an experiment.');ui.rerender(<ReviewDocuments {...props} initialDocument={requested}/>);
 expect((await screen.findByRole('alert')).textContent).toContain('指定成果版本不可用');expect(screen.queryByLabelText('逐条回复或说明 1')).toBeNull();
})
it('initializes a newly fetched fixed document while preserving the previous document draft',async()=>{
 let newer=false;const second={...doc,id:'d2',snapshot:{...doc.snapshot,title:'Second reply',items:[{...row,text:'Second fixed text'}]}};vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.endsWith('/documents')?{items:newer?[doc,second]:[doc]}:{items:[]})));
 const props={projectId:'p1',revision,projectType:'sci' as const,outputLanguage:'en' as const,active:true,onOpenTask:vi.fn(),view:'response' as const};const ui=render(<ReviewDocuments {...props} initialDocument="d1"/>);await screen.findByText('Add an experiment.');fireEvent.change(screen.getByLabelText('逐条回复或说明 1'),{target:{value:'Unsaved first draft'}});newer=true;ui.rerender(<ReviewDocuments {...props} initialDocument="d2"/>);await screen.findByRole('heading',{name:/Second reply/});await waitFor(()=>expect(screen.getByLabelText('逐条回复或说明 1')).toHaveProperty('value','Second fixed text'));
 ui.rerender(<ReviewDocuments {...props} initialDocument="d1"/>);expect(await screen.findByLabelText('逐条回复或说明 1')).toHaveProperty('value','Unsaved first draft');
})
it.each(['create','save'])('does not move the document link when a reply %s finishes after switching to comparisons',async operation=>{
 let finish:(response:Response)=>void=()=>{};vi.stubGlobal('fetch',vi.fn((url:string,init?:RequestInit)=>init?.method==='POST'?new Promise<Response>(resolve=>{finish=resolve}):Promise.resolve(Response.json(url.endsWith('/documents')?{items:[doc]}:{items:[]}))));const selected=vi.fn(),props={projectId:'p1',revision,projectType:'sci' as const,outputLanguage:'en' as const,active:true,onOpenTask:vi.fn(),onSelectDocument:selected};const ui=render(<ReviewDocuments {...props} initialDocument="d1" view="response"/>);await screen.findByText('Add an experiment.');if(operation==='save')fireEvent.change(screen.getByLabelText('逐条回复或说明 1'),{target:{value:'Saved later'}});fireEvent.click(screen.getByRole('button',{name:operation==='create'?'生成独立回复草稿':'保存为新成果版本'}));ui.rerender(<ReviewDocuments {...props} view="comparison"/>);finish(Response.json({...doc,id:'d2',version:2,latest_version:2}));await waitFor(()=>expect(screen.getByRole('button',{name:'生成独立逐条对照'})).toHaveProperty('disabled',false));expect(selected).not.toHaveBeenCalled();expect(screen.queryByLabelText('逐条回复或说明 1')).toBeNull();
})
it('shows one fixed document opinion at a time and preserves all item drafts in the same save payload',async()=>{
 const fixed={...doc,snapshot:{...doc.snapshot,items:[row,{...row,item_id:'i2',number:2,original_number:'2.',original_text:'Clarify limitations.',text:'Second reply'}]}},posts:unknown[]=[],select=vi.fn();vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{if(init?.method==='POST'){posts.push(JSON.parse(String(init.body)));return Response.json({...fixed,id:'d2',version:2,latest_version:2})}return Response.json(url.endsWith('/documents')?{items:[fixed]}:{items:[]})}));
 const props={projectId:'p1',revision,projectType:'sci' as const,outputLanguage:'en' as const,active:true,onOpenTask:vi.fn(),view:'response' as const,initialDocument:'d1',onSelectItem:select};const ui=render(<ReviewDocuments {...props} selectedItemId="i1"/>);await screen.findByRole('textbox',{name:'逐条回复或说明 1'});expect(screen.queryByRole('textbox',{name:'逐条回复或说明 2'})).toBeNull();fireEvent.change(screen.getByRole('textbox',{name:'逐条回复或说明 1'}),{target:{value:'First unsaved reply'}});fireEvent.change(screen.getByRole('combobox',{name:'当前成果意见'}),{target:{value:'i2'}});expect(select).toHaveBeenCalledWith('i2');ui.rerender(<ReviewDocuments {...props} selectedItemId="i2"/>);fireEvent.change(screen.getByRole('textbox',{name:'逐条回复或说明 2'}),{target:{value:'Second unsaved reply'}});ui.rerender(<ReviewDocuments {...props} selectedItemId="i1"/>);expect(screen.getByRole('textbox',{name:'逐条回复或说明 1'})).toHaveProperty('value','First unsaved reply');fireEvent.click(screen.getByRole('button',{name:'保存为新成果版本'}));await waitFor(()=>expect(posts).toHaveLength(1));expect(posts[0]).toMatchObject({items:[{item_id:'i1',text:'First unsaved reply'},{item_id:'i2',text:'Second unsaved reply'}]});ui.rerender(<ReviewDocuments {...props} selectedItemId="missing"/>);expect(await screen.findByRole('alert')).toHaveProperty('textContent','指定成果意见不可用；请核对固定意见编号。');expect(screen.queryByRole('textbox',{name:'逐条回复或说明 1'})).toBeNull();
})
it('selects and reports the first document opinion when the route item is empty',async()=>{
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.endsWith('/documents')?{items:[doc]}:{items:[]})));const selected=vi.fn();render(<ReviewDocuments projectId="p1" revision={revision} projectType="sci" outputLanguage="en" active onOpenTask={vi.fn()} view="response" initialDocument="d1" selectedItemId="" onSelectItem={selected}/>);expect(await screen.findByRole('textbox',{name:'逐条回复或说明 1'})).toHaveProperty('value',row.text);await waitFor(()=>expect(selected).toHaveBeenCalledWith('i1'));
})

it.each(['current','wrong-document','wrong-version','unconfirmed'])('sends a reply to Word only after confirming the selected revision (%s)', async scenario => {
 const posts:{url:string;body:unknown}[]=[]
 let approved=false
 const confirmed={...doc,id:scenario==='wrong-document'?'other':doc.id,version:scenario==='wrong-version'?2:doc.version,confirmed_at:scenario==='unconfirmed'?null:doc.created_at}
 const saved={id:'export1',project_id:'p1',size_bytes:100,created_at:doc.created_at,task:{...taskFixture,id:'task1',task_type:'review_document_export',status:'succeeded',display_status:'succeeded',phase:'export',input_version:{kind:'review_document_export',document_id:'d1',revision_id:'rev1',round_id:'r1',export_id:'export1',document_sha256:'a'.repeat(64),workflow_version:'review_document_export_v1'}},document_id:'d1',status:'succeeded',task_id:'task1',sha256:'b'.repeat(64),filename:'reply.docx',download_url:'/api/v1/projects/p1/reviews/document-exports/export1/download'}
 vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
  if(init?.method==='POST'){
   posts.push({url,body:JSON.parse(String(init.body))})
   if(url.endsWith('/confirm')){approved=scenario==='current';return Response.json(confirmed)}
   return Response.json(saved)
  }
  return Response.json({items:url.endsWith('/documents')?[approved?confirmed:doc]:approved?[saved]:[]})
 }))
 render(<ReviewDocuments projectId="p1" revision={revision} projectType="sci" outputLanguage="en" active onOpenTask={vi.fn()}/>)
 await screen.findByText('Add an experiment.')
 const button=screen.getByRole('button',{name:'确认回复并生成 Word'})
 const field=screen.getByLabelText('逐条回复或说明 1')
 fireEvent.change(field,{target:{value:'uncommitted change'}})
 expect(button).toHaveProperty('disabled',true)
 fireEvent.change(field,{target:{value:row.text}})
 fireEvent.click(button)
 fireEvent.click(button)
 if(scenario==='current'){
  expect(await screen.findByRole('link',{name:'下载此版本 DOCX'})).toBeTruthy()
  expect(posts).toEqual([{url:expect.stringMatching(/documents\/d1\/confirm$/),body:{expected_version:1}},{url:expect.stringMatching(/documents\/d1\/exports$/),body:{}}])
 }else{
  await screen.findByRole('alert')
  expect(posts).toEqual([{url:expect.stringMatching(/documents\/d1\/confirm$/),body:{expected_version:1}}])
 }
})
