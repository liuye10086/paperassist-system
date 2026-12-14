import {afterEach,expect,it,vi} from 'vitest'
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {apiFetch} from '../../shared/api/client'
import useProjectSelection from '../projects/useProjectSelection'
import BioAnalysisSetup from './BioAnalysisSetup'
import BioNewAnalysis from './BioNewAnalysis'
import {rawFixture} from './spatialFixtures'
const params={normalization:'already_normalized',transform:'none',scaling:'none',exclude_samples:[],exclude_features:[],pca_components:3,seed:0,output_language:'en'}
const raw={...rawFixture,parser_version:'tabular_assay_import_v1'}
const recipe={id:'recipe1',setup_id:'setup1',version:1,revision:1,raw_source:raw,observation_map_version_id:null,design_version_id:null,recipe_code:'tabular_quantitative_v1',params}
const setup={id:'setup1',name:'Measured',revision:1,raw_source:raw,current_recipe_version_id:'recipe1',current_recipe:recipe}
const capability={raw_source:raw,available:true,blockers:[],limits:{},recipes:['tabular_quantitative_v1'],design_gaps:[],assay:'metabolomics',scale:{kind:'log10',unit:'intensity'},default_params:params}
vi.mock('../../shared/api/client',()=>({apiFetch:vi.fn(),getApiUserId:()=> 'owner1',onApiSessionChanged:()=>()=>{}}))
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.clearAllMocks();sessionStorage.clear();window.history.replaceState(null,'','/')})

function GuardedEntry(){
 const selection=useProjectSelection(()=>{},()=>{})
 return <>
  <button onClick={()=>selection.selectAnalysis({view:'bio-datasets',fileId:''})}>退出配置</button>
  <BioNewAnalysis projectId="p1" source={raw} onNavigate={selection.selectAnalysis} registerLeaveGuard={selection.registerLeaveGuard}/>
 </>
}

async function startFirstRun(failure?:'save'|'run',readDelay?:Promise<void>){
 window.history.replaceState(null,'','/#project=p1&section=analysis&view=bio-dataset&dataset=d1&version=v1')
 vi.spyOn(window,'confirm').mockReturnValue(false)
 vi.spyOn(window,'alert').mockImplementation(()=>{})
 const counts={...capability,assay:'bulk_rna_counts',scale:{kind:'raw_counts'},default_params:{...params,normalization:'display_library_size',log1p_offset:1}}
 // The API does not promise that JSON objects preserve the form's field order.
 const submitted={...counts.default_params,transform:'log1p',pca_components:5}
 const saved={...recipe,params:Object.fromEntries(Object.entries(submitted).reverse())}
 const posts:string[]=[]
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{
  if(init?.method==='POST'){
   const save=String(url).endsWith('/bio-analysis-setups')
   posts.push(save?'save':'run')
   if(failure===posts.at(-1)){failure=undefined;return Response.json({detail:{code:'invalid_request'}},{status:422})}
   return Response.json(save?saved:{id:'run1',status:'waiting_confirmation'})
  }
  if(String(url).endsWith('/p1'))return Response.json({id:'p1',name:'Research',research_topic:'T',project_type:'research',file_count:0,created_at:'x',updated_at:'x'})
  if(String(url).endsWith('/bio-analysis-setups/setup1')){
   await readDelay
   return Response.json({...setup,current_recipe:saved})
  }
  return Response.json(counts)
 })
 render(<GuardedEntry/>)
 fireEvent.change(await screen.findByLabelText('数值变换'),{target:{value:'log1p'}})
 fireEvent.change(screen.getByLabelText('PCA 成分数'),{target:{value:'5'}})
 fireEvent.click(screen.getByRole('button',{name:'开始分析'}))
 await waitFor(()=>expect(posts.length).toBeGreaterThan(0))
 return posts
}

it.each([false,true])('opens the first saved run through the real project guard (delayed read: %s)',async delayed=>{
 let release!:()=>void
 const delay=new Promise<void>(resolve=>{release=resolve})
 const posts=await startFirstRun(undefined,delayed?delay:undefined)
 await waitFor(()=>expect(posts).toEqual(['save','run']))
 await waitFor(()=>expect(window.location.hash).toContain('view=bio-analysis&run=run1'))
 await act(async()=>release())
 expect(window.confirm).not.toHaveBeenCalled()
 expect(window.alert).not.toHaveBeenCalled()
 expect(posts).toEqual(['save','run'])
})

it('keeps edits protected after save rejection until a retry succeeds',async()=>{
 const posts=await startFirstRun('save')
 await waitFor(()=>expect(screen.getByRole('button',{name:'开始分析'})).toHaveProperty('disabled',false))
 expect(screen.getByLabelText('PCA 成分数')).toHaveProperty('value','5')
 expect(screen.getByLabelText('数值变换')).toHaveProperty('value','log1p')
 fireEvent.click(screen.getByText('退出配置'))
 expect(window.confirm).toHaveBeenCalledTimes(1)
 expect(window.location.hash).toContain('view=bio-dataset&')
 fireEvent.click(screen.getByRole('button',{name:'开始分析'}))
 await waitFor(()=>expect(posts).toEqual(['save','save','run']))
 await waitFor(()=>expect(window.location.hash).toContain('view=bio-analysis&run=run1'))
 expect(window.confirm).toHaveBeenCalledTimes(1)
})

it('retries only the run after the first recipe has been accepted',async()=>{
 const posts=await startFirstRun('run')
 const save=await screen.findByRole('button',{name:'保存新配方版本'})
 await waitFor(()=>expect(screen.getByRole('button',{name:'开始分析'})).toHaveProperty('disabled',false))
 expect(save).toHaveProperty('disabled',true)
 expect(screen.getByLabelText('PCA 成分数')).toHaveProperty('value','5')
 fireEvent.click(screen.getByRole('button',{name:'开始分析'}))
 await waitFor(()=>expect(window.location.hash).toContain('view=bio-analysis&run=run1'))
 expect(posts).toEqual(['save','run','run'])
 expect(window.confirm).not.toHaveBeenCalled()
})

it('does not mark the same parameters as changed on reload when only JSON field order differs',async()=>{
 let reloaded=false
 const current={...params,exclude_samples:['a','b']}
 vi.mocked(apiFetch).mockImplementation(async url=>{
  if(String(url).includes('capabilities'))return Response.json(capability)
  const values=reloaded?Object.fromEntries(Object.entries(current).reverse()):current
  return Response.json({...setup,name:reloaded?'Reloaded':'Initial',current_recipe:{...recipe,params:values}})
 })
 render(<BioAnalysisSetup projectId="p1" setupId="setup1" onNavigate={()=>{}}/>)
 const field=await screen.findByLabelText('PCA 成分数')
 fireEvent.change(field,{target:{value:'5'}})
 fireEvent.change(field,{target:{value:'3'}})
 reloaded=true
 fireEvent.click(screen.getByText('重新读取最新版本（保留草稿）'))
 await screen.findByText('Reloaded')
 const save=screen.getByRole('button',{name:'保存新配方版本'})
 expect(save).toHaveProperty('disabled',true)
 fireEvent.change(screen.getByLabelText('排除样本 ID（每行一个）'),{target:{value:'a\nc'}})
 expect(save).toHaveProperty('disabled',false)
})
it('saves a dirty tabular recipe and reconciles its exact identity before the one final run',async()=>{
 let head=setup,finish!:(response:Response)=>void
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{
  if(init?.method==='POST'){
   if(String(url).endsWith('/recipes'))return new Promise<Response>(resolve=>{finish=resolve})
   return Response.json({id:'run2'})
  }
  return Response.json(String(url).includes('capabilities')?capability:head)
 })
 render(<BioAnalysisSetup projectId="p1" setupId="setup1" onNavigate={()=>{}}/>);fireEvent.change(await screen.findByLabelText('PCA 成分数'),{target:{value:'5'}})
 const start=screen.getByRole('button',{name:'开始分析'});await waitFor(()=>expect((start as HTMLButtonElement).disabled).toBe(false));fireEvent.click(start);fireEvent.click(start);await waitFor(()=>expect(finish).toBeTypeOf('function'))
 expect(vi.mocked(apiFetch).mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1)
 const updated={...recipe,id:'recipe2',version:2,revision:2,params:{...params,pca_components:5}};head={...setup,revision:2,current_recipe_version_id:'recipe2',current_recipe:updated}
 await act(async()=>finish(Response.json(updated)));await waitFor(()=>expect(vi.mocked(apiFetch).mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(2))
 // Initial read and one shared post-save read, both the UI and run must use that same head.
 expect(vi.mocked(apiFetch).mock.calls.filter(([url])=>String(url).endsWith('/bio-analysis-setups/setup1'))).toHaveLength(2)
 expect((screen.getByLabelText('PCA 成分数') as HTMLInputElement).value).toBe('5')
 const run=vi.mocked(apiFetch).mock.calls.find(([url,init])=>init?.method==='POST'&&String(url).endsWith('/bio-analysis-runs'))!
 expect(JSON.parse(String(run[1]?.body))).toMatchObject({recipe_version_id:'recipe2',expected_setup_revision:2})
})
it('does not automatically run when the head advanced past the recipe just saved',async()=>{
 let saved=false
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{
  if(init?.method==='POST'){saved=true;return Response.json({...recipe,id:'recipe2',version:2,revision:2})}
  return Response.json(String(url).includes('capabilities')?capability:saved?{...setup,revision:3,current_recipe_version_id:'recipe3',current_recipe:{...recipe,id:'recipe3',revision:3}}:setup)
 })
 render(<BioAnalysisSetup projectId="p1" setupId="setup1" onNavigate={()=>{}}/>);fireEvent.change(await screen.findByLabelText('PCA 成分数'),{target:{value:'5'}});await waitFor(()=>expect((screen.getByRole('button',{name:'开始分析'}) as HTMLButtonElement).disabled).toBe(false));fireEvent.click(screen.getByRole('button',{name:'开始分析'}));await screen.findByText('核对并采用当前配方版本')
 expect(vi.mocked(apiFetch).mock.calls.filter(([url,init])=>init?.method==='POST'&&String(url).endsWith('/bio-analysis-runs'))).toHaveLength(0)
})

it('does not send a run POST when unmounted while reconciling the saved tabular recipe',async()=>{
 let saved=false;const finishes:((response:Response)=>void)[]=[],updated={...recipe,id:'recipe2',version:2,revision:2}
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{
  if(init?.method==='POST'){saved=true;return Response.json(updated)}
  if(saved&&String(url).endsWith('/bio-analysis-setups/setup1'))return new Promise<Response>(resolve=>{finishes.push(resolve)})
  return Response.json(String(url).includes('capabilities')?capability:setup)
 })
 const view=render(<BioAnalysisSetup projectId="p1" setupId="setup1" onNavigate={()=>{}}/>);fireEvent.change(await screen.findByLabelText('PCA 成分数'),{target:{value:'5'}});await waitFor(()=>expect((screen.getByRole('button',{name:'开始分析'}) as HTMLButtonElement).disabled).toBe(false));fireEvent.click(screen.getByRole('button',{name:'开始分析'}));await waitFor(()=>expect(finishes.length).toBeGreaterThan(0));view.unmount()
 await act(async()=>{for(const finish of finishes)finish(Response.json({...setup,revision:2,current_recipe_version_id:'recipe2',current_recipe:updated}))})
 expect(vi.mocked(apiFetch).mock.calls.filter(([url,init])=>init?.method==='POST'&&String(url).endsWith('/bio-analysis-runs'))).toHaveLength(0)
})
