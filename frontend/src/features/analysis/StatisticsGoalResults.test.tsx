import {afterEach,expect,test,vi} from 'vitest'
import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {setLocale} from '../../shared/i18n'
import {reviewFixture} from '../analysisPlan/analysisPlanFixtures'
import {v3Plan} from '../analysisPlan/batch02Fixtures'
import {WorkflowProvider} from './AnalysisWorkflow'
import type {AnalysisStage} from './analysisWorkflowContext'
import {correlationResult} from './correlationFixtures'
import {comparisonResult,resultForMethod} from './comparisonFixtures'
import {isAnalysisSelection} from './analysisSelection'
import {emptyStatisticsRoles} from './statisticsRoles'
import StatisticsResults from './StatisticsResults'

vi.mock('../figures/BoxplotFigure',()=>({default:({runId,figureKind,canGenerate,canExportSavedReport}:{
  runId:string;figureKind:string;canGenerate:boolean;canExportSavedReport:boolean
})=><button>{[runId,figureKind,canGenerate,canExportSavedReport].join('/')}</button>}))
vi.mock('../reports/RunReport',()=>({default:({result}:{result:{id:string}})=><button>Word/{result.id}</button>}))
vi.mock('../figure-workbench/FigureWorkbench',()=>({default:({runId}:{runId:string})=><button>Workbench/{runId}</button>}))
vi.mock('../report-collections/ReportCollections',()=>({default:()=>null}))
vi.mock('../manuscripts/SendAnalysisToWriting',()=>({default:()=>null}))

afterEach(()=>{cleanup();vi.unstubAllGlobals();setLocale('zh-CN')})
const source=correlationResult.source
const selection={...reviewFixture.selection,data_roles:{...emptyStatisticsRoles(),endpoint:'C'}}
const omitted={value:null,reason:'not_applicable_descriptive'}
function descriptive(id:string,version=source){
  return {
    id,schema_version:3,setup_revision:1,source:version,source_sha256:version.source_sha256,selection,
    filename:'synthetic.xlsx',started_at:v3Plan.created_at,completed_at:v3Plan.created_at,
    check:reviewFixture.check.selection_check,numeric_name:'weight',group_name:null,groups:[],
    engine:{id:'descriptive',execution_contract:'fixed_statistics_v2',python_version:'3'},
    overall:{n:4,mean:5,std:2,min:3,q1:4,median:5,q3:6,max:8,iqr:2,warnings:[]},
    analysis_context:{plan:{...v3Plan,setup_revision:1,selection,source:version},
      method:{id:'descriptive',parameters:selection,observation_basis:'rows'},
      rounding:{display_significant_digits:6,stored_values:'full_precision'},
      not_computed:{p_value:omitted,effect_size:omitted,confidence_interval:omitted}},
  }
}
function page(stage:AnalysisStage,goal?:string){
  return <WorkflowProvider stage={stage} tableScope={goal&&'customer.analysis.excel_statistics.'+goal}>
    <StatisticsResults base="/api/v1/projects/p1/files/f1" savedRevision={2} savedSource={source}
      savedSelection={correlationResult.selection} savedPlan={correlationResult.analysis_plan}
      fieldsMatch={!goal||goal==='correlation'} disabled={false} onBusyChange={()=>{}}/>
  </WorkflowProvider>
}
function serve(items:unknown[]){
  const fetch=vi.fn(async(url:string,_init?:RequestInit)=>Response.json(url.endsWith('/analysis-result')?
    {current_revision:2,is_current:true,result:correlationResult,execution_verification:'verified'}:{items}))
  vi.stubGlobal('fetch',fetch)
  return fetch
}

test('a request for descriptive results opens its latest confirmed version, and carries a manual pick through all stages',async()=>{
  const fetch=serve([correlationResult,descriptive('other',{...source,dataset_id:'other'}),descriptive('recent'),descriptive('older')])
  const view=render(page('explanation','descriptive'))
  await screen.findByRole('button',{name:'recent/boxplot/false/true'})
  expect(screen.queryByText(/scatter/)).toBeNull()
  view.rerender(page('statistics','descriptive'))
  screen.getByRole('table',{name:'描述统计结果'})
  expect(screen.queryByRole('button',{name:'执行相关分析'})).toBeNull()
  const picker=screen.getByLabelText<HTMLSelectElement>('选择历史统计结果')
  expect([...picker.options].map(item=>item.value)).toEqual(['','recent','older'])
  fireEvent.change(picker,{target:{value:'older'}})
  view.rerender(page('report','descriptive'))
  screen.getByRole('button',{name:'Word/older'})
  view.rerender(page('figure','descriptive'))
  screen.getByRole('button',{name:'older/boxplot/false/true'})
  view.rerender(page('explanation','correlation'))
  screen.getByRole('button',{name:'run3/scatter/true/true'})
  view.rerender(page('explanation','descriptive'))
  screen.getByRole('button',{name:'older/boxplot/false/true'})
  expect(fetch.mock.calls.filter(([url])=>url.endsWith('/analysis-runs'))).toHaveLength(1)
  expect(fetch.mock.calls.some(([,init])=>init?.method==='POST')).toBe(false)
})

test('a missing goal or withdrawn selection never opens another run or enables its Word export',async()=>{
  const items=[descriptive('recent'),descriptive('older')]
  serve(items)
  const view=render(page('report','descriptive'))
  await screen.findByRole('button',{name:'Word/recent'})
  items.shift()
  fireEvent.click(screen.getByRole('button',{name:'重新读取历史统计结果'}))
  await screen.findByRole('alert')
  expect(screen.queryByRole('button',{name:/Word|boxplot|scatter/})).toBeNull()
  view.rerender(page('figure','paired'))
  screen.getByText('尚无来源完整的历史已确认结果。')
  screen.getByRole('button',{name:'前往字段配置'})
  fireEvent.click(screen.getByRole('button',{name:'图表工作台与集合'}))
  expect(screen.queryByRole('button',{name:/Workbench/})).toBeNull()
  view.rerender(page('figure','correlation'))
  screen.getByRole('button',{name:'Workbench/run3'})
  view.rerender(page('figure','paired'))
  expect(screen.queryByRole('button',{name:/Workbench/})).toBeNull()
})

test('a history selection without a request scope opens the selected figure without treating a legacy result as verified',async()=>{
  serve([correlationResult,comparisonResult])
  const view=render(page('statistics'))
  fireEvent.click(await screen.findByRole('button',{name:'查看历史统计结果'}))
  fireEvent.change(await screen.findByLabelText('选择历史统计结果'),{target:{value:comparisonResult.id}})
  view.rerender(page('explanation'))
  screen.getByRole('button',{name:comparisonResult.id+'/group_boxplot/false/false'})
  view.rerender(page('report'))
  expect(screen.queryByRole('button',{name:/Word/})).toBeNull()
})

test.each([
  ['zh-CN','配对分析','执行配对分析','尚未执行当前配置的配对分析。','请先完成配对分析，再生成图表、解释和报告。'],
  ['en','Paired analysis','Run paired analysis','This configuration has no paired analysis result yet.','Complete the paired analysis before generating the figure, explanation and report.'],
] as const)('uses the paired analysis name in the title, action and empty states (%s)',async(locale,title,run,empty,prerequisite)=>{
  setLocale(locale)
  const paired=resultForMethod('paired_t')
  if(!isAnalysisSelection(paired.selection))throw new Error('Invalid paired t fixture')
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({current_revision:2,is_current:false,result:null})))
  const content=<StatisticsResults base="/api/v1/projects/p1/files/f1" savedRevision={2} savedSource={source}
    savedSelection={paired.selection} savedPlan={paired.analysis_plan} fieldsMatch disabled={false} onBusyChange={()=>{}}/>
  const view=render(<WorkflowProvider stage="statistics">{content}</WorkflowProvider>)
  await screen.findByText(empty)
  screen.getByRole('heading',{name:title})
  expect(screen.getByRole<HTMLButtonElement>('button',{name:run}).disabled).toBe(false)
  view.rerender(<WorkflowProvider stage="explanation">{content}</WorkflowProvider>)
  expect(screen.getAllByText(prerequisite).filter(element=>!element.closest('[hidden]'))).toHaveLength(1)
})

test('paired and independent goals keep separate historical methods, figures and workbench labels',async()=>{
  serve([comparisonResult,{...resultForMethod('paired_t'),id:'pair1'}])
  const view=render(page('figure','paired'))
  await screen.findByRole('button',{name:'pair1/paired_connected/false/false'})
  expect(screen.getByLabelText('选择历史统计结果').textContent).toContain('配对 t')
  expect(screen.getByLabelText('选择历史统计结果').textContent).not.toContain('Welch')
  view.rerender(page('figure','comparison'))
  screen.getByRole('button',{name:comparisonResult.id+'/group_boxplot/false/false'})
  expect(screen.getByLabelText('选择历史统计结果').textContent).toContain('Welch t')
  fireEvent.click(screen.getByRole('button',{name:'图表工作台与集合'}))
  fireEvent.click(screen.getByRole('button',{name:'查看历史已确认结果'}))
  const picker=await screen.findByLabelText('图表与报告所用结果')
  expect(picker.textContent).toContain('配对 t')
  expect(picker.textContent).toContain('Welch t')
})
