import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import ActionToast from './ActionToast'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { cleanup(); vi.useRealTimers() })

it('keeps the latest result visible for its own duration and does not move focus', () => {
  const view = render(<><input autoFocus /><ActionToast>已保存</ActionToast></>)
  const input = screen.getByRole('textbox')
  act(() => { vi.advanceTimersByTime(2500) })
  view.rerender(<><input autoFocus /><ActionToast tone="error">保存失败</ActionToast></>)
  const alert = screen.getByRole('alert')
  expect(alert.getAttribute('popover')).toBe('manual')
  expect(document.activeElement).toBe(input)
  act(() => { vi.advanceTimersByTime(3000) })
  expect(alert.isConnected).toBe(true)
  act(() => { vi.advanceTimersByTime(1500) })
  expect(alert.isConnected).toBe(false)
  view.rerender(<><input autoFocus /><ActionToast tone="info">请核对资料</ActionToast></>)
  expect(screen.getByRole('status').textContent).toBe('请核对资料')
  act(() => { vi.advanceTimersByTime(3000) })
  expect(screen.queryByRole('status')).toBeNull()
})

it('replaces the previous toast without stacking, and cancels timers on unmount', () => {
  const dismiss = vi.fn()
  render(<ActionToast onDismiss={dismiss}>已发送</ActionToast>)
  const other = render(<ActionToast>已复制</ActionToast>)
  expect(screen.getAllByRole('status').map(element => element.textContent)).toEqual(['已复制'])
  other.unmount()
  act(() => { vi.advanceTimersByTime(5000) })
  expect(dismiss).toHaveBeenCalledOnce()
  expect(screen.queryByRole('status')).toBeNull()
})

it('does not replay a receipt when switching away and back to a cached tab', () => {
  const view = render(<ActionToast>保存成功</ActionToast>)
  expect(screen.getByRole('status')).toBeTruthy()
  view.rerender(<ActionToast active={false}>保存成功</ActionToast>)
  view.rerender(<ActionToast>保存成功</ActionToast>)
  expect(screen.queryByRole('status')).toBeNull()
})

it('shows an unseen success on a quick return only for the remaining time', () => {
  const view = render(<ActionToast active={false}>账号已保存</ActionToast>)
  expect(screen.queryByRole('status')).toBeNull()
  act(() => { vi.advanceTimersByTime(2000) })
  view.rerender(<ActionToast>账号已保存</ActionToast>)
  expect(screen.getByRole('status').textContent).toBe('账号已保存')
  act(() => { vi.advanceTimersByTime(1000) })
  expect(screen.queryByRole('status')).toBeNull()
})

it('does not show an expired background error on return', () => {
  const view = render(<ActionToast active={false} tone="error">保存失败</ActionToast>)
  expect(screen.queryByRole('alert')).toBeNull()
  act(() => { vi.advanceTimersByTime(4500) })
  view.rerender(<ActionToast tone="error">保存失败</ActionToast>)
  expect(screen.queryByRole('alert')).toBeNull()
})

it('ignores late feedback from an already hidden panel', () => {
  const view = render(<><ActionToast>保存成功</ActionToast><div hidden><ActionToast tone="error">过期的错误</ActionToast></div></>)
  expect(screen.getByRole('status').textContent).toBe('保存成功')
  view.rerender(<><ActionToast>保存成功</ActionToast><div><ActionToast tone="error">过期的错误</ActionToast></div></>)
  expect(screen.queryByRole('alert')).toBeNull()
})

it('drops the current result when the enclosing panel is hidden', () => {
  const view = render(<div><ActionToast>已保存</ActionToast></div>)
  expect(screen.getByRole('status')).toBeTruthy()
  view.rerender(<div hidden><ActionToast>已保存</ActionToast></div>)
  view.rerender(<div><ActionToast>已保存</ActionToast></div>)
  expect(screen.queryByRole('status')).toBeNull()
})

it('gives a second message of the same kind its own time to display', () => {
  const view = render(<ActionToast>保存成功</ActionToast>)
  act(() => { vi.advanceTimersByTime(2600) })
  view.rerender(<ActionToast>已复制</ActionToast>)
  act(() => { vi.advanceTimersByTime(2999) })
  expect(screen.getByRole('status').textContent).toBe('已复制')
  act(() => { vi.advanceTimersByTime(1) })
  expect(screen.queryByRole('status')).toBeNull()
})
