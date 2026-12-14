import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {useState} from 'react'
import {afterEach,expect,it,vi} from 'vitest'
import SingleCellComparisonSetup from './SingleCellComparisonSetup'
import {bindSingleCellSources,defaultSingleCellComposition,defaultSingleCellDE} from './singleCellComparison'
import {apiFetch} from '../../shared/api/client'
import type {Config,Contrast,Source} from './contracts'
vi.mock('../../shared/api/client',()=>({apiFetch:vi.fn(),getApiUserId:()=> 'owner',onApiSessionChanged:()=>()=>{}}))
afterEach(cleanup)
const sources:Source[]=[{source_kind:'bio_processed_dataset_version',source_id:'p',role:'processed',sha256:'a'.repeat(64),locator:{kind:'object'}},{source_kind:'bio_annotation_version',source_id:'ann',role:'annotation',sha256:'b'.repeat(64),locator:{kind:'object'}}]
it('binds only unambiguous sources and invalidates decisions on a new fixed annotation',()=>{
 const config=bindSingleCellSources(defaultSingleCellDE(),sources)
 expect(config.single_cell_selection).toMatchObject({processed_source_id:'p',annotation_source_id:'ann',labels_confirmed:false})
 const replacement={...sources[1],source_id:'ann-2'}
 expect(bindSingleCellSources(defaultSingleCellComposition(),[...sources,replacement])).toMatchObject({processed_source_id:'p',annotation_source_id:''})
 const previous={...config,single_cell_selection:{processed_source_id:'p',annotation_source_id:'ann',label_ids:['CD4'],labels_confirmed:true,label_basis:'original'},mapping_confirmed:true,independence_confirmed:true}
 expect(bindSingleCellSources(previous,[sources[0],replacement])).toMatchObject({
  single_cell_selection:{annotation_source_id:'ann-2',label_ids:[],labels_confirmed:false,label_basis:''},
  mapping_confirmed:false,independence_confirmed:false
 })
})

function setup(composition:boolean,singleCondition=false){
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(String(url).includes('/bio_annotation_version/')?{items:[{barcode:'a',status:'assigned',label_id:'T'},{barcode:'b',status:'assigned',label_id:'B'},{barcode:'c',status:'assigned',label_id:'T'},{barcode:'u',status:'unknown',label_id:null}],total:4,processed_dataset_version_id:'p'}:{items:[{barcode:'a',retained:true,condition:singleCondition?'healthy':'stim',donor:'d1'},{barcode:'b',retained:true,condition:singleCondition?'healthy':'stim',donor:'d2'},{barcode:'c',retained:true,condition:singleCondition?'healthy':'ctrl',donor:'d1'},{barcode:'u',retained:true,condition:singleCondition?'healthy':'ctrl',donor:null}],total:4,observation_level:'cell'}))
 return renderSetup(composition)
}
function renderSetup(composition:boolean,fixedSources=sources){
 let latest:Config=composition?defaultSingleCellComposition():defaultSingleCellDE()
 function Harness(){const[config,setConfig]=useState(latest);return <SingleCellComparisonSetup projectId="project" sources={fixedSources} config={config} onChange={c=>{latest=c;setConfig(c)}}/>}
 render(<Harness/>);return()=>latest
}

function loadAnnotation(id='ann'){
 fireEvent.change(screen.getByLabelText('固定单细胞处理版本'),{target:{value:'p'}})
 fireEvent.change(screen.getByLabelText('固定人工注释版本'),{target:{value:id}})
 fireEvent.click(screen.getByRole('button',{name:'读取细胞、标签与供者'}))
}

function mockFixedAnnotations(annotations:Record<string,{name:string;version:number;processed:string;id?:string;labels:{id:string;name:string}[];items:{barcode:string;status:string;label_id:string}[]}>){
 vi.mocked(apiFetch).mockImplementation(async url=>{
  const id=String(url).match(/\/bio_annotation_version\/([^/]+)/)?.[1]
  if(id){const {name,version,processed,id:returnedId,labels,items}=annotations[id];return Response.json({items,total:items.length,processed_dataset_version_id:processed,annotation_version:{id:returnedId??id,name,version,labels}})}
  return Response.json({items:[{barcode:'a',retained:true,condition:'stim',donor:'d1'},{barcode:'b',retained:true,condition:'ctrl',donor:'d1'},{barcode:'c',retained:true,condition:'ctrl',donor:'d2'}],total:3,observation_level:'cell'})
 })
}

it('shows the exact archived label name and revision and still freezes using the assigned ID',async()=>{
 const labelId='e8580de1-4c94-4e3f-b27c-80d6f7de255b'
 mockFixedAnnotations({ann:{name:'GSE96583 作者注释',version:2,processed:'p',labels:[{id:labelId,name:'CD4 T cells'},{id:'uncertain',name:'Uncertain T'}],items:[{barcode:'a',status:'assigned',label_id:labelId},{barcode:'b',status:'assigned',label_id:labelId},{barcode:'c',status:'uncertain',label_id:'uncertain'}]}})
 const config=renderSetup(false)
 loadAnnotation()
 fireEvent.click(await screen.findByRole('checkbox',{name:'CD4 T cells'}))
 expect(screen.getByText('固定人工注释版本 · GSE96583 作者注释 · 第 2 版')).toBeTruthy()
 expect(screen.queryByRole('checkbox',{name:labelId})).toBeNull()
 expect(screen.queryByRole('checkbox',{name:'Uncertain T'})).toBeNull()
 fireEvent.change(screen.getByLabelText('统计路径'),{target:{value:'donor_paired'}})
 fireEvent.change(screen.getByLabelText('分子条件'),{target:{value:'stim'}})
 fireEvent.change(screen.getByLabelText('分母条件'),{target:{value:'ctrl'}})
 fireEvent.click(screen.getByRole('button',{name:'固定同类型条件交集'}))
 expect(config()).toMatchObject({mode:'donor_paired',single_cell_selection:{annotation_source_id:'ann',label_ids:[labelId]}})
 expect((config().contrasts as Contrast[])[0].numerator.observation_keys).toEqual([{processed_version_id:'p',barcode:'a'}])
 expect((config().contrasts as Contrast[])[0].denominator.observation_keys).toEqual([{processed_version_id:'p',barcode:'b'}])
 fireEvent.click(screen.getByLabelText('研究者已确认所选标签身份'))
 fireEvent.click(screen.getByLabelText('供者与条件映射已人工核对'))
 fireEvent.click(screen.getByLabelText('独立供者及配对依据已确认'))
 fireEvent.click(screen.getByRole('checkbox',{name:'CD4 T cells'}))
 expect(config()).toMatchObject({single_cell_selection:{labels_confirmed:false},mapping_confirmed:false,independence_confirmed:false})
 expect((config().contrasts as Contrast[])[0].numerator.observation_keys).toEqual([])
})

it('distinguishes duplicate labels and reveals their exact identifiers on demand',async()=>{
 const first='e8580de1-4c94-4e3f-b27c-80d6f7de255b',second='f899879a-7b97-4b4b-a84e-04195e9f2ebf'
 mockFixedAnnotations({ann:{name:'Review',version:1,processed:'p',labels:[{id:first,name:'CD4 T cells'},{id:second,name:'CD4 T cells'},{id:'b-cell-id',name:'B cells'}],items:[{barcode:'a',status:'assigned',label_id:first},{barcode:'b',status:'assigned',label_id:second},{barcode:'c',status:'assigned',label_id:'b-cell-id'}]}})
 const config=renderSetup(false)
 loadAnnotation()
 expect(await screen.findByRole('checkbox',{name:'CD4 T cells · 1'})).toBeTruthy()
 expect(screen.queryByText(first)).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'核对同名标签'}))
 expect(screen.queryByText(first)).toBeNull()
 expect(screen.queryByText(second)).toBeNull()
 expect(screen.getByRole('heading',{name:'CD4 T cells · 1 · 细胞数 1'}).parentElement?.textContent).toContain('a')
 expect(screen.getByRole('heading',{name:'CD4 T cells · 2 · 细胞数 1'}).parentElement?.textContent).toContain('b')
 fireEvent.click(screen.getByRole('button',{name:'关闭详情'}))
 fireEvent.click(screen.getByRole('checkbox',{name:'CD4 T cells · 2'}))
 expect(screen.getByRole('checkbox',{name:'B cells'})).toBeTruthy()
 expect(config().single_cell_selection).toMatchObject({label_ids:[second]})
})

it('clears prior label choices on source change and excludes names from an annotation on a different processing version',async()=>{
 const assigned={labels:[{id:'T',name:'CD4 T cells'}],items:[{barcode:'a',status:'assigned',label_id:'T'}]}
 mockFixedAnnotations({ann:{...assigned,name:'Matching review',version:1,processed:'p'},foreign:{...assigned,name:'Other review',version:2,processed:'another-process'}})
 const config=renderSetup(false,[...sources,{...sources[1],source_id:'foreign'}])
 loadAnnotation()
 fireEvent.click(await screen.findByRole('checkbox',{name:'CD4 T cells'}))
 loadAnnotation('foreign')
 expect(screen.queryByRole('checkbox',{name:'CD4 T cells'})).toBeNull()
 expect(config().single_cell_selection).toMatchObject({annotation_source_id:'foreign',label_ids:[]})
 await waitFor(()=>expect(screen.queryByRole('status')).toBeNull())
 expect(screen.queryByText(/Other review/)).toBeNull()
 expect(screen.queryByRole('checkbox',{name:'CD4 T cells'})).toBeNull()
})
it('can customize or restore the automatic composition PNG size',()=>{
 const latest=setup(true)
 fireEvent.click(screen.getByLabelText('自定义 PNG 尺寸'))
 fireEvent.change(screen.getByLabelText('分辨率（DPI）'),{target:{value:'100'}})
 expect(latest().plot_size).toEqual({width_inches:7,height_inches:5,dpi:100})
 fireEvent.click(screen.getByLabelText('自定义 PNG 尺寸'))
 expect(latest()).not.toHaveProperty('plot_size')
})
it('shows all denominator categories and remains descriptive without confirmed labels',async()=>{
 const config=setup(true)
 fireEvent.change(screen.getByLabelText('固定单细胞处理版本'),{target:{value:'p'}})
 fireEvent.change(screen.getByLabelText('固定人工注释版本'),{target:{value:'ann'}})
 fireEvent.click(screen.getByRole('button',{name:'读取细胞、标签与供者'}))
 await screen.findByRole('checkbox',{name:'T'})
 fireEvent.click(screen.getByRole('checkbox',{name:'T'}))
 fireEvent.change(screen.getByLabelText('分子条件'),{target:{value:'stim'}})
 fireEvent.change(screen.getByLabelText('分母条件'),{target:{value:'ctrl'}})
 expect(screen.getByText(/分母细胞 n = 4/)).toBeTruthy()
 expect(screen.getByText(/unknown: 1/)).toBeTruthy()
 expect(config().mode).toBe('descriptive');expect(config().labels_confirmed).toBe(false)
})
it('freezes same-type DE as condition × assigned label and invalidates keys on label change',async()=>{
 const config=setup(false)
 fireEvent.change(screen.getByLabelText('固定单细胞处理版本'),{target:{value:'p'}})
 fireEvent.change(screen.getByLabelText('固定人工注释版本'),{target:{value:'ann'}})
 fireEvent.click(screen.getByRole('button',{name:'读取细胞、标签与供者'}))
 await screen.findByRole('checkbox',{name:'T'})
 fireEvent.click(screen.getByRole('checkbox',{name:'T'}))
 fireEvent.change(screen.getByLabelText('分子条件'),{target:{value:'stim'}})
 fireEvent.change(screen.getByLabelText('分母条件'),{target:{value:'ctrl'}})
 fireEvent.click(screen.getByRole('button',{name:'固定同类型条件交集'}))
 await waitFor(()=>expect((config().contrasts as Contrast[])[0].numerator.observation_keys).toEqual([{processed_version_id:'p',barcode:'a'}]))
 expect((config().contrasts as Contrast[])[0].denominator.observation_keys).toEqual([{processed_version_id:'p',barcode:'c'}])
 fireEvent.click(screen.getByRole('checkbox',{name:'研究者已确认所选标签身份'}))
 expect((config().contrasts as Contrast[])[0].numerator.observation_keys).toHaveLength(1)
 fireEvent.click(screen.getByRole('checkbox',{name:'B'}))
 expect((config().contrasts as Contrast[])[0].numerator.observation_keys).toEqual([])
})

it('allows one-condition descriptive composition and explains its absent comparison',async()=>{
 const config=setup(true,true)
 fireEvent.change(screen.getByLabelText('固定单细胞处理版本'),{target:{value:'p'}})
 fireEvent.change(screen.getByLabelText('固定人工注释版本'),{target:{value:'ann'}})
 fireEvent.click(screen.getByRole('button',{name:'读取细胞、标签与供者'}))
 await screen.findByRole('checkbox',{name:'T'})
 expect(screen.getByText('当前仅有一个条件；将分子条件与分母条件选择为同一条件即可描述其组成。')).toBeTruthy()
 fireEvent.click(screen.getByRole('checkbox',{name:'T'}))
 fireEvent.change(screen.getByLabelText('分子条件'),{target:{value:'healthy'}})
 fireEvent.change(screen.getByLabelText('分母条件'),{target:{value:'healthy'}})
 expect(screen.getByText('单条件组成描述；相同条件只计数一次，不计算组间差值、比值或 P 值。')).toBeTruthy()
 expect(screen.getByText(/分母细胞 n = 4/)).toBeTruthy()
 expect(config()).toMatchObject({mode:'descriptive',numerator:'healthy',denominator:'healthy'})
})
