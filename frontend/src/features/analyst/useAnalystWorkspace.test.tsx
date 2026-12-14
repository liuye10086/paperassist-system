import { StrictMode } from 'react'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearApiSession, setApiSession } from '../../shared/api/client'
import useAnalystWorkspace from './useAnalystWorkspace'

beforeEach(() => setApiSession('csrf', 'analyst'))
afterEach(() => { cleanup(); vi.unstubAllGlobals(); clearApiSession() })

const workspace = (revision: number, note: string) => Response.json({
  assignment_revision: revision, requirement: { id: 'r1', version: 1 },
  status: 'assigned', note, feedback: [], publications: [], submissions: [],
})

it('reads the active assignment once even if mounting is repeated, and drops displaced requests', async () => {
  let resolve!: (response: Response) => void
  const fetcher = vi.fn((_url: string, _init?: RequestInit) => new Promise<Response>(done => { resolve = done }))
  vi.stubGlobal('fetch', fetcher)
  const { result, rerender } = renderHook(({ revision }) => useAnalystWorkspace('p1', revision), {
    wrapper: StrictMode, initialProps: { revision: 1 },
  })
  await waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
  const late = resolve
  rerender({ revision: 2 })
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2))
  expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true)
  await act(async () => resolve(workspace(2, 'new')))
  expect(result.current.value?.note).toBe('new')
  await act(async () => late(workspace(1, 'expired')))
  expect(result.current.value?.note).toBe('new')
})

it('rechecks a returning assignment before showing data and ignores displaced action handlers', async () => {
  const fetcher = vi.fn(async (_url: string, _init?: RequestInit) => workspace(1, 'old'))
  vi.stubGlobal('fetch', fetcher)
  const { result, rerender } = renderHook(({ id }) => useAnalystWorkspace(id, 1), { initialProps: { id: 'p1' } })
  await waitFor(() => expect(result.current.value?.note).toBe('old'))
  const old = result.current
  rerender({ id: '' })
  act(() => old.saveProgress('r1', 'analyzing', 'expired'))
  expect(fetcher).toHaveBeenCalledOnce()
  fetcher.mockImplementationOnce(() => new Promise<Response>(() => {}))
  rerender({ id: 'p1' })
  expect(result.current.value).toBeNull()
  expect(result.current.busy).toBe(true)
})
