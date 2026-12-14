import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AnalysisActivity } from './AnalysisActivity'
import { useAnalysisLeaveGuard, useAnalysisRegisterLeaveGuard } from './analysisActivityContext'
import useDraftLeaveGuard from '../projects/useDraftLeaveGuard'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

function Drafts({ pending }: { pending: boolean }) {
  useDraftLeaveGuard(useAnalysisRegisterLeaveGuard(), true, false)
  useAnalysisLeaveGuard(() => true, () => pending)
  return null
}

it('checks pending work before asking once about the drafts that navigation would discard', () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  const alert = vi.spyOn(window, 'alert').mockImplementation(() => {})
  let canLeave = () => true
  const show = (pending: boolean) => <AnalysisActivity onCanLeave={guard => { canLeave = guard }}>
    <Drafts pending={pending}/>
  </AnalysisActivity>
  const view = render(show(true))
  expect(canLeave()).toBe(false)
  expect(alert).toHaveBeenCalledTimes(1)
  expect(confirm).not.toHaveBeenCalled()
  view.rerender(show(false))
  expect(canLeave()).toBe(true)
  expect(confirm).toHaveBeenCalledTimes(1)
  confirm.mockReturnValue(false)
  expect(canLeave()).toBe(false)
  expect(confirm).toHaveBeenCalledTimes(2)
})
