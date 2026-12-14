import {afterEach,expect,test,vi} from 'vitest'
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {isConfiguredFigure,isBoundExplanation} from './contracts'
import {isPresentation} from './presentation'
import FigureDescription from './FigureDescription'
import FigureWorkbench from './FigureWorkbench'
import {defaultConfig} from './config'
import {correlationResult} from '../analysis/correlationFixtures'
import {taskFixture} from '../tasks/taskFixtures'
import {setLocale} from '../../shared/i18n'

afterEach(()=>{cleanup();vi.unstubAllGlobals();setLocale('zh-CN')})
const source=correlationResult.source
const presentation={schema_version:3,axes:{x:{label:'Time',unit:''},y:{label:'Weight (kg)',unit:'kg'}},legend:{title:'',entries:[]},color_scale:null,abbreviations:[],statistical_notes:['Frozen statistical note.']}
const figure={schema_version:5,id:'figure-b07',analysis_run_id:correlationResult.id,file_id:'f1',setup_revision:2,source,source_sha256:source.source_sha256,sha256:'d'.repeat(64),figure_kind:'scatter',figure_config_version_id:'v1',language:'zh-CN' as const,title:'Frozen figure',caption:'Author caption. Frozen statistical note.',numbering_mode:'external',figure_number:null,verification:{status:'matched'},engine:{id:'openai_figure_workbench_v4'},presentation}
const explanation={schema_version:5,id:'explanation-b07',figure_id:figure.id,figure_sha256:figure.sha256,analysis_run_id:figure.analysis_run_id,language:'zh-CN',engine:{id:'figure_explanation_v5'},verification:{status:'references_checked'},sections:['purpose','data','methods','results','interpretation','paper_text'].map(key=>({key,title:key,text:'Preserved explanation',evidence:[{key:'data.valid',label:'Valid records',value:4}]})),limitations:[]}

test('B07 presentation accepts schema 3 while rejecting unknown and malformed metadata',()=>{
 expect(isPresentation(presentation)).toBe(true)
 for(const changed of [{schema_version:4},{schema_version:'3'},{axes:{...presentation.axes,y:{label:'Y',unit:1}}},{secret_path:'C:/private'}])expect(isPresentation({...presentation,...changed})).toBe(false)
})

test.each([1,2,3,4])('renderer v%i preserves its exact historical or B07 presentation pairing',renderer=>{
 for(const schema of [undefined,1,2,3,4]){
  const value={...figure,engine:{id:`openai_figure_workbench_v${renderer}`},presentation:schema===undefined?undefined:{...presentation,schema_version:schema}}
  const valid=renderer===1?(schema===undefined||schema===1):schema===renderer-1
  expect(isConfiguredFigure(value,source,'zh-CN',figure.analysis_run_id,'v1'),`renderer ${renderer}, presentation ${schema}`).toBe(valid)
 }
 expect(isConfiguredFigure({...figure,engine:{id:'openai_figure_workbench_v99'}},source,'zh-CN')).toBe(false)
})

test.each([undefined,1,2,3,4,5])('bound explanation engine %s keeps strict image hash, language and run binding',engine=>{
 const value={...explanation,engine:engine===undefined?undefined:{id:`figure_explanation_v${engine}`}}
 expect(isBoundExplanation(value,figure)).toBe(true)
 for(const changed of [{figure_sha256:'e'.repeat(64)},{figure_id:'other'},{analysis_run_id:'other'},{language:'en'},{schema_version:6},{engine:{id:'figure_explanation_v6'}},{sections:explanation.sections.slice(1)}])expect(isBoundExplanation({...value,...changed},figure)).toBe(false)
})

test.each(['zh-CN','en'] as const)('B07 full caption renders statistical notes and units once in %s',locale=>{
 setLocale(locale)
 // Narrow through the real guard, as the workspace and collection preview do.
 if(!isPresentation(presentation))throw new Error('B07 presentation must be readable')
 render(<FigureDescription title={figure.title} caption={figure.caption} presentation={presentation} number={7}/>)
 expect(document.body.textContent?.match(/Frozen statistical note\./g)).toHaveLength(1)
 expect(screen.getByText('Weight (kg)')).toBeTruthy()
 expect(document.body.textContent).not.toContain('(kg) (kg)')
 expect(document.body.textContent).not.toMatch(/schema_version|statistical_notes/)
})

test.each([3,4])('v3 figure with historical explanation v%i upgrades only after explicit external approval',async engine=>{
 const historicalFigure={...figure,engine:{id:'openai_figure_workbench_v3'},presentation:{...presentation,schema_version:2}}
 const historicalExplanation={...explanation,engine:{id:`figure_explanation_v${engine}`}}
 const frozen=JSON.stringify({historicalFigure,historicalExplanation})
 let queued=false
 const posts:string[]=[]
 const skills = {schema_version:1, instructions:'Use only verified statistical facts.',instructions_sha256:'d'.repeat(64),
  trace:{workflow:'statistical_explanation',workflow_version:'1.0.0',step:'explain_fixed_figure',
   tool:{id:'figure_explanation',version:'1.0.0'},manifest_sha256:'a'.repeat(64),
   skills:[{name:'statistical-reading',version:'1.0.0',sha256:'c'.repeat(64),resources:[]}]}}
 vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
  if(url.startsWith("/api/v1/ai/"))return Response.json({configured:true,model:"figure-model",token_cost_limit_micro_usd:2500})
  if(init?.method==='POST')posts.push(url)
  if(url.endsWith('/explanation-preview'))return Response.json({payload_sha256:'b'.repeat(64),payload:{figure_explanation_contract:5},requires_confirmation:true,
   ...(engine===4?{figure_binding:{id:figure.id,sha256:figure.sha256},skills_snapshot:skills,
    effective_instructions:'Keep six sections. Use only verified statistical facts.'}:{})})
  if(url.endsWith('/explanations')){expect(JSON.parse(String(init?.body)).external_processing).toEqual({payload_sha256:'b'.repeat(64),confirmed:true});queued=true;return Response.json({task:{...taskFixture,task_type:'figure_explanation',status:'queued',display_status:'queued',input_version:{kind:'dataset_analysis',source,setup_revision:2,output_language:'zh-CN'}}})}
  return Response.json({language:'zh-CN',available_kinds:['scatter'],fields:[],configurations:[{id:'c1',revision:1,version:{id:'v1',configuration_id:'c1',revision:1,config:defaultConfig('scatter','zh-CN'),source},projection:null,task:null,figure:historicalFigure,explanation:historicalExplanation,explanation_task:queued?{...taskFixture,task_type:'figure_explanation',status:'queued',display_status:'queued',input_version:{kind:'dataset_analysis',source,setup_revision:2,output_language:'zh-CN'}}:null}]})
 }))
 render(<FigureWorkbench base="/api/v1/projects/p1/files/f1" runId={figure.analysis_run_id} setupRevision={figure.setup_revision} source={source} language="zh-CN" resultType="correlation" mode="pair" disabled={false}/>)
 fireEvent.click(await screen.findByRole('button',{name:'预览新版六节解释外发材料'}))
 const generate=await screen.findByRole('button',{name:'生成新版六节解释'})
 await waitFor(()=>expect((generate as HTMLButtonElement).disabled).toBe(false))
 if(engine===4){
  expect(screen.queryByText(skills.instructions)).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'查看外发材料明细'}))
  expect(screen.getByText(skills.instructions)).toBeTruthy()
  expect(screen.getByText(/statistical-reading/)).toBeTruthy()
  expect(screen.getByRole('dialog').textContent).not.toMatch(/instructions_sha256|manifest_sha256|[a-f0-9]{64}/)
  fireEvent.click(screen.getByRole('button',{name:'关闭详情'}))
 }
 expect(posts).toHaveLength(1)
 expect(screen.queryByLabelText('已核对本次材料并同意外发与费用')).toBeNull()
 fireEvent.click(generate)
 await waitFor(()=>expect(posts).toHaveLength(2))
 expect(posts.every(url=>url.includes(`/figures/${figure.id}/`))).toBe(true)
 await waitFor(()=>expect((screen.getByRole('button',{name:'预览新版六节解释外发材料'}) as HTMLButtonElement).disabled).toBe(true))
 expect(screen.getAllByText('Preserved explanation')).toHaveLength(6)
 expect(JSON.stringify({historicalFigure,historicalExplanation})).toBe(frozen)
})

test.each([3,4])('v%i figure already carrying v5 does not offer another upgrade',async renderer=>{
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json({language:'zh-CN',available_kinds:['scatter'],fields:[],configurations:[{id:'c1',revision:1,version:{id:'v1',configuration_id:'c1',revision:1,config:defaultConfig('scatter','zh-CN'),source},projection:null,task:null,figure:{...figure,engine:{id:`openai_figure_workbench_v${renderer}`},presentation:{...presentation,schema_version:renderer-1}},explanation}]})))
 render(<FigureWorkbench base="/api/v1/projects/p1/files/f1" runId={figure.analysis_run_id} setupRevision={figure.setup_revision} source={source} language="zh-CN" disabled={false}/>)
 await screen.findByText('查看绑定此图的六节解释')
 expect(screen.queryByRole('button',{name:'预览新版六节解释外发材料'})).toBeNull()
 expect(screen.getAllByText('Preserved explanation')).toHaveLength(6)
})

test.each([[false,5],[true,5],[true,4]] as const)('local reuse follows the server v8 call fence (%s, v%i)',async (blocked,engine)=>{
 const config=defaultConfig('scatter','zh-CN')
 const current={id:'c1',revision:1,version:{id:'v1',configuration_id:'c1',revision:1,config,source},
  projection:null,task:null,figure,explanation:null,explanation_reuse_blocked:blocked,
  compatible_explanation_ids:[explanation.id]}
 const priorFigure={...figure,id:'prior',figure_config_version_id:'v2'}
 const prior={...current,id:'c2',compatible_explanation_ids:undefined,version:{...current.version,id:'v2',configuration_id:'c2'},
  figure:{...priorFigure,engine:{id:'openai_figure_workbench_v3'},presentation:{...presentation,schema_version:2}},
  explanation:{...explanation,figure_id:'prior',engine:{id:'figure_explanation_v'+engine}},explanation_reuse_blocked:false}
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json({language:'zh-CN',available_kinds:['scatter'],
  fields:[],configurations:[current,prior]})))
 render(<FigureWorkbench base="/api/v1/projects/p1/files/f1" runId={figure.analysis_run_id} setupRevision={figure.setup_revision} source={source}
  language="zh-CN" disabled={false}/>)
 await screen.findByText('查看绑定此图的六节解释')
 expect(!!screen.queryByRole('button',{name:'复用兼容六节解释'})).toBe(!blocked||engine!==5)
})

test.each([200,409])('a verified style-only explanation runs locally without a paid fallback (%i)',async status=>{
 const config=defaultConfig('scatter','zh-CN')
 const projection={id:'p1',config_version_id:'v0',sha256:'e'.repeat(64),result:{}}
 const sourceId='source-explanation'
 const prior={id:'c1',revision:1,version:{id:'v0',configuration_id:'c1',revision:1,config,source},
  projection,task:null,figure:{...figure,id:'prior',figure_config_version_id:'v0',sha256:'f'.repeat(64)},
  explanation:{...explanation,id:sourceId,figure_id:'prior',figure_sha256:'f'.repeat(64)}}
 const urls:string[]=[]
 const bodies:unknown[]=[]
 let bound=false
 vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
  const path=String(input)
  urls.push(path)
  if(path.endsWith('/versions/v1/reuse-explanation')){
   bodies.push(JSON.parse(String(init?.body)))
   bound=status===200
   return Response.json(bound?explanation:{detail:{code:'task_source_conflict'}},{status})
  }
  if(!path.endsWith('/figure-workbench'))return Response.json({configured:false})
  const current={...prior,revision:2,version:{...prior.version,id:'v1',revision:2},figure,
   explanation:bound?explanation:null,reusable_explanation_id:bound?undefined:sourceId}
  return Response.json({language:'zh-CN',available_kinds:['scatter'],fields:[],
   configurations:[{...current,versions:[current,prior]}]})
 }))
 render(<FigureWorkbench base="/api/v1/projects/p1/files/f1" runId={figure.analysis_run_id} setupRevision={figure.setup_revision}
  source={source} language="zh-CN" disabled={false}/>)
 const open=await screen.findByRole('button',{name:'查看六节解释'})
 expect(screen.queryByRole('button',{name:'生成六节解释'})).toBeNull()
 expect(screen.queryByRole('button',{name:'复用兼容六节解释'})).toBeNull()
 expect(bodies).toHaveLength(0)
 fireEvent.click(open)
 fireEvent.click(open)
 if(status===200){
  await screen.findByText('查看绑定此图的六节解释')
  expect(screen.getAllByText('Preserved explanation')).toHaveLength(6)
 }else{
  await screen.findByRole('alert')
  expect(screen.queryByText('查看绑定此图的六节解释')).toBeNull()
 }
 expect(bodies).toEqual([{source_explanation_id:sourceId}])
 expect(urls.filter(url=>!url.endsWith('/figure-workbench'))).toEqual([
  expect.stringMatching(/\/versions\/v1\/reuse-explanation$/)])
})

test('choosing a matching interpretation binds the selected revision instead of the first match',async()=>{
 const config=defaultConfig('scatter','zh-CN')
 const projection={id:'p1',config_version_id:'v0',sha256:'e'.repeat(64),result:{}}
 const version={id:'v1',configuration_id:'c1',revision:3,config,source}
 const target={id:'c1',revision:3,version,projection,task:null,figure,explanation:null,
  compatible_explanation_ids:['other-2','other-1']}
 const history=[2,1].map(revision=>{
  const id='old-'+revision
  return {...target,revision,version:{...version,id,revision},compatible_explanation_ids:undefined,
   figure:{...figure,id,figure_config_version_id:id},explanation:{...explanation,id:'other-'+revision,figure_id:id,
    sections:explanation.sections.map(s=>({...s,text:'Analysis '+revision+' '+s.key}))}}
 })
 const sent:unknown[]=[]
 vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
  if(String(input).endsWith('/versions/v1/reuse-explanation')){
   sent.push(JSON.parse(String(init?.body)))
   return Response.json(explanation)
  }
  if(String(input).endsWith('/explanation-config'))return Response.json({configured:false})
  return Response.json({language:'zh-CN',available_kinds:['scatter'],fields:[],
   configurations:[{...target,versions:[target,...history]}]})
 }))
 render(<FigureWorkbench base="/api/v1/projects/p1/files/f1" runId={figure.analysis_run_id} setupRevision={figure.setup_revision}
  source={source} language="zh-CN" disabled={false}/>)
 const second=await screen.findByRole('button',{name:/配置版本 1.*Analysis 1 results/})
 expect(screen.getByRole('button',{name:/配置版本 2.*Analysis 2 results/})).toBeTruthy()
 expect(sent).toEqual([])
 fireEvent.click(second)
 await waitFor(()=>expect(sent).toEqual([{source_explanation_id:'other-1'}]))
})
