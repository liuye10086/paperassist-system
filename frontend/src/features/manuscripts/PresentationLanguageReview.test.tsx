import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import ManuscriptPresentation from './ManuscriptPresentation'
import ManuscriptExports from './ManuscriptExports'
import {exportFixture,manuscriptFixture} from './manuscriptFixtures'
import type {ManuscriptExport,ManuscriptVersion} from './manuscriptTypes'
import {emptyPresentation} from './presentationTypes'
const version={...manuscriptFixture.versions[0],exports:[]} as unknown as ManuscriptVersion
const quality={scientific_semantic:'pending',word_wps:'pending',real_compliance:'pending'}
const saved={id:'p-source',manuscript_id:'m1',revision:1,schema_version:1,base_version_id:version.id,peer_version_id:null,config:emptyPresentation(),checks:[],paragraph_groups:[],quality,can_export:true,stale:false,stale_version_ids:[]}
const inventory=[{location:'identity-1',kind:'export_text',scope:'label',protected_identity:true,target_language:'en',text:'提供的姓名',content_sha256:'b'.repeat(64),verification:'pending_manual_review'},{location:'body-1',kind:'export_text',scope:'narrative',protected_identity:false,target_language:'en',text:'TNF expression remained descriptive.',content_sha256:'c'.repeat(64),verification:'pending_manual_review'}]
const source={...exportFixture,version_id:version.id,sha256:'a'.repeat(64),presentation:{binding:{presentation_version_id:saved.id,language_view:'en',review_mode:'identified'},checks:[],quality,language_inventory:inventory}} as ManuscriptExport
afterEach(()=>{cleanup();vi.unstubAllGlobals()})
function setup(inExports=false){
 const fetcher=vi.fn(async(_url:string,init?:RequestInit)=>{if(!init?.method)return Response.json(_url.endsWith('/exports')?{items:[source],pdf_status:'not_requested'}:_url.includes('/pdf-exports')?{items:[]}:{items:[saved]});const input=JSON.parse(String(init.body));return Response.json({...input,id:'p-reviewed',manuscript_id:'m1',revision:2,schema_version:1,checks:[],paragraph_groups:[],quality,can_export:true,stale:false,stale_version_ids:[]})});vi.stubGlobal('fetch',fetcher)
 render(inExports?<ManuscriptExports projectId="p1" manuscriptId="m1" version={version} versions={[version]}/>:<ManuscriptPresentation projectId="p1" manuscriptId="m1" version={version} versions={[version]} exports={[source]} active onSelect={vi.fn()}/>);return fetcher
}
it('reuses exact source inventory controls for protected identity and local exceptions, saving a new configuration revision',async()=>{
 const fetcher=setup(true);await screen.findByRole('option',{name:/配置版本 1/});fireEvent.change(screen.getByLabelText('已保存输出配置'),{target:{value:saved.id}});fireEvent.change(screen.getByLabelText('语言确认来源 DOCX'),{target:{value:source.id}})
 const identity=await screen.findByRole('group',{name:/核对项目 1/}),body=screen.getByRole('group',{name:/核对项目 2/});expect(within(identity).queryByRole('option',{name:'目标语言文字已逐项核对'})).toBeNull();expect(within(body).queryByRole('option',{name:'已逐项核对用户提供的身份原文'})).toBeNull();expect((screen.getByRole('button',{name:'保存输出配置'}) as HTMLButtonElement).disabled).toBe(true)
 fireEvent.change(within(identity).getByLabelText('此项语言决定'),{target:{value:'provided_literal'}});fireEvent.change(within(identity).getByLabelText('此项语言审核理由'),{target:{value:'逐项核对提供的姓名原文'}});fireEvent.change(within(body).getByLabelText('此项语言决定'),{target:{value:'target_language'}});fireEvent.change(within(body).getByLabelText('此项语言审核理由'),{target:{value:'Verified the exact English text'}})
 const text=within(body).getByLabelText('清单精确文字（可选择局部范围）') as HTMLTextAreaElement;expect(text.readOnly).toBe(true);text.setSelectionRange(0,3);fireEvent.select(text);fireEvent.change(within(body).getByLabelText('局部例外理由'),{target:{value:'冻结研究专名'}});fireEvent.click(within(body).getByRole('button',{name:'添加此局部例外'}));await waitFor(()=>expect((screen.getByRole('button',{name:'保存输出配置'}) as HTMLButtonElement).disabled).toBe(false));fireEvent.click(screen.getByRole('button',{name:'保存输出配置'}));await waitFor(()=>expect(fetcher.mock.calls.some(([,init])=>init?.method==='POST')).toBe(true))
 const posted=JSON.parse(String(fetcher.mock.calls.find(([,init])=>init?.method==='POST')![1]?.body));expect(posted.expected_revision).toBe(1);expect(posted.config.language_review).toEqual({source_export_id:source.id,source_sha256:source.sha256,language_view:'en',review_mode:'identified',decisions:[{location:'identity-1',content_sha256:'b'.repeat(64),decision:'provided_literal',reason:'逐项核对提供的姓名原文',exceptions:[]},{location:'body-1',content_sha256:'c'.repeat(64),decision:'target_language',reason:'Verified the exact English text',exceptions:[{start:0,end:3,kind:'proper_name',reason:'冻结研究专名'}]}]});await waitFor(()=>expect((screen.getByLabelText('输出语言视图') as HTMLSelectElement).disabled).toBe(true));expect((screen.getByLabelText('输出语言视图') as HTMLSelectElement).value).toBe('en');expect(screen.queryByLabelText('审阅输出模式')).toBeNull()
})
it('blocks stale language confirmation after content settings change and allows clearing it without editing scientific text',async()=>{
 setup();await screen.findByRole('option',{name:/配置版本 1/});fireEvent.change(screen.getByLabelText('已保存输出配置'),{target:{value:saved.id}});fireEvent.change(screen.getByLabelText('语言确认来源 DOCX'),{target:{value:source.id}});await screen.findByRole('group',{name:/核对项目 2/});fireEvent.change(screen.getByLabelText('固定期刊指南版本'),{target:{value:'different-guide'}});await screen.findByText('当前配置或固定正文与来源导出不同，语言确认已过期；请使用对应配置的已完成导出。');expect((screen.getByRole('button',{name:'保存输出配置'}) as HTMLButtonElement).disabled).toBe(true);fireEvent.change(screen.getByLabelText('语言确认来源 DOCX'),{target:{value:''}});await waitFor(()=>expect((screen.getByRole('button',{name:'保存输出配置'}) as HTMLButtonElement).disabled).toBe(false));expect(screen.queryByRole('group',{name:/核对项目 2/})).toBeNull()
})

it.each(['document','paragraph'])('does not attach old decisions after the %s digest changes',async change=>{
 const inputs={projectId:'p1',manuscriptId:'m1',version,versions:[version],active:true,onSelect:vi.fn()}
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json({items:[saved]})))
 const view=render(<ManuscriptPresentation {...inputs} exports={[source]}/>)
 await screen.findByRole('option',{name:/配置版本 1/})
 fireEvent.change(screen.getByLabelText('语言确认来源 DOCX'),{target:{value:source.id}})
 for(const [index,value] of ['provided_literal','target_language'].entries()){
  const field=within(screen.getByRole('group',{name:new RegExp('核对项目 '+(index+1))}))
  fireEvent.change(field.getByLabelText('此项语言决定'),{target:{value}})
  fireEvent.change(field.getByLabelText('此项语言审核理由'),{target:{value:'original reason '+index}})
 }
 const save=screen.getByRole('button',{name:'保存输出配置'})
 await waitFor(()=>expect(save).toHaveProperty('disabled',false))
 const updated={...source,sha256:change==='document'?'f'.repeat(64):source.sha256,
   presentation:{...source.presentation!,language_inventory:source.presentation!.language_inventory!.map((item,index)=>
     index===1&&change==='paragraph'?{...item,text:'New draft.',content_sha256:'e'.repeat(64)}:item)}}
 view.rerender(<ManuscriptPresentation {...inputs} exports={[updated]}/>)
 expect(save).toHaveProperty('disabled',true)
 expect(screen.queryByDisplayValue('original reason 1')).toBeNull()
 if(change==='paragraph')expect(screen.getByDisplayValue('original reason 0')).toBeTruthy()
})

it('shows an unavailable language source as selected until the author explicitly clears it',async()=>{
 const inputs={projectId:'p1',manuscriptId:'m1',version,versions:[version],active:true,onSelect:vi.fn()}
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json({items:[saved]})))
 const view=render(<ManuscriptPresentation {...inputs} exports={[source]}/>)
 await screen.findByRole('option',{name:/配置版本 1/})
 const picker=screen.getByLabelText('语言确认来源 DOCX')
 fireEvent.change(picker,{target:{value:source.id}})
 view.rerender(<ManuscriptPresentation {...inputs} exports={[]}/>)
 expect(screen.getByRole('alert').textContent).toContain('来源暂不可用')
 expect(picker).toHaveProperty('value',source.id)
 const save=screen.getByRole('button',{name:'保存输出配置'})
 expect(save).toHaveProperty('disabled',true)
 fireEvent.change(picker,{target:{value:''}})
 expect(screen.queryByRole('alert')).toBeNull()
 expect(save).toHaveProperty('disabled',false)
})
