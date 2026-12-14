import {initialComparison} from '../analysis/analysisSelection'
import {emptyStatisticsRoles} from '../analysis/statisticsRoles'
import {STANDARD_REQUEST_TIMEOUT_MS} from '../../shared/api/requestTimeouts'
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import RequirementReview from './RequirementReview'
import {isRequirementReview} from './requirementsApi'
import fixture from './batch09ConfirmedFixture.json'
import {setLocale} from '../../shared/i18n'
const value=()=>{const v=structuredClone(fixture) as any;v.task.input_version.workflow_version='analysis_plan_v5';v.input_version.workflow_version='analysis_plan_v5';v.task.status='waiting_input';v.task.display_status='waiting_input';v.task.reason_code='input_required';v.check={rules_version:'analysis_plan_rules_v5',research_missing:['source_confirmation'],data_check:null,limitations:[]};v.wait_id='source-wait';v.result=null;v.source_reference={status:'ambiguous',references:[],evidence:[]};v.source_resolution=null;v.source_mapping=[{code:'F1',level:'file',name:'synthetic.xlsx'},{code:'S1',level:'sheet',name:v.source.sheet_name},{code:'D1',level:'dataset',name:'v1'}];return v}
afterEach(()=>{cleanup();vi.unstubAllGlobals();setLocale('zh-CN')})
it('sends a separate generation-bound source decision and never approves from that control',async()=>{
 const v=value();const fetch=vi.fn(async(url:string)=>url.endsWith('/source-decisions')?Response.json({...v.task,status:'queued',display_status:'queued',revision:v.task.revision+1,reason_code:'input_provided'}):Response.json(v));vi.stubGlobal('fetch',fetch)
 render(<RequirementReview projectId={v.task.project_id} taskId={v.task.id}/>)
 await screen.findByText('F1 ↔ synthetic.xlsx')
 expect(screen.queryByRole('button',{name:'确认并发布分析计划'})).toBeNull()
 const button=screen.getByRole('button',{name:'确认当前来源并重新检查'}) as HTMLButtonElement
 expect(button.disabled).toBe(true)
 fireEvent.change(screen.getByLabelText('来源澄清说明'),{target:{value:'此问题指当前整理版本。'}})
 fireEvent.click(button)
 await waitFor(()=>expect(fetch.mock.calls.filter(([url])=>url.endsWith('/source-decisions'))).toHaveLength(1))
 const call=(fetch.mock.calls as unknown as [string,RequestInit][]).find(([url])=>url.endsWith('/source-decisions'))!
 const body=JSON.parse(String(call[1].body));expect(body).toEqual({expected_task_revision:v.task.revision,input_version:v.input_version,checkpoint_id:v.checkpoint_id,wait_id:'source-wait',plan_revision:v.plan_revision,source_resolution:{confirmed:true,note:'此问题指当前整理版本。'}})
 expect(fetch.mock.calls.some(([url])=>url.endsWith('/decisions'))).toBe(false)
})
it('shows English source labels and keeps local names and aliases visible without hashes',async()=>{
 setLocale('en');const v=value();vi.stubGlobal('fetch',vi.fn(async()=>Response.json(v)))
 render(<RequirementReview projectId={v.task.project_id} taskId={v.task.id}/>)
 await screen.findByText('Independent source confirmation')
 expect(screen.getByText('F1 ↔ synthetic.xlsx')).toBeTruthy()
 expect(screen.getByLabelText('Source clarification')).toBeTruthy()
 expect(screen.queryByText(v.source.source_sha256)).toBeNull()
})


function readyReview() {
  const v = value()
  v.task.status = v.task.display_status = 'waiting_confirmation'
  v.task.reason_code = 'confirmation_required'
  v.source_reference = null
  v.source_resolution = {confirmed: true, note: '按已选整理版本执行'}
  v.check = {...structuredClone(fixture.check), rules_version: 'analysis_plan_rules_v5'}
  return v
}

it('applies the reviewed decisions and starts from the task page with no extra source picker', async () => {
  const v = readyReview()
  const fetch = vi.fn(async (url: string, _init?: RequestInit) => url.endsWith('/decisions')
    ? Response.json({...v.task, status: 'queued', display_status: 'queued', revision: v.task.revision + 1})
    : Response.json(v))
  vi.stubGlobal('fetch', fetch)
  render(<RequirementReview projectId={v.task.project_id} taskId={v.task.id}/>)
  const start = await screen.findByRole('button', {name: '按上述处理开始分析'})
  expect(screen.queryByRole('button', {name: '补充资料并重新检查'})).toBeNull()
  expect(screen.queryByLabelText('来源文件')).toBeNull()
  expect(fetch.mock.calls.some(([url]) => url.includes('/files'))).toBe(false)
  fireEvent.click(start)
  fireEvent.click(start)
  await waitFor(() => expect(fetch.mock.calls.filter(([url]) => url.endsWith('/decisions'))).toHaveLength(1))
  const init = fetch.mock.calls.find(([url]) => url.endsWith('/decisions'))![1]!
  expect(JSON.parse(String(init.body))).toMatchObject({
    operation: 'approve', run_after_publish: true, resolutions: v.resolutions, wait_id: v.wait_id,
    plan_revision: v.plan_revision, checkpoint_id: v.checkpoint_id,
  })
})

it('restores only the exact linked statistics task without showing disabled entry forms', async () => {
  const v = readyReview()
  v.task.status = v.task.display_status = 'succeeded'
  v.task.reason_code = v.wait_id = null
  v.result = {...fixture.result, schema_version: 5, workflow_version: 'analysis_plan_v5', check: v.check,
    rules_version: 'analysis_plan_rules_v5', source_resolution: v.source_resolution, source_reference: null}
  const input = {kind: 'statistics_compute', workflow_version: 'statistics_compute_v1', setup_revision: v.result.setup_revision,
    analysis_plan_id: v.result.id, output_language: v.research_request.output_language, source: v.source}
  v.statistics_task = {...v.task, task_type: 'statistics_compute', id: 'compute1', status: 'queued',
    display_status: 'queued', phase: 'compute', input_version: input, result_analysis_run_id: null, execution_receipt: null}
  const project = v.task.project_id
  expect(isRequirementReview(v, project)).toBe(true)
  for (const change of [{analysis_plan_id: 'other'}, {setup_revision: 99}, {source: null}]) {
    expect(isRequirementReview({...v, statistics_task: {...v.statistics_task, input_version: {...input, ...change}}}, project)).toBe(false)
  }
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(v)))
  render(<RequirementReview projectId={project} taskId={v.task.id}/>)
  const link = await screen.findByRole('link', {name: '查看统计任务与结果'})
  expect(link.getAttribute('href')).toBe('#project=' + project + '&section=tasks&view=result&task=compute1')
  expect(screen.queryByLabelText('研究问题')).toBeNull()
})

it('binds the revised selection and research to a fresh check only on explicit restart',async()=>{
  const v=readyReview()
  v.task.status=v.task.display_status='waiting_input'
  v.task.reason_code='input_required'
  v.run_after_check=true
  v.evidence_versions=[]
  v.origin_recommendation_ref=null
  v.check={...v.check,research_missing:['population'],data_check:null}
  v.research_request={...v.research_request,population:''}
  const started=vi.fn()
  const fetch=vi.fn(async (url:string,_init?:RequestInit)=>url.endsWith('/decisions')
    ? Response.json({...v.task,status:'queued',display_status:'queued',revision:v.task.revision+1,reason_code:'input_provided'})
    : Response.json(v))
  vi.stubGlobal('fetch',fetch)
  render(<RequirementReview projectId={v.task.project_id} taskId={v.task.id} onStart={started}/>)
  const button=await screen.findByRole('button',{name:'补充并开始分析'})
  expect(button).toHaveProperty('disabled',true)
  fireEvent.change(screen.getByLabelText('研究人群'),{target:{value:'Adults'}})
  fireEvent.click(button)
  fireEvent.click(button)
  await waitFor(()=>expect(started).toHaveBeenCalledTimes(1))
  const calls=fetch.mock.calls.filter(([url])=>url.endsWith('/decisions'))
  expect(calls).toHaveLength(1)
  expect(JSON.parse(String(calls[0][1]?.body))).toMatchObject({operation:'revise',run_after_check:true,
    plan_revision:v.plan_revision,selection:v.selection,resolutions:{},research_request:{population:'Adults'}})
})

it('loads the frozen worksheet field names only while editing the task outside its parent analysis',async()=>{
  const v=readyReview()
  const fetch=vi.fn(async (url:string)=>url.includes('/analysis-profile?')
    ? Response.json({sheet_name:v.source.sheet_name,row_count:12,warnings:[],columns:[
      {id:'C',name:'Concentration',can_be_numeric:true,can_be_group:true,unit:{status:'confirmed',value:'mg/L'}}]})
    : Response.json(v))
  vi.stubGlobal('fetch',fetch)
  render(<RequirementReview projectId={v.task.project_id} taskId={v.task.id}/>)
  const edit=await screen.findByRole('button',{name:'修改研究需求与字段'})
  expect(fetch.mock.calls.some(([url])=>url.includes('/analysis-profile?'))).toBe(false)
  fireEvent.click(edit)
  const col=await screen.findByRole('combobox',{name:'数值列'})
  expect(col.textContent).toContain('C · Concentration')
  expect(fetch.mock.calls.filter(([url])=>url.includes('/analysis-profile?'))).toHaveLength(1)
  const request=new URL(fetch.mock.calls.find(([url])=>url.includes('/analysis-profile?'))![0],'http://local')
  expect(request.searchParams.get('dataset_id')).toBe(v.source.dataset_id)
  expect(request.searchParams.get('sheet')).toBe(v.source.sheet_name)
  fireEvent.change(col,{target:{value:'C'}})
  expect(screen.getByLabelText('数值单位（可选）')).toHaveProperty('value','mg/L')
})

it('unlocks a timed-out decision and retries only the same body and key',async()=>{
  const v=readyReview()
  const posts:RequestInit[]=[]
  const fetch=vi.fn(async (url:string,init?:RequestInit)=>{
    if(!url.endsWith('/decisions'))return Response.json(v)
    posts.push(init!)
    if(posts.length===1)return new Promise<Response>(()=>{})
    return Response.json({...v.task,status:'queued',display_status:'queued',revision:v.task.revision+1})
  })
  vi.stubGlobal('fetch',fetch)
  const started=vi.fn()
  render(<RequirementReview projectId={v.task.project_id} taskId={v.task.id} onStart={started}/>)
  const run=await screen.findByRole('button',{name:'按上述处理开始分析'})
  vi.useFakeTimers()
  try {
    fireEvent.click(run)
    expect(run).toHaveProperty('disabled',true)
    await act(async()=>{await vi.advanceTimersByTimeAsync(STANDARD_REQUEST_TIMEOUT_MS)})
    expect(posts[0].signal?.aborted).toBe(true)
    expect(run).toHaveProperty('disabled',false)
    expect(screen.getByRole('alert')).toBeTruthy()
  } finally {vi.useRealTimers()}
  fireEvent.click(run)
  await waitFor(()=>expect(started).toHaveBeenCalledTimes(1))
  expect(posts).toHaveLength(2)
  expect(posts[1].headers).toEqual(posts[0].headers)
  expect(posts[1].body).toBe(posts[0].body)
})

it('reconnects a stopped plan read without resending decisions and clears data after access is lost', async () => {
 const review = value()
 let reads = 0
 const requests = vi.fn(async (url: string, init?: RequestInit) => {
   if (!url.endsWith('/analysis-plan')) return new Promise<Response>(() => {})
   expect(init?.method).not.toBe('POST')
   reads++
   if (reads === 1) return Response.json({}, { status: 503 })
   if (reads === 2) return Response.json(review)
   return Response.json({}, { status: 403 })
 })
 vi.stubGlobal('fetch', requests)
 vi.useFakeTimers()
 try {
   render(<RequirementReview projectId={review.task.project_id} taskId={review.task.id}/>)
   await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
   expect(reads).toBe(2)
   expect(screen.getByText('F1 ↔ synthetic.xlsx')).toBeTruthy()
   fireEvent.change(screen.getByLabelText('来源澄清说明'), {target:{value:'local draft'}})
   fireEvent.click(screen.getByRole('button',{name:'重新读取分析计划'}))
   await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
   expect(reads).toBe(3)
   expect(screen.queryByText('F1 ↔ synthetic.xlsx')).toBeNull()
   expect(screen.queryByLabelText('来源澄清说明')).toBeNull()
   expect(screen.getByRole('alert')).toBeTruthy()
 } finally { vi.useRealTimers() }
})

it('shows complete pairs and applies only the two unambiguous treatments on the requested run',async()=>{
  const v=readyReview()
  v.run_after_check=true
  v.resolutions={}
  v.selection={...initialComparison(v.source.sheet_name,'paired_t'),pair_id_column:'A',numeric_column:'D',
    data_roles:{...emptyStatisticsRoles(),structure:'paired_long',individual_id:'A',time:'C',endpoint:'D',time_order:['1.0','0.0']}}
  v.research_request={...v.research_request,observation_structure:'paired',relationship_description:'Two visits'}
  const data=v.check.data_check
  data.selection_check.valid_count=4
  data.issues[1].coordinates=['D7']
  data.issues[1].message='缺少另一时点或终点值的个体整对排除，不插补。'
  const posts:RequestInit[]=[]
  vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
    if(!url.endsWith('/decisions'))return Response.json(v)
    posts.push(init!)
    return Response.json({...v.task,status:'queued',display_status:'queued',revision:v.task.revision+1})
  }))
  render(<RequirementReview projectId={v.task.project_id} taskId={v.task.id}/>)
  const start=await screen.findByRole('button',{name:'按上述处理开始分析'})
  expect(screen.getByText(/本分析纳入 2 个完整对/)).toBeTruthy()
  expect(screen.queryByText('所选字段存在缺失值')).toBeNull()
  expect(screen.getByText('配对不完整')).toBeTruthy()
  expect(screen.getByText(/涉及的来源位置.*D7/)).toBeTruthy()
  expect(screen.getByText('保持单位未知')).toBeTruthy()
  expect(screen.getByText('仅纳入完整对，不插补')).toBeTruthy()
  expect(screen.queryByRole('combobox',{name:/处理/})).toBeNull()
  expect(start).toHaveProperty('disabled',false)
  expect(posts).toHaveLength(0)
  fireEvent.click(start)
  fireEvent.click(start)
  await waitFor(()=>expect(posts).toHaveLength(1))
  expect(JSON.parse(String(posts[0].body))).toMatchObject({operation:'approve',run_after_publish:true,
    resolutions:{'unit_unconfirmed:C':'unknown','selected_missing:all':'exclude_selected_missing'}})
})

it('asks once for an identical declared unit and records both column decisions on approval', async () => {
  const v = readyReview()
  v.run_after_check = true
  v.resolutions = {}
  const data = v.check.data_check
  data.selected_fields = ['C','D'].map((letter,i) => ({
    ...data.selected_fields[i], letter, name:i ? 'followup' : 'baseline',
    prepared_unit:{status:'unconfirmed',value:null}, declared_unit:{status:'label',value:'模拟分'},
  }))
  data.issues = ['C','D'].map(field => ({
    ...data.issues[0], id:'unit_unconfirmed:'+field, field, allowed_resolutions:['declare_label'],
  }))
  const posts: RequestInit[] = []
  vi.stubGlobal('fetch', vi.fn(async (url:string,init?:RequestInit) => {
    if (!url.endsWith('/decisions')) return Response.json(v)
    posts.push(init!)
    return Response.json({...v.task,status:'queued',display_status:'queued',revision:v.task.revision+1})
  }))
  render(<RequirementReview projectId={v.task.project_id} taskId={v.task.id}/>)
  const start = await screen.findByRole('button',{name:'按上述处理开始分析'})
  expect(start).toHaveProperty('disabled',true)
  expect(screen.getAllByRole('combobox',{name:/处理/})).toHaveLength(1)
  const select = screen.getByRole('combobox',{name:/C · baseline.*D · followup.*模拟分/})
  expect(select).toHaveProperty('value','')
  fireEvent.change(select,{target:{value:'declare_label'}})
  expect(start).toHaveProperty('disabled',false)
  expect(posts).toHaveLength(0)
  fireEvent.click(start)
  await waitFor(() => expect(posts).toHaveLength(1))
  expect(JSON.parse(String(posts[0].body))).toMatchObject({operation:'approve',run_after_publish:true,
    resolutions:{'unit_unconfirmed:C':'declare_label','unit_unconfirmed:D':'declare_label'}})
})

it('does not presume labels, small sample acceptance, or a choice between different treatments',async()=>{
  const v=readyReview()
  v.run_after_check=true
  v.resolutions={}
  const issues=v.check.data_check.issues
  issues[0].allowed_resolutions=['unknown','declare_label']
  issues.push({...issues[0],id:'small_sample:all',code:'small_sample',field:null,allowed_resolutions:['accept_partial_metrics']})
  issues.push({...issues[0],id:'unit_unconfirmed:D',field:'D',allowed_resolutions:['declare_label']})
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json(v)))
  render(<RequirementReview projectId={v.task.project_id} taskId={v.task.id}/>)
  const start=await screen.findByRole('button',{name:'按上述处理开始分析'})
  expect(start).toHaveProperty('disabled',true)
  expect(screen.getAllByRole('combobox',{name:/处理/})).toHaveLength(3)
  fireEvent.change(screen.getByLabelText('处理：单位未确认（C）'),{target:{value:'unknown'}})
  fireEvent.change(screen.getByLabelText('处理：单位未确认（D）'),{target:{value:'declare_label'}})
  expect(start).toHaveProperty('disabled',true)
  fireEvent.change(screen.getByRole('combobox',{name:/样本/}),{target:{value:'accept_partial_metrics'}})
  expect(start).toHaveProperty('disabled',false)
})
