import {afterEach,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import AnalysisPlanLauncher from './AnalysisPlanLauncher'
import {initialComparison, initialCorrelation} from '../analysis/analysisSelection'
import {reviewFixture} from './analysisPlanFixtures'
import type {PreparedDatasetAnalysisSource} from '../analysis/datasetSource'
import {WorkflowProvider} from '../analysis/AnalysisWorkflow'
import {AnalysisActivity} from '../analysis/AnalysisActivity'
import {emptyResearchRequest} from './researchRequest'
import type {AnalysisSelection} from '../analysis/analysisSelection'

afterEach(()=>{cleanup();vi.unstubAllGlobals();sessionStorage.clear()})
const source=reviewFixture.source as PreparedDatasetAnalysisSource
const sheet=source.sheet_name
const saved={...emptyResearchRequest(),question:'Outcome after exposure',population:'Adults'}
const baseline={task_type:'descriptive_boxplot' as const,sheet_name:sheet,numeric_column:'A',
  group_column:null,unit:'mm',missing_policy:'exclude_selected_missing' as const}
function launch(value:AnalysisSelection) {
  const change=vi.fn(), draft=vi.fn()
  const fetch=vi.fn(async (url:string)=> { throw new Error(url) })
  vi.stubGlobal('fetch',fetch)
  render(<WorkflowProvider stage="plan">
    <AnalysisPlanLauncher projectId="p1" fileId={source.file_id} source={source} setupRevision={3}
      fields={[{column:'A',name:'A',numeric:true},{column:'B',name:'B',numeric:true},{column:'C',name:'C',numeric:true}]}
      initialSelection={value} savedStudy={{source,research:saved}} selection={baseline} disabled={false} onPublished={vi.fn()}
      onSelectionChange={change} onDraftChange={draft}/>
  </WorkflowProvider>)
  return {change,draft,fetch}
}
function method(value:string) {
  fireEvent.change(screen.getByRole('combobox',{name:'计划方法'}),{target:{value}})
}
it('switches Pearson and Spearman in a single control without losing column order or units',async()=>{
  const value={...initialCorrelation(sheet,['C','A']),units:{C:'kg',A:'mm'},
    assumptions:{independent_observations:true,relationship_form:'linear' as const,inference_assumptions_confirmed:true}}
  const {change,fetch}=launch(value)
  await screen.findByDisplayValue(saved.question)
  expect(screen.queryByRole('combobox',{name:'相关方法'})).toBeNull()
  method('spearman')
  expect(change).toHaveBeenLastCalledWith({...value,method:'spearman',assumptions:{
    independent_observations:true,relationship_form:'unknown',inference_assumptions_confirmed:false}})
  expect(fetch).not.toHaveBeenCalled()
})
it('keeps the paired direction and ID when switching to a signed-rank test and clears the old assumptions',async()=>{
  const value={...initialComparison(sheet,'paired_t'),pair_id_column:'C',before_column:'B',after_column:'A',unit:'mm',
    assumptions:{independent_units:true,distribution:'normal' as const,inference_confirmed:true}}
  const {change}=launch(value)
  await screen.findByDisplayValue(saved.question)
  method('wilcoxon')
  expect(change).toHaveBeenLastCalledWith({...value,method:'wilcoxon',assumptions:{
    independent_units:true,distribution:'unknown',inference_confirmed:false}})
  method('welch_t')
  expect(change).toHaveBeenLastCalledWith(initialComparison(sheet,'welch_t'))
})
it('distinguishes a changed study question or method from the saved descriptive setup',async()=>{
  const {draft}=launch(baseline)
  const question=await screen.findByDisplayValue(saved.question)
  await waitFor(()=>expect(draft).toHaveBeenLastCalledWith(false))
  fireEvent.change(question,{target:{value:'Different question'}})
  expect(draft).toHaveBeenLastCalledWith(true)
  fireEvent.change(question,{target:{value:saved.question}})
  expect(draft).toHaveBeenLastCalledWith(false)
  method('pearson')
  expect(draft).toHaveBeenLastCalledWith(true)
  method('descriptive')
  expect(draft).toHaveBeenLastCalledWith(false)
})

it('starts from the exact saved plan without discarding recommendation provenance, and replays a lost receipt once',async()=>{
  const published=vi.fn()
  const plan={plan_id:'adopted',sha256:'d'.repeat(64)}
  const calls:string[]=[]
  const keys:string[]=[]
  const fetch=vi.fn(async (url:string,init?:RequestInit)=>{
    if(init?.method==='POST')calls.push(url)
    if(url.endsWith('/analysis-runs')){
      const body=JSON.parse(String(init?.body))
      keys.push(body.idempotency_key)
      if(keys.length===1)throw new TypeError()
      return Response.json({...reviewFixture.task,task_type:'statistics_compute',id:'compute1',phase:'compute',
        status:'queued',display_status:'queued',result_analysis_run_id:null,execution_receipt:null,
        input_version:{kind:'statistics_compute',workflow_version:'statistics_compute_v1',source,setup_revision:3,
          output_language:saved.output_language,analysis_plan_id:plan.plan_id}})
    }
    throw new Error(url)
  })
  vi.stubGlobal('fetch',fetch)
  render(<WorkflowProvider stage="plan">
    <AnalysisPlanLauncher projectId="p1" fileId={source.file_id} source={source} setupRevision={3}
      initialSelection={{...baseline}} savedPlan={plan} savedStudy={{source,research:saved}} selection={baseline} disabled={false} onPublished={published}/>
  </WorkflowProvider>)
  const question=await screen.findByDisplayValue(saved.question)
  const start=screen.getByRole('button',{name:'开始分析'})
  fireEvent.click(start)
  fireEvent.click(start)
  await screen.findByRole('alert')
  expect(calls).toEqual(['/api/v1/projects/p1/files/f1/analysis-runs'])
  fireEvent.click(start)
  await waitFor(()=>expect(published).toHaveBeenCalledWith('adopted',3))
  expect(keys).toEqual([expect.any(String),keys[0]])
  expect(Object.keys(sessionStorage).filter(k=>k.startsWith('paperassist.statistics.request:'))).toHaveLength(0)
  fireEvent.change(question,{target:{value:'Study two'}})
  fireEvent.click(start)
  await waitFor(()=>expect(calls[2]).toBe('/api/v1/projects/p1/files/f1/analysis-plans'))
  expect(published).toHaveBeenCalledTimes(1)
})

it('records the single independent-observations declaration once for correlation and does not infer paired structure',async()=>{
  const {fetch}=launch(initialCorrelation(sheet,['C','A']))
  await screen.findByDisplayValue(saved.question)
  const check=screen.getByLabelText('每行代表一个独立观察单位')
  expect(check).toHaveProperty('checked',false)
  expect(screen.queryByLabelText('观察结构')).toBeNull()
  expect(screen.queryByLabelText('配对或重复测量关系')).toBeNull()
  expect(screen.getByRole('option',{name:'单调关系'})).toHaveProperty('disabled',true)
  fireEvent.click(check)
  fireEvent.click(screen.getByRole('button',{name:'开始分析'}))
  await waitFor(()=>expect(fetch.mock.calls.some(([url])=>url.endsWith('analysis-plans'))).toBe(true))
  const calls=fetch.mock.calls as unknown as [string,RequestInit][]
  const body=JSON.parse(String(calls.find(([url])=>url.endsWith('/analysis-plans'))![1].body))
  expect(body.research_request.observation_structure).toBe('independent')
  expect(body.selection.assumptions.independent_observations).toBe(true)
  await waitFor(()=>expect(screen.getByLabelText('计划方法')).toHaveProperty('disabled',false))
  fireEvent.click(screen.getByLabelText('每行代表一个独立观察单位'))
  method('paired_t')
  expect(screen.getByLabelText('观察结构')).toHaveProperty('value','unknown')
  expect(screen.getByRole('option',{name:'秩方法前提已核对'})).toHaveProperty('disabled',true)
  fireEvent.click(screen.getByLabelText('不同配对之间的观察单位相互独立'))
  expect(screen.getByLabelText('观察结构')).toHaveProperty('value','unknown')
  fireEvent.change(screen.getByLabelText('观察结构'),{target:{value:'paired'}})
  expect(screen.getByLabelText('配对或重复测量关系')).toBeTruthy()
})

const priorStudy={source,research:{...saved,study_design:'Longitudinal',observation_unit:'Participant',
  observation_structure:'paired' as const,relationship_description:'prior pairs',output_language:'en' as const,
  output_requirements:'prior requirements'}}
const nextSource:PreparedDatasetAnalysisSource={...source,dataset_id:'new-data',dataset_version:source.dataset_version+1}
function editStudy(next:PreparedDatasetAnalysisSource) {
  const fetch=vi.fn(async (url:string,init?:RequestInit)=>{throw new Error(String(init?.method)+url)})
  vi.stubGlobal('fetch',fetch)
  const draft=vi.fn()
  render(<WorkflowProvider stage="plan">
    <AnalysisPlanLauncher projectId="p1" fileId={next.file_id} source={next} setupRevision={3}
      savedStudy={priorStudy} selection={{...baseline,sheet_name:next.sheet_name}} disabled={false}
      onDraftChange={draft} onPublished={vi.fn()}/>
  </WorkflowProvider>)
  return {fetch,draft}
}

it('fills only missing study text on request and never migrates decisions to another preparation',async()=>{
  const {fetch,draft}=editStudy(nextSource)
  const question=screen.getByLabelText('研究问题')
  expect(question).toHaveProperty('value','')
  expect(screen.getByLabelText('研究设计')).toHaveProperty('value','')
  expect(screen.queryByLabelText('配对或重复测量关系')).toBeNull()
  fireEvent.change(question,{target:{value:'new outcome'}})
  fireEvent.change(screen.getByLabelText('研究人群'),{target:{value:'New cohort'}})
  const useStudy=screen.getByRole('button',{name:/沿用.*研究信息/})
  expect(useStudy.closest('.research-request-form')?.contains(question)).toBe(true)
  useStudy.focus()
  fireEvent.click(useStudy)
  expect(document.activeElement).toBe(question)
  expect(screen.getByLabelText('研究设计')).toHaveProperty('value','Longitudinal')
  expect(screen.getByLabelText('观察单位')).toHaveProperty('value','Participant')
  expect(screen.getByLabelText('研究人群')).toHaveProperty('value','New cohort')
  expect(question).toHaveProperty('value','new outcome')
  expect(screen.getByLabelText('观察结构')).toHaveProperty('value','unknown')
  expect(screen.getByLabelText('输出语言')).toHaveProperty('value','zh-CN')
  expect(screen.queryByRole('button',{name:/沿用.*研究信息/})).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
  expect(draft).toHaveBeenLastCalledWith(true)
  fireEvent.click(screen.getByRole('button',{name:'开始分析'}))
  await waitFor(()=>expect(fetch).toHaveBeenCalledTimes(1))
  const [url,init]=fetch.mock.calls[0]
  expect(url).toMatch(/analysis-plans$/)
  expect(JSON.parse(String(init?.body))).toMatchObject({dataset_id:'new-data',expected_setup_revision:3,
    selection:baseline,research_request:{...emptyResearchRequest(),question:'new outcome',population:'New cohort',
      study_design:'Longitudinal',observation_unit:'Participant'}})
})
it.each([{file_id:'other-file'},{structure_id:'different'},{source_sha256:'f'.repeat(64)},
    {sheet_index:source.sheet_index+1},{sheet_name:'Different'},{parser_version:'unrelated'},
    {dataset_id:source.dataset_id}])('does not offer study text across mismatched sources %s',change=>{
  editStudy({...nextSource,...change})
  expect(screen.queryByRole('button',{name:/沿用.*研究信息/})).toBeNull()
  expect(screen.getByLabelText('研究问题')).toHaveProperty('value','')
})

it.each([
  ['paired',['paired_t','wilcoxon']], ['comparison',['welch_t','mann_whitney_u','welch_anova','kruskal_wallis']],
  ['correlation',['pearson','spearman']], ['regression',['ols','logistic']], ['roc',['roc_auc']],
  ['survival',['kaplan_meier']],
] as const)('prioritizes the submitted Excel goal %s and never silently runs a previous descriptive setup',(key,methods)=>{
  const change=vi.fn(),draft=vi.fn(),fetch=vi.fn()
  vi.stubGlobal('fetch',fetch)
  render(<WorkflowProvider stage="setup" tableScope={'customer.analysis.excel_statistics.'+key}>
    <AnalysisPlanLauncher projectId="p1" fileId={source.file_id} source={source} setupRevision={3}
      initialSelection={baseline} savedStudy={{source,research:{...saved,observation_structure:'independent'}}}
      selection={baseline} disabled={false} onPublished={vi.fn()} onSelectionChange={change} onDraftChange={draft}/>
  </WorkflowProvider>)
  const picker=screen.getByRole('combobox',{name:'计划方法'}) as HTMLSelectElement
  expect(picker.value).toBe('')
  const groups=picker.querySelectorAll('optgroup')
  expect(groups).toHaveLength(2)
  expect(Array.from(groups[0].querySelectorAll('option'),o=>o.value)).toEqual(methods)
  expect(new Set(Array.from(picker.options,o=>o.value)).size).toBe(picker.options.length)
  expect(groups[1].querySelector('option[value="descriptive"]')).toBeTruthy()
  expect(screen.getByLabelText('研究人群')).toHaveProperty('value','Adults')
  expect(screen.getByLabelText('观察结构')).toHaveProperty('value','unknown')
  expect(screen.getByRole('button',{name:'开始分析'})).toHaveProperty('disabled',true)
  expect(draft).toHaveBeenLastCalledWith(true)
  expect(change).not.toHaveBeenCalled()
  method(methods[0])
  expect(change).toHaveBeenCalledWith(expect.objectContaining({method:methods[0]}))
  expect(screen.getByRole('button',{name:'开始分析'})).toHaveProperty('disabled',true)
  expect(fetch).not.toHaveBeenCalled()
})

it('keeps an already chosen paired method and direction for the same goal and version',()=>{
  const paired={...initialComparison(sheet,'wilcoxon'),before_column:'B',after_column:'C',pair_id_column:'A'}
  render(<WorkflowProvider stage="setup" tableScope="customer.analysis.excel_statistics.paired">
    <AnalysisPlanLauncher projectId="p1" fileId={source.file_id} source={source} setupRevision={3}
      initialSelection={paired} savedStudy={{source,research:{...saved,observation_structure:'paired',relationship_description:'Follow-up versus baseline'}}}
      fields={['A','B','C'].map(column=>({column,name:column,numeric:true}))}
      selection={baseline} disabled={false} onPublished={vi.fn()}/>
  </WorkflowProvider>)
  expect(screen.getByRole('combobox',{name:'计划方法'})).toHaveProperty('value','wilcoxon')
  expect(screen.getByLabelText('观察结构')).toHaveProperty('value','paired')
  expect(screen.getByLabelText('配对或重复测量关系')).toHaveProperty('value','Follow-up versus baseline')
  expect(screen.getByLabelText('配对 ID 列')).toHaveProperty('value','A')
  expect(screen.getByLabelText('前测量列')).toHaveProperty('value','B')
  expect(screen.getByLabelText('后测量列')).toHaveProperty('value','C')
})

it('keeps unpublished research and selections with their Excel goal on the same worksheet',()=>{
  const fetch=vi.fn()
  vi.stubGlobal('fetch',fetch)
  const open=(key?:string)=><WorkflowProvider stage="setup" tableScope={key && 'customer.analysis.excel_statistics.'+key}>
    <AnalysisPlanLauncher projectId="p1" fileId={source.file_id} source={source} setupRevision={3}
      initialSelection={baseline} savedStudy={{source,research:{...saved,study_design:'Longitudinal'}}}
      defaults={{question:'Project topic',output_language:'zh-CN'}}
      fields={['A','B','C'].map(column=>({column,name:column,numeric:true}))}
      selection={baseline} disabled={false} onPublished={vi.fn()}/>
  </WorkflowProvider>
  const editor=render(open('paired'))
  const fill=(label:string,value:string)=>fireEvent.change(screen.getByLabelText(label),{target:{value}})
  method('paired_t')
  fill('研究问题','Follow-up minus baseline')
  fill('观察结构','paired')
  fill('配对或重复测量关系','Two visits')
  fill('配对 ID 列','A')
  fill('输出要求（可选）','Paired differences')
  editor.rerender(open())
  editor.rerender(open('correlation'))
  expect(screen.getByLabelText('研究问题')).toHaveProperty('value','Project topic')
  expect(screen.getByLabelText('计划方法')).toHaveProperty('value','')
  expect(screen.getByLabelText('研究人群')).toHaveProperty('value','Adults')
  expect(screen.getByLabelText('研究设计')).toHaveProperty('value','Longitudinal')
  expect(screen.getByLabelText('观察结构')).toHaveProperty('value','unknown')
  expect(screen.queryByLabelText('配对或重复测量关系')).toBeNull()
  expect(screen.getByLabelText('输出要求（可选）')).toHaveProperty('value','')
  method('pearson')
  fill('研究问题','Correlation across participants')
  editor.rerender(open('paired'))
  expect(screen.getByLabelText('研究问题')).toHaveProperty('value','Follow-up minus baseline')
  expect(screen.getByLabelText('计划方法')).toHaveProperty('value','paired_t')
  expect(screen.getByLabelText('配对 ID 列')).toHaveProperty('value','A')
  expect(screen.getByLabelText('配对或重复测量关系')).toHaveProperty('value','Two visits')
  editor.rerender(open('correlation'))
  expect(screen.getByLabelText('计划方法')).toHaveProperty('value','pearson')
  expect(screen.getByLabelText('研究问题')).toHaveProperty('value','Correlation across participants')
  editor.rerender(open('descriptive'))
  expect(screen.getByLabelText('研究问题')).toHaveProperty('value',saved.question)
  expect(fetch).not.toHaveBeenCalled()
})

it('guards a hidden draft and never uses the saved question as a different goal without a project topic',()=>{
  const confirm=vi.fn(()=>false)
  vi.stubGlobal('confirm',confirm)
  let canLeave=()=>true
  const open=(key:string)=><AnalysisActivity onCanLeave={check=>{canLeave=check}}>
    <WorkflowProvider stage="setup" tableScope={'customer.analysis.excel_statistics.'+key}>
      <AnalysisPlanLauncher projectId="p1" fileId={source.file_id} source={source} setupRevision={3}
        initialSelection={baseline} savedStudy={{source,research:saved}}
        selection={baseline} disabled={false} onPublished={vi.fn()}/>
    </WorkflowProvider>
  </AnalysisActivity>
  const editor=render(open('paired'))
  expect(screen.getByLabelText('研究问题')).toHaveProperty('value','')
  expect(canLeave()).toBe(true)
  fireEvent.change(screen.getByLabelText('研究问题'),{target:{value:'Paired study'}})
  editor.rerender(open('descriptive'))
  expect(screen.getByLabelText('研究问题')).toHaveProperty('value',saved.question)
  expect(canLeave()).toBe(false)
  expect(confirm).toHaveBeenCalledTimes(1)
  editor.rerender(open('paired'))
  fireEvent.change(screen.getByLabelText('研究问题'),{target:{value:''}})
  expect(canLeave()).toBe(true)
})
