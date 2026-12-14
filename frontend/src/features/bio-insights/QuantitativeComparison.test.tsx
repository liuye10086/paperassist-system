import {useState} from 'react'
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {apiFetch} from '../../shared/api/client'
import ComparisonSetup from './ComparisonSetup'
import {buildPlan,planIssues} from './state'
import {defaultBulkConfig,defaultQuantitativeConfig,readQuantitativeSamples,type SampleContrast} from './quantitative'
import type {Config,Source} from './contracts'
vi.mock('../../shared/api/client',()=>({apiFetch:vi.fn(),getApiUserId:()=> 'owner',onApiSessionChanged:()=>()=>{}}))
afterEach(()=>{cleanup();vi.clearAllMocks()})
const sources:Source[]=[{source_kind:'bio_processed_dataset_version',source_id:'p1',role:'processed',sha256:'a'.repeat(64),locator:{kind:'object'}}]
it('binds batch exclusions to each processed version without manual identifiers',()=>{
 const fixed=['11111111','22222222'].map((prefix,index)=>({...sources[0],title:'Study / processed '+prefix,source_id:prefix+'-0000-42af-b123-000000000000',sha256:String(index+1).repeat(64)}))
 let current:Config=defaultQuantitativeConfig()
 function Harness(){
  const [config,set]=useState(current)
  return <ComparisonSetup projectId="proj" config={config} sources={fixed} onChange={next=>{current=next;set(next)}}/>
 }
 render(<Harness/>)
 const [first,second]=screen.getAllByLabelText(/每行填写样本 ID 和排除原因/)
 fireEvent.change(first,{target:{value:'T1|failed QC\nT2|duplicate|repeat'}})
 fireEvent.blur(first)
 fireEvent.change(second,{target:{value:'T1|not eligible'}})
 expect(current.excluded_samples).toEqual([
  {processed_version_id:fixed[0].source_id,sample_id:'T1',reason:'failed QC'},
  {processed_version_id:fixed[0].source_id,sample_id:'T2',reason:'duplicate|repeat'},
  {processed_version_id:fixed[1].source_id,sample_id:'T1',reason:'not eligible'},
 ])
 expect(document.body.textContent).not.toMatch(/processed 11111111|processed 22222222/)
 expect(first).toHaveProperty('value','T1|failed QC\nT2|duplicate|repeat')
})
it('freezes exact sample IDs and leaves biological independence unconfirmed',async()=>{
 vi.mocked(apiFetch).mockResolvedValue(Response.json({items:[{sample_id:'T1',condition:'treated',retained:true},{sample_id:'T2',condition:'treated',retained:false},{sample_id:'C1',condition:'control',retained:true}],total:3,observation_level:'sample'}))
 let current:Config=defaultQuantitativeConfig();function Harness(){const[c,set]=useState(current);return <ComparisonSetup projectId="proj" config={c} sources={sources} onChange={next=>{current=next;set(next)}}/>}
 render(<Harness/>);fireEvent.click(screen.getByText('读取完整固定样本'));await screen.findByText('已读取 3 个固定样本。')
 fireEvent.change(screen.getByLabelText('样本分组值'),{target:{value:'treated'}});fireEvent.click(screen.getByText('加入当前组'))
 expect((current.contrasts as SampleContrast[])[0].groups[0].sample_keys).toEqual([{processed_version_id:'p1',sample_id:'T1'}]);expect(current.independence_confirmed).toBe(false)
 expect(screen.queryByText(/spot/)).toBeNull();expect(JSON.stringify(buildPlan('test',current,sources,0,'draft'))).not.toContain('barcode')
})
it('changes methods and group count explicitly while preserving the full family',()=>{
 let current:Config=defaultQuantitativeConfig();function Harness(){const[c,set]=useState(current);return <ComparisonSetup projectId="proj" config={c} sources={sources} onChange={next=>{current=next;set(next)}}/>}
 render(<Harness/>);fireEvent.change(screen.getByLabelText('样本比较设计'),{target:{value:'multiple'}})
 expect(current.method).toBe('welch_anova');expect((current.contrasts as SampleContrast[])[0].groups).toHaveLength(3)
 fireEvent.click(screen.getByText('添加比较（最多 10 个）'))
 expect(buildPlan('test',current,sources,0,'draft').config.family_contrast_ids).toEqual(['contrast_1','contrast_2'])
 fireEvent.change(screen.getByLabelText('定量统计路径'),{target:{value:'bulk_counts'}})
 expect(current).toMatchObject({mode:'bulk_counts',method:'deseq2_wald',analysis_layer:'raw_counts',design:'multiple',inference_unit:'biological',size_factor_method:'ratio'})
 expect((current.contrasts as SampleContrast[]).every(c=>c.groups.length===2)).toBe(true)
})
it('keeps bulk pairwise multi-contrast design and exposes structured covariates',()=>{
 let current:Config=defaultQuantitativeConfig();function Harness(){const[c,set]=useState(current);return <ComparisonSetup projectId="proj" config={c} sources={sources} onChange={next=>{current=next;set(next)}}/>}
 render(<Harness/>);fireEvent.change(screen.getByLabelText('定量统计路径'),{target:{value:'bulk_counts'}});fireEvent.change(screen.getByLabelText('样本比较设计'),{target:{value:'multiple'}})
 expect(current).toMatchObject({mode:'bulk_counts',design:'multiple',method:'deseq2_wald'});expect((current.contrasts as SampleContrast[])[0].groups).toHaveLength(2)
 expect(screen.getByText('添加协变量')).toBeTruthy();fireEvent.click(screen.getByText('添加协变量'))
 expect((current.covariates as {field:string}[])).toHaveLength(1)
})
it('keeps existing Bulk rationale and manually selected samples when reading the fixed source',async()=>{
 const config:Config={...defaultBulkConfig(),design_basis:'Comparison protocol',independence_basis:'Donor records',
  namespace:'ensembl_gene_id',reference_version:'locked',species_taxon_id:9606,
  contrasts:[{contrast_id:'contrast_1',name:'Reviewed selection',groups:[
   {label:'treated',sample_keys:[{processed_version_id:'p1',sample_id:'T1'}]},
   {label:'control',sample_keys:[{processed_version_id:'p1',sample_id:'C1'}]},
  ]}]}
 const onChange=vi.fn()
 vi.mocked(apiFetch).mockResolvedValue(Response.json({items:[
  {sample_id:'T1',condition:'treated',retained:true},{sample_id:'T2',condition:'treated',retained:true},
  {sample_id:'C1',condition:'control',retained:true},
 ],total:3,observation_level:'sample',scale:{namespace:'ensembl_gene_id',reference_version:'locked',species_taxon_id:9606}}))
 render(<ComparisonSetup projectId="proj" config={config} sources={sources} onChange={onChange} bulkForm="basic"/>)
 expect(screen.getByRole('textbox',{name:'样本设计与比较依据'})).toHaveProperty('value','Comparison protocol')
 expect(screen.getByRole('textbox',{name:'独立性确认依据'})).toHaveProperty('value','Donor records')
 fireEvent.click(screen.getByRole('button',{name:'读取固定样本'}))
 await screen.findByRole('option',{name:'treated · 2 个样本'})
 expect(screen.getByRole('combobox',{name:'分子组（比较组）'})).toHaveProperty('value','treated')
 expect(screen.getByRole('option',{name:'treated · 1 个样本',selected:true})).toBeTruthy()
 expect(onChange).not.toHaveBeenCalled()
})
it('allows unknown mixed-species identifiers without claiming a biological replicate',()=>{
 const c:Config={...defaultQuantitativeConfig(),namespace:'protein_label',reference_version:'MSstats-DDARawData',species_taxon_id:null,inference_unit:'technical'}
 expect(planIssues(c)).toEqual([]);expect(c.technical_exploration_confirmed).toBe(false)
})
it('rejects spatial rows and duplicate sample keys instead of aliasing them',async()=>{
 vi.mocked(apiFetch).mockResolvedValueOnce(Response.json({items:[{barcode:'A'}],total:1,observation_level:'spot'}))
 await expect(readQuantitativeSamples('p',sources,new AbortController().signal)).rejects.toThrow()
 vi.mocked(apiFetch).mockResolvedValueOnce(Response.json({items:[{sample_id:'A'},{sample_id:'A'}],total:2,observation_level:'sample'}))
 await expect(readQuantitativeSamples('p',sources,new AbortController().signal)).rejects.toThrow()
})
it('reads every source page and keeps repeated sample names in separate versions distinct',async()=>{
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(String(url).includes('page=2')?{items:[{sample_id:'B'}],total:1001,observation_level:'sample'}:String(url).includes('/p1/')?{items:Array.from({length:1000},(_,i)=>({sample_id:`A${i}`})),total:1001,observation_level:'sample'}:{items:[{sample_id:'A0'}],total:1,observation_level:'sample'}))
 const rows=await readQuantitativeSamples('p',[...sources,{...sources[0],source_id:'p2'}],new AbortController().signal)
 expect(rows).toHaveLength(1002);expect(rows.slice(-2).map(r=>[r.processed_version_id,r.sample_id])).toEqual([['p1','B'],['p2','A0']]);expect(vi.mocked(apiFetch)).toHaveBeenCalledTimes(3)
})

it('loads samples on entering a quantitative comparison and rejects late pages from a replaced source',async()=>{
 let resolveOld!:(r:Response)=>void
 vi.mocked(apiFetch).mockImplementation(async url=>url.includes('/p1/')
  ?new Promise<Response>(resolve=>{resolveOld=resolve})
  :Response.json({items:[{sample_id:'new',condition:'new-condition',retained:true}],total:1,observation_level:'sample'}))
 const props={projectId:'p',config:defaultQuantitativeConfig(),onChange:vi.fn()}
 const view=render(<ComparisonSetup {...props} sources={sources}/>)
 await waitFor(()=>expect(resolveOld).toBeTypeOf('function'))
 view.rerender(<ComparisonSetup {...props} sources={[{...sources[0],source_id:'p2'}]}/>)
 await screen.findByText('已读取 1 个固定样本。')
 await act(async()=>resolveOld(Response.json({items:[{sample_id:'old',condition:'old-condition',retained:true}],total:1,observation_level:'sample'})))
 await waitFor(()=>expect(screen.getByRole('option',{name:'new-condition'})).toBeTruthy())
 expect(screen.queryByRole('option',{name:'old-condition'})).toBeNull()
 expect(vi.mocked(apiFetch)).toHaveBeenCalledTimes(2)
 expect(props.onChange).not.toHaveBeenCalled()
})
