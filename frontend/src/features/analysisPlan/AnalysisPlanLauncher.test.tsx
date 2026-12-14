import { afterEach, expect, test, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AnalysisPlanLauncher from './AnalysisPlanLauncher'
import { reviewFixture } from './analysisPlanFixtures'
import { type PreparedDatasetAnalysisSource } from '../analysis/datasetSource'
import { type Selection } from '../analysis/AnalysisSetup'
import { setLocale } from '../../shared/i18n'
import { WorkflowProvider } from '../analysis/AnalysisWorkflow'
import { AnalysisActivity } from '../analysis/AnalysisActivity'

afterEach(() => { cleanup(); sessionStorage.clear(); vi.unstubAllGlobals(); setLocale('zh-CN') })

test('Start uses the selected worksheet once, switches to the live check and preserves the research question', async () => {
  const input = {...reviewFixture.input_version, workflow_version:'analysis_plan_v5'}
  const task = {...reviewFixture.task, input_version:input, status:'queued', display_status:'queued'}
  const fetch = vi.fn(async (url:string) => {
    if (url.includes('/analysis-plans?')) return Response.json({items:[], total:0, page:1, page_size:5})
    if (url.endsWith('/analysis-plans')) return Response.json(task, {status:202})
    return new Promise<Response>(()=>{})
  })
  vi.stubGlobal('fetch', fetch)
  const user=userEvent.setup()
  render(<WorkflowProvider stage="setup">
    <AnalysisPlanLauncher projectId="p1" fileId="f1" source={reviewFixture.source as PreparedDatasetAnalysisSource}
      selection={reviewFixture.selection as Selection} setupRevision={0} disabled={false} onPublished={()=>{}}
      defaults={{question:'公开数据的分布如何？', output_language:'en'}}/>
  </WorkflowProvider>)
  expect((screen.getByLabelText('研究问题') as HTMLTextAreaElement).value).toBe('公开数据的分布如何？')
  await user.dblClick(screen.getByRole('button',{name:'开始分析'}))
  expect(await screen.findByRole('heading',{name:'需求与计划审核'})).toBeTruthy()
  const posts = fetch.mock.calls.filter(([url])=>url.endsWith('/analysis-plans')) as unknown as [string, RequestInit][]
  expect(posts).toHaveLength(1)
  expect(JSON.parse(String(posts[0][1].body))).toMatchObject({run_after_check:true,dataset_id:reviewFixture.source.dataset_id,
    selection:reviewFixture.selection,research_request:{question:'公开数据的分布如何？',output_language:'en'}})
})

test('formal plan tasks separate creation, recommendations, history and review while preserving research draft', async () => {
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.includes('/analysis-plans?')?{items:[reviewFixture],total:1,page:1,page_size:5}:reviewFixture)))
 const user=userEvent.setup()
 render(<WorkflowProvider stage="plan"><AnalysisPlanLauncher projectId="p1" fileId="f1" source={reviewFixture.source as PreparedDatasetAnalysisSource} selection={reviewFixture.selection as Selection} setupRevision={0} disabled={false} onPublished={()=>{}}/></WorkflowProvider>)
 const question=screen.getByLabelText('研究问题') as HTMLTextAreaElement
 await user.type(question,'Synthetic plan draft')
 expect(screen.queryByRole('heading',{name:'受限模型建议'})).toBeNull()
 expect(screen.queryByRole('heading',{name:'分析计划审核'})).toBeNull()
 await user.click(screen.getByRole('button',{name:'方案建议'}))
 expect(screen.getByRole('heading',{name:'受限模型建议'})).toBeTruthy()
 expect(question.closest('[hidden]')).toBeTruthy()
 await user.click(screen.getByRole('button',{name:'方案历史'}))
 await user.click(await screen.findByRole('button',{name:/分析计划第 1 版/}))
 await screen.findByRole('heading',{name:'分析计划审核'})
 await user.click(screen.getByRole('button',{name:'编写方案'}))
 expect(screen.getByLabelText('研究问题')).toBe(question)
 expect(question.value).toBe('Synthetic plan draft')
})

test.each(['zh-CN','en'] as const)('list uses failed and queued status labels in %s',async(locale)=>{
 setLocale(locale)
 const items=['failed','queued'].map((status,index)=>({...reviewFixture,task:{...reviewFixture.task,id:'t'+index,status,display_status:status}}))
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.includes('/analysis-plans?')?{items,total:2,page:1,page_size:5}:items[0])))
 render(<AnalysisPlanLauncher projectId="p1" fileId="f1" source={reviewFixture.source as PreparedDatasetAnalysisSource} selection={reviewFixture.selection as Selection} setupRevision={0} disabled={false} onPublished={()=>{}}/>)
 expect(await screen.findByRole('button',{name:new RegExp(locale==='en'?'Execution failed':'执行失败')})).toBeTruthy()
 expect(screen.getByRole('button',{name:new RegExp(locale==='en'?'Queued':'待执行')})).toBeTruthy()
})

test('selects only matching prepared sources and ignores a late previous-source review',async()=>{
 const otherSource={...reviewFixture.source,dataset_id:'prepared2',dataset_version:2} as PreparedDatasetAnalysisSource
 const check={...reviewFixture.check,selected_fields:reviewFixture.check.selected_fields.map(f=>({...f,name:'new-weight'}))}
 const other={...reviewFixture,source:otherSource,check,input_version:{...reviewFixture.input_version,source:otherSource},task:{...reviewFixture.task,id:'t2',input_version:{...reviewFixture.input_version,source:otherSource}}}
 let resolve:(response:Response)=>void=()=>{}
 const fetch=vi.fn((url:string)=>url.includes('/analysis-plans?')?Promise.resolve(Response.json({items:[reviewFixture,other],total:2,page:1,page_size:5})):url.includes('/t1/')?new Promise<Response>(r=>{resolve=r}):Promise.resolve(Response.json(other)))
 vi.stubGlobal('fetch',fetch)
 const props={projectId:'p1',fileId:'f1',selection:reviewFixture.selection as Selection,setupRevision:0,disabled:false,onPublished:()=>{}}
 const view=render(<AnalysisPlanLauncher {...props} source={reviewFixture.source as PreparedDatasetAnalysisSource}/>)
 await waitFor(()=>expect(fetch.mock.calls.some(([u])=>u.includes('/t1/'))).toBe(true))
 view.rerender(<AnalysisPlanLauncher {...props} source={otherSource}/>)
 await screen.findByText('分析计划审核')
 await screen.findByText('C · new-weight')
 expect(fetch.mock.calls.filter(([u])=>u.includes('/t2/'))).toHaveLength(1)
 await act(async()=>{resolve(Response.json(reviewFixture))})
 expect(screen.getByText('C · new-weight')).toBeTruthy()
 expect(screen.queryByText('C · weight')).toBeNull()
 expect(fetch.mock.calls.filter(([u])=>u.includes('/t1/'))).toHaveLength(1)
})

test('creates a plan for the selected prepared version and recovers it from a bounded list', async () => {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('/analysis-plans?page=')) return Response.json({ items: [], total: 0, page: 1, page_size: 5 })
    if (url.endsWith('/analysis-plans') && init?.method === 'POST') return Response.json({ ...reviewFixture.task, input_version: { ...reviewFixture.input_version, workflow_version: 'analysis_plan_v5' } }, { status: 202 })
    if (url.endsWith('/analysis-plan')) return Response.json({ ...reviewFixture, input_version: { ...reviewFixture.input_version, workflow_version: 'analysis_plan_v5' }, task: { ...reviewFixture.task, input_version: { ...reviewFixture.input_version, workflow_version: 'analysis_plan_v5' } }, research_request: { question: '合成数据描述', output_language: 'zh-CN', population: '', study_design: '', observation_unit: '', observation_structure: 'unknown', relationship_description: '', output_requirements: '' }, check: {rules_version:'analysis_plan_rules_v5',research_missing:['source_confirmation'],data_check:null,limitations:[]},input_kind:'data',evidence_versions:[],continuation:null,recommendation_ref:null,origin_recommendation_ref:null,source_reference:null,source_resolution:null,source_mapping:[{code:'F1',level:'file',name:'synthetic.xlsx'},{code:'S1',level:'sheet',name:reviewFixture.source.sheet_name},{code:'D1',level:'dataset',name:'v1'}] })
    throw new Error(url)
  })
  vi.stubGlobal('fetch', fetch)
  const user = userEvent.setup()
  const confirm = vi.fn(() => false)
  vi.stubGlobal('confirm', confirm)
  let canLeave = () => true
  render(<AnalysisActivity onCanLeave={guard => { canLeave = guard }}>
    <AnalysisPlanLauncher projectId="p1" fileId="f1" source={reviewFixture.source as PreparedDatasetAnalysisSource} selection={reviewFixture.selection as Selection} setupRevision={0} disabled={false} onPublished={() => {}} />
  </AnalysisActivity>)
  await screen.findByRole('button', { name: '生成分析计划' })
  const question = screen.getByLabelText('研究问题')
  await user.type(question, '合成数据描述')
  expect(canLeave()).toBe(false)
  await user.click(screen.getByRole('button', { name: '生成分析计划' }))
  await waitFor(() => expect(fetch.mock.calls.some(([url]) => url.endsWith('/analysis-plans'))).toBe(true))
  const body = JSON.parse(fetch.mock.calls.find(([url]) => url.endsWith('/analysis-plans'))![1]?.body as string)
  expect(body).toEqual({ bind_selected_source:true,schema_version:5,input_kind:'data',file_id:'f1',evidence_version_ids:[],recommendation_ref:null,origin_recommendation_ref:null,dataset_id: 'prepared1', expected_setup_revision: 0, selection: reviewFixture.selection, research_request: { question: '合成数据描述', output_language: 'zh-CN', population: '', study_design: '', observation_unit: '', observation_structure: 'unknown', relationship_description: '', output_requirements: '' } })
  expect(await screen.findByText('需求与计划审核')).toBeTruthy()
  expect(fetch.mock.calls.filter(([url]) => url.includes('/analysis-plans?page=')).length).toBe(2)
  confirm.mockClear()
  expect(canLeave()).toBe(true)
  expect(confirm).not.toHaveBeenCalled()
  await user.type(question, '，补一项未提交的编辑')
  expect(canLeave()).toBe(false)
})


test('history is scoped to the selected dataset and loads only a requested review', async () => {
  const user = userEvent.setup()
  const research = {
    question: 'Reuse my question even on other pages', output_language: 'en' as const, population: '',
    study_design: '', observation_unit: '', observation_structure: 'unknown' as const,
    relationship_description: '', output_requirements: '',
  }
  const fetch = vi.fn(async (url: string) => {
    if (!url.includes('/analysis-plans?')) return Response.json(reviewFixture)
    const page = Number(new URL(url, 'http://test.local').searchParams.get('page'))
    return Response.json({
      items: [{task: reviewFixture.task, plan_revision: 2}],
      total: 6, page, page_size: 5,
    })
  })
  vi.stubGlobal('fetch', fetch)
  render(<WorkflowProvider stage="plan">
    <AnalysisPlanLauncher projectId="p1" fileId="f1" source={reviewFixture.source as PreparedDatasetAnalysisSource}
      savedStudy={{source:reviewFixture.source as PreparedDatasetAnalysisSource,research}}
      selection={reviewFixture.selection as Selection} setupRevision={3} disabled={false} onPublished={() => {}}/>
  </WorkflowProvider>)
  await waitFor(() => expect((screen.getByLabelText('研究问题') as HTMLTextAreaElement).value).toBe(research.question))
  expect(fetch).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', {name: '方案历史'}))
  await user.click(await screen.findByRole('button', {name: '下一页'}))
  await waitFor(() => expect(fetch.mock.calls.filter(([u]) => u.includes('dataset_id=prepared1'))).toHaveLength(2))
  expect(fetch.mock.calls.some(([u]) => u.includes('/tasks/t1/analysis-plan'))).toBe(false)
  await user.click(screen.getByRole('button', {name: /分析计划第 2 版/}))
  await screen.findByRole('heading', {name: '分析计划审核'})
  expect(fetch.mock.calls.filter(([u]) => u.includes('/tasks/t1/analysis-plan'))).toHaveLength(1)
  await user.click(screen.getByRole('button', {name: '编写方案'}))
  expect((screen.getByLabelText('研究问题') as HTMLTextAreaElement).value).toBe(research.question)
})
