import {afterEach,expect,it,vi} from 'vitest'
import {StrictMode} from 'react'
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {apiFetch,onApiSessionChanged} from '../../shared/api/client'
import useBioWrite from './useBioWrite'
vi.mock('../../shared/api/client',()=>({apiFetch:vi.fn(),getApiUserId:()=> 'owner1',onApiSessionChanged:vi.fn(()=>()=>{})}))
afterEach(()=>{cleanup();vi.clearAllMocks();sessionStorage.clear()})
it('uses the restored key through StrictMode remounts and never posts on recovery',async()=>{
 const key='1a234567-1234-1234-1234-123456789abc',found=vi.fn()
 sessionStorage.setItem('paperassist.bio-request.v1:owner1:p1:run',key)
 vi.mocked(apiFetch).mockResolvedValueOnce(Response.json({kind:'run',id:'r1',root_id:null,task_id:'t1'}))
 render(<StrictMode><RunHarness found={found}/></StrictMode>)
 fireEvent.click(screen.getByText('lookup run'))
 await waitFor(()=>expect(found).toHaveBeenCalledTimes(1))
 expect(vi.mocked(apiFetch).mock.calls.map(([url,init])=>[url,init?.method??'GET'])).toEqual([['/api/v1/projects/p1/bio-requests/'+key+'?kind=run','GET']])
})
it('re-enables the original action only for a verified missing receipt and retains its original key and input',async()=>{
 vi.mocked(apiFetch).mockReset().mockRejectedValueOnce(new TypeError())
  .mockResolvedValueOnce(Response.json({detail:{code:'not_found'}},{status:404}))
  .mockResolvedValueOnce(Response.json({detail:{code:'bio_request_not_found'}},{status:404}))
  .mockResolvedValueOnce(Response.json({id:'setup1'}))
 render(<Harness/>)
 fireEvent.click(screen.getByText('save'));await screen.findByText('unknown')
 fireEvent.click(screen.getByText('lookup'))
 await waitFor(()=>expect(apiFetch).toHaveBeenCalledTimes(2))
 await act(async()=>{})
 fireEvent.click(screen.getByText('save'));expect(apiFetch).toHaveBeenCalledTimes(2)
 fireEvent.click(screen.getByText('lookup'))
 await screen.findByText(/继续时会沿用原请求身份/)
 expect(apiFetch).toHaveBeenCalledTimes(3)
 fireEvent.click(screen.getByText('save'));fireEvent.click(screen.getByText('save'))
 await waitFor(()=>expect(apiFetch).toHaveBeenCalledTimes(4))
 const [a,b]=vi.mocked(apiFetch).mock.calls.filter(([,init])=>init?.method==='POST')
 expect(b[0]).toBe(a[0]);expect(b[1]?.headers).toEqual(a[1]?.headers);expect(b[1]?.body).toEqual(a[1]?.body)
})
function Harness(){const w=useBioWrite<{id:string}>('p1','recipe',()=>{},lookup=>{document.title=lookup.id});return <><button onClick={()=>void w.submit('/api/v1/projects/p1/bio-analysis-setups',{expected_revision:0})}>save</button><button onClick={()=>void w.lookup()}>lookup</button><output>{w.unknown?'unknown':w.busy?'busy':w.error}</output></>}
function RunHarness({found}:{found:()=>void}){const w=useBioWrite<{id:string}>('p1','run',()=>{},found);return <><button onClick={()=>void w.submit('/api/v1/projects/p1/bio-analysis-runs',{})}>save run</button><button onClick={()=>void w.lookup()}>lookup run</button><output>{w.unknown?'unknown':''}</output></>}
function AnnotationRunHarness({found}:{found:()=>void}){const w=useBioWrite<{id:string}>('p1','annotation_run',()=>{},found);return <><button onClick={()=>void w.submit('/api/v1/projects/p1/bio-single-cell-annotation-runs',{})}>save candidate</button><button onClick={()=>void w.lookup()}>lookup candidate</button><output>{w.unknown?'unknown':''}</output></>}
it('only GETs the original identity after a lost POST response',async()=>{
 vi.mocked(apiFetch).mockRejectedValueOnce(new TypeError('network')).mockResolvedValueOnce(Response.json({kind:'recipe',id:'recipe1',root_id:'setup1',request_digest:'a'.repeat(64),task_id:null}))
 render(<Harness/>);fireEvent.click(screen.getByText('save'));await screen.findByText('unknown');fireEvent.click(screen.getByText('save'));expect(apiFetch).toHaveBeenCalledTimes(1);fireEvent.click(screen.getByText('lookup'));await waitFor(()=>expect(apiFetch).toHaveBeenCalledTimes(2));const first=vi.mocked(apiFetch).mock.calls[0];const second=vi.mocked(apiFetch).mock.calls[1];const key=(first[1]!.headers as Record<string,string>)['Idempotency-Key'];expect(second[0]).toBe('/api/v1/projects/p1/bio-requests/'+key+'?kind=recipe');expect(second[1]?.method??'GET').toBe('GET');await waitFor(()=>expect(document.title).toBe('recipe1'))
})
it('shows a revision conflict without treating it as an unknown submission', async () => {
  vi.mocked(apiFetch).mockResolvedValueOnce(Response.json({ detail: { code: 'bio_revision_conflict' } }, { status: 409 }))
  render(<Harness />)
  fireEvent.click(screen.getByText('save'))
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('版本已更新'))
  expect(screen.getByRole('status').textContent).not.toBe('unknown')
})
it('retains only the original request identity across a page remount and resumes with GET',async()=>{vi.mocked(apiFetch).mockRejectedValueOnce(new TypeError('network'));const view=render(<Harness/>);fireEvent.click(screen.getByText('save'));await screen.findByText('unknown');const key=(vi.mocked(apiFetch).mock.calls[0][1]!.headers as Record<string,string>)['Idempotency-Key'];view.unmount();vi.mocked(apiFetch).mockResolvedValueOnce(Response.json({kind:'recipe',id:'recipe2',root_id:'setup2',request_digest:'f'.repeat(64),task_id:null}));render(<Harness/>);expect(screen.getByRole('status').textContent).toBe('unknown');fireEvent.click(screen.getByText('lookup'));await waitFor(()=>expect(vi.mocked(apiFetch).mock.calls[1][0]).toContain(key));expect(sessionStorage.length).toBe(0)})
it('accepts a confirmed run lookup whose server-shaped root_id is null',async()=>{vi.mocked(apiFetch).mockRejectedValueOnce(new TypeError('network')).mockResolvedValueOnce(Response.json({kind:'run',id:'run1',root_id:null,request_digest:'f'.repeat(64),task_id:'task1'}));const found=vi.fn();render(<RunHarness found={found}/>);fireEvent.click(screen.getByText('save run'));await screen.findByText('unknown');fireEvent.click(screen.getByText('lookup run'));await waitFor(()=>expect(found).toHaveBeenCalled())})
it('recovers an uncertain SingleR submission by GET with the same identity and never resubmits it',async()=>{
 vi.mocked(apiFetch).mockRejectedValueOnce(new TypeError('network')).mockResolvedValueOnce(Response.json({kind:'annotation_run',id:'annrun1',root_id:null,request_digest:'f'.repeat(64),task_id:'anntask1'}))
 const found=vi.fn();render(<AnnotationRunHarness found={found}/>)
 fireEvent.click(screen.getByText('save candidate'));await screen.findByText('unknown')
 fireEvent.click(screen.getByText('save candidate'));expect(apiFetch).toHaveBeenCalledTimes(1)
 fireEvent.click(screen.getByText('lookup candidate'));await waitFor(()=>expect(found).toHaveBeenCalledWith(expect.objectContaining({id:'annrun1'})))
 const calls=vi.mocked(apiFetch).mock.calls,key=(calls[0][1]!.headers as Record<string,string>)['Idempotency-Key']
 expect(calls[1][0]).toBe(`/api/v1/projects/p1/bio-requests/${key}?kind=annotation_run`)
 expect(calls.filter(c=>c[1]?.method==='POST')).toHaveLength(1)
})

it('returns the saved value and suppresses navigation callbacks only for a composed submission',async()=>{
 const saved=vi.fn(),completed=vi.fn();vi.mocked(apiFetch).mockResolvedValue(Response.json({id:'exact'}))
 function Composed(){const writer=useBioWrite<{id:string}>('p1','recipe',saved,()=>{});return <button onClick={async()=>{completed(await writer.submit('/save',{}, {notifySaved:false}))}}>compose</button>}
 render(<Composed/>);fireEvent.click(screen.getByText('compose'));await waitFor(()=>expect(completed).toHaveBeenCalledWith({id:'exact'}));expect(saved).not.toHaveBeenCalled()
})

it('does not return a stale saved value or start a composed followup after the session changes',async()=>{
 let invalidate=()=>{},finish!:(response:Response)=>void
 vi.mocked(onApiSessionChanged).mockImplementation(listener=>{invalidate=listener;return()=>{}})
 vi.mocked(apiFetch).mockImplementation(()=>new Promise<Response>(resolve=>{finish=resolve}))
 const completed=vi.fn(),saved=vi.fn()
 function Composed(){const writer=useBioWrite<{id:string}>('p1','recipe',saved,()=>{});return <button onClick={async()=>{const value=await writer.submit('/save',{}, {notifySaved:false});completed(value);if(value)await writer.submit('/followup',{})}}>compose session</button>}
 render(<Composed/>);fireEvent.click(screen.getByText('compose session'));await waitFor(()=>expect(finish).toBeTypeOf('function'));act(()=>invalidate());await act(async()=>finish(Response.json({id:'stale'})))
 expect(completed).toHaveBeenCalledWith(undefined);expect(saved).not.toHaveBeenCalled();expect(apiFetch).toHaveBeenCalledTimes(1)
})
