import {StrictMode} from 'react'
import {cleanup, render, screen} from '@testing-library/react'
import {afterEach, expect, it, vi} from 'vitest'
import App from './App'

vi.mock('../features/customer/CustomerWorkspace', async () => {
  const {default: useResearchDraft} = await import('../features/research-results/useResearchDraft')
  function Workspace() {
    const [draft] = useResearchDraft('p1', 'sci-revision:m1:w1', () => ({feedback:''}))
    return <main aria-label="修改初稿">{draft.feedback}</main>
  }
  return {default:Workspace}
})

afterEach(() => {cleanup(); sessionStorage.clear(); vi.unstubAllGlobals()})

it('keeps the signed-in owner draft while a lazy workspace loads after a page refresh', async () => {
  const key='paperassist.research-draft.v1:owner:p1:sci-revision:m1:w1'
  sessionStorage.setItem(key, JSON.stringify({feedback:'请检查标题'}))
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    user:{id:'owner',email:'owner@example.test',role:'customer',ui_language:'zh-CN'}, csrf_token:'test-token',
  })))
  const view=render(<StrictMode><App/></StrictMode>)
  expect((await screen.findByRole('main',{name:'修改初稿'})).textContent).toBe('请检查标题')
  view.unmount()
  expect(sessionStorage.getItem(key)).toBeNull()
})
