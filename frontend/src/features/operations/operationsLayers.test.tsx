import {AuthIdentityContext} from '../auth/AuthIdentityContext'
import {clearApiSession} from '../../shared/api/client'
import {workspaceFixture,taskFixture} from '../tasks/taskFixtures'
import {act,cleanup,fireEvent,render,renderHook,screen,waitFor,within} from '@testing-library/react'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import OperationsWorkspace from './OperationsWorkspace'
import {useOperationsList,useOperationsRead} from './operationsApi'
import {setApiSession} from '../../shared/api/client'

const account={id:'other',email:'other@example.test',role:'user',review_status:'approved',active:true,admin_revision:3,updated_at:1792700000,allowed_actions:['edit']}
let role='admin'
const baseFetch=async(url:string)=>Response.json(url==='/api/v1/auth/me'?{user:{id:'self',email:'self@example.test',role}}:url.includes('/users?')?{items:[account],total:1,page:1,page_size:10}:{items:[],total:0,page:1,page_size:10,coverage:{started_at:'2026-10-23',historical_missing_is_zero:false,policy:'retain_no_auto_delete'}})
const fetch=vi.fn(baseFetch)
beforeEach(()=>{role='admin';setApiSession('csrf','self');fetch.mockReset();fetch.mockImplementation(baseFetch);vi.stubGlobal('fetch',fetch)})
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.restoreAllMocks();window.history.replaceState(null,'','/')})
async function openAccounts() {
 fireEvent.click(await screen.findByRole('button',{name:'管理员'}))
 fireEvent.click(await screen.findByRole('button',{name:'账号管理'}))
 const tools = screen.getByRole('button',{name:'运营工具'})
 if (tools.getAttribute('aria-expanded') === 'false') fireEvent.click(tools)
 await screen.findByText('other@example.test')
}
async function start(){render(<OperationsWorkspace><p>Project remains</p></OperationsWorkspace>);await openAccounts()}
function accountRow(){return within(screen.getByText(account.email).closest('tr')!)}
it('keeps the main task filters visible and retains dates across collapse, search and refresh', async () => {
  await start()
  fireEvent.click(screen.getByRole('button', { name: '系统任务' }))
  const tasks = within(screen.getByRole('region', { name: '系统任务' }))
  const ready = () => tasks.findByText('没有符合筛选条件的记录。')
  await ready()
  const more = tasks.getByRole('button', { name: '更多筛选', expanded: false })
  for (const name of ['任务状态', '任务类型', '用户标识']) {
    expect(tasks.getByLabelText(name).closest('details:not([open]), [hidden]')).toBeNull()
  }
  const reads = () => fetch.mock.calls.filter(([url]) => url.startsWith('/api/v1/admin/tasks?'))
  const startTime = '2026-10-22T12:00'
  fireEvent.change(tasks.getByLabelText('任务状态'), { target: { value: 'failed' } })
  fireEvent.change(tasks.getByLabelText('任务类型'), { target: { value: 'boxplot' } })
  fireEvent.change(tasks.getByLabelText('用户标识'), { target: { value: '  other  ' } })
  fireEvent.click(more)
  fireEvent.change(tasks.getByLabelText('起始时间'), { target: { value: startTime } })
  fireEvent.click(more)
  expect(more.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(more)
  expect(more.getAttribute('aria-expanded')).toBe('true')
  expect(tasks.getByLabelText('起始时间')).toHaveProperty('value', startTime)
  expect(tasks.getByLabelText('任务状态')).toHaveProperty('value', 'failed')
  expect(reads()).toHaveLength(1)
  fireEvent.click(more)
  fireEvent.click(tasks.getByRole('button', { name: '搜索' }))
  await ready()
  const query = reads().at(-1)![0]
  expect(Object.fromEntries(new URLSearchParams(query.split('?')[1]))).toMatchObject({
    status: 'failed', task_type: 'boxplot', user_id: 'other', from: new Date(startTime).toISOString(), page: '1',
  })
  fireEvent.click(tasks.getByRole('button', { name: '刷新' }))
  await ready()
  expect(reads().slice(1).map(([url]) => url)).toEqual([query, query])
  fireEvent.click(tasks.getByRole('button', { name: '清除筛选' }))
  await ready()
  expect(reads().at(-1)![0]).toBe(reads()[0][0])
  expect(tasks.getByLabelText('任务状态')).toHaveProperty('value', '')
  expect(tasks.getByLabelText('任务类型')).toHaveProperty('value', '')
  expect(tasks.getByLabelText('用户标识')).toHaveProperty('value', '')
  expect(tasks.getByLabelText('起始时间')).toHaveProperty('value', '')
})
it('keeps the request and status filters visible and preserves advanced log criteria across search and refresh', async () => {
  await start()
  fireEvent.click(screen.getByRole('button', { name: '运行日志' }))
  const logs = within(screen.getByRole('region', { name: '请求日志' }))
  const reads = () => fetch.mock.calls.filter(([url]) => url.startsWith('/api/v1/admin/logs?')).map(([url]) => url)
  const ready = () => waitFor(() => expect(logs.getByRole('button', { name: '刷新' })).toHaveProperty('disabled', false))
  await ready()
  const more = logs.getByRole('button', { name: '更多筛选', expanded: false })
  const request = logs.getByRole('searchbox', { name: '请求标识' })
  const status = logs.getByRole('spinbutton', { name: 'HTTP 状态' })
  fireEvent.change(request, { target: { value: 'A'.repeat(32) } })
  fireEvent.click(logs.getByRole('button', { name: '搜索' }))
  await logs.findByText('请输入 32 位小写十六进制请求标识。')
  expect(reads()).toHaveLength(1)
  const id = 'a'.repeat(32)
  fireEvent.change(request, { target: { value: id } })
  fireEvent.change(status, { target: { value: '500' } })
  fireEvent.click(more)
  const from = '2026-10-22T12:00'
  const to = '2026-10-23T12:00'
  for (const [name, value] of [['任务标识', 't1'], ['用户标识', 'other'], ['起始时间', from], ['结束时间', to]]) {
    fireEvent.change(logs.getByLabelText(name), { target: { value } })
  }
  fireEvent.click(more)
  expect(more.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(more)
  expect(logs.getByLabelText('任务标识')).toHaveProperty('value', 't1')
  expect(logs.getByLabelText('起始时间')).toHaveProperty('value', from)
  expect(request).toHaveProperty('value', id)
  expect(reads()).toHaveLength(1)
  fireEvent.click(more)
  fireEvent.click(logs.getByRole('button', { name: '搜索' }))
  await ready()
  const query = reads().at(-1)!
  expect(Object.fromEntries(new URLSearchParams(query.split('?')[1]))).toMatchObject({
    request_id: id, status: '500', task_id: 't1', user_id: 'other', page: '1',
    from: new Date(from).toISOString(), to: new Date(to).toISOString(),
  })
  fireEvent.click(logs.getByRole('button', { name: '刷新' }))
  await ready()
  expect(reads().slice(1)).toEqual([query, query])
  fireEvent.click(logs.getByRole('button', { name: '清除筛选' }))
  await ready()
  expect(reads().at(-1)).toBe(reads()[0])
  expect(request).toHaveProperty('value', '')
  expect(status).toHaveProperty('value', '')
})
it('filters audit actors and targets separately and rejects inverted dates before a request', async () => {
  await start()
  fireEvent.click(screen.getByRole('button', { name: '运行日志' }))
  fireEvent.click(screen.getByRole('button', { name: '操作审计' }))
  const audit = within(screen.getByRole('region', { name: '操作审计' }))
  const more = audit.getByRole('button', { name: '更多筛选', expanded: false })
  const reads = () => fetch.mock.calls.filter(([url]) => url.startsWith('/api/v1/admin/audit?'))
  for (const [name, value] of [['操作者账号标识', 'staff'], ['目标账号标识', 'other']]) {
    const field = audit.getByLabelText(name)
    expect(field.closest('[hidden]')).toBeNull()
    fireEvent.change(field, { target: { value } })
  }
  fireEvent.click(more)
  fireEvent.change(audit.getByLabelText('起始时间'), { target: { value: '2026-10-23T12:00' } })
  fireEvent.change(audit.getByLabelText('结束时间'), { target: { value: '2026-10-22T12:00' } })
  fireEvent.click(audit.getByRole('button', { name: '搜索' }))
  await audit.findByText('起始时间必须早于结束时间。')
  expect(reads()).toHaveLength(1)
  fireEvent.change(audit.getByLabelText('结束时间'), { target: { value: '2026-10-24T12:00' } })
  fireEvent.click(audit.getByRole('button', { name: '搜索' }))
  await waitFor(() => expect(reads()).toHaveLength(2))
  expect(Object.fromEntries(new URLSearchParams(reads()[1][0].split('?')[1]))).toMatchObject({
    actor_user_id: 'staff', target_user_id: 'other',
    from: new Date('2026-10-23T12:00').toISOString(), to: new Date('2026-10-24T12:00').toISOString(),
  })
})
it('pauses hidden operational reads and ignores an aborted response',async()=>{
 const deny=vi.fn();let resolve!:(value:Response)=>void
 fetch.mockImplementationOnce(()=>new Promise<Response>(r=>{resolve=r}))
 const {result,rerender}=renderHook(({active})=>useOperationsRead<{items:string[]}>('/api/v1/admin/users',deny,active),{initialProps:{active:false}})
 expect(fetch).not.toHaveBeenCalled();rerender({active:true});expect(fetch).toHaveBeenCalledTimes(1)
 rerender({active:false});await act(async()=>resolve(Response.json({items:['obsolete']})))
 expect(result.current.data).toBeNull()
})
it('retains only same-scope list pages and drops the old page if access is refused',async()=>{
 const deny=vi.fn()
 const {result,rerender}=renderHook(({scope,page})=>useOperationsList<{items:unknown[]}>(
  '/api/v1/admin/users?page='+page,deny,true,undefined,scope),{initialProps:{scope:'one',page:1}})
 await waitFor(()=>expect(result.current.data?.items).toHaveLength(1))
 const previous=result.current.data
 let respond!:(value:Response)=>void
 fetch.mockImplementationOnce(()=>new Promise<Response>(resolve=>{respond=resolve}))
 rerender({scope:'one',page:2})
 expect(result.current.loading).toBe(true)
 expect(result.current.data).toBe(previous)
 await act(async()=>respond(Response.json({}, {status:403})))
 expect(deny).toHaveBeenCalledOnce()
 expect(result.current.data).toBeNull()
 rerender({scope:'one',page:1})
 await waitFor(()=>expect(result.current.data).toBeTruthy())
 fetch.mockImplementationOnce(()=>new Promise<Response>(resolve=>{respond=resolve}))
 rerender({scope:'two',page:1})
 expect(result.current.data).toBeNull()
 await act(async()=>respond(Response.json({items:[]})))
 expect(result.current.data?.items).toEqual([])
})
it('keeps the account table visible while editing and retains drafts through admin tabs',async()=>{
 await start()
 expect(screen.getByLabelText('账号搜索').closest('[hidden]')).toBeNull()
 expect(screen.getByRole('table')).toBeTruthy()
 fireEvent.change(accountRow().getByLabelText('账号角色'),{target:{value:'admin'}})
 fireEvent.change(accountRow().getByLabelText('账号状态'),{target:{value:'false'}})
 fireEvent.click(screen.getByRole('button',{name:'运行日志'}));fireEvent.click(screen.getByRole('button',{name:'账号管理'}))
 expect(accountRow().getByLabelText('账号角色')).toHaveProperty('value','admin')
 expect(accountRow().getByLabelText('账号状态')).toHaveProperty('value','false')
 expect(accountRow().getByRole('button',{name:'保存账号变更'})).toHaveProperty('disabled',false)
})
it('removes retained privileged content after server role revocation',async()=>{
 await start()
 fireEvent.change(accountRow().getByLabelText('账号角色'),{target:{value:'admin'}})
 fireEvent.click(screen.getByRole('button',{name:'项目工作区'}));role='user'
 fireEvent.click(screen.getByRole('button',{name:'管理员'}))
 await waitFor(()=>expect(screen.queryByRole('button',{name:'管理员'})).toBeNull())
 expect(document.querySelector('[aria-label="账号角色"]')).toBeNull()
 expect(document.body.textContent).not.toContain('other@example.test')
})
it('keeps an in-flight account operation mounted while switching views',async()=>{
 let resolve!:(value:Response)=>void;let signal:AbortSignal|undefined
 const normal=fetch.getMockImplementation()!
 fetch.mockImplementation((url:string,init?:RequestInit)=>init?.method==='PATCH'?new Promise<Response>(r=>{resolve=r;signal=init.signal??undefined}):normal(url))
 await start()
 fireEvent.change(accountRow().getByLabelText('账号角色'),{target:{value:'admin'}})
 fireEvent.click(accountRow().getByRole('button',{name:'保存账号变更'}));fireEvent.click(screen.getByRole('button',{name:'运行日志'}))
 expect(signal?.aborted).toBe(false)
 await act(async()=>resolve(Response.json({...account,admin_revision:4,role:'admin'})))
 expect(screen.getByRole('button',{name:'运行日志'}).getAttribute('aria-current')).toBe('page')
 expect(screen.queryByText('账号已保存，该账号需重新登录。')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'账号管理'}))
 expect(screen.getByText('账号已保存，该账号需重新登录。')).toBeTruthy()
 expect(await screen.findByRole('button',{name:'查看操作审计'})).toBeTruthy()
})

it('clears hidden account drafts and leave guards after session invalidation',async()=>{
 await start();fireEvent.change(accountRow().getByLabelText('账号状态'),{target:{value:'false'}})
 fireEvent.click(screen.getByRole('button',{name:'项目工作区'}))
 const dirtyEvent=new Event('beforeunload',{cancelable:true});window.dispatchEvent(dirtyEvent);expect(dirtyEvent.defaultPrevented).toBe(true)
 act(()=>clearApiSession());expect(document.querySelector('[aria-label="账号状态"]')).toBeNull()
 const cleanEvent=new Event('beforeunload',{cancelable:true});window.dispatchEvent(cleanEvent);expect(cleanEvent.defaultPrevented).toBe(false)
})
it('revokes cached administrator content on confirmed identity context changes',async()=>{
 const identity={id:'self',email:'self@example.test',role:'admin'}
 const {rerender}=render(<AuthIdentityContext.Provider value={identity}><OperationsWorkspace><p>Project</p></OperationsWorkspace></AuthIdentityContext.Provider>)
 await openAccounts()
 fireEvent.click(screen.getByRole('button',{name:'项目工作区'}))
 rerender(<AuthIdentityContext.Provider value={{...identity,role:'user'}}><OperationsWorkspace><p>Project</p></OperationsWorkspace></AuthIdentityContext.Provider>)
 expect(document.body.textContent).not.toContain('other@example.test')
})
it('retains independent log filter drafts and applies explicit task links',async()=>{
 const safe={id:'t1',user_id:'other',project_id:'p1',task_type:'boxplot',phase:'compute',status:'failed',revision:1,allowed_actions:[],can_open_workspace:false,attempt_count:1}
 fetch.mockImplementation(async(url:string)=>url.includes('/admin/tasks')?Response.json(url.includes('/tasks?')?{items:[safe],total:1,page:1,page_size:10}:safe):baseFetch(url))
 await start();fireEvent.click(screen.getByRole('button',{name:'运行日志'}))
 fireEvent.change(screen.getByLabelText('请求标识'),{target:{value:'request-draft'}})
 fireEvent.click(screen.getByRole('button',{name:'操作审计'}));fireEvent.change(screen.getByLabelText('目标账号标识'),{target:{value:'audit-draft'}})
 fireEvent.click(screen.getByRole('button',{name:'请求日志'}));expect(screen.getByLabelText('请求标识')).toHaveProperty('value','request-draft')
 fireEvent.click(screen.getByRole('button',{name:'系统任务'}));fireEvent.click(await screen.findByRole('button',{name:'查看安全详情'}))
 const detail=within(await screen.findByRole('region',{name:'任务安全详情'}))
 expect(detail.getByText('只读')).toBeTruthy()
 expect(screen.queryByRole('button',{name:'搜索'})).toBeNull()
 expect(fetch.mock.calls.some(([url])=>url.endsWith('/workspace'))).toBe(false)
 fireEvent.click(screen.getByRole('button',{name:'查看关联日志'}));expect(screen.getByLabelText('关联任务')).toHaveProperty('value','图表生成')
 await waitFor(()=>expect(fetch.mock.calls.some(([url])=>url.includes('/logs?task_id=t1'))).toBe(true))
 fireEvent.change(screen.getByLabelText('请求标识'),{target:{value:'linked-task-draft'}})
 fireEvent.click(screen.getByRole('button',{name:'账号管理'}));fireEvent.click(screen.getByRole('button',{name:'运行日志'}))
 expect(screen.getByLabelText('请求标识')).toHaveProperty('value','linked-task-draft')
 expect(screen.getByLabelText('关联任务')).toHaveProperty('value','图表生成')
 fireEvent.click(screen.getByRole('button',{name:'操作审计'}));fireEvent.change(screen.getByLabelText('目标账号标识'),{target:{value:'retained-audit-draft'}})
 fireEvent.click(screen.getByRole('button',{name:'系统任务'}));fireEvent.click(screen.getByRole('button',{name:'查看关联日志'}))
 expect(screen.getByRole('button',{name:'请求日志'}).getAttribute('aria-pressed')).toBe('true')
 expect(screen.getByLabelText('请求标识')).toHaveProperty('value','linked-task-draft')
 expect(screen.getByLabelText('关联任务')).toHaveProperty('value','图表生成')
 fireEvent.click(screen.getByRole('button',{name:'操作审计'}));expect(screen.getByLabelText('目标账号标识')).toHaveProperty('value','retained-audit-draft')
})
it('keeps the own task layer and exact project deep link after returning through the list',async()=>{
 const safe={id:'t1',user_id:'self',project_id:'p1',task_type:'boxplot',phase:'compute',status:'failed',revision:1,allowed_actions:['retry'],can_open_workspace:true,attempt_count:1}
 fetch.mockImplementation(async(url:string)=>url.includes('/admin/tasks')?Response.json(url.includes('/tasks?')?{items:[safe],total:1,page:1,page_size:10}:safe):url.endsWith('/workspace')?Response.json({...workspaceFixture,task:{...taskFixture,status:'failed',display_status:'failed'},wait:null,allowed_actions:['retry']}):baseFetch(url))
 await start();fireEvent.click(screen.getByRole('button',{name:'系统任务'}));fireEvent.click(await screen.findByRole('button',{name:'查看安全详情'}))
 expect((await screen.findByRole('link',{name:'在项目中打开'})).getAttribute('href')).toBe('#project=p1&section=tasks&task=t1')
 fireEvent.click(screen.getByRole('button',{name:'打开本人的任务详情'}))
 await act(() => vi.dynamicImportSettled())
 await screen.findByRole('heading',{name:'任务详情'})
 fireEvent.click(screen.getByRole('button',{name:'待处理'}));fireEvent.click(screen.getByRole('button',{name:'返回任务安全详情'}));fireEvent.click(screen.getByRole('button',{name:'返回任务列表'}))
 fireEvent.click(await screen.findByRole('button',{name:'查看安全详情'}));fireEvent.click(await screen.findByRole('button',{name:'打开本人的任务详情'}))
 expect(screen.getByRole('button',{name:'待处理'}).getAttribute('aria-current')).toBe('page')
})
it('reopens the same explicit account audit without resetting either log filter draft',async()=>{
 await start()
 fireEvent.click(accountRow().getByRole('button',{name:'查看操作审计'}))
 await waitFor(()=>expect(fetch.mock.calls.some(([url])=>url.includes('/audit?target_user_id=other'))).toBe(true))
 expect(screen.getByRole('button',{name:'操作审计'}).getAttribute('aria-pressed')).toBe('true');expect(screen.getByLabelText('目标账号')).toHaveProperty('value',account.email);fireEvent.change(screen.getByLabelText('操作者账号标识'),{target:{value:'actor-draft'}})
 fireEvent.click(screen.getByRole('button',{name:'请求日志'}));fireEvent.change(screen.getByLabelText('请求标识'),{target:{value:'retained-request-draft'}});fireEvent.click(screen.getByRole('button',{name:'账号管理'}));fireEvent.click(screen.getByRole('button',{name:'查看操作审计'}))
 expect(screen.getByRole('button',{name:'操作审计'}).getAttribute('aria-pressed')).toBe('true');expect(screen.getByLabelText('操作者账号标识')).toHaveProperty('value','actor-draft');expect(screen.getByLabelText('目标账号')).toHaveProperty('value',account.email)
 fireEvent.click(screen.getByRole('button',{name:'请求日志'}));expect(screen.getByLabelText('请求标识')).toHaveProperty('value','retained-request-draft')
})

it.each(['task', 'account'])('retargets the same %s after clearing filters, preserving the page on an unchanged link', async kind => {
  const task = kind === 'task'
  const path = task ? '/admin/logs?' : '/admin/audit?'
  const target = task ? 'task_id' : 'target_user_id'
  const safe = { id:'t1', user_id:'other', project_id:'p1', task_type:'boxplot', phase:'compute', status:'failed', revision:1, allowed_actions:[], can_open_workspace:false, attempt_count:1 }
  fetch.mockImplementation(async (url: string) => {
    if (url.includes('/admin/tasks')) return Response.json(url.includes('/tasks?') ? { items:[safe], total:1, page:1, page_size:10 } : safe)
    if (url.includes(path)) return Response.json({ ...await (await baseFetch(url)).json(), total:15 })
    return baseFetch(url)
  })
  await start()
  if (task) {
    fireEvent.click(screen.getByRole('button', { name:'系统任务' }))
    fireEvent.click(await screen.findByRole('button', { name:'查看安全详情' }))
  }
  const open = async () => fireEvent.click(await screen.findByRole('button', { name:task ? '查看关联日志' : '查看操作审计' }))
  const back = () => fireEvent.click(screen.getByRole('button', { name:task ? '系统任务' : '账号管理' }))
  const lastQuery = () => new URLSearchParams(fetch.mock.calls.filter(([url]) => url.includes(path)).at(-1)?.[0].split('?')[1])
  await open()
  fireEvent.click(await screen.findByRole('button', { name:'下一页' }))
  await waitFor(() => expect(lastQuery().get('page')).toBe('2'))
  back()
  await open()
  expect(lastQuery().get('page')).toBe('2')
  fireEvent.click(screen.getByRole('button', { name:'清除筛选' }))
  await waitFor(() => expect(lastQuery().has(target)).toBe(false))
  fireEvent.change(screen.getByLabelText(task ? '任务标识' : '目标账号标识'), { target:{value:'unrelated'} })
  fireEvent.click(screen.getByRole('button', { name:'搜索' }))
  await waitFor(() => expect(lastQuery().get(target)).toBe('unrelated'))
  back()
  await open()
  await waitFor(() => expect(lastQuery().get(target)).toBe(task ? 't1' : account.id))
  expect(lastQuery().get('page')).toBe('1')
  expect(screen.queryByDisplayValue('unrelated')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name:'清除筛选' }))
  back()
  await open()
  await waitFor(() => expect(lastQuery().get(target)).toBe(task ? 't1' : account.id))
})
