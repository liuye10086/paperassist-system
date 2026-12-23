import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import RuntimeStatus from './RuntimeStatus'
import RuntimeNotice from './RuntimeNotice'
import OperationsWorkspace from './OperationsWorkspace'
import {AuthIdentityContext} from '../auth/AuthIdentityContext'
import AuthBoundary from '../auth/AuthBoundary'
import useProjectSelection from '../projects/useProjectSelection'
import {clearApiSession, setApiSession} from '../../shared/api/client'
import {setLocale} from '../../shared/i18n'
import {apiError,translate} from '../../shared/i18n'

const now = new Date('2026-10-27T05:00:00Z')
const healthy = {status:'healthy', observed_at:now.toISOString()}
const sample = () => ({status:'normal',reason:'observed_available',observed_at:now.toISOString(),
 coverage:{status:'observed',observed_at:now.toISOString(),sample_seconds:15,stale_after_seconds:45,historical_missing_is_zero:false},
 services:{worker:healthy,dispatcher:healthy,broker:healthy},database:healthy,
 queue:{queued_count:0,oldest_pending_age_seconds:null},
 failures:{failed:0,denominator:0,ratio:null,window_seconds:3600,window_start:'2026-10-27T04:00:00Z',window_end:now.toISOString(),coverage:'terminal_tasks_updated_in_window'},
 budgets:{status:'unknown',registered_user_budgets:0,limit_micro_usd:null,reserved_micro_usd:null,accounted_micro_usd:null,coverage:'registered_user_budgets_only_not_global_balance'},
 disk:{free_bytes:0,total_bytes:100,coverage:'data_filesystem_only'},external_limits:null,
 concurrency:{desired:2,effective:1,deployment_ceiling:2,pending_restart:true,desired_configuration_id:'desired-config',desired_configuration_sha256:'a'.repeat(64),effective_configuration_id:'startup-config',effective_configuration_sha256:'b'.repeat(64)}})
let mock:ReturnType<typeof vi.fn>
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(now);setApiSession('csrf','admin');mock=vi.fn(async()=>Response.json(sample()));vi.stubGlobal('fetch',mock)})
afterEach(()=>{cleanup();vi.useRealTimers();vi.unstubAllGlobals();setLocale('zh-CN')})
async function flush(){await act(async()=>{await Promise.resolve();await Promise.resolve()})}
const forbidden=vi.fn()
it('preserves the exact artifact deep link through login',async()=>{
 const original=window.location.href
 const hash='#project=retained-project&section=artifacts&view=detail&artifact=saved-report&kind=report&page=2'
 function ExistingRoute(){const route=useProjectSelection(()=>{},()=>{});return <output aria-label="Existing route">{JSON.stringify({project:route.instance?.id,section:route.section,artifact:route.artifactNavigation})}</output>}
 try{
  clearApiSession()
  window.history.replaceState(null,'',hash)
  mock.mockImplementation(async(url:string)=>{
   if(url==='/api/v1/auth/me')return Response.json({},{status:401})
   if(url==='/api/v1/auth/login')return Response.json({csrf_token:'login-csrf',user:{id:'user',email:'user@example.test',role:'user'}})
   if(url==='/api/v1/projects/retained-project')return Response.json({id:'retained-project',name:'Saved project',research_topic:'topic',project_type:'sci',file_count:1,created_at:now.toISOString(),updated_at:now.toISOString()})
   return Response.json({status:'maintenance',reason:'operator_maintenance',observed_at:now.toISOString()})
  })
  render(<AuthBoundary><ExistingRoute/></AuthBoundary>);await flush()
  expect(window.location.hash).toBe(hash)
  fireEvent.click(screen.getByRole('button',{name:'密码登录'}))
  fireEvent.change(screen.getByLabelText('邮箱'),{target:{value:'user@example.test'}})
  fireEvent.change(screen.getByLabelText('密码'),{target:{value:'test-password'}})
  fireEvent.click(screen.getByRole('button',{name:'登录'}));await flush()
  expect(window.location.hash).toBe(hash)
  expect(JSON.parse(screen.getByLabelText('Existing route').textContent!)).toEqual({project:'retained-project',section:'artifacts',artifact:{view:'detail',artifactId:'saved-report',kind:'report',page:2}})
  expect(mock.mock.calls.filter(([url])=>url==='/api/v1/auth/login')).toHaveLength(1)
 }finally{window.history.replaceState(null,'',original)}
})
it('delays the initial wait without flashing unknown health or a missing sample', async () => {
 let finish!: (response: Response) => void
 mock.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve }))
 render(<RuntimeStatus onForbidden={forbidden}/>)
 expect(screen.getByRole('button', {name: '刷新'})).toHaveProperty('disabled', true)
 expect(screen.queryByRole('status')).toBeNull()
 expect(screen.queryAllByText('未知')).toHaveLength(0)
 await act(async () => vi.advanceTimersByTime(500))
 expect(screen.getByRole('status').textContent).toBe('正在读取运营信息……')
 await act(async () => finish(Response.json(sample())))
 expect(screen.queryByRole('status')).toBeNull()
 expect(screen.getAllByText('健康')).toHaveLength(4)
})
it('keeps a recent sample visible while returning to the panel', async () => {
 const view = render(<RuntimeStatus onForbidden={forbidden}/>)
 await flush()
 const queue = screen.getByRole('region', {name:'任务队列'})
 view.rerender(<RuntimeStatus onForbidden={forbidden} active={false}/>)
 vi.setSystemTime(new Date(now.getTime() + 5_000))
 mock.mockImplementationOnce(() => new Promise(() => {}))
 view.rerender(<RuntimeStatus onForbidden={forbidden}/>)
 expect(screen.queryByRole('status')).toBeNull()
 expect(screen.getByRole('region', {name:'任务队列'})).toBe(queue)
 expect(screen.getAllByText('健康')).toHaveLength(4)
})
it('expires old health immediately when resuming active or visible after the clock was paused',async()=>{
 const visibility=vi.spyOn(document,'visibilityState','get')
 try{
  for(const paused of ['active','visible']){
   vi.setSystemTime(now);visibility.mockReturnValue('visible');mock.mockImplementation(async()=>Response.json(sample()))
   const view=render(<RuntimeStatus onForbidden={forbidden}/>);await flush()
   expect(screen.getAllByText('健康')).toHaveLength(4)
   mock.mockImplementation(()=>new Promise(()=>{}))
   if(paused==='active')view.rerender(<RuntimeStatus onForbidden={forbidden} active={false}/>)
   else{visibility.mockReturnValue('hidden');fireEvent(document,new Event('visibilitychange'))}
   vi.setSystemTime(new Date(now.getTime()+60_000))
   if(paused==='active')view.rerender(<RuntimeStatus onForbidden={forbidden}/>)
   else{visibility.mockReturnValue('visible');fireEvent(document,new Event('visibilitychange'))}
   expect(screen.getByText('采样已过期。')).toBeTruthy()
   expect(screen.queryByText('健康')).toBeNull();expect(screen.queryByText('startup-config')).toBeNull()
   expect(screen.queryByRole('region',{name:'任务队列'})).toBeNull()
   expect(screen.getByText('最近采样').parentElement?.textContent).toContain(now.toLocaleString('zh-CN'))
   await act(async()=>vi.advanceTimersByTime(1_000))
   expect(screen.getByText('采样已过期。')).toBeTruthy();expect(screen.queryByText('健康')).toBeNull()
   view.unmount()
  }
 }finally{visibility.mockRestore()}
})
it('integrates the admin runtime tab with active polling and immediate role revocation',async()=>{
 let role='admin',denied=false
 mock.mockImplementation(async(url:string)=>{
  if(url==='/api/v1/runtime/status')return Response.json({status:'maintenance',reason:'operator_maintenance',observed_at:now.toISOString()})
  if(url==='/api/v1/admin/runtime/status')return denied?Response.json({detail:{code:'forbidden'}},{status:403}):Response.json(sample())
  if(url==='/api/v1/auth/me')return Response.json({user:{id:'admin',email:'admin@example.test',role}})
  return Response.json({items:[],total:0,page:1,page_size:10})
 })
 render(<AuthIdentityContext.Provider value={{id:'admin',email:'admin@example.test',role:'admin'}}><OperationsWorkspace><input aria-label="Retained project draft" defaultValue="text"/></OperationsWorkspace></AuthIdentityContext.Provider>)
 const draft=screen.getByLabelText('Retained project draft')
 fireEvent.change(draft,{target:{value:'edited draft'}})
 expect(mock.mock.calls.some(([url])=>url==='/api/v1/admin/runtime/status')).toBe(false)
 fireEvent.click(screen.getByRole('button',{name:'管理员'}));fireEvent.click(screen.getByRole('button',{name:'运营工具'}));fireEvent.click(screen.getByRole('button',{name:'运行状态'}));await flush()
 expect(screen.getByText('等待显式重启')).toBeTruthy();expect(screen.queryByText('desired-config')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'项目工作区'}));const count=mock.mock.calls.filter(([url])=>url==='/api/v1/admin/runtime/status').length
 await act(async()=>vi.advanceTimersByTime(16_000));expect(mock.mock.calls.filter(([url])=>url==='/api/v1/admin/runtime/status')).toHaveLength(count)
 expect(screen.getByLabelText('Retained project draft')).toBe(draft)
 expect(draft).toHaveProperty('value','edited draft')
 denied=true;role='user';fireEvent.click(screen.getByRole('button',{name:'管理员'}));await flush()
 expect(screen.queryByRole('button',{name:'管理员'})).toBeNull();expect(screen.queryByText('等待显式重启')).toBeNull();expect(screen.queryByText('desired-config')).toBeNull()
})
it('translates maintenance admission errors from fixed codes without trusting server prose',()=>{
 for(const locale of ['zh-CN','en'] as const){
  setLocale(locale)
  expect(translate(apiError({detail:{code:'service_maintenance',message:'SECRET'}},'fallback'))).toBe(locale==='en'?'The system is under maintenance and is not accepting new changes or tasks. Please try again later.':'系统维护中，暂不接受新的修改或任务，请稍后重试。')
  expect(translate(apiError({detail:{code:'service_unavailable',message:'SECRET'}},'fallback'))).toBe(locale==='en'?'Runtime status is unconfirmed. Please try again later.':'运行状态暂不可确认，请稍后重试。')
 }
})
it('shows observed zero separately from unknown, coverage, identities and desired versus effective concurrency',async()=>{
 render(<RuntimeStatus onForbidden={forbidden}/>);await flush()
 expect(within(screen.getByRole('region',{name:'任务队列'})).getByText('0')).toBeTruthy()
 expect(within(screen.getByRole('region',{name:'任务失败覆盖'})).getByText('0 / 0')).toBeTruthy()
 expect(screen.getByText('按终态任务的最后更新时间统计。')).toBeTruthy()
 expect(screen.queryByRole('region',{name:'用户预算观测'})).toBeNull()
 expect(screen.getByText('限流次数 / 响应数')).toBeTruthy()
 expect(screen.queryByText(/429/)).toBeNull()
 expect(screen.getByText('0 B')).toBeTruthy()
 expect(screen.getByText('100 B')).toBeTruthy()
 expect(document.body.textContent).not.toMatch(/desired-config|startup-config|a{64}|b{64}/)
 expect(screen.getByText('期望并发数')).toBeTruthy();expect(screen.getByText('实际并发数')).toBeTruthy()
 expect(screen.getByText('等待显式重启')).toBeTruthy();expect(screen.queryByRole('button',{name:/重启/})).toBeNull()
 expect(mock.mock.calls[0][0]).toBe('/api/v1/admin/runtime/status')
})
it('refreshes on demand without overlapping requests or resetting scheduled polling', async () => {
 render(<RuntimeStatus onForbidden={forbidden}/>); await flush()
 await act(async () => vi.advanceTimersByTime(5_000))
 let finish!: (value: Response) => void
 mock.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve }))
 const refresh = screen.getByRole('button', { name: '刷新' })
 fireEvent.click(refresh)
 expect(refresh).toHaveProperty('disabled', true)
 fireEvent.click(refresh)
 expect(mock).toHaveBeenCalledTimes(2)
 await act(async () => finish(Response.json({ ...sample(), queue: { queued_count: 2, oldest_pending_age_seconds: 90 } })))
 expect(refresh).toHaveProperty('disabled', false)
 expect(within(screen.getByRole('region', { name: '任务队列' })).getByText(/1.5\s*分钟/)).toBeTruthy()
 await act(async () => vi.advanceTimersByTime(10_000))
 expect(mock).toHaveBeenCalledTimes(3)
 expect(screen.getByText('无排队任务')).toBeTruthy()
})
it('formats capacity and local times while hiding expired service and provider readings', async () => {
 const stale = new Date(now.getTime() - 46_000).toISOString()
 mock.mockResolvedValueOnce(Response.json({
  ...sample(),
  services: { ...sample().services, worker: { ...healthy, observed_at: stale } },
  disk: { ...sample().disk, free_bytes: 1536 * 1024 ** 2, total_bytes: 1024 ** 4 },
  external_limits: { observed_at: stale, window_seconds: 60, observed_calls: 9, observed_429: 3, coverage: 'recorded_provider_responses' },
 }))
 render(<RuntimeStatus onForbidden={forbidden}/>); await flush()
 expect(screen.getByText('1.5 GiB')).toBeTruthy()
 expect(screen.getByText('1 TiB')).toBeTruthy()
 expect(screen.getByText('可用 0.15%')).toBeTruthy()
 expect(document.body.textContent).not.toMatch(/T05:00:00|T04:00:00|3 \/ 9/)
 expect(screen.getAllByText('健康')).toHaveLength(3)
 expect(screen.getByText('实际并发数').nextElementSibling?.textContent).toBe('未知')
 expect(screen.queryByText('等待显式重启')).toBeNull()
})
it('expires an old green sample independently while the next request hangs and aborts on inactive',async()=>{
 const view=render(<RuntimeStatus onForbidden={forbidden}/>);await flush()
 let signal:AbortSignal|undefined
 mock.mockImplementation((_url:string,init:RequestInit)=>{signal=init.signal as AbortSignal;return new Promise(()=>{})})
 await act(async()=>{vi.advanceTimersByTime(46_000)})
 expect(screen.getByText('采样已过期。')).toBeTruthy()
 expect(screen.queryByText('健康')).toBeNull();expect(screen.queryByText('startup-config')).toBeNull()
 view.rerender(<RuntimeStatus onForbidden={forbidden} active={false}/>);expect(signal?.aborted).toBe(true)
 const calls=mock.mock.calls.length;await act(async()=>vi.advanceTimersByTime(60_000));expect(mock).toHaveBeenCalledTimes(calls)
})
it('does not display malformed counters, missing observations or unproved effective concurrency as healthy',async()=>{
 mock.mockResolvedValue(Response.json({...sample(),coverage:{...sample().coverage,status:'unknown',observed_at:null},queue:null,failures:null,budgets:null,disk:null,concurrency:{...sample().concurrency,effective:null,pending_restart:null,effective_configuration_id:null,effective_configuration_sha256:null}}))
 render(<RuntimeStatus onForbidden={forbidden}/>);await flush()
 expect(screen.getByText('暂无有效采样。')).toBeTruthy();expect(screen.queryByText('健康')).toBeNull();expect(screen.queryByText('startup-config')).toBeNull()
})
it('revokes private data on forbidden and session change and ignores delayed old responses',async()=>{
 forbidden.mockClear();mock.mockResolvedValue(Response.json({detail:{code:'forbidden'}},{status:403}))
 const view=render(<RuntimeStatus onForbidden={forbidden}/>);await flush();expect(forbidden).toHaveBeenCalledOnce()
 expect(screen.getByText('运行状态需要有效管理员权限。')).toBeTruthy();view.unmount()
 let finish!:(r:Response)=>void;let signal:AbortSignal|undefined
 mock.mockImplementation((_url:string,init:RequestInit)=>new Promise<Response>(resolve=>{finish=resolve;signal=init.signal as AbortSignal}))
 render(<RuntimeStatus onForbidden={forbidden}/>);act(()=>clearApiSession());expect(signal?.aborted).toBe(true)
 await act(async()=>finish(Response.json(sample())));expect(screen.queryByText('desired-config')).toBeNull()
})
it.each(['maintenance','service_unavailable'] as const)('the public notice for %s offers existing projects without promising downloads',async status=>{
 const openProjects=vi.fn()
 mock.mockImplementation(async(url:string)=>Response.json(url==='/api/v1/runtime/status'?{status,reason:status==='maintenance'?'operator_maintenance':'service_observation_unavailable',observed_at:now.toISOString()}:{user:{id:'admin',email:'admin@example.test',role:'admin'}}))
 render(<RuntimeNotice onProjects={openProjects}/>);await flush()
 expect(screen.getByText('已保存成果的读取或下载取决于依赖可用性，当前可能受限。')).toBeTruthy()
 expect(screen.getByText('页面内的未提交内容保持原样；恢复后不会自动提交。')).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'查看已有项目与成果'}))
 expect(openProjects).toHaveBeenCalledOnce()
 mock.mockImplementation(async()=>Response.json({status:'normal',reason:'observed_available',observed_at:new Date().toISOString()}))
 await act(async()=>vi.advanceTimersByTime(15_000))
 expect(screen.getByText('最近采样显示服务可用；实际操作仍以响应为准。')).toBeTruthy()
 act(()=>setLocale('en'))
 expect(screen.getByText('View service details')).toBeTruthy()
 expect(openProjects).toHaveBeenCalledOnce()
})
it('public reads are session independent, legacy normal is unverified, and anonymous maintenance retains the actual login path',async()=>{
 mock.mockResolvedValue(Response.json({status:'normal',reason:'runtime_control_not_configured',observed_at:null}))
 const view=render(<RuntimeNotice/>);act(()=>clearApiSession());await flush()
 expect(screen.getByText('运行观测尚未配置，不能据此确认服务健康。')).toBeTruthy();expect(mock.mock.calls[0][1]).toMatchObject({cache:'no-store'})
 view.unmount();mock.mockImplementation(async(url:string)=>url==='/api/v1/auth/me'?Response.json({},{status:401}):Response.json({status:'maintenance',reason:'operator_maintenance',observed_at:'2026-10-26T00:00:00Z'}))
 render(<><RuntimeNotice/><AuthBoundary><p>Authenticated workspace</p></AuthBoundary></>);await flush()
 expect(screen.getByText('系统维护中，暂不接受新的修改或任务。')).toBeTruthy()
 const link=screen.getByRole('link',{name:'登录后查看已有项目与成果'})
 const target=document.querySelector<HTMLElement>(link.getAttribute('href')!)!
 const scroll=vi.fn()
 target.scrollIntoView=scroll
 fireEvent.click(link)
 expect(document.activeElement).toBe(screen.getByLabelText('邮箱'))
 expect(scroll).toHaveBeenCalledOnce()
 fireEvent.click(screen.getByRole('button',{name:'密码登录'}))
 expect(screen.getByRole('button',{name:'登录'})).toBeTruthy()
})
it('renders unknown, stale, failures and restart metadata in English without exposing server error prose',async()=>{
 setLocale('en');mock.mockResolvedValue(Response.json({...sample(),failures:{...sample().failures,failed:1,denominator:2,ratio:0.5}}))
 render(<RuntimeStatus onForbidden={forbidden}/>);await flush()
 expect(screen.getByText('Awaiting explicit restart')).toBeTruthy();expect(screen.getByText('50.00%')).toBeTruthy()
 expect(screen.getByRole('button', { name: 'Refresh' })).toBeTruthy()
 expect(screen.getByText('Recorded provider responses only.')).toBeTruthy()
 expect(document.body.textContent).not.toMatch(/[\u3400-\u9fff]/)
 mock.mockResolvedValue(Response.json({secret:'SECRET'},{status:500}));await act(async()=>vi.advanceTimersByTime(15_000))
 expect(screen.getByText('Runtime status is unavailable. Refresh to try again.')).toBeTruthy();expect(screen.queryByText('SECRET')).toBeNull()
})
