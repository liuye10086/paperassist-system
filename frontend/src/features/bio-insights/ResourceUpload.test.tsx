import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {apiFetch} from '../../shared/api/client'
import ResourceUpload from './ResourceUpload'
import {ResourceForm} from './InsightResources'
import {defaultResource} from './state'
import {useState} from 'react'
vi.mock('../../shared/api/client',()=>({apiFetch:vi.fn(),getApiUserId:()=> 'owner',onApiSessionChanged:()=>()=>{}}))
beforeEach(()=>{sessionStorage.clear();vi.stubGlobal('crypto',{randomUUID:()=> 'request-key',subtle:{digest:vi.fn(async()=>new Uint8Array(32).buffer)}});vi.mocked(apiFetch).mockReset()})
afterEach(()=>{cleanup();vi.unstubAllGlobals()})

it('adds the uploaded GMT receipt to the current draft without a list refresh or losing edits',async()=>{
 let finish!:(response:Response)=>void
 const pending=new Promise<Response>(resolve=>{finish=resolve})
 vi.mocked(apiFetch).mockImplementation(async url=>String(url).endsWith('/bio-resource-files')
   ?pending:Response.json({items:[],total:0,page:1,page_size:20}))
 function Editor(){
  const [draft,set]=useState(defaultResource)
  return <><ResourceForm projectId="p1" value={draft} onChange={set}/><output data-testid="chosen">{JSON.stringify(draft.files)}</output></>
 }
 render(<Editor/>)
 const upload=new File(['term\tsource\tG1'],'Human.GMT')
 Object.defineProperty(upload,'arrayBuffer',{value:async()=>new Uint8Array([1,2]).buffer})
 fireEvent.change(screen.getByLabelText('本地资源文件'),{target:{files:[upload]}})
 fireEvent.click(screen.getByRole('button',{name:'上传资源文件'}))
 await waitFor(()=>expect(vi.mocked(apiFetch).mock.calls.some(([url])=>String(url).endsWith('/bio-resource-files'))).toBe(true))
 fireEvent.change(screen.getByLabelText('资源标题'),{target:{value:'Human pathways'}})
 finish(Response.json({file_id:'new',filename:'Human.GMT',sha256:'0'.repeat(64),size_bytes:14,parse_status:'stored',parse_version_id:null}))
 expect(await screen.findByLabelText('文件 1 角色')).toHaveProperty('value','gmt')
 expect(screen.getByLabelText('资源标题')).toHaveProperty('value','Human pathways')
 expect(JSON.parse(screen.getByTestId('chosen').textContent!)).toEqual([{file_id:'new',sha256:'0'.repeat(64),format:'gmt',role:'gmt',columns:{}}])
 fireEvent.click(screen.getByRole('button',{name:'移除资源文件'}))
 expect(screen.getByTestId('chosen').textContent).toBe('[]')
})
const file=()=>{const value=new File(['feature_id\tvalue\nG0\t0'],'external.tsv',{type:'text/tab-separated-values'});Object.defineProperty(value,'arrayBuffer',{value:async()=>new Uint8Array([1,2]).buffer});return value}
it('recovers unknown upload by exact-key GET without blindly reposting original bytes',async()=>{vi.mocked(apiFetch).mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(Response.json({file_id:'f1',filename:'external.tsv',sha256:'0'.repeat(64),size_bytes:20,parse_status:'parsed',parse_version_id:'parse1'}));const done=vi.fn();render(<ResourceUpload projectId="p1" onUploaded={done}/>);fireEvent.change(screen.getByLabelText('本地资源文件'),{target:{files:[file()]}});fireEvent.click(screen.getByRole('button',{name:'上传资源文件'}));await screen.findByRole('button',{name:'回查原上传请求'});expect(apiFetch).toHaveBeenCalledTimes(1);fireEvent.click(screen.getByRole('button',{name:'回查原上传请求'}));await waitFor(()=>expect(done).toHaveBeenCalledWith(expect.objectContaining({file_id:'f1',parse_version_id:'parse1'})));expect(String(vi.mocked(apiFetch).mock.calls[1][0])).toBe('/api/v1/projects/p1/bio-resource-files/requests/request-key');expect(vi.mocked(apiFetch).mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1)})
