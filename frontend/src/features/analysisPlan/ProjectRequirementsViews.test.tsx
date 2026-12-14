import { material } from './externalMaterialFixture'
import { reviewFixture } from './analysisPlanFixtures'
import type { LeaveGuard } from '../projects/useDraftLeaveGuard'
import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ProjectRequirements from './ProjectRequirements'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

test('research requirements keep creation and material drafts when changing tasks with directly displayed content', async () => {
 const fetch = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ items: [], total: 0, page: 1, page_size: 10 }))
 vi.stubGlobal('fetch', fetch)
 const user = userEvent.setup()
 render(<ProjectRequirements projectId="p1" files={[]} />)
 const research = screen.getByLabelText('研究问题') as HTMLTextAreaElement
 await user.type(research, 'Synthetic material-first question')
 expect(screen.queryByRole('heading', { name: '外部材料与来源' })).toBeNull()
 expect(screen.queryByRole('heading', { name: '研究需求历史' })).toBeNull()
 expect(document.querySelector('details, summary')).toBeNull()
 expect(research.isConnected).toBe(true)
 expect(screen.getByLabelText('研究问题')).toBe(research)
 await user.click(screen.getByRole('button', { name: '需求材料' }))
 const title = screen.getByLabelText('材料标题') as HTMLInputElement
 await user.type(title, 'Synthetic material draft')
 await user.click(screen.getByRole('button', { name: '研究需求历史' }))
 expect(screen.queryByRole('heading', { name: '外部材料与来源' })).toBeNull()
 await user.click(screen.getByRole('button', { name: '需求材料' }))
 expect(screen.getByLabelText('材料标题')).toBe(title)
 expect(title.value).toBe('Synthetic material draft')
 await user.click(screen.getByRole('button', { name: '创建研究需求' }))
 expect(research.value).toBe('Synthetic material-first question')
 expect(fetch.mock.calls.every(([, init]) => !init?.method)).toBe(true)
})

test('material-only creation opens its check once, clears the saved draft guard and retains real edits', async () => {
 const guards = new Map<LeaveGuard, () => boolean>()
 const hasChanges = () => [...guards.values()].some(read => read())
 const input = { ...reviewFixture.input_version, source: null, workflow_version: 'analysis_plan_v5' }
 const task = { ...reviewFixture.task, input_version: input, status: 'queued', display_status: 'queued' }
 const posts: RequestInit[] = []
 const fetch = vi.fn(async (url: string, init?: RequestInit) => {
   if (url.endsWith('/analysis-plans') && init?.method === 'POST') {
     posts.push(init)
     if (posts.length === 1) throw new TypeError('lost receipt')
     return Response.json(task, {status: 202})
   }
   if (url.endsWith('/analysis-plan')) return new Promise<Response>(() => {})
   if (url.includes('external-evidence')) return Response.json({items:[material], total:1, page:1, page_size:10})
   return Response.json({ items: [], total: 0, page: 1, page_size: 10 })
 })
 vi.stubGlobal('fetch', fetch)
 const user = userEvent.setup()
 render(<ProjectRequirements projectId="p1" files={[]} registerLeaveGuard={(guard, read) => {
   if (read) guards.set(guard, read)
   return () => guards.delete(guard)
 }}/>)
 expect(hasChanges()).toBe(false)
 const question = screen.getByLabelText('研究问题') as HTMLTextAreaElement
 await user.type(question, 'Can this study be replicated?')
 await user.click(await screen.findByRole('checkbox', {name:/External image/}))
 expect(hasChanges()).toBe(true)
 const submit = screen.getByRole('button', {name:'冻结需求并检查缺项'})
 await user.click(submit)
 expect(await screen.findByRole('alert')).toBeTruthy()
 expect(hasChanges()).toBe(true)
 await user.dblClick(submit)
 expect(await screen.findByRole('heading', {name:'需求与计划审核'})).toBeTruthy()
 expect(posts).toHaveLength(2)
 expect(posts[0].body).toBe(posts[1].body)
 expect(new Headers(posts[1].headers).get('Idempotency-Key')).toBe(new Headers(posts[0].headers).get('Idempotency-Key'))
 expect(JSON.parse(String(posts[1].body))).toMatchObject({input_kind:'materials', evidence_version_ids:[material.id], dataset_id:null})
 expect(hasChanges()).toBe(false)
 await user.click(screen.getByRole('button', {name:'创建研究需求'}))
 expect(question.value).toBe('Can this study be replicated?')
 expect((submit as HTMLButtonElement).disabled).toBe(true)
 await user.type(question, ' Additional outcome')
 expect(hasChanges()).toBe(true)
 expect((submit as HTMLButtonElement).disabled).toBe(false)
 expect(fetch.mock.calls.some(([url]) => url.includes('/tasks?') || url.endsWith('/files'))).toBe(false)
})
