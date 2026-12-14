import {afterEach,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {apiFetch} from '../../shared/api/client'
import BioNewAnalysis from './BioNewAnalysis'
import {capabilitiesFixture,rawFixture,recipeFixture,setupFixture} from './spatialFixtures'
import useProjectSelection from '../projects/useProjectSelection'
vi.mock('../../shared/api/client',()=>({apiFetch:vi.fn(),getApiUserId:()=> 'owner1',onApiSessionChanged:()=>()=>{}}))
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.clearAllMocks();sessionStorage.clear();window.history.replaceState(null,'','/')})
const singleCellSource={...rawFixture,parser_version:'single_cell_import_v1'}
const singleCellCapabilities={...capabilitiesFixture,raw_source:singleCellSource,recipes:['single_cell_explore_v1']}
it('rejects a setup response bound to another dataset before remembering or opening it',async()=>{
 const navigate=vi.fn()
 vi.mocked(apiFetch).mockImplementation(async(_url,init)=>Response.json(init?.method==='POST'?
  {...recipeFixture,raw_source:{...rawFixture,dataset_version_id:'older'}}:capabilitiesFixture))
 render(<BioNewAnalysis projectId="p1" source={rawFixture} onNavigate={navigate}/>)
 fireEvent.click(await screen.findByRole('button',{name:'新建空间分析配置'}))
 expect(await screen.findByRole('alert')).toBeTruthy()
 expect(navigate).not.toHaveBeenCalled()
 expect(sessionStorage.length).toBe(0)
})
it('offers the saved configuration again for the same input and never submits a duplicate',async()=>{
 const navigate=vi.fn()
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>Response.json(init?.method==='POST'?recipeFixture:String(url).endsWith('/setup1')?setupFixture:capabilitiesFixture))
 const start=()=>render(<BioNewAnalysis projectId="p1" source={rawFixture} onNavigate={navigate}/>)
 const view=start()
 fireEvent.click(await screen.findByRole('button',{name:'新建空间分析配置'}))
 await waitFor(()=>expect(navigate).toHaveBeenCalledTimes(1))
 view.unmount();start()
 fireEvent.click(await screen.findByRole('button',{name:'继续上次配置'}))
 expect(navigate).toHaveBeenLastCalledWith({view:'bio-analysis-setup',fileId:'',setupId:'setup1'})
 expect(vi.mocked(apiFetch).mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1)
})
it('does not create a draft or run when the policy no longer allows new work',async()=>{
 vi.mocked(apiFetch).mockImplementation(async()=>Response.json(capabilitiesFixture))
 render(<BioNewAnalysis projectId="p1" source={rawFixture} onNavigate={vi.fn()} allowNewAnalysis={false}/>)
 const button=await screen.findByRole('button',{name:'新建空间分析配置'})
 expect((button as HTMLButtonElement).disabled).toBe(true)
 fireEvent.click(button)
 expect(vi.mocked(apiFetch).mock.calls.every(([,init])=>!init?.method)).toBe(true)
})
it('creates a frozen setup separately from starting any scientific task',async()=>{vi.mocked(apiFetch).mockImplementation(async(_url,init)=>Response.json(init?.method==='POST'?recipeFixture:capabilitiesFixture));const navigate=vi.fn();render(<BioNewAnalysis projectId="p1" source={rawFixture} onNavigate={navigate}/>);fireEvent.click(await screen.findByText('新建空间分析配置'));await waitFor(()=>expect(navigate).toHaveBeenCalledWith({view:'bio-analysis-setup',fileId:'',setupId:'setup1'}));expect(vi.mocked(apiFetch).mock.calls.filter(c=>c[1]?.method==='POST')).toHaveLength(1);expect(vi.mocked(apiFetch).mock.calls.some(c=>String(c[0]).includes('/bio-analysis-runs'))).toBe(false)})
it('starts single-cell analysis once with edited parameters and opens the existing run',async()=>{
 const navigate=vi.fn()
 vi.mocked(apiFetch).mockImplementation(async(_url,init)=>Response.json(init?.method==='POST'?{id:'direct1',task:{id:'task1'}}:singleCellCapabilities))
 render(<BioNewAnalysis projectId="p1" source={singleCellSource} onNavigate={navigate}/>)
 fireEvent.change(await screen.findByLabelText('最低检测基因数'),{target:{value:'7'}})
 fireEvent.click(screen.getByRole('button',{name:'下一步：检查并运行'}))
 expect(vi.mocked(apiFetch).mock.calls.some(([,init])=>init?.method==='POST')).toBe(false)
 fireEvent.click(screen.getByRole('button',{name:'开始单细胞分析'}))
 await waitFor(()=>expect(navigate).toHaveBeenCalledWith({view:'bio-analysis',fileId:'',runId:'direct1'}))
 const posts=vi.mocked(apiFetch).mock.calls.filter(c=>c[1]?.method==='POST')
 expect(posts).toHaveLength(1);expect(String(posts[0][0])).toContain('/single-cell-analysis-runs')
 expect(JSON.parse(posts[0][1]!.body as string)).toMatchObject({raw_source:singleCellSource,params:{min_genes:7,in_tissue_only:false}})
 expect(screen.queryByText('新建单细胞分析配置')).toBeNull()
})
it('recovers an uncertain single-cell start with the original run identity without another POST',async()=>{
 const navigate=vi.fn()
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{
  if(init?.method==='POST')throw new TypeError('connection interrupted')
  return Response.json(url.includes('/bio-requests/')?{kind:'run',id:'recovered1',root_id:null,task_id:'task1',request_digest:'a'.repeat(64)}:singleCellCapabilities)
 })
 render(<BioNewAnalysis projectId="p1" source={singleCellSource} onNavigate={navigate}/>)
 fireEvent.click(await screen.findByRole('button',{name:'下一步：检查并运行'}))
 fireEvent.click(screen.getByRole('button',{name:'开始单细胞分析'}))
 fireEvent.click(await screen.findByRole('button',{name:'按原请求身份核对'}))
 await waitFor(()=>expect(navigate).toHaveBeenCalledWith({view:'bio-analysis',fileId:'',runId:'recovered1'}))
 expect(vi.mocked(apiFetch).mock.calls.filter(c=>c[1]?.method==='POST')).toHaveLength(1)
 const post=vi.mocked(apiFetch).mock.calls.find(c=>c[1]?.method==='POST')!
 const key=new Headers(post[1]?.headers).get('Idempotency-Key')
 expect(vi.mocked(apiFetch).mock.calls.some(c=>String(c[0]).includes(`/bio-requests/${key}?kind=run`))).toBe(true)
})
it('disables single-cell start while the runtime is unavailable',async()=>{
 vi.mocked(apiFetch).mockResolvedValue(Response.json({...singleCellCapabilities,available:false,blockers:['bio_environment_unavailable']}))
 render(<BioNewAnalysis projectId="p1" source={singleCellSource} onNavigate={vi.fn()}/>)
 const button=await screen.findByRole('button',{name:'下一步：检查并运行'})
 expect(button).toHaveProperty('disabled',true)
 fireEvent.submit(button.closest('form')!)
 expect(screen.queryByRole('button',{name:'开始单细胞分析'})).toBeNull()
 expect(screen.getByText('生信计算环境尚未就绪；任务不能开始正式计算。')).toBeTruthy()
 expect(screen.queryByText('bio_environment_unavailable')).toBeNull()
 expect(vi.mocked(apiFetch).mock.calls.some(c=>c[1]?.method==='POST')).toBe(false)
})
function Harness({source=rawFixture}:{source?:typeof rawFixture}){const s=useProjectSelection(()=>{},()=>{});return <><output>{s.analysisNavigation.view}</output><BioNewAnalysis projectId="p1" source={source} onNavigate={s.selectAnalysis} registerLeaveGuard={s.registerLeaveGuard}/></>}

it('opens a single-cell run with edited settings through the real leave guard',async()=>{
 window.history.replaceState(null,'','/#project=p1&section=analysis&view=bio-dataset&dataset=d1&version=v1')
 vi.spyOn(window,'confirm').mockReturnValue(false)
 vi.spyOn(window,'alert').mockImplementation(()=>{})
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{
  if(init?.method==='POST')return Response.json({id:'single1',task:{id:'task1'}})
  if(String(url).endsWith('/p1'))return Response.json({id:'p1',name:'Research',research_topic:'T',project_type:'research',file_count:0,created_at:'x',updated_at:'x'})
  return Response.json(singleCellCapabilities)
 })
 render(<Harness source={singleCellSource}/>)
 fireEvent.change(await screen.findByLabelText('最低检测基因数'),{target:{value:'7'}})
 fireEvent.click(screen.getByRole('button',{name:'下一步：检查并运行'}))
 fireEvent.click(screen.getByRole('button',{name:'开始单细胞分析'}))
 await waitFor(()=>expect(window.location.hash).toContain('view=bio-analysis&run=single1'))
 expect(window.confirm).not.toHaveBeenCalled()
 expect(window.alert).not.toHaveBeenCalled()
 expect(vi.mocked(apiFetch).mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1)
})
it('can navigate to a successfully saved setup through the real pending leave guard',async()=>{window.history.replaceState(null,'','/#project=p1&section=analysis&view=bio-dataset&dataset=d1&version=v1');vi.spyOn(window,'alert').mockImplementation(()=>{});vi.mocked(apiFetch).mockImplementation(async(url,init)=>Response.json(init?.method==='POST'?recipeFixture:String(url).endsWith('/p1')?{id:'p1',name:'Research',research_topic:'T',project_type:'research',file_count:0,created_at:'x',updated_at:'x'}:capabilitiesFixture));render(<Harness/>);fireEvent.click(await screen.findByText('新建空间分析配置'));await waitFor(()=>expect(window.location.hash).toContain('view=bio-analysis-setup&setup=setup1'));expect(window.alert).not.toHaveBeenCalled()})
