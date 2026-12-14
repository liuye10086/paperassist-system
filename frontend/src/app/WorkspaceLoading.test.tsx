import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { clearApiSession } from '../shared/api/client'

const loaded = vi.hoisted(() => vi.fn())
vi.mock('../features/projects/ProjectWorkspace', () => {
  loaded('analyst')
  return { default: () => null }
})
vi.mock('../features/operations/OperationsWorkspace', () => {
  loaded('operations')
  return { default: () => null }
})
vi.mock('../features/customer/CustomerWorkspace', () => {
  loaded('customer')
  return { default: () => <main>Customer home</main> }
})

afterEach(() => {
  cleanup()
  clearApiSession()
  vi.unstubAllGlobals()
})

test('defers workspaces until authentication and loads only the customer workspace', async () => {
  let finish!: (response: Response) => void
  const session = new Promise<Response>(resolve => { finish = resolve })
  vi.stubGlobal('fetch', () => session)
  const { default: App } = await import('./App')
  render(<App />)
  expect(loaded).not.toHaveBeenCalled()
  finish(Response.json({
    user: { id: 'customer', email: 'customer@example.test', role: 'customer' },
    csrf_token: 'token',
  }))
  expect(await screen.findByText('Customer home')).toBeTruthy()
  expect(loaded.mock.calls).toEqual([['customer']])
})
