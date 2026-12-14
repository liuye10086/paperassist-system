import {File} from 'node:buffer'
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {apiFetch} from '../../shared/api/client'
import BioAnnotationEditor from './BioAnnotationEditor'
import {processedFixture} from './spatialFixtures'

vi.mock('../../shared/api/client',()=>({apiFetch:vi.fn(),getApiUserId:()=> 'owner1',onApiSessionChanged:()=>()=>{}}))
afterEach(()=>{cleanup();vi.clearAllMocks();sessionStorage.clear()})

const member={id:'obs',key:'observations',format:'tsv',sha256:'f'.repeat(64),size_bytes:123,
 download_url:'/api/v1/projects/p1/bio-processed-datasets/processed1/members/obs/download'}
const result={...processedFixture,manifest:{assay:'single_cell'},members:[member]}
const observations='barcode\tkept\tcluster\nL1:AA\tTrue\t3\nL2:AA\ttrue\t2\nL1:BB\tFalse\t\nL1:CC\tTrue\t0\n'
const posts=()=>vi.mocked(apiFetch).mock.calls.filter(([,init])=>init?.method==='POST')
const add=()=>screen.getByRole('button',{name:'按所选列加入候选标签'})
function open(){
 vi.mocked(apiFetch).mockImplementation(async(url,init)=>{
  if(init?.method==='POST')return Response.json({id:'ann1',set_id:'set1'})
  if(url===member.download_url)return new Response(observations)
  throw Error('unexpected request')
 })
 render(<BioAnnotationEditor projectId="p1" result={result} onNavigate={()=>{}}/>)
 expect(apiFetch).not.toHaveBeenCalled()
}
function selectFile(text:string,name='mapping.csv'){
 fireEvent.change(screen.getByLabelText('本地标签表（CSV / TSV）'),{target:{files:[new File([text],name)]}})
}

it('previews matching full IDs locally and adds only the selected label as proposed with its source',async()=>{
 open()
 selectFile('\uFEFFbarcode,source_cell_type,private\r\nL1:AA,"Cell, A",unrelated\r\nL1:AA,"Cell, A",note\r\nL2:AA,B,secret\r\nL1:BB,"Cell, A",note\r\nAA,"Cell, A",note\r\nL1:CC,"Cell, A",note\r\n')
 const choose=await screen.findByLabelText('选择标签')
 expect(choose).toHaveProperty('value','')
 expect(add()).toHaveProperty('disabled',true)
 fireEvent.change(choose,{target:{value:'Cell, A'}})
 expect(screen.getByText(/匹配 2 个，已过滤 1 个，未匹配 1 个/)).toBeTruthy()
 expect(screen.getByText('L1:AA · L1:CC')).toBeTruthy()
 expect(screen.queryByLabelText('标签名称 1')).toBeNull()
 fireEvent.click(add())
 expect(screen.getByLabelText('标签状态')).toHaveProperty('value','proposed')
 expect(screen.getByLabelText('细胞条码 1')).toHaveProperty('value','L1:AA\nL1:CC')
 expect(vi.mocked(apiFetch).mock.calls.map(([url])=>url)).toEqual([member.download_url])
 fireEvent.click(screen.getByRole('button',{name:'保存人工注释新版本'}))
 await waitFor(()=>expect(posts()).toHaveLength(1))
 const [url,init]=posts()[0]
 expect(url).toBe('/api/v1/projects/p1/bio-annotation-sets')
 const body=JSON.parse(String(init?.body))
 expect(body).toMatchObject({processed_dataset_version_id:'processed1',expected_revision:0,
  labels:[{name:'Cell, A',status:'proposed',cell_ids:['L1:AA','L1:CC'],cluster_ids:[]}],
  evidence:[{kind:'reference',label_id:body.labels[0].id,note:expect.stringMatching(/mapping.csv.*barcode.*source_cell_type.*Cell, A/)}]})
 expect(init?.body).not.toMatch(/secret|unrelated|L2:AA|L1:BB/)
})

it('requires explicit unfamiliar TSV columns and undoes labels and their references together',async()=>{
 open()
 selectFile('label\tcell\tother\n甲\tL2:AA\t1\n乙\tL1:CC\t1','labels.tsv')
 const choose=await screen.findByLabelText('选择标签')
 expect(choose).toHaveProperty('disabled',true)
 fireEvent.change(screen.getByLabelText('条码列'),{target:{value:'1'}})
 fireEvent.change(screen.getByLabelText('标签列'),{target:{value:'1'}})
 expect(screen.getByRole('alert').textContent).toContain('分别选择')
 fireEvent.change(screen.getByLabelText('标签列'),{target:{value:'0'}})
 fireEvent.change(choose,{target:{value:'甲'}})
 fireEvent.click(add())
 expect(screen.getByLabelText('标签名称 1')).toHaveProperty('value','甲')
 expect(screen.getByLabelText('依据类型')).toHaveProperty('value','reference')
 fireEvent.click(screen.getByRole('button',{name:'撤销本地操作'}))
 expect(screen.queryByLabelText('标签名称 1')).toBeNull()
 expect(screen.queryByLabelText('依据类型')).toBeNull()
 expect(posts()).toHaveLength(0)
})

it('rejects conflicting or unmatched IDs and discards a stale preview when a replacement file is malformed',async()=>{
 open()
 selectFile('barcode,source_cell_type\nL1:AA,A\nL1:AA,B\nAA,C')
 const choose=await screen.findByLabelText('选择标签')
 fireEvent.change(choose,{target:{value:'A'}})
 expect(screen.getByRole('alert').textContent).toContain('多个标签')
 expect(add()).toHaveProperty('disabled',true)
 fireEvent.change(choose,{target:{value:'C'}})
 expect(screen.getByText(/匹配 0 个，已过滤 0 个，未匹配 1 个/)).toBeTruthy()
 expect(add()).toHaveProperty('disabled',true)
 selectFile('barcode,label,label\nAA,B,C')
 expect((await screen.findByRole('alert')).textContent).toContain('列名')
 expect(screen.queryByLabelText('选择标签')).toBeNull()
 expect(posts()).toHaveLength(0)
})

it('keeps spatial annotation independent of the cell table',()=>{
 render(<BioAnnotationEditor projectId="p1" result={processedFixture} onNavigate={()=>{}}/>)
 expect(screen.queryByLabelText('本地标签表（CSV / TSV）')).toBeNull()
 expect(apiFetch).not.toHaveBeenCalled()
})
