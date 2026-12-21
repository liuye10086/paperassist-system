import {afterEach,expect,it,vi} from 'vitest'
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react'
import {apiFetch} from '../../shared/api/client'
import BioResultTable from './BioResultTable'
vi.mock('../../shared/api/client',()=>({apiFetch:vi.fn(),getApiUserId:()=> 'owner1',onApiSessionChanged:()=>()=>{}}))
afterEach(()=>{cleanup();vi.clearAllMocks()})
it('keeps the current table through filters and pages, never across dataset versions',async()=>{
 let resolve!:(response:Response)=>void
 vi.mocked(apiFetch).mockImplementation(async()=>new Promise<Response>(done=>{resolve=done}))
 const props={projectId:'p1',processedId:'v1',tableKey:'observations'}
 const view=render(<BioResultTable {...props}/>)
 const data={key:'observations',columns:['barcode'],items:[{barcode:'first'}],total:51,page:1,page_size:50}
 await act(async()=>resolve(Response.json(data)))
 const toolbar=screen.getByLabelText('排序列')
 fireEvent.click(screen.getByRole('button',{name:'下一页'}))
 expect(screen.getByRole('button',{name:'下一页'})).toHaveProperty('disabled',true)
 expect(screen.getByText('first')).toBeTruthy()
 expect(screen.getByText('1–50，共 51 条')).toBeTruthy()
 await act(async()=>resolve(Response.json({...data,page:2,items:[{barcode:'second'}]})))
 expect(screen.getByRole('button',{name:'上一页'})).toHaveProperty('disabled',false)
 fireEvent.change(screen.getByLabelText('查找条码或样本'),{target:{value:'new'}})
 fireEvent.click(screen.getByText('筛选结果表'))
 expect(screen.getByText('second')).toBeTruthy()
 expect(screen.getByRole('button',{name:'上一页'})).toHaveProperty('disabled',true)
 expect(screen.getByRole('spinbutton',{name:'跳转到页码'})).toHaveProperty('disabled',true)
 expect(screen.getByText('51–51，共 51 条')).toBeTruthy()
 expect(screen.getByLabelText('排序列')).toBe(toolbar)
 expect(screen.queryByText('正在读取固定版本……')).toBeNull()
 view.rerender(<BioResultTable {...props} processedId="v2"/>)
 expect(screen.queryByText('second')).toBeNull()
 await act(async()=>resolve(Response.json({...data,items:[],total:0})))
 expect(screen.getByText('此筛选条件下暂无结果')).toBeTruthy()
})
it('presents QC values without technical fields, preserving original names and numeric zero',async()=>{
 const sample='TC_01'
 const row={raw_index:2,barcode:sample,donor:'unknown',detected_genes:0,zero_fraction:'0.0010',exclusion_reasons:'min_genes;explicit_exclusion',
  mt_reason:'mitochondrial_rule_unconfirmed',doublet_status:'not_requested',kept:'False',sample_id_status:'known',manifest_sha256:'a'.repeat(64)}
 vi.mocked(apiFetch).mockImplementation(async()=>Response.json({key:'observations',columns:Object.keys(row),items:[row],total:50001,page:1,page_size:50}))
 render(<BioResultTable projectId="p1" processedId="processed1" tableKey="observations"/>)
 const table=within(await screen.findByRole('table'))
 expect(table.getByText(sample)).toBeTruthy()
 expect(table.getByText('unknown')).toBeTruthy()
 expect(table.getByText('检出基因数')).toBeTruthy()
 expect(table.getByText('0')).toBeTruthy()
 expect(table.getByText('0.0010')).toBeTruthy()
 expect(table.getByText('检出基因数不足、人工排除')).toBeTruthy()
 expect(table.getByText('未请求')).toBeTruthy()
 expect(table.getByText('否')).toBeTruthy()
 expect(document.body.textContent).not.toMatch(/raw_index|manifest_sha256|detected_genes|mitochondrial_rule|not_requested/)
 const sort=screen.getByLabelText('排序列') as HTMLSelectElement
 expect(Array.from(sort.options,o=>o.value)).toEqual(['','barcode','donor','detected_genes','zero_fraction','exclusion_reasons','mt_reason','doublet_status','kept','sample_id_status'])
 expect(screen.queryByRole('button',{name:'查看行明细'})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'最后一页'}))
 await waitFor(()=>expect(vi.mocked(apiFetch).mock.calls.some(([url])=>String(url).includes('page=1001&'))).toBe(true))
})

it('keeps a JSON-encoded QC column compact and opens readable statistics without changing literal labels',async()=>{
 const row={sample_id:'[A]',expression_distribution:'{"min":0,"max":685}',outlier_advisory:'library_size_robust_z>3.25'}
 vi.mocked(apiFetch).mockResolvedValue(Response.json({key:'sample_qc',columns:Object.keys(row),items:[row],total:1,page:1,page_size:50}))
 render(<BioResultTable projectId="p1" processedId="processed1" tableKey="sample_qc"/>)
 await screen.findByText('[A]')
 expect(screen.getByText(/3\.25/)).toBeTruthy()
 expect(document.body.textContent).not.toMatch(/expression_distribution|library_size_robust_z|685/)
 fireEvent.click(screen.getByRole('button',{name:'查看行明细'}))
 const dialog=within(screen.getByRole('dialog'))
 expect(dialog.getByText('685')).toBeTruthy()
 expect(dialog.getByText('0')).toBeTruthy()
})
it('preserves duplicate symbols as separate stable gene IDs and distinguishes NA from zero',async()=>{vi.mocked(apiFetch).mockResolvedValue(Response.json({key:'features',columns:['feature_id','symbol','effect'],items:[{feature_id:'ENSG1',symbol:'DUP',effect:0},{feature_id:'ENSG2',symbol:'DUP',effect:null}],total:51,page:1,page_size:50}));const selected=vi.fn();render(<BioResultTable projectId="p1" processedId="processed1" tableKey="features" onSelectGene={selected}/>);await screen.findByText('ENSG1');expect(screen.getAllByText('DUP')).toHaveLength(2);expect(screen.getByText('NA')).toBeTruthy();fireEvent.click(screen.getByRole('button',{name:'选择 ENSG2'}));expect(selected).toHaveBeenCalledWith('ENSG2');fireEvent.click(screen.getByRole('button',{name:'下一页'}));await waitFor(()=>expect(vi.mocked(apiFetch).mock.calls.some(c=>String(c[0]).includes('page=2'))).toBe(true))})
it('sorts only by returned server columns and displays blank TSV values as NA',async()=>{vi.mocked(apiFetch).mockResolvedValue(Response.json({key:'markers',columns:['feature_id','p_value'],items:[{feature_id:'ENSG1',p_value:''}],total:1,page:1,page_size:50}));render(<BioResultTable projectId="p1" processedId="processed1" tableKey="markers"/>);await screen.findByText('ENSG1');expect(screen.getByText('NA')).toBeTruthy();fireEvent.change(screen.getByLabelText('排序列'),{target:{value:'p_value'}});fireEvent.change(screen.getByLabelText('排序方向'),{target:{value:'desc'}});fireEvent.click(screen.getByText('筛选结果表'));await waitFor(()=>expect(vi.mocked(apiFetch).mock.calls.some(c=>String(c[0]).includes('sort_by=p_value&order=desc'))).toBe(true))})
