import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {apiFetch} from '../../shared/api/client'
import BioImports from './BioImports'
import {canLeaveDrafts,type LeaveGuard,type RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
vi.mock('../../shared/api/client',()=>({apiFetch:vi.fn(),getApiUserId:()=> 'owner',onApiSessionChanged:()=>()=>{}}))
afterEach(()=>{cleanup();sessionStorage.clear();vi.restoreAllMocks();vi.clearAllMocks()})

it('keeps the dataset list visible while the next page is pending',async()=>{
 let resolve!:(response:Response)=>void
 vi.mocked(apiFetch).mockImplementation(async url=>url.endsWith('/files')?Response.json([]):new Promise<Response>(done=>{resolve=done}))
 render(<BioImports projectId="p1" active analysisOnly sectioned navigation={{view:'bio-datasets',fileId:''}} onNavigate={vi.fn()}/>)
 const data=(name:string)=>Response.json({items:[{id:name,name,current_version_id:'v1'}],total:6})
 await act(async()=>resolve(data('example A')))
 fireEvent.click(screen.getByRole('button',{name:'下一页'}))
 expect(screen.getByRole('listitem').textContent).toContain('example A')
 expect(screen.getByRole('listitem').closest('ul')?.hasAttribute('inert')).toBe(true)
 expect(screen.queryByText('正在读取导入材料……')).toBeNull()
 await act(async()=>resolve(data('example B')))
 expect(screen.getByRole('listitem').textContent).toContain('example B')
 expect(screen.getByRole('listitem').closest('ul')?.hasAttribute('inert')).toBe(false)
})

function singleCellEntry(count=2) {
 const files=['matrix.mtx','features.tsv','barcodes.tsv'].map((filename,i)=>({id:'f'+i,filename,file_type:'bio_component'}))
 const datasets=Array.from({length:count},(_,i)=>({id:'d'+i,name:'Cells '+i,assay:'single_cell',current_version_id:'v'+i}))
 vi.mocked(apiFetch).mockImplementation(async (url,init)=>{
  if(init?.method==='POST')return new Promise<Response>(()=>{})
  return Response.json(url.endsWith('/files')?files:{items:datasets,total:count})
 })
 const guards=new Set<LeaveGuard>()
 const registerLeaveGuard:RegisterLeaveGuard=guard=>{guards.add(guard);return()=>guards.delete(guard)}
 const navigate=vi.fn()
 const props={projectId:'p1',active:true,analysisOnly:true,sectioned:true,qualityMode:false,registerLeaveGuard,
  entryKey:'r1:single-cell',initialFileIds:files.map(f=>f.id),
  navigation:{view:'bio-datasets',fileId:'',intent:'single_cell_import',entry:{requirementVersionId:'r1',scopeItemId:'customer.type.single_cell'}} as const,
  onNavigate:(next:unknown)=>{if(canLeaveDrafts(guards))navigate(next)}}
 const confirm=vi.spyOn(window,'confirm').mockReturnValue(false)
 const view=render(<BioImports {...props}/>)
 return {view,props,navigate,confirm,leave:()=>canLeaveDrafts(guards)}
}

it('opens published single-cell datasets first and never guards automatically suggested originals',async()=>{
 const {view,props,navigate,confirm,leave}=singleCellEntry()
 const open=await screen.findAllByRole('button',{name:'查看数据集'})
 expect(open).toHaveLength(2)
 fireEvent.click(open[1])
 expect(navigate).toHaveBeenCalledWith(expect.objectContaining({view:'bio-dataset',datasetId:'d1',versionId:'v1'}))
 fireEvent.click(screen.getByRole('button',{name:'导入与检查'}))
 await waitFor(()=>expect(screen.getByRole('checkbox',{name:/matrix.mtx/})).toHaveProperty('checked',true))
 expect(leave()).toBe(true)
 view.rerender(<BioImports {...props} navigation={{...props.navigation,view:'bio-dataset',datasetId:'d1',versionId:'v1'}}/>)
 expect(leave()).toBe(true)
 expect(confirm).not.toHaveBeenCalled()
 expect(vi.mocked(apiFetch).mock.calls.some(([,init])=>init?.method==='POST')).toBe(false)
})

it('recognizes an existing automatic selection after refresh and protects a restored manual name',async()=>{
 const key='paperassist.research-draft.v1:owner:p1:bio-import:single-cell'
 sessionStorage.setItem(key+':entry',JSON.stringify({usedEntry:'r1:single-cell',everSelected:true}))
 sessionStorage.setItem(key+':selected',JSON.stringify(['f0','f1','f2']))
 const first=singleCellEntry()
 await screen.findAllByRole('button',{name:'查看数据集'})
 expect(first.leave()).toBe(true)
 first.view.unmount()
 sessionStorage.setItem(key+':name',JSON.stringify('My matrix'))
 const next=singleCellEntry()
 expect(await screen.findByRole('textbox',{name:'数据集名称'})).toHaveProperty('value','My matrix')
 expect(next.leave()).toBe(false)
})

it('protects single-cell edits but allows navigation after reverting a suggestion or changing views',async()=>{
 const {leave,view,props,confirm}=singleCellEntry(1)
 const matrix=await screen.findByRole('checkbox',{name:/matrix.mtx/})
 await waitFor(()=>expect(matrix).toHaveProperty('checked',true))
 expect(leave()).toBe(true)
 fireEvent.click(matrix)
 expect(leave()).toBe(false)
 fireEvent.click(matrix)
 expect(leave()).toBe(true)
 const role=screen.getByRole('combobox',{name:/生信文件用途 matrix.mtx/})
 fireEvent.change(role,{target:{value:'matrix'}})
 expect(leave()).toBe(false)
 fireEvent.change(role,{target:{value:'auto'}})
 expect(leave()).toBe(true)
 fireEvent.click(screen.getByRole('button',{name:'填写样本信息'}))
 expect(leave()).toBe(false)
 confirm.mockReturnValueOnce(true)
 expect(leave()).toBe(true)
 view.rerender(<BioImports {...props} navigation={{...props.navigation,view:'bio-dataset',datasetId:'d0',versionId:'v0'}}/>)
 expect(leave()).toBe(true)
 expect(confirm).toHaveBeenCalledTimes(4)
})

it('blocks navigation during a pending import even when the analyst accepts discard prompts',async()=>{
 const {leave,confirm}=singleCellEntry(0)
 const alert=vi.spyOn(window,'alert').mockImplementation(()=>{})
 confirm.mockReturnValue(true)
 await waitFor(()=>expect(screen.getByRole('checkbox',{name:/matrix.mtx/})).toHaveProperty('checked',true))
 fireEvent.change(screen.getByLabelText('数据集名称'),{target:{value:'Cells'}})
 fireEvent.click(screen.getByRole('button',{name:'开始结构导入'}))
 await waitFor(()=>expect(vi.mocked(apiFetch).mock.calls.some(([,init])=>init?.method==='POST')).toBe(true))
 expect(leave()).toBe(false)
 expect(alert).not.toHaveBeenCalled()
 expect(confirm).not.toHaveBeenCalled()
})
it('switches quality modules without stacking them or losing an import draft',async()=>{
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(String(url).endsWith('/files')?[{id:'f1',filename:'a.h5',file_type:'bio_component'}]:{items:[],total:0}))
 const {container}=render(<BioImports projectId="p1" active sectioned navigation={{view:'bio-datasets',fileId:''}} onNavigate={vi.fn()}/>)
 await screen.findByText('暂无已发布数据集')
 expect(screen.queryByRole('textbox',{name:'数据集名称'})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'导入与检查'}))
 fireEvent.change(screen.getByRole('textbox',{name:'数据集名称'}),{target:{value:'保留导入草稿'}})
 fireEvent.click(screen.getByRole('checkbox',{name:/a.h5/}))
 fireEvent.click(screen.getByRole('button',{name:'质控与结果'}))
 expect(screen.queryByRole('textbox',{name:'数据集名称'})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'导入与检查'}))
 expect((screen.getByRole('textbox',{name:'数据集名称'}) as HTMLInputElement).value).toBe('保留导入草稿')
 expect((screen.getByRole('checkbox',{name:/a.h5/}) as HTMLInputElement).checked).toBe(true)
 expect(container.querySelector('details,summary')).toBeNull()
 expect(vi.mocked(apiFetch).mock.calls.every(([,init])=>!init?.method||init.method==='GET')).toBe(true)
})
it('adopts only explicit original IDs once and preserves user choices across entries without POST',async()=>{vi.mocked(apiFetch).mockImplementation(async url=>Response.json(String(url).endsWith('/files')?[{id:'f1',filename:'a.h5',file_type:'bio_component'},{id:'f2',filename:'b.h5',file_type:'bio_component'}]:{items:[],total:0}));const props={projectId:'p1',active:true,navigation:{view:'bio-datasets' as const,fileId:''},onNavigate:vi.fn()};const {rerender}=render(<BioImports {...props} initialFileIds={['f1']} entryKey="r1:a"/>);await waitFor(()=>expect((screen.getByRole('checkbox',{name:/a.h5/}) as HTMLInputElement).checked).toBe(true));expect((screen.getByRole('checkbox',{name:/b.h5/}) as HTMLInputElement).checked).toBe(false);fireEvent.click(screen.getByRole('checkbox',{name:/a.h5/}));fireEvent.change(screen.getByLabelText('数据集名称'),{target:{value:'My draft'}});rerender(<BioImports {...props} initialFileIds={['f2']} entryKey="r1:b"/>);expect((screen.getByRole('checkbox',{name:/b.h5/}) as HTMLInputElement).checked).toBe(false);expect((screen.getByLabelText('数据集名称') as HTMLInputElement).value).toBe('My draft');expect(vi.mocked(apiFetch).mock.calls.every(c=>!c[1]?.method||c[1].method==='GET')).toBe(true)})
vi.mock('./BioImportReview',()=>({default:({onNavigate}:{onNavigate:(v:unknown)=>void})=><button onClick={()=>onNavigate({view:'bio-dataset',fileId:'',datasetId:'new-dataset',versionId:'new-version'})}>review next</button>}))
vi.mock('./BioDatasetDetail',()=>({default:({onNavigate}:{onNavigate:(v:unknown)=>void})=><button onClick={()=>onNavigate({view:'bio-analysis-setup',fileId:'',setupId:'setup1'})}>dataset next</button>}))
vi.mock('./BioSpatialWorkspace',()=>({default:({onNavigate}:{onNavigate:(v:unknown)=>void})=><button onClick={()=>onNavigate({view:'bio-result',fileId:'',processedId:'processed1',tab:'qc'})}>spatial next</button>}))
it.each([['bio-import','review next'],['bio-dataset','dataset next'],['bio-analysis','spatial next']] as const)('preserves only requirement context through %s child navigation',(view,button)=>{const navigate=vi.fn(),entry={requirementVersionId:'r1',scopeItemId:'analysis.bio'};render(<BioImports projectId="p1" active navigation={{view,fileId:'',importId:'i1',datasetId:'old-dataset',versionId:'old-version',runId:'run1',entry,intent:'bio'}} onNavigate={navigate}/>);fireEvent.click(screen.getByRole('button',{name:button}));expect(navigate.mock.calls[0][0]).toMatchObject({entry,intent:'bio'});expect(navigate.mock.calls[0][0].datasetId).not.toBe('old-dataset');expect(navigate.mock.calls[0][0].versionId).not.toBe('old-version')})
it('does not overwrite a draft entered before asynchronous requirement file IDs arrive',async()=>{vi.mocked(apiFetch).mockImplementation(async url=>Response.json(String(url).endsWith('/files')?[{id:'f1',filename:'a.h5',file_type:'bio_component'}]:{items:[],total:0}));const props={projectId:'p1',active:true,navigation:{view:'bio-datasets' as const,fileId:''},onNavigate:vi.fn()};const {rerender}=render(<BioImports {...props}/>);await screen.findByText('a.h5');fireEvent.change(screen.getByLabelText('数据集名称'),{target:{value:'Typed first'}});rerender(<BioImports {...props} entryKey="late-entry" initialFileIds={['f1']}/>);expect((screen.getByRole('checkbox',{name:/a.h5/}) as HTMLInputElement).checked).toBe(false);expect((screen.getByLabelText('数据集名称') as HTMLInputElement).value).toBe('Typed first')})
it('preserves entry on dataset list opening and a manually completed import',async()=>{vi.mocked(apiFetch).mockImplementation(async(url,init)=>Response.json(init?.method==='POST'?{id:'import-new'}:String(url).endsWith('/files')?[{id:'f1',filename:'a.h5',file_type:'bio_component'}]:String(url).includes('/bio-datasets?')?{items:[{id:'d1',name:'Existing',current_version_id:'v1'}],total:1}:{items:[],total:0}));const navigate=vi.fn(),entry={requirementVersionId:'r1',scopeItemId:'analysis.bio'};render(<BioImports projectId="p1" active navigation={{view:'bio-datasets',fileId:'',entry,intent:'bio'}} onNavigate={navigate}/>);fireEvent.click(await screen.findByRole('button',{name:'查看数据集'}));expect(navigate).toHaveBeenLastCalledWith({view:'bio-dataset',fileId:'',datasetId:'d1',versionId:'v1',entry,intent:'bio'});fireEvent.click(screen.getByRole('checkbox',{name:/a.h5/}));fireEvent.change(screen.getByLabelText('数据集名称'),{target:{value:'Manual import'}});fireEvent.click(screen.getByRole('button',{name:'开始结构导入'}));await waitFor(()=>expect(navigate).toHaveBeenLastCalledWith({view:'bio-import',fileId:'',importId:'import-new',entry,intent:'bio'}))})

it('pages through matching import targets without reloading the original files',async()=>{
 vi.mocked(apiFetch).mockImplementation(async url=>{
  if(url.endsWith('/files'))return Response.json([{id:'f1',filename:'matrix.h5',file_type:'bio_component'}])
  const page=new URL(url,'http://localhost').searchParams.get('page')
  return Response.json({items:[{id:'d'+page,name:'Single '+page,assay:'single_cell',revision:1}],total:6})
 })
 render(<BioImports projectId="p1" active sectioned qualityMode={false} analysisOnly navigation={{view:'bio-datasets',fileId:'',intent:'single_cell_import'}} onNavigate={vi.fn()}/>)
 await screen.findByRole('option',{name:'Single 1'})
 await screen.findByRole('checkbox',{name:/matrix.h5/})
 fireEvent.click(screen.getByRole('button',{name:'下一页'}))
 await screen.findByRole('option',{name:'Single 2'})
 fireEvent.change(screen.getByLabelText('导入目标'),{target:{value:'d2'}})
 fireEvent.click(screen.getByRole('button',{name:'上一页'}))
 await screen.findByRole('option',{name:'Single 1'})
 expect(screen.getByLabelText('导入目标')).toHaveProperty('value','d2')
 expect(screen.getByLabelText('数据集名称')).toHaveProperty('value','Single 2')
 const urls=vi.mocked(apiFetch).mock.calls.map(([url])=>url)
 expect(urls.filter(url=>url.endsWith('/files'))).toHaveLength(1)
 const lists=urls.filter(url=>url.includes('/bio-datasets?'))
 expect(lists).toHaveLength(3)
 expect(lists.every(url=>url.includes('assay=single_cell'))).toBe(true)
})
