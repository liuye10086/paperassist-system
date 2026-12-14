import {cleanup,render,screen,fireEvent,waitFor} from '@testing-library/react'
import {afterEach,describe,it,expect,vi} from 'vitest'
import {apiFetch} from '../../shared/api/client'
import BioAnalysisSetup from './BioAnalysisSetup'
import {capabilitiesFixture,rawFixture,recipeFixture,setupFixture} from './spatialFixtures'
import SingleCellSetup from './SingleCellSetup'

vi.mock('../../shared/api/client',()=>({apiFetch:vi.fn(),getApiUserId:()=> 'owner1',onApiSessionChanged:()=>()=>{}}))
afterEach(()=>{cleanup();vi.mocked(apiFetch).mockReset();sessionStorage.clear()})
const file={id:'internal-source-a',project_id:'p1',filename:'evidence.pdf',uploaded_at:'2026-12-03T01:00:00Z',size_bytes:254}
const initial={cell_labels:[],donor_design_confirmed:false,independence_basis:''}
const picker=()=>fireEvent.click(screen.getByRole('button',{name:'选择文件（可多选）'}))

describe('single cell evidence',()=>{
 it('keeps unknown labels and explicit donor confirmation independent of exploration',()=>{
  const change=vi.fn()
  render(<SingleCellSetup projectId="p1" value={{cell_labels:[],donor_design_confirmed:false,independence_basis:''}} onChange={change}/>)
  expect(screen.queryByText('仅保留组织内 spot')).toBeNull()
  expect(screen.getByText(/cell 仅用于探索/)).toBeTruthy()
  fireEvent.change(screen.getByLabelText('cluster 编号'),{target:{value:'0'}})
  fireEvent.click(screen.getByText('保存此 cluster 标签证据'))
  expect(change).toHaveBeenCalledWith(expect.objectContaining({cell_labels:[expect.objectContaining({cluster:'0',label:'unknown'})]}))
  expect(apiFetch).not.toHaveBeenCalled()
 })
 it('binds only selected project files and keeps marker, independent design and label decisions in the saved recipe',async()=>{
  const source={...rawFixture,parser_version:'single_cell_import_v1'}
  const recipe={...recipeFixture,raw_source:source,recipe_code:'single_cell_explore_v1',params:{...recipeFixture.params,...initial}}
  const files=[file,{...file,id:'internal-source-b',uploaded_at:'2026-11-01T01:00:00Z'},{...file,id:'other-project',project_id:'p2',filename:'private.xlsx'}]
  vi.mocked(apiFetch).mockImplementation(async(url,init)=>{
   if(url==='/api/v1/projects/p1/files')return Response.json(files)
   if(init?.method==='POST')return Response.json({...recipe,id:'recipe2',revision:2})
   if(url.includes('capabilities'))return Response.json({...capabilitiesFixture,raw_source:source})
   if(url.includes('research-designs'))return Response.json({items:[],total:0})
   return Response.json({...setupFixture,raw_source:source,current_recipe:recipe})
  })
  render(<BioAnalysisSetup projectId="p1" setupId="setup1" onNavigate={()=>{}}/>)
  fireEvent.change(await screen.findByLabelText('cluster 编号'),{target:{value:'4'}})
  fireEvent.change(screen.getByLabelText('细胞标签'),{target:{value:'Reviewed'}})
  fireEvent.change(screen.getByLabelText('判定依据'),{target:{value:'Checked against uploaded documentation'}})
  fireEvent.change(screen.getByLabelText('决定人'),{target:{value:'Reviewer'}})
  expect(screen.getByText('保存此 cluster 标签证据')).toHaveProperty('disabled',true)
  expect(screen.queryByLabelText(/依据文件 ID/)).toBeNull()
  picker()
  const older=await screen.findByRole('checkbox',{name:/evidence.pdf · 第 1 次上传/})
  expect(screen.getByRole('checkbox',{name:/evidence.pdf · 第 2 次上传/})).toBeTruthy()
  expect(document.body.textContent).not.toMatch(/private.xlsx|internal-source|other-project/)
  fireEvent.click(older)
  expect(screen.getByText('保存此 cluster 标签证据')).toHaveProperty('disabled',false)
  picker()
  expect(screen.getByText(/evidence.pdf · 第 1 次上传/)).toBeTruthy()
  fireEvent.change(screen.getByLabelText('marker 基因 ID（每行一个）'),{target:{value:'feature_A\nfeature_B'}})
  fireEvent.click(screen.getByText('保存此 cluster 标签证据'))
  fireEvent.click(screen.getByRole('button',{name:'保存新配方版本'}))
  await waitFor(()=>expect(vi.mocked(apiFetch).mock.calls.some(([url,init])=>url.endsWith('/recipes')&&init?.method==='POST')).toBe(true))
  const payload=vi.mocked(apiFetch).mock.calls.find(([url])=>url.endsWith('/recipes'))![1]!.body
  expect(JSON.parse(String(payload))).toMatchObject({recipe_code:'single_cell_explore_v1',params:{
   donor_design_confirmed:false,independence_basis:'',cell_labels:[{cluster:'4',label:'Reviewed',marker_ids:['feature_A','feature_B'],
    evidence_file_ids:['internal-source-b'],basis:'Checked against uploaded documentation',decided_by:'Reviewer'}]}})
 })
 it('keeps saved references on read failure and allows retry and explicit replacement',async()=>{
  const onChange=vi.fn()
  const existing={cluster:'1',label:'Reviewed',marker_ids:[],evidence_file_ids:['unavailable-key'],basis:'Reviewed',decided_by:'Reviewer'}
  vi.mocked(apiFetch).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(Response.json([file]))
  render(<SingleCellSetup projectId="p1" value={{...initial,cell_labels:[existing]}} onChange={onChange}/>)
  await screen.findByText(/暂不可用/)
  expect(document.body.textContent).not.toContain('unavailable-key')
  fireEvent.click(screen.getByText('编辑标签'))
  picker()
  fireEvent.click(screen.getByText('刷新文件列表'))
  const choice=await screen.findByRole('checkbox',{name:file.filename})
  expect(onChange).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button',{name:'移除 暂不可用'}))
  expect(screen.getByText('保存此 cluster 标签证据')).toHaveProperty('disabled',true)
  fireEvent.click(choice)
  fireEvent.click(screen.getByText('保存此 cluster 标签证据'))
  expect(onChange).toHaveBeenCalledWith({...initial,cell_labels:[{...existing,evidence_file_ids:[file.id]}]})
 })
 it('keeps multi-selection across pages and filters while enforcing the ten-file contract',async()=>{
  const onChange=vi.fn()
  const files=Array.from({length:12},(_,i)=>({...file,id:'k'+i,filename:'file'+i+'.pdf'}))
  vi.mocked(apiFetch).mockResolvedValueOnce(Response.json(files))
  render(<SingleCellSetup projectId="p1" value={initial} onChange={onChange}/>)
  fireEvent.change(screen.getByLabelText('cluster 编号'),{target:{value:'0'}})
  picker()
  const choices=await screen.findAllByRole('checkbox',{name:/file\d+\.pdf/})
  expect(choices).toHaveLength(10)
  choices.forEach(choice=>fireEvent.click(choice))
  fireEvent.click(screen.getByRole('button',{name:'下一页'}))
  expect(screen.getByRole('checkbox',{name:'file10.pdf'})).toHaveProperty('disabled',true)
  fireEvent.click(screen.getByRole('button',{name:'移除 file0.pdf'}))
  fireEvent.change(screen.getByRole('searchbox'),{target:{value:'FILE11'}})
  fireEvent.click(screen.getByRole('checkbox',{name:'file11.pdf'}))
  fireEvent.click(screen.getByText('保存此 cluster 标签证据'))
  expect(onChange.mock.calls[0][0].cell_labels[0].evidence_file_ids).toEqual([...files.slice(1,10).map(f=>f.id),'k11'])
 })
})
