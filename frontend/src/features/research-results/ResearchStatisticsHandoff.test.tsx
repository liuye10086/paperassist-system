import {StrictMode} from 'react'
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {clearApiSession,setApiSession} from '../../shared/api/client'
import {queueResearchSource} from '../bio-insights/researchHandoff'
import ResearchFindings from './ResearchFindings'
import ResearchReport from './ResearchReport'

const sha='a'.repeat(64)
const selection={source_kind:'analysis_run',source_id:'run2',locator:{schema_version:1,kind:'object'}} as const
const result={id:'run2',setup_revision:2,completed_at:'2026-12-12T00:00:00Z',selection:{task_type:'descriptive_boxplot'}}
const source={...selection,project_id:'p1',sha256:sha,title:'private.xlsx / descriptive_statistics',
  content:{result,result_sha256:sha,execution_verification:'verified',output_language:'zh-CN'}}
const facts=['5.6','18'].map((value,index)=>({id:'fact'+index,source_kind:'analysis_run',source_id:'run2',source_sha256:sha,
  locator:{kind:'field',field_path:index?'overall.n':'overall.mean'},raw_value:Number(value),display_value:value,
  unit:'',observation_level:'unknown',comparison:'descriptive_statistics',origin:'system_computed',
  verification_status:'verified',limitations:[]}))
const catalog={source,facts,methods:[],warnings:[],limitations:[],gaps:[],conflicts:[]}
const preview='/api/v1/projects/p1/research-results/preview'
const findings='/api/v1/projects/p1/research-findings'
const title=()=>screen.getByLabelText('发现集合标题') as HTMLInputElement
const byName=(name:string)=>screen.getByRole('button',{name})
function server(answer:()=>Promise<Response>=async()=>Response.json({catalogs:[catalog]})){
 const sent:{url:string;body:Record<string,unknown>}[]=[]
 vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
  if(init?.method==='POST'){
   const body=JSON.parse(String(init.body))
   sent.push({url,body})
   if(url===preview)return answer()
   if(url===findings)return Response.json({id:'f1',set_id:'set1',revision:1,content:{...body,sources:[source],facts,methods:[],warnings:[],limitations:[],gaps:[]}})
   throw Error('Unexpected write')
  }
  if(url.endsWith('/research-findings/set1/versions/f1'))return Response.json({id:'f1',set_id:'set1',content:{facts,gaps:[]}})
  return Response.json({items:[],total:0,page:1,page_size:20})
 }))
 return sent
}
beforeEach(()=>{setApiSession('csrf','owner');sessionStorage.clear()})
afterEach(()=>{cleanup();vi.unstubAllGlobals();clearApiSession()})

it('keeps a pending finding mounted when a new local draft is requested before the save receipt',async()=>{
 const alert=vi.spyOn(window,'alert').mockImplementation(()=>{})
 let finish!:(response:Response)=>void
 const fetcher=vi.fn(async(url:string,init?:RequestInit)=>{
  if(url===preview)return Response.json({catalogs:[catalog]})
  if(url===findings&&init?.method==='POST')return new Promise<Response>(done=>{finish=done})
  return Response.json({items:[]})
 })
 vi.stubGlobal('fetch',fetcher)
 queueResearchSource('p1',selection)
 const onReport=vi.fn()
 try{
  render(<ResearchFindings projectId="p1" active onReport={onReport}/>)
  await screen.findByLabelText('选择事实 18')
  fireEvent.click(byName('生成研究报告'))
  await waitFor(()=>expect(finish).toBeTypeOf('function'))
  fireEvent.click(byName('新建研究发现'))
  expect(title().value).toBe('描述统计 · 配置修订 2')
  expect(alert).toHaveBeenCalledTimes(1)
  const writes=fetcher.mock.calls.filter(([url,init])=>url===findings&&init?.method==='POST')
  expect(writes).toHaveLength(1)
  const body=JSON.parse(String(writes[0][1]?.body))
  await act(async()=>finish(Response.json({id:'f1',set_id:'set1',revision:1,content:{...body,sources:[source],facts,methods:[],warnings:[],limitations:[],gaps:[]}})))
  expect(onReport).toHaveBeenCalledExactlyOnceWith({id:'f1',setId:'set1',title:body.title,language:'zh-CN'})
 }finally{alert.mockRestore()}
})

it('reads one exact statistical handoff once and only writes the edited, pinned selection on explicit save',async()=>{
 const sent=server(),onReport=vi.fn()
 queueResearchSource('p1',selection)
 const view=render(<StrictMode><ResearchFindings projectId="p1" active onReport={onReport}/></StrictMode>)
 await waitFor(()=>expect(title().value).toBe('描述统计 · 配置修订 2'))
 expect(sent).toEqual([{url:preview,body:{sources:[selection]}}])
 const choose=screen.getByLabelText('选择事实 18') as HTMLInputElement
 expect(choose.checked).toBe(true)
 fireEvent.click(choose)
 fireEvent.change(title(),{target:{value:'My saved title'}})
 view.rerender(<StrictMode><ResearchFindings projectId="p1" active={false} onReport={onReport}/></StrictMode>)
 view.rerender(<StrictMode><ResearchFindings projectId="p1" active onReport={onReport}/></StrictMode>)
 expect(title().value).toBe('My saved title')
 expect((screen.getByLabelText('选择事实 18') as HTMLInputElement).checked).toBe(false)
 fireEvent.click(byName('生成研究报告'))
 await waitFor(()=>expect(onReport).toHaveBeenCalledWith({id:'f1',setId:'set1',title:'My saved title',language:'zh-CN'}))
 expect(sent.map(item=>item.url)).toEqual([preview,findings])
 expect(sent[1].body).toMatchObject({title:'My saved title',sources:[{...selection,sha256:sha}],selected_fact_ids:['fact0']})
})

it('retains a title and notes typed during the delayed preview',async()=>{
 let release!:(response:Response)=>void
 const sent=server(()=>new Promise(resolve=>{release=resolve}))
 queueResearchSource('p1',selection)
 render(<ResearchFindings projectId="p1" active/>)
 await waitFor(()=>expect(sent).toHaveLength(1))
 fireEvent.change(title(),{target:{value:'Edited title'}})
 fireEvent.change(screen.getByLabelText('研究备注'),{target:{value:'My own notes'}})
 await act(async()=>release(Response.json({catalogs:[catalog]})))
 await screen.findByLabelText('选择事实 18')
 expect(title().value).toBe('Edited title')
 expect((screen.getByLabelText('研究备注') as HTMLTextAreaElement).value).toBe('My own notes')
 expect(sent).toHaveLength(1)
})

it('shows each statistic with the matching frozen group, one shared caution and optional editable source settings',async()=>{
 const grouped={...source,content:{...source.content,result:{...result,groups:[{label:'A'},{label:'B'}],
  check:{groups:[{label:'B'},{label:'A'}]}}}}
 const caution='Count individual records once.'
 const selected=facts.map((f,i)=>({...f,limitations:i?[caution,'Only this group has missing records.']:[caution],
  locator:{kind:'field',field_path:i?'check.groups[0].count':'groups[0].statistics.mean'}}))
 const sent=server(async()=>Response.json({catalogs:[{...catalog,source:grouped,facts:selected,limitations:[caution,'Review this source.'],
  methods:[{id:'statistics-method-run2',title:'Saved statistics: descriptive_statistics',executed:true,
    description:'Saved numeric method',parameters:{threshold:25},software:{}}]}]}))
 queueResearchSource('p1',selection)
 render(<ResearchFindings projectId="p1" active readerView/>)
 expect(await screen.findByRole('rowheader',{name:'分组 A · 均值'})).toBeTruthy()
 expect(screen.getByRole('rowheader',{name:'分组 B · 记录数'})).toBeTruthy()
 expect(screen.getAllByText(caution)).toHaveLength(1)
 expect(screen.getAllByText('Review this source.')).toHaveLength(1)
 expect(screen.getByText('Only this group has missing records.').closest('tr')?.textContent).toContain('分组 B')
 expect(screen.getAllByText('已核对 · 系统计算')).toHaveLength(2)
 expect(screen.queryByRole('button',{name:'读取可引用事实与方法'})).toBeNull()
 expect(screen.queryByRole('heading',{name:'Saved statistics: descriptive_statistics'})).toBeNull()
 fireEvent.click(byName('查看来源与方法'))
 expect(byName('读取可引用事实与方法')).toBeTruthy()
 expect(screen.getByText('Saved numeric method')).toBeTruthy()
 expect(screen.getByText('25')).toBeTruthy()
 expect(screen.getAllByText(caution)).toHaveLength(1)
 expect(screen.getByText('check.groups[0].count')).toBeTruthy()
 fireEvent.click(byName('收起来源与方法'))
 expect(screen.queryByRole('button',{name:'读取可引用事实与方法'})).toBeNull()
 expect(sent).toHaveLength(1)
})

it('uses the same bound group names in the saved analysis report and keeps the method settings available',async()=>{
 const grouped={...source,content:{...source.content,result:{...result,groups:[{label:'Saved label'}]}}}
 const selected=[{...facts[0],locator:{kind:'field',field_path:'groups[0].statistics.mean'}}]
 const content={title:'Saved result',sources:[grouped],facts:selected,methods:[{id:'statistics-method-run2',title:'Saved statistics: descriptive_statistics',
   description:'Numeric method.',parameters:{threshold:25},software:{},executed:true}],gaps:[],claims:[],reviews:[],conflicts:[],warnings:[],limitations:[]}
 const report={id:'report1',content:{language:'zh-CN',title:'Saved result',finding:{id:'f1',content},figures:[],tables:[]},
  task:{id:'task1',status:'succeeded'},members:[],revision:1,root_id:'report1'}
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.endsWith('/research-reports/report1')?report:{items:[],total:0})))
 render(<ResearchReport projectId="p1" active selectedId="report1" onSelect={vi.fn()} readerView/>)
 expect(await screen.findByRole('rowheader',{name:'分组 Saved label · 均值'})).toBeTruthy()
 expect(screen.getByText('描述统计 · 配置修订 2 · Numeric method.')).toBeTruthy()
 fireEvent.click(byName('来源与方法'))
 expect(screen.getByText('25')).toBeTruthy()
 expect(screen.getByRole('rowheader',{name:'分组 Saved label · 均值'})).toBeTruthy()
})

it.each(['project','source','digest','fact','multiple','network'])('does not adopt a %s mismatch, keeps manual recovery and never retries on its own',async mode=>{
 const bad=structuredClone(catalog)
 if(mode==='project')bad.source.project_id='other'
 if(mode==='source')bad.source.content.result.id='other'
 if(mode==='digest')bad.source.content.result_sha256='b'.repeat(64)
 if(mode==='fact')bad.facts[1].source_sha256='b'.repeat(64)
 let failed=true
 const sent=server(async()=>failed?(mode==='network'?Response.json({detail:'Error'},{status:503}):
  Response.json({catalogs:mode==='multiple'?[catalog,bad]:[bad]})):Response.json({catalogs:[catalog]}))
 queueResearchSource('p1',selection)
 render(<ResearchFindings projectId="p1" active/>)
 await screen.findByRole('alert')
 expect(title().value).toBe('')
 expect(screen.queryByLabelText('选择事实 18')).toBeNull()
 expect(byName('保存研究发现')).toHaveProperty('disabled',true)
 expect(sent).toHaveLength(1)
 failed=false
 fireEvent.click(byName('读取可引用事实与方法'))
 await screen.findByLabelText('选择事实 18')
 expect(sent.map(r=>r.url)).toEqual([preview,preview])
})

it('does not automatically read arbitrary drafts, partial locators or a malformed incoming identifier',async()=>{
 const sent=server()
 for(const item of [undefined,{...selection,locator:{kind:'field',field_path:'overall.n'} as const},{...selection,source_id:'bad/id'}]){
  if(item)queueResearchSource('p1',item)
  const view=render(<ResearchFindings projectId="p1" active/>)
  await act(async()=>{await new Promise(resolve=>window.setTimeout(resolve,10))})
  expect(title().value).toBe('')
  expect(sent).toHaveLength(0)
  view.unmount()
 }
})

it('preselects the single saved run language in the report editor and permits changing it',async()=>{
 const sent=server()
 render(<ResearchReport projectId="p1" active selectedId="" onSelect={vi.fn()}
  initialFinding={{id:'f1',setId:'set1',title:'Clinical reporting',language:'en'}}/>)
 fireEvent.click(await screen.findByRole('button',{name:'查看报告材料与费用'}))
 const control=screen.getByLabelText('报告语言') as HTMLSelectElement
 expect(control.value).toBe('en')
 fireEvent.change(control,{target:{value:'zh-CN'}})
 expect(control.value).toBe('zh-CN')
 expect(sent).toHaveLength(0)
})
