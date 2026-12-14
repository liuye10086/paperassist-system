import {afterEach,expect,test,vi} from 'vitest'
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react'
import StatisticsResults from './StatisticsResults'
import {WorkflowProvider} from './AnalysisWorkflow'
import {correlationResult} from './correlationFixtures'
import {comparisonResult} from './comparisonFixtures'
import {setLocale} from '../../shared/i18n'

vi.mock('../figures/BoxplotFigure',()=>({default:()=><span>Mounted figure</span>}))
vi.mock('./ConfirmedRunArtifacts',()=>({default:()=><span>Mounted workbench</span>}))

afterEach(()=>{cleanup();vi.unstubAllGlobals();sessionStorage.clear();setLocale('zh-CN')})
const props={base:'/api/v1/projects/p1/files/f1',savedRevision:2,savedSource:correlationResult.source,fieldsMatch:true,disabled:false,onBusyChange:()=>{}}
const selection={task_type:'descriptive_boxplot' as const,sheet_name:props.savedSource.sheet_name,numeric_column:'C',group_column:null,unit:'',missing_policy:'exclude_selected_missing' as const}

test('a saved prepared source waits for a published plan and links to review without posting',async()=>{
  setLocale('en')
  const fetch=vi.fn(async (_url:string,_init?:RequestInit)=>Response.json({current_revision:2,is_current:false,result:null}))
  const go=vi.fn()
  vi.stubGlobal('fetch',fetch)
  render(<WorkflowProvider stage="statistics" onStageChange={go}><StatisticsResults {...props} savedSelection={selection} /></WorkflowProvider>)
  await screen.findByText('Approve and publish the analysis plan for these fields and this dataset version before running statistics.')
  const run=screen.getByRole<HTMLButtonElement>('button',{name:'Run descriptive statistics'})
  expect(run.disabled).toBe(true)
  fireEvent.click(run)
  expect(fetch.mock.calls.some(([,init])=>init?.method==='POST')).toBe(false)
  fireEvent.click(screen.getByRole('button',{name:'Open analysis plan'}))
  expect(go).toHaveBeenCalledWith('plan')
})

test('an out-of-date setup reports its revisions and offers to reload the configuration',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({current_revision:3,is_current:false,result:null})))
  const reload=vi.fn()
  render(<StatisticsResults {...props} savedSelection={selection} onReloadSetup={reload} />)
  await screen.findByText('页面配置为 v2，已保存配置为 v3。请重新载入并核对来源版本。')
  expect(screen.getByRole<HTMLButtonElement>('button',{name:'执行描述统计'}).disabled).toBe(true)
  expect(screen.queryByText(/先确认并发布分析计划/)).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'重新载入分析配置'}))
  expect(reload).toHaveBeenCalledOnce()
})

test('published Pearson controls stay separate from the historical Welch result',async()=>{
  const fetch=vi.fn(async (_url:string,_init?:RequestInit)=>Response.json({current_revision:3,is_current:false,result:comparisonResult}))
  vi.stubGlobal('fetch',fetch)
  render(<StatisticsResults {...props} savedRevision={3} savedSelection={correlationResult.selection} savedPlan={correlationResult.analysis_plan} />)
  await screen.findByText('尚未执行当前配置的相关分析。')
  const current=screen.getByRole('region',{name:'相关分析'})
  expect(within(current).getByText('当前方法为 Pearson。')).toBeTruthy()
  expect(within(current).queryByText('比较结果')).toBeNull()
  expect(within(current).queryByRole('button',{name:'执行组间比较'})).toBeNull()
  const history=screen.getByText('以下为历史结果。设置已变更，请重新分析。').closest('details')!
  expect(history.open).toBe(false)
  expect(within(history).getByText('Welch t')).toBeTruthy()
  const run=within(current).getByRole<HTMLButtonElement>('button',{name:'执行相关分析'})
  await waitFor(()=>expect(run.disabled).toBe(false))
  fireEvent.click(run)
  await waitFor(()=>expect(fetch.mock.calls.some(([url,init])=>url.endsWith('/analysis-runs')&&init?.method==='POST'&&JSON.parse(String(init.body)).expected_revision===3)).toBe(true))
})

test('an earlier Welch table is still selectable after reloading a completed Pearson setup',async()=>{
  vi.stubGlobal('fetch',vi.fn(async (url:string)=>Response.json(url.endsWith('/analysis-result')
    ? {current_revision:2,is_current:true,result:correlationResult}
    : {items:[correlationResult,comparisonResult]})))
  render(<StatisticsResults {...props} savedSelection={correlationResult.selection} savedPlan={correlationResult.analysis_plan} />)
  await screen.findByText('相关系数')
  const history=screen.getByRole('region',{name:'历史统计结果'})
  fireEvent.click(within(history).getByRole('button',{name:'查看历史统计结果'}))
  const picker=await within(history).findByLabelText<HTMLSelectElement>('选择历史统计结果')
  expect([...picker.options].filter(item=>item.value).map(item=>item.value)).toEqual([comparisonResult.id])
  fireEvent.change(picker,{target:{value:comparisonResult.id}})
  expect(within(history).getByText('Welch t')).toBeTruthy()
  expect(within(screen.getByRole('region',{name:'相关分析'})).getByText('相关系数')).toBeTruthy()
})

test('previous artifact controls stay on the artifact stages',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({current_revision:3,is_current:false,result:comparisonResult})))
  const content=<StatisticsResults {...props} savedRevision={3} savedSelection={correlationResult.selection} savedPlan={correlationResult.analysis_plan} />
  const {rerender}=render(<WorkflowProvider stage="statistics">{content}</WorkflowProvider>)
  const artifacts=await screen.findByText('查看最近的历史成果')
  expect(artifacts.closest('[hidden]')).not.toBeNull()
  rerender(<WorkflowProvider stage="figure">{content}</WorkflowProvider>)
  expect(artifacts.closest('[hidden]')).toBeNull()
})

test('an unpublished method change on the same prepared source points back to plan approval',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({current_revision:2,is_current:false,result:null})))
  render(<WorkflowProvider stage="statistics"><StatisticsResults {...props} savedSelection={selection} savedPlan={correlationResult.analysis_plan} fieldsMatch={false} planChanged /></WorkflowProvider>)
  await screen.findByText('当前字段或方法已更改。请在分析方案中确认并发布新计划。')
  expect(screen.getByRole<HTMLButtonElement>('button',{name:'执行描述统计'}).disabled).toBe(true)
  expect(screen.getByRole('button',{name:'前往分析方案'})).toBeTruthy()
})

test('a different selected dataset identifies the two versions before plan approval',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({current_revision:2,is_current:false,result:null})))
  render(<WorkflowProvider stage="statistics"><StatisticsResults {...props} savedSelection={selection} savedPlan={correlationResult.analysis_plan} fieldsMatch={false} planChanged sourceChange={{selected:'整理数据 · Penguins v3',saved:'整理数据 · Penguins v2',stage:'plan'}} /></WorkflowProvider>)
  await screen.findByText('所选来源为整理数据 · Penguins v3，已保存配置使用整理数据 · Penguins v2。请核对来源版本。')
  expect(screen.queryByText('当前字段或方法已更改。请在分析方案中确认并发布新计划。')).toBeNull()
  expect(screen.getByRole<HTMLButtonElement>('button',{name:'执行描述统计'}).disabled).toBe(true)
})

test('opens figures and collections on demand and preserves them when returning to the results',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({current_revision:2,is_current:true,result:correlationResult})))
  const content=<StatisticsResults {...props} savedSelection={correlationResult.selection} savedPlan={correlationResult.analysis_plan}/>
  const view=render(<WorkflowProvider stage="statistics">{content}</WorkflowProvider>)
  await screen.findByText('相关系数')
  expect(screen.queryByText('Mounted figure')).toBeNull()
  expect(screen.queryByText('Mounted workbench')).toBeNull()
  view.rerender(<WorkflowProvider stage="figure">{content}</WorkflowProvider>)
  const figure=screen.getByText('Mounted figure')
  expect(screen.queryByText('Mounted workbench')).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'图表工作台与集合'}))
  const workbench=screen.getByText('Mounted workbench')
  view.rerender(<WorkflowProvider stage="statistics">{content}</WorkflowProvider>)
  expect(screen.getByText('Mounted figure')).toBe(figure)
  expect(screen.getByText('Mounted workbench')).toBe(workbench)
})

test('offers one summary for the current verified run from statistics, without preparing it on read',async()=>{
  const fetch=vi.fn(async (_url:string,_init?:RequestInit)=>Response.json({
    current_revision:2,is_current:true,result:correlationResult,execution_verification:'verified',
  }))
  vi.stubGlobal('fetch',fetch)
  const content=<StatisticsResults {...props} savedSelection={correlationResult.selection} savedPlan={correlationResult.analysis_plan}/>
  const view=render(<WorkflowProvider stage="statistics">{content}</WorkflowProvider>)
  await screen.findByText('相关系数')
  const action=screen.getByRole('button',{name:'生成统计摘要 Word'})
  expect(action.hasAttribute('disabled')).toBe(false)
  expect(screen.queryByText('仅用统计结果生成报告')).toBeNull()
  view.rerender(<WorkflowProvider stage="report">{content}</WorkflowProvider>)
  expect(screen.getAllByRole('button',{name:'生成统计摘要 Word'})).toHaveLength(1)
  expect(screen.getByText('仅用统计结果生成报告')).toBeTruthy()
  expect(fetch.mock.calls.some(([,init])=>init?.method==='POST')).toBe(false)
})

test.each(['legacy_unverified',null])('keeps unverified runs out of summary shortcuts (%s)',async verification=>{
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({
    current_revision:2,is_current:true,result:correlationResult,execution_verification:verification,
  })))
  render(<WorkflowProvider stage="statistics"><StatisticsResults {...props} savedSelection={correlationResult.selection}
    savedPlan={correlationResult.analysis_plan}/></WorkflowProvider>)
  await screen.findByText('相关系数')
  expect(screen.queryByRole('button',{name:'生成统计摘要 Word'})).toBeNull()
})
