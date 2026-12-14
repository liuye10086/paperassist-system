import {cleanup,render,screen,fireEvent,waitFor,within} from '@testing-library/react'
import {afterEach,beforeEach,it,expect,vi} from 'vitest'
import ResearchFigureComposer from './ResearchFigureComposer'
import {Members} from './ResearchShared'
import ResearchWorkspace from './ResearchWorkspace'
import {setApiSession,clearApiSession} from '../../shared/api/client'
beforeEach(()=>{setApiSession('csrf','owner');sessionStorage.clear()});afterEach(()=>{cleanup();vi.unstubAllGlobals();clearApiSession()})
it('gives the composed research figure and its source panels distinct download names', () => {
 const items = [['figure_png', 'figure'], ['original_1', 'original_panel'], ['original_2', 'original_panel']].map(([key,role]) => ({
   id:key, key, role, format:'png', sha256:'a'.repeat(64), size_bytes:123, download_url:'/download/'+key,
 }))
 render(<Members items={items} title="分组均值" />)
 expect(screen.getAllByRole('link').map(link=>[link.textContent,link.getAttribute('href')])).toEqual([
   ['下载 分组均值 - 研究成图.png','/download/figure_png'],
   ['下载 分组均值 - 原始面板 1.png','/download/original_1'],
   ['下载 分组均值 - 原始面板 2.png','/download/original_2'],
 ])
})
it('submits ordered fixed figure panels with real composition settings and no reanalysis',async()=>{
 const requests:{url:string;body:Record<string,unknown>}[]=[],onSelect=vi.fn()
 vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{if(url.includes('/bio-figures/image-'))return Response.json({members:[{id:url,key:'png',role:'figure',format:'png'}]});if(init?.method==='POST'){requests.push({url,body:JSON.parse(String(init.body))});return Response.json({id:'composite'})}if(url.includes('/research-results/sources'))return Response.json({items:[{source_id:'image-a',source_kind:'bio_figure_version',title:'A',sha256:'a'.repeat(64),status:'succeeded'},{source_id:'image-b',source_kind:'bio_figure_version',title:'B',sha256:'b'.repeat(64),status:'succeeded'}],total:2,page:1,page_size:25});return Response.json({items:[],total:0,page:1,page_size:20})}))
 render(<ResearchFigureComposer projectId="p1" active selectedId="" onSelect={onSelect}/>);fireEvent.click(screen.getByRole('button',{name:'新建研究图'}));fireEvent.change(screen.getByLabelText('排版模式'),{target:{value:'composite'}})
 const sourcePanel=screen.getByRole('region',{name:'图像来源'});fireEvent.change(within(sourcePanel).getByLabelText('来源类型'),{target:{value:'bio_figure_version'}})
 await waitFor(()=>expect(within(sourcePanel).getByLabelText('固定来源版本').querySelector('option[value="image-a"]')).not.toBeNull());fireEvent.change(within(sourcePanel).getByLabelText('固定来源版本'),{target:{value:'image-a'}});fireEvent.click(within(sourcePanel).getByRole('button',{name:'加入固定来源'}));fireEvent.change(within(sourcePanel).getByLabelText('固定来源版本'),{target:{value:'image-b'}});fireEvent.click(within(sourcePanel).getByRole('button',{name:'加入固定来源'}));fireEvent.change(screen.getAllByLabelText('面板标记')[0],{target:{value:'B'}});fireEvent.change(screen.getAllByLabelText('面板标记')[1],{target:{value:'A'}});fireEvent.click(screen.getAllByRole('button',{name:'上移'})[1]);await waitFor(()=>expect(screen.getByRole('button',{name:'下一步：图注与排版'})).toHaveProperty('disabled',false));expect(screen.queryByLabelText(/固定图成员 key/)).toBeNull();fireEvent.click(screen.getByRole('button',{name:'下一步：图注与排版'}));fireEvent.click(screen.getByRole('button',{name:'排版参数'}));fireEvent.change(screen.getByLabelText('宽度 mm'),{target:{value:'120'}});fireEvent.change(screen.getByLabelText('DPI'),{target:{value:'600'}});expect(screen.queryByRole('button',{name:/确认生成/})).toBeNull();fireEvent.click(screen.getByRole('button',{name:'生成固定研究图版本'}));await waitFor(()=>expect(onSelect).toHaveBeenCalledWith('composite'))
 expect(requests).toHaveLength(1);expect(requests[0].url).toBe('/api/v1/projects/p1/research-figures');expect(requests[0].body).toMatchObject({mode:'composite',width_mm:120,dpi:600,formats:['png','tiff'],panels:[{label:'A',source:{source_kind:'bio_figure_version',source_id:'image-b'}},{label:'B',source:{source_kind:'bio_figure_version',source_id:'image-a'}}]})
})
it('opens school configuration only after explicit selection of an active thesis delivery',async()=>{
 const fetch=vi.fn(async(url:string)=>Response.json(url.endsWith('/research-intake')?{deliveries:[{id:'sci',kind:'sci_draft',name:'SCI delivery',active:true},{id:'thesis',kind:'thesis_draft',name:'Thesis delivery',active:true}]}:url.endsWith('/thesis-profile')?{revision:0,school:'',department:'',major:'',degree_type:'',education_level:'',applicable_version:'',bound_confirmation_id:null}:{items:[],total:0,page:1,page_size:25}));vi.stubGlobal('fetch',fetch)
 render(<ResearchWorkspace projectId="p1" projectType="research" active section="school-templates" analysis={{view:'overview',fileId:''}} artifact={{view:'list',artifactId:'',kind:'',page:1}} manuscriptView="list" manuscriptId="" revision={0} onAnalysis={vi.fn()} onArtifact={vi.fn()} onManuscriptView={vi.fn()} onCandidate={vi.fn()} onPublished={vi.fn()} schoolNavigation={{view:'list',templateId:''}} onSchoolNavigate={vi.fn()}/>);await screen.findByRole('option',{name:'毕业论文稿件'});expect(fetch.mock.calls.some(([url])=>url.endsWith('/thesis-profile'))).toBe(false);fireEvent.change(screen.getByLabelText('已启用的稿件交付'),{target:{value:'sci'}});expect(fetch.mock.calls.some(([url])=>url.endsWith('/thesis-profile'))).toBe(false);fireEvent.change(screen.getByLabelText('已启用的稿件交付'),{target:{value:'thesis'}});await waitFor(()=>expect(fetch.mock.calls.some(([url])=>url.endsWith('/thesis-profile'))).toBe(true))
})

it('uses only the selected successful fixed figure for writing',async()=>{
 const figure={id:'fig-old',root_id:'fig',revision:2,config:{title:'Fixed figure',caption:'',language:'zh-CN',figure_language:'zh-CN',panels:[],caption_sources:[]},task:{id:'task',status:'succeeded'},members:[],manifest:null}
 const fetch=vi.fn(async(url:string,_init?:RequestInit)=>Response.json(url.endsWith('/research-figures/fig-old')?figure:{items:[],total:0,page:1,page_size:20}));vi.stubGlobal('fetch',fetch)
 const onWriting=vi.fn();render(<ResearchFigureComposer projectId="p1" active selectedId="fig-old" onSelect={vi.fn()} onWriting={onWriting}/>);await screen.findByRole('heading',{name:'Fixed figure · v2'});fireEvent.click(screen.getByRole('button',{name:'用于写作'}));expect(onWriting).toHaveBeenCalledWith({kind:'research_figure_version',id:'fig-old'});expect(fetch.mock.calls.every(([,init])=>!init?.method||init.method==='GET')).toBe(true)
})

it('guides the analyst to create a new figure when the saved renderer is retired', async () => {
  const figure = {id:'retired', root_id:'retired', revision:1,
    config:{title:'Old figure', caption:'', language:'zh-CN', figure_language:'original', panels:[], caption_sources:[]},
    task:{id:'task', status:'failed', error_code:'research_figure_renderer_retired'}, members:[], manifest:null}
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(url.endsWith('/research-figures/retired')
    ? figure : {items:[], total:0, page:1, page_size:20})))
  render(<ResearchFigureComposer projectId="p1" active selectedId="retired" onSelect={vi.fn()} />)
  expect(await screen.findByText('此图件任务使用的旧版绘图流程已停用。请使用当前流程新建图件。')).toBeTruthy()
})
