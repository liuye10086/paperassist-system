import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AnalysisPlanLauncher from './AnalysisPlanLauncher'
import historicalAdvice from './batch09RecommendationFixture.json'
import { reviewFixture } from './analysisPlanFixtures'
import type { PreparedDatasetAnalysisSource } from '../analysis/datasetSource'
import type { Selection } from '../analysis/AnalysisSetup'
import { research } from './batch02Fixtures'
import { RecommendationResult } from './AnalysisRecommendation'
import AnalysisRecommendation from './AnalysisRecommendation'
import { waitFor } from '@testing-library/react'
import { AnalysisActivityContext } from '../analysis/analysisActivityContext'
import { WorkflowContext } from '../analysis/analysisWorkflowContext'
import type { LeaveGuard, RegisterLeaveGuard } from '../projects/useDraftLeaveGuard'
afterEach(()=>{cleanup();vi.unstubAllGlobals()})
const fieldPreview={version:3,provider:'openai',source:reviewFixture.source,source_digest:'digest',fields:[{column:'C',name:'weight',type:'number',unit:{status:'confirmed',value:'kg'},missing_count:0,non_missing_count:4}],labels:[{key:'field:C',value:'weight'},{key:'research_summary',value:''}],allowed_methods:['descriptive','pearson','spearman','welch_t','mann_whitney_u','paired_t','wilcoxon','welch_anova','kruskal_wallis','ols','logistic','roc_auc','kaplan_meier'],allowed_modes:['pair','matrix','independent','paired','multiple','regression','roc','survival'],output_language:'zh-CN',research_summary:''}

test('manual correlation is a v3 local candidate and never sends a model call',async()=>{
 const fetch=vi.fn(async(url:string)=>Response.json(url.includes('analysis-plans?')?{items:[],total:0,page:1,page_size:5}:null));vi.stubGlobal('fetch',fetch)
 render(<AnalysisPlanLauncher projectId="p1" fileId="f1" source={reviewFixture.source as PreparedDatasetAnalysisSource} selection={reviewFixture.selection as Selection} setupRevision={0} disabled={false} onPublished={()=>{}} />)
 await userEvent.selectOptions(screen.getByLabelText('计划方法'),'pearson')
 expect(screen.getByLabelText('相关路径')).toBeTruthy()
 expect(fetch.mock.calls.some(([url])=>url.includes('analysis-recommendations'))).toBe(false)
})
test('an ambiguous recommendation submission only replays the exact confirmed body and key',async()=>{
 const preview=fieldPreview
 const input={...reviewFixture.input_version,kind:'analysis_recommendation',workflow_version:'analysis_recommendation_v1'}
 input.workflow_version='analysis_recommendation_v3'
 let submissions=0
 const fetch=vi.fn(async(url:string,init?:RequestInit)=>{if(url.endsWith('/preview'))return Response.json(preview);if(init?.method==='POST'){if(++submissions===1)throw new TypeError('offline');return Response.json({...reviewFixture.task,task_type:'analysis_recommendation',status:'queued',display_status:'queued',input_version:input})}return Response.json({})});vi.stubGlobal('fetch',fetch)
 const guards = new Map<LeaveGuard, () => boolean>()
 const register: RegisterLeaveGuard = (guard, dirty) => {
   if (dirty) guards.set(guard, dirty)
   return () => { guards.delete(guard) }
 }
 const pendingDraft = () => Array.from(guards.values()).some(dirty => dirty())
 render(<AnalysisActivityContext.Provider value={{register,canLeave:()=>true}}><AnalysisRecommendation projectId="p1" fileId="f1" source={reviewFixture.source as PreparedDatasetAnalysisSource} descriptiveSelection={reviewFixture.selection as Selection} fields={[{column:'C',name:'weight',numeric:true,unit:'kg'}]} language="zh-CN" disabled={false} onAdopt={()=>{}}/></AnalysisActivityContext.Provider>)
 const user=userEvent.setup();await user.click(screen.getByLabelText('候选字段 C · weight'));await user.dblClick(screen.getByRole('button',{name:'获取分析建议'}))
 expect(submissions).toBe(1)
 expect(pendingDraft()).toBe(true)
 expect(JSON.parse(String(fetch.mock.calls.find(([url])=>url.endsWith('/analysis-recommendations'))?.[1]?.body)).external_processing).toEqual({version:1,confirmed:true,source_digest:'digest',labels:{'field:C':'weight',research_summary:''}})
 await user.click(await screen.findByRole('button',{name:'确认上次建议提交'}));await waitFor(()=>expect(submissions).toBe(2))
 const posts=fetch.mock.calls.filter(([url])=>url.endsWith('/analysis-recommendations'))
 expect(posts[0][1]?.body).toBe(posts[1][1]?.body)
 expect(posts[0][1]?.headers).toEqual(posts[1][1]?.headers)
 await screen.findByRole('button', {name: '重新读取分析建议'})
 await waitFor(() => expect(pendingDraft()).toBe(false))
 expect((screen.getByLabelText('候选字段 C · weight') as HTMLInputElement).checked).toBe(true)
})
test('a known unknown provider submission blocks a second recommendation preview',async()=>{
 const preview={version:3,provider:'openai',source:reviewFixture.source,source_digest:'digest',fields:[{column:'C',name:'weight',type:'number',unit:{status:'confirmed',value:''},missing_count:0,non_missing_count:4}],labels:[{key:'field:C',value:'weight'},{key:'research_summary',value:''}],allowed_methods:['descriptive','pearson','spearman','welch_t','mann_whitney_u','paired_t','wilcoxon','welch_anova','kruskal_wallis','ols','logistic','roc_auc','kaplan_meier'],allowed_modes:['pair','matrix','independent','paired','multiple','regression','roc','survival'],output_language:'zh-CN',research_summary:''}
 const task={...reviewFixture.task,task_type:'analysis_recommendation',reason_code:'submission_unknown',input_version:{...reviewFixture.input_version,kind:'analysis_recommendation',workflow_version:'analysis_recommendation_v3'}}
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.endsWith('/preview')?preview:url.endsWith('/analysis-recommendations')?task:{})))
 render(<AnalysisRecommendation projectId="p1" fileId="f1" source={reviewFixture.source as PreparedDatasetAnalysisSource} descriptiveSelection={reviewFixture.selection as Selection} fields={[{column:'C',name:'weight'}]} language="zh-CN" disabled={false} onAdopt={()=>{}}/>)
 const user=userEvent.setup();await user.click(screen.getByLabelText('候选字段 C · weight'));await user.click(screen.getByRole('button',{name:'预览受限模型建议资料'}));await user.click(await screen.findByRole('button',{name:'确认外发并获取建议'}))
 await waitFor(()=>expect(screen.queryByRole('button',{name:'确认外发并获取建议'})).toBeNull())
 expect((screen.getByRole('button',{name:'预览受限模型建议资料'}) as HTMLButtonElement).disabled).toBe(true)
})
test('provides a read-only saved recommendation list after refreshing the workbench',async()=>{
 const input={...reviewFixture.input_version,kind:'analysis_recommendation',workflow_version:'analysis_recommendation_v1'}
 const task={...reviewFixture.task,task_type:'analysis_recommendation',input_version:input}
 const fetch=vi.fn(async(url:string)=>Response.json(url.includes('/tasks?')?{project_id:'p1',items:[{task,source:{file_id:'f1',filename:'synthetic.xlsx',analysis_run_id:null,is_current:true,dataset_source:reviewFixture.source}}],total:1,page:1,page_size:10}:{items:[],total:0,page:1,page_size:5}));vi.stubGlobal('fetch',fetch)
 render(<AnalysisPlanLauncher projectId="p1" fileId="f1" source={reviewFixture.source as PreparedDatasetAnalysisSource} selection={reviewFixture.selection as Selection} setupRevision={0} disabled={false} onPublished={()=>{}}/>)
 await userEvent.click(screen.getByRole('button',{name:'读取已保存建议'}))
 expect(await screen.findByRole('button',{name:/建议 1/})).toBeTruthy()
})
test('restores a frozen recommendation through its workspace and retains a separate adoption action',async()=>{
 const input={...reviewFixture.input_version,kind:'analysis_recommendation',workflow_version:'analysis_recommendation_v1'}
 const task={...reviewFixture.task,task_type:'analysis_recommendation',status:'succeeded',display_status:'succeeded',input_version:input}
 const result={task,source:reviewFixture.source,input_version:input,request:{dataset_id:reviewFixture.source.dataset_id,sheet_name:'Sheet1',candidate_columns:['C','D'],output_language:'en',research_summary:'safe'},external_processing:{version:1,provider:'openai',task_type:'analysis_recommendation',source_digest:'digest',labels:{'field:C':'weight','field:D':'height',research_summary:'safe'},confirmed_by:'user',confirmed_at:task.created_at,confirmation_digest:'d'.repeat(64)},recommendation:{schema_version:1,task_id:'t1',sha256:'c'.repeat(64),method:'pearson',mode:'pair',columns:['C','D'],output_language:'en',rationale:['Synthetic rationale'],assumptions:['Check independence'],missing_information:[],model_call_id:'call1'}}
 const workspace={task,source:{file_id:'f1',filename:'synthetic.xlsx',analysis_run_id:null,is_current:true,dataset_source:reviewFixture.source},wait:null,allowed_actions:[],artifacts:{figure:null,explanation:null,report:null}}
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.endsWith('/workspace')?workspace:url.endsWith('/analysis-recommendation')?result:task)))
 const adopted=vi.fn();render(<RecommendationResult projectId="p1" taskId="t1" onAdopt={adopted}/>)
 await userEvent.click(await screen.findByRole('button',{name:'采纳为候选计划，仍需独立确认'}))
 expect(adopted).toHaveBeenCalledTimes(1)
 expect(screen.getByText('Synthetic rationale')).toBeTruthy()
 expect(document.body.textContent).not.toContain('call1')
})
test('previews selected field descriptions and edited summary before any model task',async()=>{
 const preview={version:5,source_mapping:[{code:'F1',level:'file',name:'synthetic.xlsx'},{code:'S1',level:'sheet',name:reviewFixture.source.sheet_name},{code:'D1',level:'dataset',name:'v1'}],provider:'openai',source:reviewFixture.source,source_digest:'digest',fields:[{column:'C',name:'weight',type:'number',unit:{status:'confirmed',value:'kg'},missing_count:0,non_missing_count:4}],labels:[{key:'field:C',value:'weight'},{key:'research_summary',value:'Safe summary'}],allowed_methods:['descriptive','pearson','spearman','welch_t','mann_whitney_u','paired_t','wilcoxon','welch_anova','kruskal_wallis','ols','logistic','roc_auc','kaplan_meier'],allowed_modes:['pair','matrix','independent','paired','multiple','regression','roc','survival'],output_language:'zh-CN',research_summary:'Safe summary'}
 const fetch=vi.fn(async(url:string,_init?:RequestInit)=>Response.json(url.endsWith('/preview')?preview:{items:[],total:0,page:1,page_size:5}));vi.stubGlobal('fetch',fetch)
 render(<AnalysisPlanLauncher projectId="p1" fileId="f1" source={reviewFixture.source as PreparedDatasetAnalysisSource} selection={reviewFixture.selection as Selection} fields={[{column:'C',name:'weight',numeric:true}]} setupRevision={0} disabled={false} onPublished={()=>{}} />)
 const user=userEvent.setup();await user.type(screen.getByLabelText('研究问题'),research.question)
 await user.type(screen.getByLabelText('本次外发研究摘要'),'Safe summary')
 await user.click(screen.getByLabelText('候选字段 C · weight'))
 await user.click(screen.getByRole('button',{name:'预览受限模型建议资料'}))
 expect(await screen.findByRole('button',{name:'确认外发并获取建议'})).toBeTruthy()
 const call=fetch.mock.calls.find(([u])=>u.endsWith('/preview'))!;expect(JSON.parse(String(call[1]?.body))).toMatchObject({candidate_columns:['C'],research_summary:'Safe summary'})
 expect(String(call[1]?.body)).not.toContain(research.question)
 await user.click(screen.getByRole('button',{name:'取消外发'}))
 expect(fetch.mock.calls.filter(([u])=>u.endsWith('/analysis-recommendations'))).toHaveLength(0)
})

test('the recommendations tab reads only the active dataset automatically and never starts a model', async () => {
 const input={...reviewFixture.input_version,kind:'analysis_recommendation',workflow_version:'analysis_recommendation_v1'}
 const task={...reviewFixture.task,task_type:'analysis_recommendation',input_version:input}
 const fetch=vi.fn(async(url:string)=>Response.json(url.includes('/tasks?')?{project_id:'p1',items:[{task,source:{file_id:'f1',filename:'synthetic.xlsx',analysis_run_id:null,is_current:true,dataset_source:reviewFixture.source}}],total:1,page:1,page_size:10}:{items:[],total:0,page:1,page_size:5}));vi.stubGlobal('fetch',fetch)
 render(<WorkflowContext.Provider value={{stage:'plan',setStage:vi.fn()}}><AnalysisPlanLauncher projectId="p1" fileId="f1" source={reviewFixture.source as PreparedDatasetAnalysisSource} selection={reviewFixture.selection as Selection} setupRevision={0} disabled={false} onPublished={()=>{}}/></WorkflowContext.Provider>)
 expect(fetch.mock.calls.some(([url])=>url.includes('/tasks?'))).toBe(false)
 await userEvent.click(screen.getByRole('button',{name:'方案建议'}))
 await screen.findByRole('button',{name:/建议 1/})
 const history=fetch.mock.calls.filter(([url])=>url.includes('/tasks?'))
 expect(history).toHaveLength(1)
 expect(new URL(history[0][0], 'https://local.test').searchParams.get('dataset_id')).toBe(reviewFixture.source.dataset_id)
 expect(fetch.mock.calls.some(([url])=>url.includes('/analysis-recommendations'))).toBe(false)
})

test('keeps redacted labels on the same dataset and only submits the edited summary', async () => {
 const input={...reviewFixture.input_version,kind:'analysis_recommendation',workflow_version:'analysis_recommendation_v3'}
 const task={...reviewFixture.task,task_type:'analysis_recommendation',status:'succeeded',display_status:'succeeded',input_version:input}
 const submissions: string[]=[]
 const fetch=vi.fn(async (url:string, init?:RequestInit) => {
  if(url.endsWith('/preview')) {
   const {research_summary: summary}=JSON.parse(String(init?.body))
   return Response.json({...fieldPreview,source_digest:summary?'edited':'initial',research_summary:summary,
    labels:[fieldPreview.labels[0],{key:'research_summary',value:summary}]})
  }
  if(url.endsWith('/analysis-recommendations')) {
   submissions.push(String(init?.body))
   return Response.json(task)
  }
  return Response.json({})
 })
 vi.stubGlobal('fetch',fetch)
 render(<AnalysisRecommendation projectId="p1" fileId="f1" source={reviewFixture.source as PreparedDatasetAnalysisSource}
  descriptiveSelection={reviewFixture.selection as Selection} fields={[{column:'C',name:'weight'}]} language="zh-CN"
  disabled={false} onAdopt={()=>{}}/>)
 const user=userEvent.setup()
 await user.click(screen.getByLabelText('候选字段 C · weight'))
 await user.click(screen.getByRole('button',{name:'预览受限模型建议资料'}))
 const label=await screen.findByLabelText('确认外发字段 C')
 expect(screen.getByText(/C · weight · 数值/)).toBeTruthy()
 expect(screen.queryByText(/C · weight · number/)).toBeNull()
 await user.clear(label)
 await user.type(label,'Measure')
 await user.type(screen.getByLabelText('确认外发摘要'),'Public')
 await user.click(screen.getByRole('button',{name:'确认外发并获取建议'}))
 expect(await screen.findByText('外发名 Measure')).toBeTruthy()
 expect((screen.getByLabelText('本次外发研究摘要') as HTMLTextAreaElement).value).toBe('Public')
 expect(submissions).toHaveLength(1)
 expect(JSON.parse(submissions[0])).toMatchObject({research_summary:'Public',external_processing:{
  source_digest:'edited',labels:{'field:C':'Measure',research_summary:'Public'}}})
 await user.click(screen.getByRole('button',{name:'获取分析建议'}))
 await waitFor(()=>expect(submissions).toHaveLength(2))
 expect(submissions[1]).toBe(submissions[0])
})

async function openSavedAdvice(question:string) {
 const {source,task}=historicalAdvice
 const entry={task,source:{file_id:source.file_id,filename:'synthetic.xlsx',analysis_run_id:null,is_current:true,dataset_source:source}}
 const fetch=vi.fn(async(url:string,init?:RequestInit)=>{
  if(init?.method==='POST')throw new Error('No submissions while reviewing advice')
  if(url.includes('/analysis-plans?'))return Response.json({items:[],total:0,page:1,page_size:5})
  if(url.includes('/tasks?'))return Response.json({project_id:task.project_id,items:[entry],total:1,page:1,page_size:10})
  if(url.endsWith('/workspace'))return Response.json({...entry,wait:null,allowed_actions:[],artifacts:{figure:null,explanation:null,report:null}})
  return Response.json(historicalAdvice)
 })
 vi.stubGlobal('fetch',fetch)
 render(<WorkflowContext.Provider value={{stage:'plan',setStage:vi.fn()}}>
  <AnalysisPlanLauncher projectId={task.project_id} fileId={source.file_id} source={source as PreparedDatasetAnalysisSource}
   fields={[{column:'A',name:'Private header',numeric:true,unit:'cm'}]}
   selection={{...reviewFixture.selection,sheet_name:source.sheet_name} as Selection} defaults={{question,output_language:'en'}}
   setupRevision={0} disabled={false} onPublished={()=>{}}/>
 </WorkflowContext.Provider>)
 await userEvent.click(screen.getByRole('button',{name:'方案建议'}))
 await screen.findByRole('button',{name:/建议 1/})
 return fetch
}

test('reviewing a saved suggestion reuses only disclosed names and summary, and keeps the existing question editable',async()=>{
 const fetch=await openSavedAdvice('Describe groups.')
 await userEvent.click(screen.getByRole('button',{name:/建议 1/}))
 const adopt=await screen.findByRole('button',{name:/采纳为候选计划/})
 expect((screen.getByLabelText('候选字段 A · Private header') as HTMLInputElement).checked).toBe(true)
 expect((screen.getByLabelText('本次外发研究摘要') as HTMLTextAreaElement).value).toBe('Describe age.')
 expect(screen.getByText('外发名 身高')).toBeTruthy()
 expect(document.body.textContent).not.toContain('PRIVATE LOCAL SUMMARY')
 expect(screen.queryByText(/筛选草案（尚未应用）/)).toBeNull()
 await userEvent.click(adopt)
 expect((screen.getByLabelText('研究问题') as HTMLTextAreaElement).value).toBe('Describe groups.')
 await userEvent.click(screen.getByRole('button',{name:'采用建议的研究目标'}))
 expect((screen.getByLabelText('研究问题') as HTMLTextAreaElement).value).toBe('Describe age')
 expect(fetch.mock.calls.some(([,init])=>init?.method==='POST')).toBe(false)
})

test('saved advice leaves an edited outbound draft intact and fills an empty question only on adoption',async()=>{
 await openSavedAdvice('')
 await userEvent.type(screen.getByLabelText('本次外发研究摘要'),'Keep local edits')
 await userEvent.click(screen.getByRole('button',{name:/建议 1/}))
 const adopt=await screen.findByRole('button',{name:/采纳为候选计划/})
 expect((screen.getByLabelText('本次外发研究摘要') as HTMLTextAreaElement).value).toBe('Keep local edits')
 expect((screen.getByLabelText('候选字段 A · Private header') as HTMLInputElement).checked).toBe(false)
 await userEvent.click(adopt)
 expect((screen.getByLabelText('研究问题') as HTMLTextAreaElement).value).toBe('Describe age')
})

test('successful retry releases the leave guard and a revoked read clears the previous advice', async()=>{
 const saved=historicalAdvice
 const {task,source}=saved
 let finished=false
 let forbidden=false
 const failed={...task,status:'failed',display_status:'failed',revision:task.revision-1}
 const workSource={file_id:source.file_id,filename:'synthetic.xlsx',analysis_run_id:null,is_current:true,dataset_source:source}
 const fetch=vi.fn(async(url:string,init?:RequestInit)=>{
  if(forbidden)return Response.json({}, {status:403})
  if(init?.method==='POST'){
   expect(url.endsWith('/resume')).toBe(true)
   finished=true
   return Response.json(task)
  }
  if(url.endsWith('/workspace'))return Response.json({task:finished?task:failed,source:workSource,
   wait:null,allowed_actions:finished?[]:['retry'],artifacts:{figure:null,explanation:null,report:null}})
  return Response.json(finished?saved:{...saved,task:failed,recommendation:null})
 })
 vi.stubGlobal('fetch',fetch)
 const guards=new Map<LeaveGuard,()=>boolean>()
 const register:RegisterLeaveGuard=(guard,check)=>{
  if(check)guards.set(guard,check)
  return ()=>{guards.delete(guard)}
 }
 render(<AnalysisActivityContext.Provider value={{register,canLeave:()=>true}}>
  <RecommendationResult projectId={task.project_id} taskId={task.id}/>
 </AnalysisActivityContext.Provider>)
 await userEvent.click(await screen.findByRole('button',{name:'重试原任务'}))
 await screen.findByText('研究识别候选（待校对）')
 expect(fetch.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1)
 expect(guards.size).toBeGreaterThan(0)
 expect([...guards.values()].some(check=>check())).toBe(false)
 forbidden=true
 await userEvent.click(screen.getByRole('button',{name:'重新读取分析建议'}))
 await screen.findByRole('alert')
 expect(screen.queryByText('研究识别候选（待校对）')).toBeNull()
 expect(document.body.textContent).not.toContain('Describe age.')
})

test('history reads do not guard navigation and a finished suggestion updates its list row',async()=>{
 const {task,source}=historicalAdvice
 const row={file_id:source.file_id,filename:'synthetic.xlsx',analysis_run_id:null,is_current:true,dataset_source:source}
 let release!:()=>void
 const waiting=new Promise<void>(resolve=>{release=resolve})
 const fetch=vi.fn(async(url:string)=>{
  if(url.includes('/tasks?')){
   await waiting
   return Response.json({project_id:task.project_id,items:[{source:row,task:{...task,status:'queued',display_status:'queued',revision:1}}],
     total:1,page:1,page_size:10})
  }
  if(url.endsWith('/workspace'))return Response.json({task,source:row,wait:null,allowed_actions:[],artifacts:{figure:null,explanation:null,report:null}})
  return Response.json(historicalAdvice)
 })
 vi.stubGlobal('fetch',fetch)
 const guards=new Map<LeaveGuard,()=>boolean>()
 const register:RegisterLeaveGuard=(guard,check)=>{
  if(check)guards.set(guard,check)
  return ()=>{guards.delete(guard)}
 }
 render(<AnalysisActivityContext.Provider value={{register,canLeave:()=>true}}>
  <AnalysisRecommendation projectId={task.project_id} fileId={source.file_id} source={source as PreparedDatasetAnalysisSource}
   fields={[{column:'A',name:'Private header',numeric:true,unit:'cm'}]} disabled={false} language="en"
   showHistory descriptiveSelection={reviewFixture.selection as Selection} onAdopt={vi.fn()}/>
 </AnalysisActivityContext.Provider>)
 await waitFor(()=>expect(fetch).toHaveBeenCalled())
 const blocked=[...guards.values()].some(check=>check())
 release()
 await userEvent.click(await screen.findByRole('button',{name:/建议 1/}))
 await screen.findByText('研究识别候选（待校对）')
 expect(blocked).toBe(false)
 expect(screen.getByRole('button',{name:'建议 1 · 已完成'})).toBeTruthy()
 expect((screen.getByRole('button',{name:'获取分析建议'}) as HTMLButtonElement).disabled).toBe(false)
})

test('an in-flight recommendation cannot be locally cancelled after transmission',async()=>{
 const input={...reviewFixture.input_version,kind:'analysis_recommendation',workflow_version:'analysis_recommendation_v3'}
 const task={...reviewFixture.task,task_type:'analysis_recommendation',input_version:input}
 let finish!:()=>void
 const sending=new Promise<void>(resolve=>{finish=resolve})
 const fetch=vi.fn(async(url:string,init?:RequestInit)=>{
  if(url.endsWith('/preview'))return Response.json(fieldPreview)
  if(init?.method==='POST'){
   await sending
   return Response.json(task)
  }
  return Response.json({})
 })
 vi.stubGlobal('fetch',fetch)
 render(<AnalysisRecommendation projectId="p1" fileId="f1" source={reviewFixture.source as PreparedDatasetAnalysisSource}
  descriptiveSelection={reviewFixture.selection as Selection} fields={[{column:'C',name:'weight',numeric:true,unit:'kg'}]}
  language="zh-CN" disabled={false} onAdopt={vi.fn()}/>)
 const user=userEvent.setup()
 await user.click(screen.getByLabelText('候选字段 C · weight'))
 await user.click(screen.getByRole('button',{name:'预览受限模型建议资料'}))
 const cancel=await screen.findByRole('button',{name:'取消外发'}) as HTMLButtonElement
 expect(cancel.disabled).toBe(false)
 await user.click(screen.getByRole('button',{name:'确认外发并获取建议'}))
 const disabled=cancel.disabled
 finish()
 await screen.findByRole('button',{name:'重新读取分析建议'})
 expect(disabled).toBe(true)
 expect(fetch.mock.calls.filter(([url])=>url.endsWith('/analysis-recommendations'))).toHaveLength(1)
})
