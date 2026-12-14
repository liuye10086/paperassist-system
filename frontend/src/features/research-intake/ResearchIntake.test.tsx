import {StrictMode} from 'react'
import {afterEach,expect,it,vi} from 'vitest'
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import ResearchIntake from './ResearchIntake'
import {apiFetch} from '../../shared/api/client'
import {emptyDesign,emptyRequirement} from './state'
import type {Content,MaterialRef} from './contracts'
import {STANDARD_REQUEST_TIMEOUT_MS} from '../../shared/api/requestTimeouts'
vi.mock('../../shared/api/client',()=>({apiFetch:vi.fn(),getApiUserId:()=> 'owner',onApiSessionChanged:()=>()=>{}}))
afterEach(()=>{cleanup();vi.clearAllMocks();vi.useRealTimers();sessionStorage.clear()})
it('does not let a late historical read replace the materials panel or current draft',async()=>{
 const root={project_id:'p1',revision:1,current_requirement:null,current_design:null,deliveries:[],capabilities:{},gaps:[]}
 const version={id:'v1',version:1,operation:'save',content:{...emptyRequirement(),notes:'Old text'},sha256:'a'.repeat(64),created_at:'2026-10-29T00:00:00Z'}
 let finish!:(response:Response)=>void
 vi.mocked(apiFetch).mockImplementation(async url=>{
  const path=String(url)
  if(path.endsWith('/requirements/v1'))return new Promise<Response>(done=>{finish=done})
  return Response.json(path.endsWith('/research-intake')?root:path.endsWith('/files')?[]:{items:[version],total:1})
 })
 render(<ResearchIntake projectId="p1" active view="requirements"/>)
 fireEvent.change(await screen.findByLabelText('补充说明'),{target:{value:'Unsubmitted text'}})
 fireEvent.click(screen.getByRole('button',{name:'历史记录'}))
 fireEvent.click(await screen.findByRole('button',{name:/历史记录 ·/}))
 fireEvent.click(screen.getByRole('button',{name:'材料关联'}))
 await act(async()=>finish(Response.json(version)))
 expect(screen.getByLabelText('补充说明')).toHaveProperty('value','Unsubmitted text')
 expect(screen.getByRole('heading',{name:'材料关联'})).toBeTruthy()
 expect(screen.queryByText('历史记录只读')).toBeNull()
})
it('does not reload the intake or discard edits when changing fields or opening the material panel',async()=>{
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(String(url).endsWith('/research-intake')?{revision:0,current_requirement:null,current_design:null,deliveries:[],capabilities:{},gaps:[]}:String(url).endsWith('/files')?[]:{items:[],total:0}))
 const page=render(<ResearchIntake projectId="p1" active view="requirements"/>)
 fireEvent.change(await screen.findByLabelText('核心研究问题'),{target:{value:'project one question'}})
 page.rerender(<ResearchIntake projectId="p1" active view="requirements" panelRequest={{panel:'materials',sequence:1}}/>)
 await screen.findByRole('heading',{name:'材料关联'})
 expect(screen.getByLabelText('核心研究问题')).toHaveProperty('value','project one question')
 expect(vi.mocked(apiFetch).mock.calls.filter(([url])=>String(url).endsWith('/research-intake'))).toHaveLength(1)
})
function renderExcelDesign({types=['excel_statistics'],experiments=['e1','e1'],saved}:{
 types?:string[];experiments?:string[];saved?:string
}={}){
 const groups=experiments.map((experiment_id,i)=>({id:'g'+i,name:'Group '+i,experiment_id}))
 const samples=groups.map(group=>({id:'s'+group.id,group_id:group.id,experiment_id:group.experiment_id}))
 const scope_items=types.map(type=>({id:'customer.type.'+type,status:'planned'}))
 const current_requirement={operation:'confirm',content:{...emptyRequirement(),sample_information:{groups,samples},scope_items:[
  ...scope_items,{id:'customer.analysis.excel_statistics.descriptive',status:'planned'},{id:'customer.type.bulk',status:'not_included'}]}}
 const current_design=saved===undefined?null:{operation:'save',version:1,content:{...emptyDesign(),experiments:[{id:'e1',data_type:saved}]}}
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(url.endsWith('/research-intake')?
  {revision:3,current_requirement,current_design,deliveries:[],capabilities:{},gaps:[]}:url.endsWith('/files')?[]:{items:[],total:0}))
 return render(<ResearchIntake projectId="p1" active designOnly view="design"/>)
}
it('prefills only a new Excel experiment and keeps an explicit clear through a draft restore',async()=>{
 const page=renderExcelDesign()
 const field=await screen.findByLabelText('数据类型')
 expect(field).toHaveProperty('value','普通 Excel 统计')
 expect(screen.queryByText(/单细胞 RNA 测序/)).toBeNull()
 expect(screen.getByRole('combobox',{name:'比较组'})).toHaveProperty('value','')
 expect(screen.getByRole('combobox',{name:'对照组'})).toHaveProperty('value','')
 expect(screen.getByRole('button',{name:'保存实验设计'})).toHaveProperty('disabled',false)
 fireEvent.change(field,{target:{value:'随访数据'}})
 expect(field).toHaveProperty('value','随访数据')
 fireEvent.change(field,{target:{value:''}})
 expect(screen.getByRole('button',{name:'保存实验设计'})).toHaveProperty('disabled',true)
 page.unmount()
 renderExcelDesign()
 expect(await screen.findByLabelText('数据类型')).toHaveProperty('value','')
 fireEvent.click(screen.getByRole('button',{name:'使用客户所选的「普通 Excel 统计」'}))
 expect(screen.getByLabelText('数据类型')).toHaveProperty('value','普通 Excel 统计')
 expect(vi.mocked(apiFetch).mock.calls.every(([,init])=>!init?.method)).toBe(true)
})
it.each([
 {kind:'combined scope',options:{types:['excel_statistics','single_cell']},values:['']},
 {kind:'separate experiments',options:{experiments:['e1','e2']},values:['','']},
 {kind:'existing design',options:{saved:'既有随访数据'},values:['既有随访数据']},
 {kind:'saved blank',options:{saved:''},values:['']},
])('leaves analyst data types unchanged for $kind',async({options,values})=>{
 renderExcelDesign(options)
 const fields=await screen.findAllByRole('textbox',{name:/^数据类型/})
 expect(fields.map(field=>(field as HTMLInputElement).value)).toEqual(values)
})
it('saves a comparison selected by group name and preserves the rest of the assigned design',async()=>{
 const groups=[
  {id:'control',name:'对照',experiment_id:'e1'},{id:'treated',name:'处理',experiment_id:'e1'},
  {id:'unrelated',name:'另一项实验',experiment_id:'e2'},
 ]
 const samples=groups.map(group=>({id:'sample-'+group.id,group_id:group.id,experiment_id:group.experiment_id}))
 const req={operation:'confirm',content:{sample_information:{groups,samples},scope_items:[
   {id:'customer.type.single_cell',status:'planned'},{id:'customer.type.bulk',status:'not_included'}]}}
 const content={...emptyDesign(),experiments:[{id:'e2',data_type:'Bulk RNA-seq'}],exclusions:['保留原说明']}
 const initial={id:'v1',operation:'save',version:1,content}
 let posted:Content|undefined
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{
  if(init?.method==='POST'){
   posted=JSON.parse(String(init.body)).content
   return Response.json({revision:4,version:{...initial,id:'v2',version:2,content:posted},gaps:[]})
  }
  return Response.json(url.endsWith('/research-intake')?{revision:3,current_requirement:req,current_design:initial,deliveries:[],capabilities:{},gaps:[]}:url.endsWith('/files')?[]:{items:[],total:0})
 })
 render(<ResearchIntake projectId="p1" active designOnly view="design"/>)
 const save=await screen.findByRole('button',{name:'保存实验设计'})
 expect(save).toHaveProperty('disabled',true)
 expect(screen.queryByRole('button',{name:/使用客户所选的.*Bulk/})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'使用客户所选的「单细胞 RNA 测序数据分析」'}))
 expect(save).toHaveProperty('disabled',false)
 fireEvent.change(screen.getByRole('combobox',{name:'比较组'}),{target:{value:'treated'}})
 expect(save).toHaveProperty('disabled',true)
 const reference=screen.getByRole('combobox',{name:'对照组'}) as HTMLSelectElement
 expect(Array.from(reference.options,option=>option.value)).toEqual(['','control'])
 fireEvent.change(reference,{target:{value:'control'}})
 fireEvent.change(screen.getByLabelText('哪些样本来自不同个体或独立培养？'),{target:{value:'每个供体一个重复'}})
 fireEvent.click(save)
 await waitFor(()=>expect(posted).toMatchObject({groups,samples,exclusions:['保留原说明'],
   experiments:[{id:'e2',data_type:'Bulk RNA-seq'},{id:'e1',data_type:'单细胞 RNA 测序数据分析'}],
   comparisons:[{id:expect.any(String),experiment_id:'e1',group_id:'treated',reference_group_id:'control'}],
   observation:{biological_replicate:{state:'known',value:'每个供体一个重复'}}}))
})
it('uses confirmed customer samples in assigned design and sends only material reference fields',async()=>{
 const groups=[{id:'customer-group',experiment_id:'customer-exp',name:'Baseline'}]
 const samples=[{id:'sample-a',group_id:'customer-group',experiment_id:'customer-exp',file_id:'material'}]
 const submitted={id:'r1',version:1,operation:'confirm',content:{...emptyRequirement(),sample_information:{groups,samples}},created_at:'2026-11-01'}
 const old={id:'d1',version:1,operation:'save',sha256:'h',created_at:'2026-10-01',material_refs:[],content:{
  ...emptyDesign(),experiments:[{id:'previous-exp',data_type:'Previous assay'}],samples:[{id:'historical-sample',experiment_id:'previous-exp'}],exclusions:['Saved analyst note']}}
 const prefix='paperassist.research-draft.v1:owner:p1:'
 const legacyRefs={requirements:[],design:[{id:'historical-sample',experiment_id:'previous-exp',group_id:'old-group',file_id:'old-file',purpose:'sample_sheet',availability:'provided'}]}
 for(const [key,value] of Object.entries({'intake-design':old.content,'intake-design-base':JSON.stringify(old.content),
  'intake-requirement-base':JSON.stringify(emptyRequirement()),'intake-base-revision':3,'intake-materials':legacyRefs})){
  sessionStorage.setItem(prefix+key,JSON.stringify(value))
 }
 let posted:{content:Content;material_refs:MaterialRef[]}|undefined
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{
  if(init?.method==='POST'){posted=JSON.parse(String(init.body));return Response.json({revision:4,version:{...old,id:'d2',content:posted!.content,material_refs:posted!.material_refs},gaps:[]})}
  return Response.json(url.endsWith('/research-intake')?{revision:3,current_requirement:submitted,current_design:old,deliveries:[],capabilities:{},gaps:[]}:url.endsWith('/files')?[{id:'material',filename:'counts.csv'}]:{items:[],total:0})
 })
 render(<ResearchIntake projectId="p1" active designOnly view="design"/>)
 fireEvent.change(await screen.findByRole('combobox',{name:'更多设计工具'}),{target:{value:'full'}})
 await screen.findByDisplayValue('Previous assay')
 const ids=screen.getAllByLabelText('实验标识') as HTMLInputElement[]
 expect(ids.map(input=>input.value)).toEqual(['previous-exp','customer-exp'])
 fireEvent.change(screen.getAllByLabelText('数据类型')[1],{target:{value:'Bulk RNA-seq'}})
 fireEvent.click(screen.getByRole('button',{name:'保存实验设计'}))
 await waitFor(()=>expect(posted).toBeTruthy())
 expect(posted!.content).toMatchObject({groups,samples,exclusions:['Saved analyst note'],experiments:[{id:'previous-exp',data_type:'Previous assay'},{id:'customer-exp',data_type:'Bulk RNA-seq'}]})
 expect(posted!.material_refs).toHaveLength(1)
 expect(posted!.material_refs[0]).toMatchObject({file_id:'material',purpose:'sample_sheet',availability:'provided'})
 expect(posted!.material_refs[0]).not.toHaveProperty('id')
 expect(posted!.material_refs[0]).not.toHaveProperty('experiment_id')
})
it.each(['legacy','unsubmitted'])('keeps saved design samples for a %s requirement',async(kind)=>{
 const content={...emptyDesign(),experiments:[{id:'e',data_type:'Bulk RNA-seq'}],groups:[{id:'g',experiment_id:'e',name:'Control'}],
  samples:[{id:'saved-sample',experiment_id:'e',group_id:'g'}]}
 const version={id:'design',version:1,operation:'save',created_at:'2026-10-01',content}
 const requirement=kind==='legacy'?{operation:'confirm',content:emptyRequirement()}:
  {operation:'save',content:{...emptyRequirement(),sample_information:{groups:[],samples:[]}}}
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(url.endsWith('/research-intake')?{
  revision:3,current_requirement:requirement,current_design:version,deliveries:[],gaps:[],capabilities:{}
 }:url.endsWith('/files')?[]:{items:[],total:0}))
 render(<ResearchIntake projectId="p1" active designOnly view="design"/>)
 fireEvent.click(await screen.findByRole('button',{name:'查看样本明细'}))
 expect(screen.getByText('saved-sample')).toBeTruthy()
 expect(screen.queryByRole('button',{name:'添加样本信息'})).toBeNull()
})
it('keeps restored analyst edits while refreshed customer samples and historical samples retain their own versions',async()=>{
 const from=(id:string)=>({groups:[{id:'g',experiment_id:'e',name:'Group'}],samples:[{id,group_id:'g',experiment_id:'e'}]})
 const historical={id:'old-design',version:1,created_at:'2026-10-01',operation:'save',sha256:'h',material_refs:[],
  content:{...emptyDesign(),...from('old-sample'),experiments:[{id:'e',data_type:'Saved experiment'}]}}
 const req={id:'r2',version:2,operation:'confirm',content:{...emptyRequirement(),sample_information:from('new-sample')}}
 const fields={'intake-requirement-base':JSON.stringify(emptyRequirement()),'intake-design-base':JSON.stringify(historical.content),'intake-base-revision':2,
  'intake-design':{...historical.content,...from('local-stale-sample'),experiments:[{id:'e',data_type:'Edited experiment'}]}}
 for(const [key,value] of Object.entries(fields))sessionStorage.setItem('paperassist.research-draft.v1:owner:p1:'+key,JSON.stringify(value))
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(url.endsWith('/research-intake')?{
  revision:3,current_requirement:req,current_design:historical,deliveries:[],gaps:[],capabilities:{}
 }:url.endsWith('/old-design')?historical:url.includes('/research-designs?')?{items:[historical],total:1}:url.endsWith('/files')?[]:{items:[],total:0}))
 render(<ResearchIntake projectId="p1" active designOnly view="design"/>)
 await screen.findByDisplayValue('Edited experiment')
 expect(screen.getByRole('button',{name:'保存实验设计'})).toHaveProperty('disabled',true)
 fireEvent.click(screen.getByRole('button',{name:'查看样本明细'}))
 expect(screen.getByText('new-sample')).toBeTruthy()
 expect(screen.queryByText('local-stale-sample')).toBeNull()
 fireEvent.change(screen.getByRole('combobox',{name:'更多设计工具'}),{target:{value:'history'}})
 fireEvent.click(await screen.findByRole('button',{name:/历史记录 ·/}))
 await screen.findByText('old-sample')
 expect(screen.queryByText('new-sample')).toBeNull()
 expect(screen.queryByRole('button',{name:'保存实验设计'})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'返回当前草稿'}))
 expect(screen.getByText('new-sample')).toBeTruthy()
 expect(vi.mocked(apiFetch).mock.calls.every(([,init])=>!init?.method)).toBe(true)
})
it('does not report a revision conflict when an earlier GET returns during the original pending save',async()=>{
 let reads=0,serverRevision=0,finishRead!:(response:Response)=>void,finishSave!:(response:Response)=>void
 const version={id:'v1',version:1,operation:'save',content:emptyRequirement(),material_refs:[],sha256:'hash',created_at:''}
 const root=()=>({revision:serverRevision,current_requirement:serverRevision?version:null,current_design:null,deliveries:[{active:true,kind:'analysis'}],capabilities:{},gaps:[]})
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{
  if(init?.method==='POST'){serverRevision=1;return new Promise<Response>(resolve=>{finishSave=resolve})}
  if(String(url).endsWith('/research-intake'))return ++reads===2?new Promise<Response>(resolve=>{finishRead=resolve}):Response.json(root())
  return Response.json(String(url).endsWith('/files')?[]:{items:[],total:6})
 })
 render(<ResearchIntake projectId="p1" active view="requirements"/>);await screen.findByText('尚未保存');fireEvent.click(screen.getByRole('button',{name:'材料关联'}));fireEvent.click(await screen.findByRole('button',{name:'读取更多数据集来源'}));await waitFor(()=>expect(reads).toBe(2))
 fireEvent.click(screen.getByRole('button',{name:'保存'}));await waitFor(()=>expect(finishSave).toBeTypeOf('function'));await act(async()=>finishRead(Response.json(root())))
 const reportedConflict=!!screen.queryByText('服务器已有新版本，草稿已保留。重新读取后核对并合并，再保存。')
 await act(async()=>finishSave(Response.json({revision:1,version,gaps:[]})))
 expect(reportedConflict).toBe(false);expect(vi.mocked(apiFetch).mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1)
})
it('handles repeated material-panel navigation requests without changing the saved draft or posting',async()=>{
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(String(url).endsWith('/research-intake')?{revision:0,current_requirement:null,current_design:null,deliveries:[{active:true,kind:'analysis'}],capabilities:{},gaps:[]}:String(url).endsWith('/files')?[]:{items:[],total:0}))
 const {rerender}=render(<ResearchIntake projectId="p1" active view="requirements"/>);await screen.findByText('尚未保存');fireEvent.change(screen.getByRole('textbox',{name:'核心研究问题'}),{target:{value:'定位材料时保留'}})
 rerender(<ResearchIntake projectId="p1" active view="requirements" panelRequest={{panel:'materials',sequence:1}}/>);expect(screen.getByRole('button',{name:'添加材料关联'})).toBeTruthy();fireEvent.click(screen.getByRole('button',{name:'填写需求'}));expect((screen.getByRole('textbox',{name:'核心研究问题'}) as HTMLInputElement).value).toBe('定位材料时保留')
 rerender(<ResearchIntake projectId="p1" active view="requirements" panelRequest={{panel:'materials',sequence:2}}/>);expect(screen.getByRole('button',{name:'添加材料关联'})).toBeTruthy();rerender(<ResearchIntake projectId="p1" active view="requirements" panelRequest={{panel:'edit',sequence:3}}/>);expect((screen.getByRole('textbox',{name:'核心研究问题'}) as HTMLInputElement).value).toBe('定位材料时保留');expect(vi.mocked(apiFetch).mock.calls.every(([,init])=>!init?.method)).toBe(true)
})
it('restores an uncertain requirement request after reload and only queries its original identity',async()=>{
 const version={id:'recovered',version:1,operation:'save',content:emptyRequirement(),material_refs:[],sha256:'hash',created_at:''}
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{if(init?.method==='POST')throw new TypeError('lost response');if(String(url).includes('/requirements/requests/'))return Response.json(version);return Response.json(String(url).endsWith('/research-intake')?{revision:0,current_requirement:null,current_design:null,deliveries:[{active:true,kind:'analysis'}],capabilities:{},gaps:[]}:String(url).endsWith('/files')?[]:{items:[],total:0})})
 const first=render(<ResearchIntake projectId="p1" active view="requirements"/>);await screen.findByText('尚未保存');fireEvent.click(screen.getByRole('button',{name:'保存'}));await screen.findByRole('button',{name:'核对保存结果'});const original=vi.mocked(apiFetch).mock.calls.find(([,init])=>init?.method==='POST')!;first.unmount()
 render(<ResearchIntake projectId="p1" active view="requirements"/>);await screen.findByText('尚未保存');expect((screen.getByRole('button',{name:'保存'}) as HTMLButtonElement).disabled).toBe(true);fireEvent.click(screen.getByRole('button',{name:'核对保存结果'}));await screen.findByText('已核对保存结果。')
 const key=new Headers(original[1]?.headers).get('Idempotency-Key');expect(vi.mocked(apiFetch).mock.calls.some(([url])=>String(url).endsWith('/requirements/requests/'+key))).toBe(true);expect(vi.mocked(apiFetch).mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1)
})
it('restores requirement text, material links and the selected form step without posting after reload',async()=>{
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(String(url).endsWith('/research-intake')?{revision:0,current_requirement:null,current_design:null,deliveries:[{active:true,kind:'analysis'}],capabilities:{},gaps:[]}:String(url).endsWith('/files')?[{id:'f1',filename:'samples.xlsx'}]:{items:[],total:0}))
 const first=render(<ResearchIntake projectId="p1" active view="requirements"/>);await screen.findByText('尚未保存')
 fireEvent.change(screen.getByRole('textbox',{name:'核心研究问题'}),{target:{value:'刷新后保留问题'}})
 fireEvent.click(screen.getByRole('button',{name:'图表与交付'}));fireEvent.change(screen.getByRole('combobox',{name:'样本信息表'}),{target:{value:'provided'}})
 fireEvent.click(screen.getByRole('button',{name:'材料关联'}));fireEvent.change(screen.getByRole('combobox',{name:'来源文件或数据集版本'}),{target:{value:'file:f1'}});first.unmount()
 const second=render(<ResearchIntake projectId="p1" active view="requirements"/>);await screen.findByText('尚未保存')
 expect((screen.getByRole('combobox',{name:'来源文件或数据集版本'}) as HTMLSelectElement).value).toBe('file:f1')
 fireEvent.click(screen.getByRole('button',{name:'填写需求'}));expect(screen.getByRole('button',{name:'图表与交付'}).getAttribute('aria-current')).toBe('step')
 fireEvent.click(screen.getByRole('button',{name:'研究目标'}));expect((screen.getByRole('textbox',{name:'核心研究问题'}) as HTMLInputElement).value).toBe('刷新后保留问题');second.unmount()
 render(<ResearchIntake projectId="p2" active view="requirements"/>);await screen.findByText('尚未保存');expect((screen.getByRole('textbox',{name:'核心研究问题'}) as HTMLInputElement).value).toBe('')
 expect(vi.mocked(apiFetch).mock.calls.every(([,init])=>!init?.method)).toBe(true)
})
it('switches support modules without stacking them, clearing a draft or sending writes',async()=>{
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(String(url).endsWith('/research-intake')?{revision:0,current_requirement:null,current_design:null,deliveries:[],capabilities:{},gaps:[]}:String(url).endsWith('/files')?[]:{items:[],total:0}))
 const {container}=render(<ResearchIntake projectId="p1" active view="requirements"/>);await screen.findByText('尚未保存')
 fireEvent.change(screen.getByRole('textbox',{name:'核心研究问题'}),{target:{value:'保留研究问题'}})
 fireEvent.click(screen.getByRole('button',{name:'材料关联'}));expect(screen.queryByRole('textbox',{name:'核心研究问题'})).toBeNull()
 expect(screen.getByRole('button',{name:'添加材料关联'})).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'缺口检查'}));expect(screen.queryByRole('button',{name:'添加材料关联'})).toBeNull()
 expect(screen.getByText('当前没有已列出的缺口。')).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'历史记录'}));expect(screen.getByText('暂无历史记录。')).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'填写需求'}));expect((screen.getByRole('textbox',{name:'核心研究问题'}) as HTMLTextAreaElement).value).toBe('保留研究问题')
 expect(container.querySelector('details,summary')).toBeNull()
 expect(vi.mocked(apiFetch).mock.calls.every(([,init])=>!init?.method||init.method==='GET')).toBe(true)
})
it('does not accept an unknown save until the original request lookup confirms its version',async()=>{
 const accepted=vi.fn(),next=vi.fn(),version={id:'confirmed-save',version:2,operation:'save',content:emptyRequirement(),material_refs:[],sha256:'hash',created_at:''}
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{
  if(init?.method==='POST')throw new TypeError('lost response')
  if(String(url).includes('/requirements/requests/'))return Response.json(version)
  if(String(url).endsWith('/research-intake'))return Response.json({revision:1,current_requirement:null,current_design:null,deliveries:[{active:true,kind:'analysis'}],capabilities:{},gaps:[]})
  return Response.json(String(url).endsWith('/files')?[]:{items:[],total:0})
 })
 render(<ResearchIntake projectId="p1" active view="requirements" onRequirementSaved={accepted} onContinue={next}/>);await screen.findByText('尚未保存')
 fireEvent.click(screen.getByRole('button',{name:'下一步'}));await screen.findByRole('button',{name:'核对保存结果'})
 expect(accepted).not.toHaveBeenCalled();expect(next).not.toHaveBeenCalled()
 fireEvent.click(screen.getByRole('button',{name:'核对保存结果'}));await waitFor(()=>expect(accepted).toHaveBeenCalledWith(['analysis'],version))
 expect(next).not.toHaveBeenCalled();expect(vi.mocked(apiFetch).mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1)
})
it('fills the provided figure placeholder when an existing image is selected and preserves its notes',async()=>{
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{
  if(init?.method==='POST'){const body=JSON.parse(String(init.body));return Response.json({revision:1,version:{id:'v1',version:1,operation:'save',content:body.content,material_refs:body.material_refs},gaps:[]})}
  if(String(url).endsWith('/research-intake'))return Response.json({revision:0,current_requirement:null,current_design:null,deliveries:[{active:true,kind:'analysis'}],capabilities:{},gaps:[]})
  return Response.json(String(url).endsWith('/files')?[{id:'image1',filename:'已有图.png',file_type:'png'}]:{items:[],total:0})
 })
 render(<ResearchIntake projectId="p1" active view="requirements"/>);await screen.findByText('尚未保存')
 fireEvent.click(screen.getByRole('button',{name:'图表与交付'}));fireEvent.change(screen.getByRole('combobox',{name:'已有图表'}),{target:{value:'provided'}})
 fireEvent.click(screen.getByRole('button',{name:'材料关联'}));fireEvent.change(screen.getByLabelText('材料定位说明'),{target:{value:'图1A，保留定位'}})
 fireEvent.click(screen.getByRole('button',{name:'填写需求'}));fireEvent.click(screen.getByText('已有图像来源'));fireEvent.click(screen.getByLabelText('已有图.png'))
 fireEvent.click(screen.getByRole('button',{name:'材料关联'}));expect(screen.getAllByRole('combobox',{name:'来源文件或数据集版本'})).toHaveLength(1)
 expect((screen.getByRole('combobox',{name:'来源文件或数据集版本'}) as HTMLSelectElement).value).toBe('file:image1')
 fireEvent.click(screen.getByRole('button',{name:'保存'}));await screen.findByText('需求已保存。')
 const post=vi.mocked(apiFetch).mock.calls.find(([,init])=>init?.method==='POST')!
 expect(JSON.parse(String(post[1]?.body)).material_refs).toEqual([expect.objectContaining({purpose:'figures',availability:'provided',file_id:'image1',locator:'图1A，保留定位'})])
})
it('guides provided materials to an explicit file without posting incomplete references or losing the draft',async()=>{
 const root={revision:0,current_requirement:null,current_design:null,deliveries:[{active:true,kind:'analysis'}],capabilities:{},gaps:[]},onContinue=vi.fn()
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{
  if(init?.method==='POST'){const body=JSON.parse(String(init.body));return Response.json({revision:1,version:{id:'v1',version:1,operation:'save',content:body.content,material_refs:body.material_refs},gaps:[]})}
  if(String(url).endsWith('/research-intake'))return Response.json(root)
  return Response.json(String(url).endsWith('/files')?[{id:'f1',filename:'示例分组表.xlsx'}]:{items:[],total:0})
 })
 render(<ResearchIntake projectId="p1" active view="requirements" onContinue={onContinue}/>);await screen.findByText('尚未保存')
 fireEvent.click(screen.getByRole('button',{name:'图表与交付'}))
 fireEvent.change(screen.getByLabelText('补充说明'),{target:{value:'保留我的需求'}})
 fireEvent.change(screen.getByRole('combobox',{name:'样本信息表'}),{target:{value:'provided'}})
 fireEvent.click(screen.getByRole('button',{name:'材料关联'}));const source=screen.getByRole('combobox',{name:'来源文件或数据集版本'}) as HTMLSelectElement
 expect(source.value).toBe('');expect((screen.getByRole('combobox',{name:'材料用途'}) as HTMLSelectElement).value).toBe('sample_sheet')
 fireEvent.click(screen.getByRole('button',{name:'下一步'}))
 expect(screen.getByRole('alert').textContent).toContain('选择对应文件或数据集')
 expect(vi.mocked(apiFetch).mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(0)
 expect((screen.getByLabelText('补充说明') as HTMLTextAreaElement).value).toBe('保留我的需求')
 fireEvent.change(source,{target:{value:'file:f1'}});fireEvent.click(screen.getByRole('button',{name:'填写需求'}))
 fireEvent.change(screen.getByRole('combobox',{name:'样本信息表'}),{target:{value:'pending'}})
 fireEvent.change(screen.getByRole('combobox',{name:'样本信息表'}),{target:{value:'provided'}})
 fireEvent.click(screen.getByRole('button',{name:'材料关联'}));expect(screen.getAllByRole('combobox',{name:'来源文件或数据集版本'})).toHaveLength(1)
 expect(source.value).toBe('file:f1')
 fireEvent.click(screen.getByRole('button',{name:'下一步'}));await waitFor(()=>expect(onContinue).toHaveBeenCalledWith(['analysis'],expect.objectContaining({id:'v1'})))
 const posts=vi.mocked(apiFetch).mock.calls.filter(([,init])=>init?.method==='POST');expect(posts).toHaveLength(1)
 expect(JSON.parse(String(posts[0][1]?.body))).toMatchObject({content:{notes:'保留我的需求'},material_refs:[{purpose:'sample_sheet',availability:'provided',file_id:'f1'}]})
})
it('continues only after the server saves requirements and passes the selected services',async()=>{
 const onContinue=vi.fn(),content={...emptyRequirement(),services:['sci_draft']},version={id:'v1',version:1,operation:'save',content,sha256:'a'.repeat(64),created_at:'2026-11-02T00:00:00Z'}
 let finish!:(response:Response)=>void
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{
  if(init?.method==='POST')return new Promise<Response>(resolve=>{finish=resolve})
  if(String(url).endsWith('/research-intake'))return Response.json({revision:0,current_requirement:{...version},current_design:null,deliveries:[],capabilities:{},gaps:[]})
  return Response.json(String(url).endsWith('/files')?[]:{items:[],total:0})
 })
 render(<ResearchIntake projectId="p1" active view="requirements" onContinue={onContinue}/>);await screen.findByText('已保存')
 fireEvent.change(screen.getByLabelText('核心研究问题'),{target:{value:'new question'}});fireEvent.click(screen.getByRole('button',{name:'下一步'}));expect(onContinue).not.toHaveBeenCalled()
 await act(async()=>finish(Response.json({revision:1,version,gaps:[]})))
 expect(onContinue).toHaveBeenCalledWith(['sci_draft'],expect.objectContaining({id:'v1'}))
 expect(vi.mocked(apiFetch).mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1)
})
it('keeps a twenty-second save pending and accepts its confirmed version without another POST',async()=>{
 vi.useFakeTimers();let saved=false,signal!:AbortSignal;const root={project_id:'p1',revision:0,current_requirement:null,current_design:null,deliveries:[],capabilities:{},gaps:[]},version={id:'v1',version:1,operation:'save',content:{...emptyRequirement(),notes:'Slow retained draft'},sha256:'a'.repeat(64),created_at:'2026-10-30T00:00:00Z'}
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{if(init?.method==='POST'){signal=init.signal!;return new Promise<Response>((resolve,reject)=>{const timer=window.setTimeout(()=>{saved=true;resolve(Response.json({revision:1,version,gaps:[]}))},20000);signal.addEventListener('abort',()=>{window.clearTimeout(timer);reject(new DOMException('Aborted','AbortError'))},{once:true})})}if(String(url).endsWith('/research-intake'))return Response.json(saved?{...root,revision:1,current_requirement:version}:root);return Response.json(String(url).endsWith('/files')?[]:{items:[],total:0})})
 render(<ResearchIntake projectId="p1" active view="requirements"/>);await act(async()=>{});fireEvent.change(screen.getByLabelText('补充说明'),{target:{value:'Slow retained draft'}});fireEvent.click(screen.getByText('保存'));await act(()=>vi.advanceTimersByTimeAsync(16000));expect(signal.aborted).toBe(false);expect(screen.getByRole('button',{name:'保存'}).hasAttribute('disabled')).toBe(true);expect(screen.queryByText('核对保存结果')).toBeNull();await act(()=>vi.advanceTimersByTimeAsync(4000));expect(screen.getByText('需求已保存。')).toBeDefined();expect((screen.getByLabelText('补充说明') as HTMLTextAreaElement).value).toBe('Slow retained draft');expect(vi.mocked(apiFetch).mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1)
})
it('retains the original save body and key after the final bound and explicit recovery read',async()=>{
 vi.useFakeTimers();let posts=0;const root={project_id:'p1',revision:0,current_requirement:null,current_design:null,deliveries:[],capabilities:{},gaps:[]},version={id:'v1',version:1,operation:'save',content:emptyRequirement(),sha256:'a'.repeat(64),created_at:'2026-10-30T00:00:00Z'}
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{if(init?.method==='POST')return ++posts===1?new Promise<Response>((_resolve,reject)=>init.signal?.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true})):Response.json({revision:1,version,gaps:[]});if(String(url).includes('/requests/'))return Response.json({detail:{code:'not_found'}},{status:404});if(String(url).endsWith('/research-intake'))return Response.json(root);return Response.json(String(url).endsWith('/files')?[]:{items:[],total:0})})
 render(<ResearchIntake projectId="p1" active view="requirements"/>);await act(async()=>{});fireEvent.click(screen.getByText('保存'));await act(()=>vi.advanceTimersByTimeAsync(STANDARD_REQUEST_TIMEOUT_MS));expect(screen.getByRole('button',{name:'核对保存结果'})).toBeDefined();fireEvent.click(screen.getByRole('button',{name:'核对保存结果'}));await act(async()=>{});expect(posts).toBe(1);fireEvent.click(screen.getByRole('button',{name:'按原请求再次核对'}));await act(async()=>{});const calls=vi.mocked(apiFetch).mock.calls.filter(([,init])=>init?.method==='POST');expect(calls).toHaveLength(2);expect(calls[1][1]?.body).toBe(calls[0][1]?.body);expect(new Headers(calls[1][1]?.headers).get('Idempotency-Key')).toBe(new Headers(calls[0][1]?.headers).get('Idempotency-Key'))
})
it('preserves local draft on conflict and reads a specific immutable historical version',async()=>{
 const root={project_id:'p1',revision:1,current_requirement:null,current_design:null,deliveries:[{active:true,kind:'analysis'}],capabilities:{},gaps:[]};const version={id:'v1',version:1,operation:'save',content:{...emptyRequirement(),notes:'History'},sha256:'a'.repeat(64),created_at:'2026-10-29T00:00:00Z'}
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{const path=String(url);if(init?.method==='POST')return Response.json({detail:{code:'research_intake_revision_conflict'}},{status:409});if(path.endsWith('/research-intake'))return Response.json(root);if(path.endsWith('/files'))return Response.json([]);if(path.endsWith('/requirements/v1'))return Response.json(version);return Response.json({items:[version],total:1})})
 render(<StrictMode><ResearchIntake projectId="p1" active view="requirements"/></StrictMode>);await screen.findByText('尚未保存');fireEvent.change(screen.getByLabelText('补充说明'),{target:{value:'My draft'}});fireEvent.click(screen.getByText('保存'));await screen.findByText('服务器已有新版本，草稿已保留。重新读取后核对并合并，再保存。');expect((screen.getByLabelText('补充说明') as HTMLTextAreaElement).value).toBe('My draft');fireEvent.click(screen.getByRole('button',{name:'历史记录'}));fireEvent.click(screen.getByRole('button',{name:/历史记录 ·/}));await waitFor(()=>expect((screen.getByLabelText('补充说明') as HTMLTextAreaElement).value).toBe('History'));expect((screen.getByLabelText('补充说明') as HTMLTextAreaElement).disabled).toBe(true);fireEvent.click(screen.getByText('返回当前草稿'));expect((screen.getByLabelText('补充说明') as HTMLTextAreaElement).value).toBe('My draft')
})

it('reuses an unchanged saved version for save and next without a POST or confirmation step',async()=>{
 const next=vi.fn(),version={id:'existing',version:3,operation:'save',content:emptyRequirement(),material_refs:[],sha256:'hash',created_at:''}
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(String(url).endsWith('/research-intake')?{revision:3,current_requirement:version,current_design:null,deliveries:[],capabilities:{},gaps:[]}:String(url).endsWith('/files')?[]:{items:[],total:0}))
 render(<ResearchIntake projectId="p1" active view="requirements" onContinue={next}/>);await screen.findByText('已保存')
 expect(screen.queryByRole('button',{name:'确认当前版本'})).toBeNull();fireEvent.click(screen.getByRole('button',{name:'保存'}));fireEvent.click(screen.getByRole('button',{name:'下一步'}))
 expect(next).toHaveBeenCalledWith(['analysis'],version);expect(vi.mocked(apiFetch).mock.calls.every(([,init])=>init?.method!=='POST')).toBe(true)
})
it('saves a changed requirement once before next even on a synchronous double click',async()=>{
 const next=vi.fn(),version={id:'existing',version:3,operation:'save',content:emptyRequirement(),material_refs:[],sha256:'hash',created_at:''};let finish!:(value:Response)=>void
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>init?.method==='POST'?new Promise<Response>(resolve=>{finish=resolve}):Response.json(String(url).endsWith('/research-intake')?{revision:3,current_requirement:version,current_design:null,deliveries:[],capabilities:{},gaps:[]}:String(url).endsWith('/files')?[]:{items:[],total:0}))
 render(<ResearchIntake projectId="p1" active view="requirements" onContinue={next}/>);await screen.findByText('已保存');fireEvent.change(screen.getByLabelText('核心研究问题'),{target:{value:'changed'}})
 const button=screen.getByRole('button',{name:'下一步'});fireEvent.click(button);fireEvent.click(button);expect(next).not.toHaveBeenCalled();expect(vi.mocked(apiFetch).mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1)
 const body=JSON.parse(String(vi.mocked(apiFetch).mock.calls.find(([,init])=>init?.method==='POST')?.[1]?.body));await act(async()=>finish(Response.json({revision:4,version:{...version,id:'changed',content:body.content},gaps:[]})))
 expect(next).toHaveBeenCalledWith(['analysis'],expect.objectContaining({id:'changed'}));fireEvent.click(screen.getByRole('button',{name:'下一步'}));expect(vi.mocked(apiFetch).mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1)
})

it('does not save a different-kind draft when the current requirement is unchanged',async()=>{
 const next=vi.fn(),content=emptyRequirement(),version={id:'existing',version:3,operation:'save',content,material_refs:[],sha256:'hash',created_at:''}
 const stash=(scope:string,value:unknown)=>sessionStorage.setItem('paperassist.research-draft.v1:owner:p1:'+scope,JSON.stringify(value))
 stash('intake-requirement',content);stash('intake-requirement-base',JSON.stringify(content));stash('intake-design',{schema_version:1,experiments:[],notes:'keep other draft'});stash('intake-design-base','{}');stash('intake-base-revision',3)
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(String(url).endsWith('/research-intake')?{revision:3,current_requirement:version,current_design:null,deliveries:[],capabilities:{},gaps:[]}:String(url).endsWith('/files')?[]:{items:[],total:0}))
 render(<ResearchIntake projectId="p1" active view="requirements" onContinue={next}/>);await screen.findByText('已保存');fireEvent.click(screen.getByRole('button',{name:'下一步'}))
 expect(next).toHaveBeenCalledWith(['analysis'],version);expect(vi.mocked(apiFetch).mock.calls.every(([,init])=>init?.method!=='POST')).toBe(true);expect(sessionStorage.getItem('paperassist.research-draft.v1:owner:p1:intake-design')).toContain('keep other draft')
})

it('waits for fresh root after original-key recovery before reusing the recovered version',async()=>{
 const next=vi.fn(),version={id:'recovered',version:1,operation:'save',content:emptyRequirement(),material_refs:[],sha256:'hash',created_at:''};let recovered=false,finishRoot!:(r:Response)=>void
 const root=(current:unknown)=>({revision:current?1:0,current_requirement:current,current_design:null,deliveries:[],capabilities:{},gaps:[]})
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{
  if(init?.method==='POST')throw new TypeError('lost')
  if(String(url).includes('/requirements/requests/')){recovered=true;return Response.json(version)}
  if(String(url).endsWith('/research-intake'))return recovered?new Promise<Response>(resolve=>{finishRoot=resolve}):Response.json(root(null))
  return Response.json(String(url).endsWith('/files')?[]:{items:[],total:0})
 })
 render(<ResearchIntake projectId="p1" active view="requirements" onContinue={next}/>);await screen.findByText('尚未保存');fireEvent.click(screen.getByRole('button',{name:'下一步'}));fireEvent.click(await screen.findByRole('button',{name:'核对保存结果'}));await waitFor(()=>expect(finishRoot).toBeTypeOf('function'))
 expect((screen.getByRole('button',{name:'下一步'}) as HTMLButtonElement).disabled).toBe(true);expect(next).not.toHaveBeenCalled();await act(async()=>finishRoot(Response.json(root(version))))
 fireEvent.click(screen.getByRole('button',{name:'下一步'}));expect(next).toHaveBeenCalledWith(['analysis'],version);expect(vi.mocked(apiFetch).mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1)
})

it('offers a fresh-root retry after original-key recovery when the first root refresh fails',async()=>{
 const next=vi.fn(),version={id:'recovered',version:1,operation:'save',content:emptyRequirement(),material_refs:[],sha256:'hash',created_at:''};let recovered=false,reads=0
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{
  if(init?.method==='POST')throw new TypeError('lost')
  if(String(url).includes('/requirements/requests/')){recovered=true;return Response.json(version)}
  if(String(url).endsWith('/research-intake')){reads++;return reads===2?Response.json({}, {status:503}):Response.json({revision:recovered?1:0,current_requirement:recovered?version:null,current_design:null,deliveries:[],capabilities:{},gaps:[]})}
  return Response.json(String(url).endsWith('/files')?[]:{items:[],total:0})
 })
 render(<ResearchIntake projectId="p1" active view="requirements" onContinue={next}/>);await screen.findByText('尚未保存');fireEvent.click(screen.getByRole('button',{name:'下一步'}));fireEvent.click(await screen.findByRole('button',{name:'核对保存结果'}));await waitFor(()=>expect(reads).toBe(2));await act(async()=>{})
 expect((screen.getByRole('button',{name:'下一步'}) as HTMLButtonElement).disabled).toBe(true);fireEvent.click(screen.getByRole('button',{name:'重新读取'}));await waitFor(()=>expect((screen.getByRole('button',{name:'下一步'}) as HTMLButtonElement).disabled).toBe(false));fireEvent.click(screen.getByRole('button',{name:'下一步'}))
 expect(next).toHaveBeenCalledWith(['analysis'],version);expect(vi.mocked(apiFetch).mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1)
})
