import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import SavedUsageSummaries from './SavedUsageSummaries'
import {setApiSession,clearApiSession} from '../../shared/api/client'
import {setLocale} from '../../shared/i18n'
const summary={call_count:2,estimated_micro_usd:10,estimated_unknown_count:1,actual_micro_usd:null,actual_known_micro_usd:0,actual_unknown_count:2,reconciled_count:0,partial_count:0,pending_count:2,not_applicable_count:0,reserved_micro_usd:5,accounted_micro_usd:0,tool_call_count:2,tool_call_unknown_count:1,configured_tool_call_count:2,observed_actual_tool_uses:2,actual_tool_usage_known_calls:1,actual_tool_usage_unknown_calls:1,input_tokens:{known:1,unknown_count:1},output_tokens:{known:1,unknown_count:1},total_tokens:{known:2,unknown_count:1}}
const capture={id:'s1',created_at:'2026-10-25T00:00:00Z',asof:'2026-10-25T00:00:00Z',source_revision:'admin-usage-capture-v1',sha256:'a'.repeat(64),filters:{model:'exact',group_by:'model'},result:{summary,by_provenance:{},groups:[{key:'exact',summary,by_provenance:{}}],group_by:'model',coverage:{historical_missing_is_zero:false,immutable_recomputed:['tokens'],captured_mutable:['tool_evidence'],excludes:['budget_balances']}},items:[],total:12,page:1,page_size:10,group_total:1,group_page:1,group_page_size:10}
let mock:ReturnType<typeof vi.fn>,verified=true,denied=false
beforeEach(()=>{verified=true;denied=false;setApiSession('csrf','admin');mock=vi.fn(async(url:string,init?:RequestInit)=>{if(denied)return Response.json({detail:{code:'forbidden'}},{status:403});if(url.endsWith('/verify'))return Response.json({verified,errors:verified?[]:['usage_source_mismatch'],asof:capture.asof,source_revision:capture.source_revision,captured_mutable_fields:['tool_evidence']});if(init?.method==='POST')return Response.json(capture);if(url.includes('/s1?'))return Response.json(capture);return Response.json({items:[capture],page:1,page_size:10,total:12})});vi.stubGlobal('fetch',mock)})
afterEach(()=>{cleanup();vi.unstubAllGlobals();setLocale('zh-CN')})
it('keeps refresh beside the list tabs and only offers details after a selection', async () => {
  mock.mockResolvedValueOnce(Response.json({items: [], total: 0, page: 1, page_size: 10}))
  render(<SavedUsageSummaries filters={{}} onForbidden={() => {}} />)
  expect((await screen.findByText('没有符合筛选条件的记录。')).closest('td')?.colSpan).toBe(4)
  const tabs = screen.getByRole('navigation', {name: '保存汇总工作视图'})
  expect(screen.queryByRole('heading', {name: '已保存的用量汇总'})).toBeNull()
  expect(screen.queryByRole('button', {name: '下一页汇总'})).toBeNull()
  expect(within(tabs).queryByRole('button', {name: '保存汇总详情'})).toBeNull()
  const refresh = screen.getByRole('button', {name: '刷新'})
  expect(tabs.closest('.admin-account-toolbar')?.lastElementChild).toBe(refresh)
  fireEvent.click(refresh)
  fireEvent.click(await screen.findByRole('button', {name: '查看保存汇总'}))
  await screen.findByRole('article')
  expect(screen.queryByRole('heading', {name: '保存汇总详情'})).toBeNull()
  expect(screen.queryByRole('button', {name: '刷新'})).toBeNull()
  fireEvent.click(within(tabs).getByRole('button', {name: '生成参数'}))
  expect(screen.queryByRole('button', {name: '刷新'})).toBeNull()
  const generate = within(screen.getByRole('region', {name: '生成参数'}))
  expect(generate.getByText('聚合维度').nextElementSibling?.textContent).toBe('模型')
  fireEvent.click(within(tabs).getByRole('button', {name: '保存汇总详情'}))
  expect(screen.getByRole('article', {name: '保存汇总详情'}).textContent).not.toContain('admin-usage-capture-v1')
  expect(mock).toHaveBeenCalledTimes(3)
})
it('shows only applied filters and saves their original values', async () => {
  const applied = {model: 'exact', from: '2026-10-01T00:00:00Z', group_by: 'day'}
  render(<SavedUsageSummaries filters={{...applied, page: '9'}} onForbidden={() => {}}/>)
  await screen.findByRole('button', {name: '查看保存汇总'})
  fireEvent.click(screen.getByRole('button', {name: '生成参数'}))
  const fields = within(screen.getByRole('region', {name: '生成参数'}))
  expect(fields.getAllByRole('definition').map(field => field.textContent)).toEqual(['日', 'exact', new Date(applied.from).toLocaleString('zh-CN')])
  fireEvent.click(screen.getByRole('button', {name: '保存用量汇总'}))
  expect((await screen.findByText('用量汇总已保存。')).getAttribute('popover')).toBe('manual')
  const saved = mock.mock.calls.find(([,init]) => init?.method === 'POST')!
  expect(JSON.parse(saved[1].body)).toEqual(applied)
  fireEvent.click(screen.getByRole('button', {name: '汇总列表'}))
  expect(await screen.findByRole('button', {name: '查看保存汇总'})).toBeTruthy()
})
it('distinguishes zero from unknown costs, pages groups and calls independently and retains verification', async () => {
  const call = {id: 'call-1', model: 'saved-model', provider_provenance: 'openai_live', status: 'completed',
    reconciliation: {status: 'pending', actual_micro_usd: null}, estimated_cost_micro_usd: 0}
  const response = mock.getMockImplementation()!
  mock.mockImplementation((url: string, init?: RequestInit) => url.includes('/s1?')
    ? Promise.resolve(Response.json({...capture, group_total: 11, items: [call]})) : response(url, init))
  render(<SavedUsageSummaries filters={{}} onForbidden={() => {}}/>)
  fireEvent.click(await screen.findByRole('button', {name: '查看保存汇总'}))
  await screen.findByRole('article')
  expect(screen.getAllByText('未知（尚未完整核对）').length).toBeGreaterThan(0)
  const cells = within(screen.getByText('saved-model').closest('tr')!).getAllByRole('cell')
  expect(cells.slice(-2).map(cell => cell.textContent)).toEqual(['USD 0.000000', '未知'])
  for (const name of ['下一页保存调用', '下一页保存聚合']) {
    fireEvent.click(screen.getByRole('button', {name}))
    await waitFor(() => expect(screen.getByRole('button', {name: '核对保存汇总'})).toHaveProperty('disabled', false))
  }
  const pages = mock.mock.calls.filter(([url]) => url.includes('/s1?')).map(([url]) => {
    const params = new URLSearchParams(url.split('?')[1])
    return [params.get('page'), params.get('group_page')]
  })
  expect(pages).toEqual([['1', '1'], ['2', '1'], ['2', '2']])
  fireEvent.click(screen.getByRole('button', {name: '核对保存汇总'}))
  await screen.findByText('保存汇总核对一致。')
  expect(screen.getByText('汇总与原来源核对不代表费用已结算。')).toBeTruthy()
  expect(screen.queryByText('admin-usage-capture-v1')).toBeNull()
  fireEvent.click(screen.getByRole('button', {name: '汇总列表'}))
  await screen.findByRole('button', {name: '查看保存汇总'})
  fireEvent.click(screen.getByRole('button', {name: '保存汇总详情'}))
  expect(screen.getByRole('status').textContent).toContain('保存汇总核对一致。')
})
it('distinguishes a failed verification and clears privileged data on session change',async()=>{
 setLocale('en');render(<SavedUsageSummaries filters={{}} onForbidden={()=>{}}/>);fireEvent.click((await screen.findAllByRole('button',{name:'View saved summary'}))[0]);await screen.findByRole('article');verified=false;fireEvent.click(screen.getByRole('button',{name:'Verify saved summary'}));await screen.findByText('Verification found a mismatch in the saved summary.');expect(screen.queryByText('usage_source_mismatch')).toBeNull();act(()=>clearApiSession());expect(screen.queryByRole('article')).toBeNull()
})
it('removes the saved capture on a server denial',async()=>{const forbidden=vi.fn();render(<SavedUsageSummaries filters={{}} onForbidden={forbidden}/>);fireEvent.click((await screen.findAllByRole('button',{name:'查看保存汇总'}))[0]);await screen.findByRole('article');denied=true;fireEvent.click(screen.getByRole('button',{name:'核对保存汇总'}));await waitFor(()=>expect(forbidden).toHaveBeenCalled());expect(screen.queryByRole('article')).toBeNull()})
it('layers list, detail and generation while retaining a pending save across hidden views',async()=>{
 let finish!:(value:Response)=>void
 mock.mockImplementation(async(url:string,init?:RequestInit)=>{
  if(init?.method==='POST')return new Promise<Response>(resolve=>{finish=resolve})
  if(url.includes('/s1?'))return Response.json(capture)
  return Response.json({items:[capture],total:12})
 })
 const register=vi.fn((_guard:()=>boolean,_isDirty?:()=>boolean)=>()=>{})
 const view=render(<SavedUsageSummaries filters={{model:'exact'}} registerLeaveGuard={register} onForbidden={()=>{}} />)
 fireEvent.click((await screen.findAllByRole('button',{name:'查看保存汇总'}))[0])
 await screen.findByRole('article')
 expect(screen.queryByRole('button',{name:'查看保存汇总'})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'生成参数'}))
 expect(screen.getByText('筛选时间按调用建立时间，统计截止由服务器保存时确定。')).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'保存用量汇总'}))
 await waitFor(()=>expect(finish).toBeTruthy())
 const save=mock.mock.calls.find(([,init])=>init?.method==='POST')!
 expect(register.mock.calls.at(-1)?.[1]?.()).toBe(true)
 view.rerender(<SavedUsageSummaries filters={{model:'exact'}} active={false} registerLeaveGuard={register} onForbidden={()=>{}} />)
 expect(save[1].signal.aborted).toBe(false)
 await act(async()=>finish(Response.json(capture)))
 expect(register.mock.calls.at(-1)?.[1]?.()).toBe(false)
})
it('aborts an unfinished detail GET when moving to another saved-summary view',async()=>{
 mock.mockImplementation(async(url:string)=>url.includes('/s1?')?new Promise<Response>(()=>{}):Response.json({items:[capture],total:12}))
 render(<SavedUsageSummaries filters={{}} onForbidden={()=>{}} />)
 fireEvent.click((await screen.findAllByRole('button',{name:'查看保存汇总'}))[0])
 const detail=mock.mock.calls.find(([url])=>url.includes('/s1?'))!
 expect(detail[1].signal.aborted).toBe(false)
 fireEvent.click(screen.getByRole('button',{name:'生成参数'}))
 expect(detail[1].signal.aborted).toBe(true)
 expect(screen.getByRole('button',{name:'保存用量汇总'}).hasAttribute('disabled')).toBe(false)
})

it('shows saved scope labels without exposing project or account keys', async () => {
  const get = mock.getMockImplementation()!
  mock.mockImplementation((url: string, init?: RequestInit) => url.includes('/s1?') ? Promise.resolve(Response.json({
    ...capture, filters: { group_by: 'project', user_id: 'private-owner' },
    result: { ...capture.result, groups: [{key: 'private-project', summary, by_provenance: {}}] },
    group_labels: { 'private-project': { label: 'Test study' } },
  })) : get(url, init))
  render(<SavedUsageSummaries filters={{}} onForbidden={() => {}} />)
  fireEvent.click(await screen.findByRole('button', {name: '查看保存汇总'}))
  const details = await screen.findByRole('article')
  expect(details.textContent).toContain('Test study')
  expect(details.textContent).not.toMatch(/private-owner|private-project|admin-usage-capture/)
})
