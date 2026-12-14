import {afterEach,expect,it,vi} from 'vitest'
import {taskRequest} from './taskApi'

afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals()})

it('times out only the hanging fetch, keeping its owner and a concurrent read alive',async()=>{
  vi.useFakeTimers()
  const fetch=vi.fn((_url:string,_init:RequestInit)=>new Promise<Response>(()=>{}))
  vi.stubGlobal('fetch',fetch)
  const owner=new AbortController()
  const valid=(v:unknown):v is object=>!!v
  const slow=taskRequest('/api/v1/tasks/one',owner,valid,'first',undefined,100)
  const second=taskRequest('/api/v1/tasks/two',owner,valid,'second',undefined,500)
  const first=expect(slow).rejects.toMatchObject({status:408,message:'first'})
  const later=expect(second).rejects.toMatchObject({status:408,message:'second'})
  await vi.advanceTimersByTimeAsync(100)
  await first
  expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true)
  expect(fetch.mock.calls[1][1].signal?.aborted).toBe(false)
  expect(owner.signal.aborted).toBe(false)
  await vi.advanceTimersByTimeAsync(400)
  await later
  expect(fetch.mock.calls[1][1].signal?.aborted).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
})
