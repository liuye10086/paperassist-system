import {StrictMode} from 'react'
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {apiFetch} from '../../shared/api/client'
import {setLocale} from '../../shared/i18n'
import SingleCellComparisonSetup from './SingleCellComparisonSetup'
import {defaultSingleCellDE} from './singleCellComparison'
import type {Config,Source} from './contracts'

const {session}=vi.hoisted(()=>({session:new Set<()=>void>()}))
vi.mock('../../shared/api/client',()=>({apiFetch:vi.fn(),getApiUserId:()=> 'owner',onApiSessionChanged:(listener:()=>void)=>{
 session.add(listener)
 return ()=>{session.delete(listener)}
}}))
afterEach(()=>{cleanup();vi.clearAllMocks()})

const processed:Source={source_kind:'bio_processed_dataset_version',source_id:'p',role:'processed',sha256:'a'.repeat(64),locator:{kind:'object'}}
const annotation:Source={source_kind:'bio_annotation_version',source_id:'ann',role:'annotation',sha256:'b'.repeat(64),locator:{kind:'object'}}
const fixed:Source[]=[processed,annotation]
const key=(barcode:string)=>({processed_version_id:'p',barcode})
const selection={processed_source_id:'p',annotation_source_id:'ann',label_ids:['T'],labels_confirmed:true,label_basis:'source labels'}
const config:Config={...defaultSingleCellDE(),single_cell_selection:selection,contrasts:[{
 contrast_id:'c',name:'stim / ctrl',numerator:{label:'stim',observation_keys:[key('a'),key('b')]},denominator:{label:'ctrl',observation_keys:[key('c')]},
}]}
const onChange=vi.fn()
const editor=(draft=config,sources=fixed,active=true)=><StrictMode>
 <SingleCellComparisonSetup projectId="proj" config={draft} sources={sources} active={active} onChange={onChange}/>
</StrictMode>
const matrix=()=>Response.json({items:['a','b','c'].map(barcode=>({
 barcode,condition:barcode==='c'?'ctrl':'stim',donor:barcode==='b'?'d2':'d1',retained:true,
})),total:3,observation_level:'cell',raw_dataset_version_id:'raw'})
const labels=(name='CD4 T cells',id='ann',barcodes=['a','b','c'])=>Response.json({
 items:barcodes.map(barcode=>({barcode,status:'assigned',label_id:'T'})),total:barcodes.length,
 processed_dataset_version_id:'p',annotation_version:{id,name:'Review',version:1,labels:[{id:'T',name}]},
})
const regular=async(url:string)=>url.includes('/bio_annotation_version/')?labels():matrix()

it('loads restored sources once and preserves confirmed labels, frozen members and user-selected conditions',async()=>{
 vi.mocked(apiFetch).mockImplementation(regular)
 const {rerender}=render(editor())
 expect(screen.getByText(/已固定细胞 · stim: 2.*ctrl: 1/)).toBeTruthy()
 expect(screen.queryByText(/细胞 n = 0/)).toBeNull()
 expect(screen.getByRole('status').textContent).toContain('正在读取固定来源')
 expect(await screen.findByLabelText('CD4 T cells')).toHaveProperty('checked',true)
 expect(screen.getByText(/stim · 细胞 n = 2 · 已知供者 n = 2.*ctrl · 细胞 n = 1 · 已知供者 n = 1/)).toBeTruthy()
 rerender(editor({...config,purpose:'edited'},fixed.map(s=>({...s,title:'renamed'}))))
 rerender(editor(config,fixed,false))
 rerender(editor())
 await act(async()=>{})
 expect(apiFetch).toHaveBeenCalledTimes(2)
 expect(onChange).not.toHaveBeenCalled()
 fireEvent.click(screen.getByRole('button',{name:'刷新细胞、标签与供者'}))
 await waitFor(()=>expect(apiFetch).toHaveBeenCalledTimes(4))
 await waitFor(()=>expect(screen.queryByRole('status')).toBeNull())
 expect(screen.getByLabelText('CD4 T cells')).toHaveProperty('checked',true)
 expect(onChange).not.toHaveBeenCalled()
})

it('does not request incomplete or inactive inputs and discards data from a superseded annotation',async()=>{
 let resolveOld!:(response:Response)=>void
 const previous=new Promise<Response>(resolve=>{resolveOld=resolve})
 vi.mocked(apiFetch).mockImplementation(async url=>url.includes('/ann/')?previous:url.includes('/ann2/')?labels('B cells','ann2'):matrix())
 const {rerender}=render(editor(config,[processed]))
 await act(async()=>{})
 expect(apiFetch).not.toHaveBeenCalled()
 rerender(editor(config,fixed,false))
 await act(async()=>{})
 expect(apiFetch).not.toHaveBeenCalled()
 rerender(editor())
 await waitFor(()=>expect(apiFetch).toHaveBeenCalledTimes(2))
 rerender(editor({...config,single_cell_selection:{...selection,annotation_source_id:'ann2'}},[processed,{...annotation,source_id:'ann2'}]))
 expect(await screen.findByLabelText('B cells')).toBeTruthy()
 expect(vi.mocked(apiFetch).mock.calls[1][1]?.signal?.aborted).toBe(true)
 await act(async()=>resolveOld(labels()))
 expect(screen.queryByLabelText('CD4 T cells')).toBeNull()
 expect(screen.getByLabelText('B cells')).toBeTruthy()
})

it('translates existing errors and donor counts when switching to English',async()=>{
 vi.mocked(apiFetch).mockImplementationOnce(async()=>Response.json({}, {status:500}))
  .mockImplementation(async url=>url.includes('/bio_annotation_version/')?labels('CD4 T cells','ann',['c']):matrix())
 render(editor())
 const error = await screen.findByRole('alert')
 act(()=>setLocale('en'))
 expect(error.textContent).toBe('Unable to load research records. Retry.')
 fireEvent.click(screen.getByRole('button',{name:'Retry loading cells, labels and donors'}))
 expect(await screen.findByText(/stim · Cells n = 0 · Known donors n = 0.*ctrl · Cells n = 1/)).toBeTruthy()
})

it('shows a retry for failed requests and only shows a true zero after a successful read',async()=>{
 vi.mocked(apiFetch).mockImplementationOnce(async()=>Response.json({}, {status:500}))
  .mockImplementation(async url=>url.includes('/bio_annotation_version/')?labels('CD4 T cells','ann',['c']):matrix())
 render(editor())
 expect(await screen.findByRole('alert')).toBeTruthy()
 expect(screen.queryByText(/细胞 n = 0/)).toBeNull()
 expect(apiFetch).toHaveBeenCalledTimes(1)
 fireEvent.click(screen.getByRole('button',{name:'重试读取细胞、标签与供者'}))
 await screen.findByText(/stim · 细胞 n = 0 · 已知供者 n = 0.*ctrl · 细胞 n = 1/)
 expect(screen.queryByRole('alert')).toBeNull()
 expect(screen.getByRole('button',{name:'固定同类型条件交集'})).toHaveProperty('disabled',true)
 expect(apiFetch).toHaveBeenCalledTimes(3)
})

it('allows cancelling a pending automatic read and manually restarting it without an old response replacing the data',async()=>{
 let finish!:(response:Response)=>void
 vi.mocked(apiFetch).mockImplementation(regular)
  .mockImplementationOnce(()=>new Promise<Response>(resolve=>{finish=resolve}))
 render(editor())
 await waitFor(()=>expect(apiFetch).toHaveBeenCalledTimes(1))
 fireEvent.click(screen.getByRole('button',{name:'取消等待'}))
 expect(vi.mocked(apiFetch).mock.calls[0][1]?.signal?.aborted).toBe(true)
 expect(screen.queryByRole('status')).toBeNull()
 expect(screen.queryByText(/细胞 n = 0/)).toBeNull()
 const read=screen.getByRole('button',{name:'读取细胞、标签与供者'})
 fireEvent.click(read)
 fireEvent.click(read)
 await screen.findByLabelText('CD4 T cells')
 await act(async()=>finish(Response.json({items:[],total:0})))
 expect(screen.getByText(/stim · 细胞 n = 2/)).toBeTruthy()
 expect(apiFetch).toHaveBeenCalledTimes(3)
})

it('recomputes summaries when the fixed observation map changes, without restoring a missing label or rewriting the comparison',async()=>{
 const mapping:Source={source_id:'map',source_kind:'bio_observation_map_version',role:'observation_map',sha256:'c'.repeat(64),locator:{kind:'object'}}
 vi.mocked(apiFetch).mockImplementation(async url=>url.includes('/bio_observation_map_version/')?
  Response.json({raw_dataset_version_id:'raw',total:3,items:['a','b','c'].map(barcode=>({
   barcode,donor:{status:'known',value:'d1'},group:{status:'known',value:barcode==='c'?'ctrl':'stim'},
  }))}):regular(url))
 const {rerender}=render(editor())
 await screen.findByText(/stim · 细胞 n = 2 · 已知供者 n = 2/)
 rerender(editor(config,[...fixed,mapping]))
 expect(screen.queryByText(/stim · 细胞 n = 2 · 已知供者 n = 2/)).toBeNull()
 await screen.findByText(/stim · 细胞 n = 2 · 已知供者 n = 1/)
 expect(apiFetch).toHaveBeenCalledTimes(5)
 expect(onChange).not.toHaveBeenCalled()
})

it('cancels loading on a session boundary and never exposes the previous labels or frozen members',async()=>{
 let finish!:(response:Response)=>void
 const delayed=new Promise<Response>(resolve=>{finish=resolve})
 vi.mocked(apiFetch).mockImplementation(async url=>url.includes('/bio_annotation_version/')?delayed:matrix())
 const {rerender}=render(editor())
 await waitFor(()=>expect(apiFetch).toHaveBeenCalledTimes(2))
 act(()=>{for(const listener of session)listener()})
 expect(vi.mocked(apiFetch).mock.calls[1][1]?.signal?.aborted).toBe(true)
 await act(async()=>finish(labels()))
 rerender(editor({...config,purpose:'different session'}))
 expect(screen.queryByText(/已固定细胞/)).toBeNull()
 expect(screen.queryByLabelText('CD4 T cells')).toBeNull()
 expect(apiFetch).toHaveBeenCalledTimes(2)
})
