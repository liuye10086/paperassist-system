import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import BatchUpload from './BatchUpload'
import type { BatchItem } from './batchUploadApi'
import { clearApiSession, setApiSession } from '../../shared/api/client'
import { setLocale } from '../../shared/i18n'
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();vi.useRealTimers();setLocale('zh-CN')})
const props={projectId:'p1',active:true,onUnavailable:vi.fn(),onChanged:vi.fn()}
const item=(id='i1',status:BatchItem['status']='pending'):BatchItem=>({id,ordinal:0,filename:'same.xlsx',size_bytes:1,status,file_id:null,task:null,error:null})
const batch=(items=[item()],revision=1)=>({id:'b1',project_id:'p1',created_at:'2026-10-10T00:00:00Z',revision,items})
const page=(items:unknown[]=[])=>Response.json({items,total:items.length,page:1,page_size:5})
function select(files:File[]){fireEvent.change(screen.getByLabelText('批量选择 Excel / Word / PDF / 图片 文件'),{target:{files}})}
it('reconnects a timed-out page with a fresh signal and never repeats a write', async () => {
 vi.useFakeTimers()
 const fetch = vi.fn(async (_url: string, _options?: RequestInit) => page([batch([item('i1', 'parsed')], 3)]))
   .mockImplementationOnce(() => new Promise<Response>(() => {}))
 vi.stubGlobal('fetch', fetch)
 render(<BatchUpload {...props} />)
 await act(async () => { await vi.advanceTimersByTimeAsync(15000) })
 expect(screen.getByText(/正在自动重连/)).toBeTruthy()
 await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
 expect(fetch.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual(['GET', 'GET'])
 expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true)
 expect(fetch.mock.calls[1][1]?.signal?.aborted).toBe(false)
 expect(screen.getByText(/解析完成/)).toBeTruthy()
 expect(screen.queryByText(/正在自动重连/)).toBeNull()
})
it('does not refresh project data for each historical batch but reports a restored tracked file', async () => {
 const onChanged = vi.fn()
 const history = [1, 2, 3].map(i => ({
   ...batch([{ ...item('i' + i, 'parsed'), file_id: 'f' + i }], 4), id: 'b' + i,
 }))
 vi.stubGlobal('fetch', vi.fn(async () => page(history)))
 const view = render(<BatchUpload {...props} onChanged={onChanged} />)
 await waitFor(() => expect(screen.getAllByText(/解析完成/)).toHaveLength(3))
 expect(onChanged).not.toHaveBeenCalled()
 view.unmount()
 render(<BatchUpload {...props} onChanged={onChanged} trackedItems={{ ids: ['i2'], register: vi.fn() }} />)
 await waitFor(() => expect(onChanged).toHaveBeenCalledWith(['f2'], [expect.objectContaining({ id: 'i2', file_id: 'f2' })]))
 expect(onChanged).toHaveBeenCalledTimes(1)
})
it.each([undefined, 'thesis'] as const)('localizes customer file selection for %s materials', writingMaterials => {
 setLocale('en')
 render(<BatchUpload {...props} active={false} embedded customerView writingMaterials={writingMaterials} />)
 expect(screen.getByRole('button', {name:'Choose files'})).toBeTruthy()
 expect(screen.getByText('(multiple allowed)', {exact:true})).toBeTruthy()
 expect(screen.getByText('No files selected')).toBeTruthy()
})
it('keeps the original registration key after an unknown response and uses session CSRF',async()=>{
 setApiSession('real-token');let keys:string[]=[];let calls=0
 vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{if(init.method==='POST'&&url.endsWith('file-batches')){keys.push(new Headers(init.headers).get('Idempotency-Key')!);expect(new Headers(init.headers).get('X-CSRF-Token')).toBe('real-token');calls++;if(calls===1)throw new Error('lost');return Response.json(batch([item(JSON.parse(String(init.body)).items[0].client_id,'rejected')]))}return page()}))
 render(<BatchUpload {...props}/>);select([new File(['a'],'same.xlsx')]);fireEvent.click(screen.getByText('开始上传'));await screen.findByText('登记结果待确认，请使用原选择重试。');fireEvent.click(screen.getByText('开始上传'));await screen.findByText(/上传被拒绝/);expect(keys[0]).toBe(keys[1])
})
it('recovers a lost registration by exact server item IDs and only sends the remaining original file once', async () => {
 const files=[new File(['a'],'same.xlsx'),new File(['b'],'same.xlsx')]
 let snapshot:ReturnType<typeof batch>|undefined
 let registered=0
 const posts:{url:string;file:FormDataEntryValue|null}[]=[]
 vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
   if(init.method==='POST'&&url.endsWith('/file-batches')){
     registered++
     const [a,b]=JSON.parse(String(init.body)).items
     snapshot=batch([{...item(a.client_id,'queued'),file_id:'accepted'},{...item(b.client_id),ordinal:1}],2)
     throw new TypeError('lost registration receipt')
   }
   if(url.includes('/items/')){
     posts.push({url,file:(init.body as FormData).get('file')})
     snapshot!.items[1]={...snapshot!.items[1],status:'parsed',file_id:'f2'}
     snapshot!.revision++
     return Response.json(snapshot!.items[1])
   }
   if(url.endsWith('/b1'))return Response.json(snapshot)
   return page(snapshot?[{...batch(),id:'other'},snapshot]:[])
 }))
 render(<BatchUpload {...props}/>);select(files)
 fireEvent.click(screen.getByText('开始上传'))
 await screen.findByText(/解析完成/)
 expect(registered).toBe(1)
 expect(posts).toHaveLength(1)
 expect(posts[0].url).toBe('/api/v1/projects/p1/file-batches/b1/items/'+snapshot!.items[1].id)
 expect(posts[0].file).toBe(files[1])
 expect(screen.queryByText(/登记结果待确认/)).toBeNull()
})
it('never uses a similarly named or partially matching batch to upload bytes', async () => {
 let rows:ReturnType<typeof batch>[]=[]
 const writes:string[]=[]
 vi.stubGlobal('fetch', vi.fn(async(url:string,init:RequestInit)=>{
   if(init.method!=='POST')return page(rows)
   writes.push(url)
   const [a,b]=JSON.parse(String(init.body)).items
   const own=item(a.client_id)
   const second={...item(b.client_id),ordinal:1}
   rows=[batch([own]),{...batch([own,{...second,size_bytes:10}]),id:'changed-size'},
     {...batch([own,{...second,id:'other-id'}]),id:'other-selection'}]
   throw new TypeError('interrupted')
 }))
 render(<BatchUpload {...props}/>);select([new File(['a'],'same.xlsx'),new File(['b'],'same.xlsx')])
 fireEvent.click(screen.getByText('开始上传'))
 await screen.findByText(/登记结果待确认/)
 expect(writes).toEqual(['/api/v1/projects/p1/file-batches'])
})
it.each([false,true])('handles delayed registration without resending uncertain bytes or using a replacement file (replaced=%s)', async replaced => {
 vi.useFakeTimers()
 let receipt=batch(), committed=false
 const writes:string[]=[]
 vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
   if(init.method==='POST'){
     writes.push(url)
     if(url.endsWith('/file-batches'))receipt=batch([item(JSON.parse(String(init.body)).items[0].client_id)])
     throw new TypeError('connection interrupted')
   }
   if(url.endsWith('/b1'))throw new TypeError('item outcome still unknown')
   return page(committed?[receipt]:[])
 }))
 render(<BatchUpload {...props}/>)
 await act(async()=>{})
 select([new File(['a'],'same.xlsx')])
 await act(async()=>{fireEvent.click(screen.getByText('开始上传'))})
 expect(screen.getByText(/登记结果待确认/)).toBeTruthy()
 if(replaced)select([new File(['b'],'same.xlsx')])
 committed=true
 await act(async()=>{await vi.advanceTimersByTimeAsync(5000)})
 await act(async()=>{await vi.advanceTimersByTimeAsync(15000)})
 const base='/api/v1/projects/p1/file-batches'
 expect(writes).toEqual(replaced?[base]:[base,base+'/b1/items/'+receipt.items[0].id])
 expect(screen.queryByText(/登记结果待确认/)).toBeNull()
 if(!replaced)expect(screen.getByText(/接收结果待确认/)).toBeTruthy()
})
it('does not abort slow registration at the read deadline and abandons unsent files on logout', async () => {
 vi.useFakeTimers()
 let writeSignal:AbortSignal|undefined
 let finish!:()=>void
 const writes:string[]=[]
 vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
   if(init.method!=='POST')return page()
   writes.push(url)
   const [a]=JSON.parse(String(init.body)).items
   writeSignal=init.signal!
   return new Promise<Response>(resolve=>{finish=()=>resolve(Response.json(batch([item(a.client_id)])))})
 }))
 render(<BatchUpload {...props}/>);select([new File(['a'],'same.xlsx')])
 fireEvent.click(screen.getByText('开始上传'))
 await act(async()=>{await vi.advanceTimersByTimeAsync(16000)})
 expect(writeSignal?.aborted).toBe(false)
 await act(async()=>{clearApiSession();finish()})
 expect(writeSignal?.aborted).toBe(true)
 expect(writes).toEqual(['/api/v1/projects/p1/file-batches'])
})
it('queries uncertain upload before offering a retry and never duplicates a saved item',async()=>{
 let posts=0, reads=0;let saved=false
 vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{if(url.includes('/items/')){posts++;saved=true;throw new Error('lost')}if(init.method==='POST'){const body=JSON.parse(String(init.body));return Response.json(batch([item(body.items[0].client_id)]))}if(url.endsWith('/b1')){reads++;const ids=JSON.parse(String((fetch as ReturnType<typeof vi.fn>).mock.calls.find(([,i])=>i.method==='POST')![1].body));return Response.json(batch([{...item(ids.items[0].client_id,'queued'),file_id:'f1'}],2))}return page(saved?[batch([{...item('i1','queued'),file_id:'f1'}],2)]:[])}))
 render(<BatchUpload {...props}/>);select([new File(['a'],'same.xlsx')]);fireEvent.click(screen.getByText('开始上传'));await screen.findByText(/已保存，等待解析/);expect(posts).toBe(1);expect(reads).toBe(1);expect(screen.queryByText('核对后上传')).toBeNull()
})
it('restores missing local bytes and requires choosing the same name and size',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>page([batch()])));render(<BatchUpload {...props}/>);await screen.findByText('重新选择同一文件');const button=screen.getByText('核对后上传') as HTMLButtonElement;expect(button.disabled).toBe(true);fireEvent.change(screen.getByLabelText('重新选择同一文件'),{target:{files:[new File(['xx'],'same.xlsx')]}});expect(button.disabled).toBe(true);await screen.findByText('请选择名称和大小一致的原文件。');fireEvent.change(screen.getByLabelText('重新选择同一文件'),{target:{files:[new File(['a'],'same.xlsx')]}});expect(button.disabled).toBe(false)
})
it('clears batch contents on session invalidation and discards a late read',async()=>{
 let resolve!:(value:Response)=>void;vi.stubGlobal('fetch',vi.fn(()=>new Promise(r=>{resolve=r})));render(<BatchUpload {...props}/>);await act(async()=>{clearApiSession();resolve(page([batch()]))});expect(screen.queryByText('same.xlsx')).toBeNull()
})
it('pauses hidden page requests, refreshes on return and stops terminal polling',async()=>{
 vi.useFakeTimers();let visible='hidden';vi.spyOn(document,'visibilityState','get').mockImplementation(()=>visible as DocumentVisibilityState);const fetch=vi.fn(async()=>page([batch([item('i1','parsed')],4)]));vi.stubGlobal('fetch',fetch);render(<BatchUpload {...props}/>);await act(async()=>{await vi.advanceTimersByTimeAsync(5000)});expect(fetch).not.toHaveBeenCalled();visible='visible';await act(async()=>{document.dispatchEvent(new Event('visibilitychange'))});expect(fetch).toHaveBeenCalledTimes(1);await act(async()=>{await vi.advanceTimersByTimeAsync(15000)});expect(fetch).toHaveBeenCalledTimes(1)
})
it('does not overlap polling requests',async()=>{
 vi.useFakeTimers();let resolve!:(value:Response)=>void;const fetch=vi.fn(()=>new Promise(r=>{resolve=r}));vi.stubGlobal('fetch',fetch);render(<BatchUpload {...props}/>);await act(async()=>{await vi.advanceTimersByTimeAsync(10000)});expect(fetch).toHaveBeenCalledTimes(1);await act(async()=>{resolve(page([batch([item('i1','queued')],2)]))});await act(async()=>{await vi.advanceTimersByTimeAsync(5000)});expect(fetch).toHaveBeenCalledTimes(2)
})
it('rejects eleven selections and exposes mixed file validation without treating duplicate names as one',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>page()));render(<BatchUpload {...props}/>);select(Array.from({length:11},()=>new File(['a'],'same.xlsx')));expect((screen.getByText('开始上传') as HTMLButtonElement).disabled).toBe(true);select([new File(['a'],'same.xlsx'),new File(['b'],'same.xlsx'),new File([],'empty.xlsx'),new File(['x'],'bad.txt')]);expect(screen.getAllByText(/same.xlsx/)).toHaveLength(2);expect(screen.getByText('文件为空。')).toBeTruthy();expect(screen.getByText('仅支持 .xlsx、.docx、.pdf、.png、.jpg 或 .jpeg 文件。')).toBeTruthy();await waitFor(()=>expect(screen.queryByRole('alert')).toBeNull())
})

it.each([false,true])('replaces an uncertain local receipt when a later batch query confirms saved parsing (embedded=%s)',async(embedded)=>{
 let snapshot=batch();let confirmed=false
 vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
  if(init.method==='POST'&&url.endsWith('file-batches')){const body=JSON.parse(String(init.body));snapshot=batch([item(body.items[0].client_id)]);return Response.json(snapshot)}
  if(url.includes('/items/')||url.endsWith('/b1'))throw new Error('offline')
  return page(confirmed?[{...snapshot,revision:4,items:snapshot.items.map(i=>({...i,status:'parsed',file_id:'f1'}))}]:[])
 }));render(<BatchUpload {...props} embedded={embedded}/>);select([new File(['a'],'same.xlsx')]);fireEvent.click(screen.getByText('开始上传'));await screen.findByText(/接收结果待确认/);confirmed=true;fireEvent.click(screen.getByText('重新读取批次'));await screen.findByText(/解析完成/);expect(screen.queryByText(/接收结果待确认/)).toBeNull()
})

it('keeps newer polled parsed state when a late queued upload receipt arrives and rereads fail',async()=>{
 vi.useFakeTimers();const started=Date.now();let receiptReturned=false;let snapshot=batch();let finishUpload!:(response:Response)=>void
 const fetch=vi.fn(async(url:string,init:RequestInit)=>{
  if(init.method==='POST'&&url.endsWith('file-batches')){const body=JSON.parse(String(init.body));snapshot=batch([item(body.items[0].client_id)]);return Response.json(snapshot)}
  if(url.includes('/items/'))return new Promise<Response>(resolve=>{finishUpload=resolve})
  if(url.endsWith('/b1'))throw new Error('reread unavailable')
  if(receiptReturned)throw new Error('later read unavailable');if(Date.now()-started<5000)return page([snapshot]);return page([{...snapshot,revision:4,items:snapshot.items.map(i=>({...i,status:'parsed',file_id:'f1'}))}])
 });vi.stubGlobal('fetch',fetch);render(<BatchUpload {...props}/>);await act(async()=>{});select([new File(['a'],'same.xlsx')]);await act(async()=>{fireEvent.click(screen.getByText('开始上传'))});await act(async()=>{await vi.advanceTimersByTimeAsync(5000)});expect(screen.getByText(/解析完成/)).toBeTruthy();await act(async()=>{receiptReturned=true;finishUpload(Response.json({...snapshot.items[0],status:'queued',file_id:'f1'}))});expect(screen.getByText(/解析完成/)).toBeTruthy();expect(screen.queryByText(/接收结果待确认/)).toBeNull();expect(screen.queryByText(/已保存，等待解析/)).toBeNull()
})
it('replaces the five-batch page when an external new batch displaces an in-flight batch',async()=>{
 const make=(name:string,status:BatchItem['status']='parsed')=>({...batch([{...item(`i-${name}`,status),filename:`${name}.xlsx`}]),id:name})
 let rows=[make('old-flight','queued'),make('b2'),make('b3'),make('b4'),make('b5')]
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json({items:rows,total:6,page:1,page_size:5})));const view=render(<BatchUpload {...props}/>);await screen.findByText('old-flight.xlsx');rows=[make('new'),...rows.slice(1)];fireEvent.click(screen.getByText('重新读取批次'));await screen.findByText('new.xlsx');expect(view.container.querySelectorAll('article')).toHaveLength(5);expect(screen.queryByText('old-flight.xlsx')).toBeNull()
})
it('keeps the displayed batch page until the replacement is ready',async()=>{
 let finish!:(value: Response)=>void
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>url.includes('page=2')
   ? new Promise<Response>(resolve=>{finish=resolve})
   : Response.json({items:[batch([item('one','parsed')])],page:1,page_size:5,total:6})))
 render(<BatchUpload {...props} customerView/>)
 const first=await screen.findByText('same.xlsx')
 fireEvent.click(screen.getByText('下一页'))
 expect(screen.getByText('same.xlsx')).toBe(first)
 expect(first.closest('article')?.hasAttribute('inert')).toBe(true)
 expect(screen.getByText('1 / 2')).toBeTruthy()
 const second={...batch([{...item('two','parsed'),filename:'another.xlsx'}]),id:'b2'}
 await act(async()=>finish(Response.json({items:[second],page:2,page_size:5,total:6})))
 expect(screen.getByText('another.xlsx').closest('article')?.hasAttribute('inert')).toBe(false)
 expect(screen.getByText('2 / 2')).toBeTruthy()
})

it('returns to the first authoritative page when starting a batch from page two',async()=>{
 let created=false;let snapshot=batch();const requested:number[]=[]
 const make=(name:string)=>({...batch([{...item(`i-${name}`,'parsed'),filename:`${name}.xlsx`}]),id:name})
 const fetch=vi.fn(async(url:string,init:RequestInit)=>{
  if(init.method==='POST'&&url.endsWith('file-batches')){const body=JSON.parse(String(init.body));snapshot={...batch([item(body.items[0].client_id)]),id:'new-batch'};created=true;return Response.json(snapshot)}
  if(url.includes('/items/')){snapshot={...snapshot,revision:2,items:snapshot.items.map(i=>({...i,status:'queued',file_id:'f-new'}))};return Response.json(snapshot.items[0])}
  if(url.endsWith('/new-batch'))return Response.json(snapshot)
  const number=Number(new URL(url,'http://localhost').searchParams.get('page'));requested.push(number);return Response.json({items:number===1?(created?[snapshot,make('b1'),make('b2'),make('b3'),make('b4')]:[make('b1'),make('b2'),make('b3'),make('b4'),make('b5')]):[make('page-two')],total:created?7:6,page:number,page_size:5})
 });vi.stubGlobal('fetch',fetch);const view=render(<BatchUpload {...props}/>);await screen.findByText('b1.xlsx');fireEvent.click(screen.getByText('下一页'));await screen.findByText('page-two.xlsx');select([new File(['a'],'same.xlsx')]);fireEvent.click(screen.getByText('开始上传'));await waitFor(()=>expect(screen.getByText('上一页').getAttribute('disabled')).not.toBeNull());await screen.findByText('same.xlsx');expect(screen.queryByText('page-two.xlsx')).toBeNull();await waitFor(()=>expect(view.container.querySelectorAll('article')).toHaveLength(5));expect(requested.at(-1)).toBe(1)
})
it('reports only parsed files from batches started in this session to onChanged',async()=>{
 let snapshot=batch();let parsed=false;const onChanged=vi.fn()
 const old={...batch([{...item('old-item','parsed'),file_id:'fold'}],3),id:'b-old'}
 vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
  if(init.method==='POST'&&url.endsWith('file-batches')){const body=JSON.parse(String(init.body));snapshot=batch([item(body.items[0].client_id)]);return Response.json(snapshot)}
  if(url.includes('/items/')){snapshot={...snapshot,revision:2,items:snapshot.items.map(i=>({...i,status:'queued',file_id:'f1'}))};return Response.json(snapshot.items[0])}
  if(url.endsWith('/b1'))return Response.json(snapshot)
  return page(parsed?[{...snapshot,revision:4,items:snapshot.items.map(i=>({...i,status:'parsed',file_id:'f1'}))},old]:[old])
 }))
 render(<BatchUpload {...props} onChanged={onChanged}/>);await screen.findByText(/解析完成/)
 expect(onChanged.mock.calls.flat().flat()).not.toContain('fold')
 select([new File(['a'],'same.xlsx')]);fireEvent.click(screen.getByText('开始上传'));await screen.findByText(/已保存，等待解析/)
 expect(onChanged.mock.calls.flat().flat()).not.toContain('f1')
 parsed=true;fireEvent.click(screen.getByText('重新读取批次'))
 await waitFor(()=>expect(onChanged).toHaveBeenLastCalledWith(['f1']))
 expect(onChanged.mock.calls.flat().flat()).not.toContain('fold')
})
it.each(['zh-CN','en'] as const)('shows batch time in the interface language and readable file sizes in %s',async locale=>{
 setLocale(locale);vi.stubGlobal('fetch',vi.fn(async()=>page([batch()])))
 render(<BatchUpload {...props}/>)
 const created=new Date('2026-10-10T00:00:00Z').toLocaleString(locale)
 expect(await screen.findByText(`${locale==='en'?'Upload batch':'上传批次'} · ${created}`)).toBeTruthy()
 fireEvent.change(screen.getByLabelText(locale==='en'?'Select Excel / Word / PDF / image files for batch upload':'批量选择 Excel / Word / PDF / 图片 文件'),{target:{files:[
  new File([new Uint8Array(1.5*1024*1024)],'big.xlsx'),new File([new Uint8Array(2048)],'mid.xlsx'),new File([new Uint8Array(512)],'small.xlsx')]}})
 expect(screen.getByText(/big\.xlsx · 1\.5 MB/)).toBeTruthy()
 expect(screen.getByText(/mid\.xlsx · 2 KB/)).toBeTruthy()
 expect(screen.getByText(locale==='en'?/small\.xlsx · 512 bytes/:/small\.xlsx · 512 字节/)).toBeTruthy()
 expect(document.body.textContent).not.toContain('1572864')
})
