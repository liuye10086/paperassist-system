import {expectCopiedRecord} from './writingRecordTestSupport'
import {webcrypto} from 'node:crypto'
import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import WritingClaimReview from './WritingClaimReview'
import FigureLanguagePanel from './FigureLanguagePanel'
import {ManuscriptDraftProvider} from './ManuscriptDraftProvider'
import ManuscriptPreview from './ManuscriptPreview'
import type {LocalManifest} from './writingLiveTypes'
import type {Snapshot} from './manuscriptTypes'
import {rawSnapshot} from './writingLiveFixtures'
beforeEach(()=>vi.stubGlobal('crypto',webcrypto))
afterEach(()=>{cleanup();vi.unstubAllGlobals()})
const stamp='2026-10-21T00:00:00Z',claim={id:'newclaim',project_id:'p1',revision:1,content:'Exact new claim.',context:'writing-v2:precise-context',output_language:'en',created_at:stamp,updated_at:stamp}
const evidence={id:'new-evidence',claim_id:'newclaim',claim_revision:1,project_reference_id:'ref1',quote:'Actual public evidence',reading_scope:'abstract',source:{kind:'abstract',search_id:'search1',receipt_id:'receipt1',sha256:'a'.repeat(64)},location:{abstract_index:0,start:0,end:22},created_at:stamp}
const manifest={sources:{},evidence:{e1:{evidence_id:'old-evidence',binding:{project_reference_id:'ref1',metadata_version_id:'metadata1',metadata:{title:'Actual reference'},evidence:[{...evidence,id:'old-evidence',claim_id:'oldclaim'}]}}}} as unknown as LocalManifest
it('creates exact new claim, explicit evidence and a new human decision, never copies an old support review',async()=>{
 const onBinding=vi.fn(),fetcher=vi.fn(async(url:string,init?:RequestInit)=>Response.json(url.endsWith('/claims')?claim:url.endsWith('/evidence')?evidence:{id:'new-review',claim_id:'newclaim',decided_by:'user',created_at:stamp,...JSON.parse(String(init?.body))}));vi.stubGlobal('fetch',fetcher)
 render(<WritingClaimReview projectId="p1" text={claim.content} context={claim.context} language="en" manifest={manifest} onBinding={onBinding}/>);fireEvent.click(screen.getByRole('button',{name:'为此精确文本创建新主张'}));await screen.findByText('已为这段文字建立核对记录（第 1 版）')
 expect(screen.queryByText('newclaim')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'核对主张与证据标识'}))
 expect(screen.queryByText('newclaim')).toBeNull()
 await expectCopiedRecord('newclaim',1)
 fireEvent.click(screen.getByRole('button',{name:'关闭详情'}));expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({content:claim.content,context:claim.context,output_language:'en'})
 fireEvent.change(screen.getByLabelText('选择实际公开证据与书目'),{target:{value:'e1'}});expect((screen.getByLabelText('本次支持决定') as HTMLSelectElement).value).toBe('needs_review');fireEvent.change(screen.getByLabelText('新主张精确摘录'),{target:{value:evidence.quote}});fireEvent.click(screen.getByRole('button',{name:'保存新主张证据'}));await screen.findByRole('checkbox',{name:evidence.quote});fireEvent.click(screen.getByRole('checkbox',{name:evidence.quote}));fireEvent.change(screen.getByLabelText('本次支持决定'),{target:{value:'supported'}});fireEvent.change(screen.getByLabelText('本次文献相关性'),{target:{value:'related'}});fireEvent.change(screen.getByLabelText('新主张人工理由'),{target:{value:'Read the actual evidence and checked exact scope.'}});fireEvent.click(screen.getByRole('button',{name:'保存此主张的人工决定'}));await screen.findByRole('checkbox',{name:/明确绑定该新决定及书目/});expect(onBinding).toHaveBeenLastCalledWith(null,[]);fireEvent.click(screen.getByRole('checkbox',{name:/明确绑定该新决定及书目/}));expect(onBinding).toHaveBeenLastCalledWith({kind:'claim',claim_id:'newclaim',claim_revision:1,bindings:[{review_id:'new-review',metadata_version_id:'metadata1'}]},[evidence]);const submitted=JSON.parse(String(fetcher.mock.calls.find(([url])=>url.endsWith('/reviews'))![1]?.body));expect(submitted.evidence_ids).toEqual(['new-evidence']);expect(submitted).not.toHaveProperty('review_id')
 fireEvent.change(screen.getByLabelText('新主张人工理由'),{target:{value:'Different manual basis'}});expect(onBinding).toHaveBeenLastCalledWith(null,[])
})
const figureSource={kind:'figure',id:'fig1',file_id:'file1',role:'image_observation',label:'Source figure',sha256:'a'.repeat(64),download_url:null,content:{title:'图 1. 实验',x_label:'Value (mg/L)',y_label:'Group',caption:'图 1. 8 observations; Q1−1.5×IQR to Q3+1.5×IQR',series:[{label:'组 A'},{label:'组 B'}]}}
const figureSnapshot={...rawSnapshot,sources:[figureSource],results_groups:[{id:'g1',title:'Result',paragraphs:[],tables:[],figures:[{id:'fig1',number:1,title:'图 1. 实验',caption:figureSource.content.caption,sha256:'a'.repeat(64),source_ids:['fig1']}]}]} as Snapshot
it('retains figure language draft and exact original URL/body/key after a storage failure and collapse',async()=>{const fetcher=vi.fn(async(_url:string,init?:RequestInit)=>init?.method==='POST'?Response.json({detail:{code:'storage_quota_exceeded'}},{status:409}):Response.json({items:[]}));vi.stubGlobal('fetch',fetcher);render(<FigureLanguagePanel projectId="p1" snapshot={figureSnapshot}/>);fireEvent.click(screen.getByRole('button',{name:'独立图语言版本'}));await screen.findByRole('button',{name:'核对原图版本'})
 expect(screen.queryByText(figureSource.sha256)).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'核对原图版本'}))
 expect(screen.queryByText(figureSource.sha256)).toBeNull()
 await expectCopiedRecord(figureSource.sha256)
 fireEvent.click(screen.getByRole('button',{name:'关闭详情'}));fireEvent.change(screen.getByLabelText('图版本修改或无字检查理由'),{target:{value:'Retained storage recovery draft'}});fireEvent.click(screen.getByRole('button',{name:'创建独立图语言版本'}));await screen.findByRole('alert');fireEvent.click(screen.getByRole('button',{name:'独立图语言版本'}));fireEvent.click(screen.getByRole('button',{name:'独立图语言版本'}));expect(screen.getByLabelText('图版本修改或无字检查理由')).toHaveProperty('value','Retained storage recovery draft');fireEvent.click(screen.getByRole('button',{name:'创建独立图语言版本'}));await screen.findByRole('alert');const posts=fetcher.mock.calls.filter(([,init])=>init?.method==='POST');expect(posts).toHaveLength(2);expect(posts[1][0]).toBe(posts[0][0]);expect(posts[1][1]?.body).toBe(posts[0][1]?.body);expect(posts[1][1]?.headers).toEqual(posts[0][1]?.headers)})
it('keeps figure language drafts and leave protection while the figure task is collapsed',async()=>{
 const guards=new Map<()=>boolean,()=>boolean>();const register=(guard:()=>boolean,dirty?:()=>boolean)=>{guards.set(guard,dirty??(()=>false));return ()=>{guards.delete(guard)}}
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json({items:[]})))
 render(<ManuscriptDraftProvider register={register}><FigureLanguagePanel projectId="p1" snapshot={figureSnapshot}/></ManuscriptDraftProvider>)
 fireEvent.click(screen.getByRole('button',{name:'独立图语言版本'}));await screen.findByRole('button',{name:'核对原图版本'})
 expect(screen.queryByText(figureSource.sha256)).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'核对原图版本'}))
 expect(screen.queryByText(figureSource.sha256)).toBeNull()
 await expectCopiedRecord(figureSource.sha256)
 fireEvent.click(screen.getByRole('button',{name:'关闭详情'}))
 fireEvent.change(screen.getByLabelText('图版本修改或无字检查理由'),{target:{value:'Unsaved figure review'}})
 fireEvent.click(screen.getByRole('button',{name:'独立图语言版本'}))
 expect([...guards.values()].some(dirty=>dirty())).toBe(true)
 fireEvent.click(screen.getByRole('button',{name:'独立图语言版本'}))
 expect(screen.getByLabelText('图版本修改或无字检查理由')).toHaveProperty('value','Unsaved figure review')
})
it('initializes every local redraw field from exact original labels including numbers and signs, keeping original SHA',async()=>{
 const fetcher=vi.fn(async(_url:string,init?:RequestInit)=>init?.method==='POST'?Response.json({error:{code:'figure_language_unsupported'}},{status:422}):Response.json({items:[]}));vi.stubGlobal('fetch',fetcher);render(<FigureLanguagePanel projectId="p1" snapshot={figureSnapshot}/>);fireEvent.click(screen.getByRole('button',{name:'独立图语言版本'}));await screen.findByRole('button',{name:'核对原图版本'})
 expect(screen.queryByText(figureSource.sha256)).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'核对原图版本'}))
 expect(screen.queryByText(figureSource.sha256)).toBeNull()
 await expectCopiedRecord(figureSource.sha256)
 fireEvent.click(screen.getByRole('button',{name:'关闭详情'}));const values=screen.getAllByRole('textbox').map(e=>(e as HTMLInputElement).value);expect(values).toEqual(expect.arrayContaining([figureSource.content.title,figureSource.content.x_label,figureSource.content.y_label,figureSource.content.caption,'组 A','组 B']));fireEvent.change(screen.getByLabelText('图版本修改或无字检查理由'),{target:{value:'Check exact label translation'}});fireEvent.click(screen.getByRole('button',{name:'创建独立图语言版本'}));await screen.findByRole('alert');const body=JSON.parse(String(fetcher.mock.calls.find(([,init])=>init?.method==='POST')![1]?.body));expect(body.texts.caption).toBe(figureSource.content.caption);expect(body.texts.series).toEqual(['组 A','组 B']);expect(body.original_sha256).toBe(figureSource.sha256)
})
it('provides a saved-file selection for external image replacement instead of requiring users to edit JSON or guess IDs',async()=>{
 const source={...figureSource,kind:'original',id:'image1',file_id:'image1',content:{}},snapshot={...figureSnapshot,sources:[source],results_groups:[{...figureSnapshot.results_groups[0],figures:[{...figureSnapshot.results_groups[0].figures[0],id:'image1',source_ids:['image1']}]}]} as Snapshot
 const fetcher=vi.fn(async(url:string)=>Response.json(url.endsWith('/candidates')?{items:[{kind:'original',id:'replacement',file_id:'replacement',label:'Translated figure.png',version:null,allowed_roles:['image_observation'],download_url:null}],citation_drafts:[],methods_fields:[]}:{items:[]}));vi.stubGlobal('fetch',fetcher);render(<FigureLanguagePanel projectId="p1" snapshot={snapshot}/>);fireEvent.click(screen.getByRole('button',{name:'独立图语言版本'}));fireEvent.click(screen.getByRole('button',{name:'读取可用替代图'}));await screen.findByRole('option',{name:'Translated figure.png'});fireEvent.change(screen.getByLabelText('选择已上传替代图'),{target:{value:'replacement'}});expect((screen.getByLabelText('选择已上传替代图') as HTMLSelectElement).value).toBe('replacement')
})
it('displays recorded human review separately from model and research provenance in the final snapshot',()=>{
 const snapshot={...rawSnapshot,writing_provenance:{...rawSnapshot.writing_provenance!,provider_provenance:'openai_live',verification_status:'scientific_and_language_reviewed'},sections:rawSnapshot.sections!.map(s=>({...s,paragraphs:s.paragraphs.map(p=>({...p,verification_status:'scientific_reviewed' as const}))}))};render(<ManuscriptPreview snapshot={snapshot}/>);expect(screen.getByText('真实 provider 回执')).toBeTruthy();expect(screen.getByText('已记录人工科学与语言审核；不等同科学有效性证明。')).toBeTruthy();expect(screen.getByText('研究数据属性须按冻结来源独立核对。')).toBeTruthy();expect(screen.queryByText('Writing candidate, not yet verified by researchers')).toBeNull()
})
