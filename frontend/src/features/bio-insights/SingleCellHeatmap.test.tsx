import {useState} from 'react'
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {apiFetch} from '../../shared/api/client'
import FigureSetup from './FigureSetup'
import type {Config,Source} from './contracts'
import {buildPlan,defaultConfig} from './state'

vi.mock('../../shared/api/client',()=>({apiFetch:vi.fn(),getApiUserId:()=> 'owner',onApiSessionChanged:()=>()=>{}}))
afterEach(cleanup)

const sources:Source[]=[
 {source_kind:'bio_processed_dataset_version',role:'processed',source_id:'p',assay:'single_cell',sha256:'matrix',locator:{kind:'object'},title:'原矩阵'},
 {source_kind:'bio_processed_dataset_version',role:'processed',source_id:'another',assay:'single_cell',sha256:'other',locator:{kind:'object'},title:'另一份矩阵'},
 {source_kind:'bio_insight_result_version',role:'result',source_id:'r',sha256:'manifest',locator:{kind:'object'},title:'差异结果'},
]
const cell=(barcode:string)=>({processed_version_id:'p',barcode})
const unit=(condition:string,...barcodes:string[])=>({
 contrast_id:'contrast_1',condition,spot_count:String(barcodes.length),observation_keys:JSON.stringify(barcodes.map(cell)),
})
const rows=[unit('ctrl','C1'),unit('stim','T1'),unit('stim','T2'),{...unit('other','unused'),contrast_id:'contrast_2'}]
const expected=[{label:'stim',observation_keys:[cell('T1'),cell('T2')]},{label:'ctrl',observation_keys:[cell('C1')]}]

function setup(units=rows,overrides:Partial<Config>={}){
 vi.mocked(apiFetch).mockImplementation(async url=>{
  const path=String(url)
  if(path.includes('/tables/aggregation_units')){
   const page=Number(new URL(path,'http://localhost').searchParams.get('page'))
   return Response.json({key:'aggregation_units',page,total:units.length,items:units.slice((page-1)*100,page*100),sha256:'units'})
  }
  if(path.includes('/observations'))return Response.json({total:4,observation_level:'cell',items:['T1','T2','other','C1'].map(barcode=>({barcode,condition:barcode==='C1'?'ctrl':'stim'}))})
  if(path.includes('/tables/'))return Response.json({items:[]})
  return Response.json({id:'r',kind:'comparison',manifest_sha256:'manifest',members:[{key:'aggregation_units',sha256:'units'}],
   methods:{single_cell_selection:{processed_source_id:'p'},actual_units:[{contrast_id:'contrast_1',numerator:'stim',denominator:'ctrl',spots_numerator:2,spots_denominator:1}]}})
 })
 let draft:Config={...defaultConfig('figure'),figure_type:'heatmap',result_source_id:'r',...overrides}
 function Editor(){
  const [config,set]=useState(draft)
  return <FigureSetup projectId="test" config={config} sources={sources} onChange={next=>{draft=next;set(next)}}/>
 }
 render(<Editor/>)
 return ()=>draft
}

it('uses exact fitted cells in contrast order and lets the user deliberately switch to whole-condition groups',async()=>{
 const draft=setup()
 await waitFor(()=>expect(draft().expression_groups).toEqual(expected))
 expect(draft().processed_source_id).toBe('p')
 expect(buildPlan('cell heatmap',draft(),sources,0,'draft').config.expression_groups).toEqual(expected)
 expect(screen.getByText(/stim · 2 个细胞/)).toBeTruthy()
 expect(screen.getByText(/ctrl · 1 个细胞/)).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'改为手动分组'}))
 fireEvent.change(screen.getByLabelText('热图分组字段'),{target:{value:'condition'}})
 await screen.findByRole('option',{name:'stim'})
 fireEvent.change(screen.getByLabelText('热图固定分组'),{target:{value:'stim'}})
 fireEvent.click(screen.getByRole('button',{name:'加入热图样本组'}))
 expect(draft().expression_groups).toEqual([{label:'stim',observation_keys:[cell('T1'),cell('T2'),cell('other')]}])
 fireEvent.click(screen.getByRole('button',{name:'使用差异比较的细胞'}))
 expect(draft().expression_groups).toEqual(expected)
 fireEvent.click(screen.getByLabelText('另一份矩阵'))
 expect(draft().expression_groups).toEqual([])
 expect(draft().processed_source_id).toBe('another')
})

it('combines split aggregation pages only for a matching processed version',async()=>{
 const draft=setup([...Array(99).fill(rows[3]),...rows],{processed_source_id:'another'})
 await screen.findByText(/如需沿用差异比较的细胞/)
 expect(draft().processed_source_id).toEqual('another')
 expect(draft().expression_groups??[]).toEqual([])
 fireEvent.click(screen.getByLabelText('原矩阵'))
 await waitFor(()=>expect(draft().expression_groups).toEqual(expected))
})

it('keeps the manual option available after selecting the matching source after an invalid comparison',async()=>{
 const draft=setup(rows.slice(0,2))
 await screen.findByText(/无法核对差异比较的细胞/)
 fireEvent.click(screen.getByLabelText('原矩阵'))
 expect(draft().processed_source_id).toBe('p')
 expect(screen.queryByText(/正在核对差异比较的细胞/)).toBeNull()
 expect(screen.getByText(/无法核对差异比较的细胞/)).toBeTruthy()
})

it.each([
 ['wrong matrix',[rows[0],unit('stim','T1'),{...rows[2],observation_keys:JSON.stringify([{processed_version_id:'another',barcode:'T2'}])}]],
 ['duplicate cell',[rows[0],rows[1],rows[1]]],
 ['incomplete group',rows.slice(0,2)],
 ['unreadable keys',[rows[0],rows[1],{...rows[2],observation_keys:'invalid'}]],
] as const)('does not silently replace invalid fitted members with all cells (%s)',async(_,units)=>{
 const draft=setup([...units])
 await screen.findByText(/无法核对差异比较的细胞/)
 expect(draft().expression_groups??[]).toEqual([])
})

it('preserves a saved manual grouping and clears it on a contrast change',async()=>{
 const manual=[{label:'my group',observation_keys:[cell('other')]}]
 const draft=setup(rows,{processed_source_id:'p',expression_groups:manual})
 await screen.findByRole('button',{name:'使用差异比较的细胞'})
 expect(draft().expression_groups).toEqual(manual)
 fireEvent.change(screen.getByLabelText('图件比较 ID'),{target:{value:'contrast_2'}})
 expect(draft().expression_groups).toEqual([])
})
