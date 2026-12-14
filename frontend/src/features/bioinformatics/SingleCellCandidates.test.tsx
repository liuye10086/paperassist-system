import {afterEach,expect,it,vi} from 'vitest'
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {apiFetch} from '../../shared/api/client'
import {setLocale} from '../../shared/i18n'
import {SingleCellCandidateTask} from './SingleCellCandidates'
import {processedFixture} from './spatialFixtures'
import {BioSpatialMembers} from './BioSpatialShared'

vi.mock('../../shared/api/client',async importOriginal=>({...await importOriginal<typeof import('../../shared/api/client')>(),apiFetch:vi.fn(),getApiUserId:()=> 'owner',onApiSessionChanged:()=>()=>{}}))
afterEach(()=>{cleanup();vi.clearAllMocks();sessionStorage.clear();setLocale('zh-CN')})

const refs={items:[{reference_id:'monaco',available:true,species:'Homo sapiens',gene_id_type:'ensembl_gene_id'}]}
const run={id:'single',name:'SingleR',reference_id:'monaco',parent_processed_source:processedFixture.source,
 task:{id:'task',project_id:'p1',status:'succeeded'},result:null}
const sample={species_taxon_id:9606,basis:'Sample metadata, record 1'}
const panel=(id='processed1')=><SingleCellCandidateTask projectId="p1" onPublished={vi.fn()} result={{
 ...processedFixture,id,source:{...processedFixture.source,processed_dataset_version_id:id},
}}/>
const change=(name:string,value:string)=>fireEvent.change(screen.getByLabelText(name),{target:{value}})
const start=()=>screen.getByRole('button',{name:'运行 SingleR 候选注释'})
const posts=()=>vi.mocked(apiFetch).mock.calls.filter(([,init])=>init?.method==='POST')
const read=(url:string,status?:string)=>Response.json(url.endsWith('/bio-single-cell-references')?refs:{items:[],species_status:status})

it('keeps candidates, score matrix, reference and logs distinct from internal manifests',()=>{
 const members=['annotation_candidates','annotation_scores','annotation_reference','annotation_tool_logs','manifest'].map((key,i)=>({
  key,id:key,format:['tsv','tsv','json','txt','json'][i],size_bytes:42,sha256:'a'.repeat(64),download_url:'/api/v1/projects/p1/'+key,
 }))
 render(<BioSpatialMembers projectId="p1" members={members} jsonMemberKey="annotation_reference"/>)
 expect(screen.getAllByRole('link').map(a=>a.textContent)).toEqual(['SingleR 逐细胞候选.tsv','SingleR 标签分数矩阵.tsv','SingleR 参考信息.json','SingleR 运行日志.txt'])
})

it('prevents starting another run with the same active reference',async()=>{
 const running={...run,task:{...run.task,status:'running'}}
 vi.mocked(apiFetch).mockImplementation(async url=>url.endsWith('/single')?Response.json(running):
  url.endsWith('/annotation-runs')?Response.json({items:[running],species_status:'human'}):read(url,'human'))
 render(panel(processedFixture.id))
 await screen.findByRole('option',{name:/monaco/})
 change('本地参考','monaco')
 expect(start()).toHaveProperty('disabled',true)
 fireEvent.click(start())
 expect(posts()).toHaveLength(0)
})

it('requires the researcher to choose human and provide a nonblank source before submitting an undeclared sample',async()=>{
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>init?.method==='POST'?Response.json(run):
  url.endsWith('/single')?Response.json({...run,species_declaration:sample}):read(url,'undeclared'))
 render(panel())
 expect(await screen.findByLabelText('样本物种')).toHaveProperty('value','')
 change('本地参考','monaco')
 expect(start()).toHaveProperty('disabled',true)
 change('物种依据',sample.basis)
 expect(start()).toHaveProperty('disabled',true)
 change('物种依据','   ')
 change('样本物种','9606')
 expect(start()).toHaveProperty('disabled',true)
 expect(screen.getByLabelText('物种依据')).toHaveProperty('maxLength',500)
 change('物种依据','x'.repeat(501))
 expect(start()).toHaveProperty('disabled',true)
 change('物种依据','  '+sample.basis+' ')
 fireEvent.click(start())
 await waitFor(()=>expect(posts()).toHaveLength(1))
 expect(JSON.parse(String(posts()[0][1]?.body))).toMatchObject({reference_id:'monaco',parent_processed_source:processedFixture.source,species_declaration:sample})
 expect(await screen.findByText(/本次声明.*9606.*Sample metadata/)).toBeTruthy()
})

it('keeps the start action disabled until the species check is available and blocks incompatible species',async()=>{
 let finish!:(response:Response)=>void
 const pending=new Promise<Response>(resolve=>{finish=resolve})
 vi.mocked(apiFetch).mockImplementation(async url=>url.endsWith('/annotation-runs')?pending:Response.json(refs))
 render(panel())
 await screen.findByRole('option',{name:/monaco/})
 change('本地参考','monaco')
 expect(start()).toHaveProperty('disabled',true)
 await act(async()=>finish(Response.json({items:[],species_status:'incompatible'})))
 expect(screen.getByText(/已登记的样本物种.*仅支持人类/)).toBeTruthy()
 expect(screen.queryByLabelText('样本物种')).toBeNull()
 expect(start()).toHaveProperty('disabled',true)
 fireEvent.click(start())
 expect(posts()).toHaveLength(0)
})

it('does not leak species evidence, selected reference or submission errors across results',async()=>{
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>init?.method==='POST'?
  Response.json({detail:{code:'bio_annotation_species_invalid'}},{status:422}):read(url,'undeclared'))
 const {rerender}=render(panel())
 await screen.findByLabelText('样本物种')
 change('本地参考','monaco')
 change('样本物种','9606')
 change('物种依据',sample.basis)
 fireEvent.click(start())
 expect((await screen.findByRole('alert')).textContent).toMatch(/SingleR.*物种/)
 act(()=>setLocale('en'))
 expect(screen.getByRole('alert').textContent).toMatch(/SingleR.*species/)
 act(()=>setLocale('zh-CN'))
 rerender(panel('another'))
 expect(await screen.findByLabelText('样本物种')).toHaveProperty('value','')
 expect(screen.getByLabelText('物种依据')).toHaveProperty('value','')
 expect(screen.getByLabelText('本地参考')).toHaveProperty('value','')
 expect(screen.queryByRole('alert')).toBeNull()
 expect(start()).toHaveProperty('disabled',true)
})

it('does not infer a human sample from a reference or a response missing species status, and allows refresh',async()=>{
 let status:string|undefined
 vi.mocked(apiFetch).mockImplementation(async url=>read(url,status))
 render(panel())
 await screen.findByRole('option',{name:/monaco/})
 change('本地参考','monaco')
 expect(start()).toHaveProperty('disabled',true)
 expect(screen.getByText(/未取得样本物种状态/)).toBeTruthy()
 status='human'
 fireEvent.click(screen.getByRole('button',{name:'刷新参考与候选任务'}))
 await waitFor(()=>expect(start()).toHaveProperty('disabled',false))
 expect(screen.queryByText(/未取得样本物种状态/)).toBeNull()
 expect(posts()).toHaveLength(0)
})
