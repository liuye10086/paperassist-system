import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import ProjectDetails from './ProjectDetails'
import type { Project } from './projectTypes'

const initial: Project = { id: 'p1', name: '原项目名称', research_topic: '原研究主题', project_type: 'research', file_count: 0, created_at: '2026-11-03T00:00:00Z', updated_at: '2026-11-03T00:00:00Z', default_output_language: 'zh-CN' }
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks();sessionStorage.clear() })
function Harness() {
  const [project, setProject] = useState(initial)
  return <ProjectDetails project={project} onUpdated={setProject}/>
}

test('repeats a validation error without discarding the edited project name', () => {
  vi.useFakeTimers()
  try {
    render(<ProjectDetails customer project={initial} onUpdated={vi.fn()} />)
    const input = screen.getByLabelText('修改项目名称')
    fireEvent.change(input, { target: { value: '  ' } })
    const save = screen.getByRole('button', { name: '保存修改：项目名称' })
    fireEvent.click(save)
    expect(screen.getByRole('alert').textContent).toBe('请填写项目名称和研究目标。')
    act(() => { vi.advanceTimersByTime(4500) })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(input).toHaveProperty('value', '  ')
    fireEvent.click(save)
    expect(screen.getByRole('alert').textContent).toBe('请填写项目名称和研究目标。')
  } finally {
    vi.useRealTimers()
  }
})

test('separates project drafts and cancels the previous project save on replacement', async () => {
  let resolve!: (response: Response) => void
  const fetcher = vi.fn((_input: string, _init?: RequestInit) => new Promise<Response>(done => { resolve = done }))
  vi.stubGlobal('fetch', fetcher)
  const onUpdated = vi.fn()
  const view = render(<ProjectDetails project={initial} onUpdated={onUpdated} />)
  fireEvent.change(screen.getByLabelText('修改项目名称'), { target: { value: '旧项目草稿' } })
  fireEvent.click(screen.getByRole('button', { name: '保存修改：项目名称' }))
  await waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
  const next = { ...initial, id: 'next', name: '另一项目' }
  view.rerender(<ProjectDetails project={next} onUpdated={onUpdated} />)
  expect((screen.getByLabelText('修改项目名称') as HTMLInputElement).value).toBe('另一项目')
  expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true)
  resolve(Response.json({ ...initial, name: '旧项目草稿' }))
  fireEvent.change(screen.getByLabelText('修改研究主题'), { target: { value: '新项目未提交主题' } })
  view.rerender(<ProjectDetails project={{ ...next, name: '更新后的名称' }} onUpdated={onUpdated} />)
  await waitFor(() => expect((screen.getByLabelText('修改项目名称') as HTMLInputElement).value).toBe('更新后的名称'))
  expect((screen.getByLabelText('修改研究主题') as HTMLTextAreaElement).value).toBe('新项目未提交主题')
  expect(onUpdated).not.toHaveBeenCalled()
})

test('saves each visible field independently and preserves the other draft', async () => {
  let saved = initial
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
    saved = { ...saved, ...JSON.parse(String(init?.body)) }
    return Response.json(saved)
  })
  vi.stubGlobal('fetch', fetcher)
  const user = userEvent.setup()
  render(<Harness />)
  expect(screen.queryByRole('button', { name: '编辑项目信息' })).toBeNull()
  await user.clear(screen.getByLabelText('修改项目名称'))
  await user.type(screen.getByLabelText('修改项目名称'), '新名称')
  await user.clear(screen.getByLabelText('修改研究主题'))
  await user.type(screen.getByLabelText('修改研究主题'), '另一项未保存主题')
  await user.click(screen.getByRole('button', { name: '保存修改：项目名称' }))
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1))
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({ name: '新名称' })
  expect((screen.getByLabelText('修改项目名称') as HTMLInputElement).value).toBe('新名称')
  expect((screen.getByLabelText('修改研究主题') as HTMLTextAreaElement).value).toBe('另一项未保存主题')
  await user.click(screen.getByRole('button', { name: '保存修改：研究主题' }))
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2))
  expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toEqual({ research_topic: '另一项未保存主题' })
  expect(screen.getByLabelText('修改项目名称')).toBeTruthy()
  expect(screen.getByLabelText('修改研究主题')).toBeTruthy()
})

test('cancels only the selected field and restores its latest saved value', async () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  const user = userEvent.setup()
  render(<Harness />)
  await user.type(screen.getByLabelText('修改项目名称'), '草稿')
  await user.type(screen.getByLabelText('修改研究主题'), '草稿')
  await user.click(screen.getByRole('button', { name: '取消修改：研究主题' }))
  expect((screen.getByLabelText('修改研究主题') as HTMLTextAreaElement).value).toBe(initial.research_topic)
  expect((screen.getByLabelText('修改项目名称') as HTMLInputElement).value).toBe(initial.name + '草稿')
  await user.click(screen.getByRole('button', { name: '取消修改：项目名称' }))
  expect((screen.getByLabelText('修改项目名称') as HTMLInputElement).value).toBe(initial.name)
  expect(fetcher).not.toHaveBeenCalled()
})

test.each(['network', 'server', 'malformed'])('automatically checks a lost %s receipt and preserves the unsaved draft', async kind => {
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method !== 'PATCH') return Response.json({ ...initial, name: '服务端名称' })
    if (kind === 'network') throw new TypeError('offline')
    if (kind === 'server') return Response.json({}, { status: 503 })
    return Response.json({ id: 'another-project' })
  })
  vi.stubGlobal('fetch', fetcher)
  render(<Harness />)
  const input = screen.getByLabelText('修改项目名称')
  const save = screen.getByRole('button', { name: '保存修改：项目名称' })
  fireEvent.change(input, { target: { value: '新名称' } })
  fireEvent.click(save)
  expect(save).toHaveProperty('disabled', true)
  await waitFor(() => expect(save).toHaveProperty('disabled', false))
  expect(input).toHaveProperty('value', '新名称')
  expect(fetcher.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual(['PATCH', 'GET'])
  fireEvent.click(screen.getByRole('button', { name: '取消修改：项目名称' }))
  expect(input).toHaveProperty('value', '服务端名称')
})

test('keeps uncertain writes locked when the automatic read fails, and recovers without repeating PATCH', async () => {
  const fetcher = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ ...initial, name: '新名称' }))
    .mockRejectedValueOnce(new TypeError('offline')).mockRejectedValueOnce(new TypeError('offline'))
  vi.stubGlobal('fetch', fetcher)
  render(<Harness />)
  const input = screen.getByLabelText('修改项目名称')
  const save = screen.getByRole('button', { name: '保存修改：项目名称' })
  fireEvent.change(input, { target: { value: '新名称' } })
  fireEvent.click(save)
  const check = await screen.findByRole('button', { name: '重新读取项目' })
  await waitFor(() => expect(check).toHaveProperty('disabled', false))
  expect(save).toHaveProperty('disabled', true)
  expect(fetcher).toHaveBeenCalledTimes(2)
  fireEvent.click(check)
  await waitFor(() => expect(screen.queryByRole('button', { name: '重新读取项目' })).toBeNull())
  expect(fetcher.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual(['PATCH', 'GET', 'GET'])
  expect(input).toHaveProperty('value', '新名称')
  expect(save).toHaveProperty('disabled', true)
})
