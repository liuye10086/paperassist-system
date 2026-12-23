import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { setLocale } from '../../shared/i18n'
import LogFilters from './LogFilters'
import UsageFilters from './UsageFilters'

afterEach(() => {
  cleanup()
  setLocale('zh-CN')
})

it('reports an invalid HTTP status in the UI language and retains the filter when switching', () => {
  const apply = vi.fn()
  setLocale('en')
  render(<LogFilters audit={false} linkedLabel="" filters={{}} apply={apply} reload={vi.fn()} loading={false} />)
  const field = screen.getByRole('spinbutton', { name: 'HTTP status' })
  fireEvent.change(field, { target: { value: '600' } })
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  expect(screen.getByRole('alert').textContent).toContain('Enter an HTTP status code from 100 to 599.')
  act(() => setLocale('zh-CN'))
  expect(screen.getByRole('alert').textContent).toContain('请输入 100 至 599 之间的 HTTP 状态码。')
  expect(field).toHaveProperty('value', '600')
  expect(apply).not.toHaveBeenCalled()
})

it.each(['audit', 'usage', 'metrics'])('uses a translated warning for incomplete dates in %s filters', kind => {
  const props = { filters: {}, apply: vi.fn(), reload: vi.fn(), loading: false }
  setLocale('en')
  render(kind === 'audit' ? <LogFilters {...props} audit linkedLabel="" /> : <UsageFilters {...props} metrics={kind === 'metrics'} />)
  if (kind !== 'metrics') fireEvent.click(screen.getByRole('button', { name: 'More filters' }))
  expect(fireEvent.invalid(screen.getByLabelText('From'))).toBe(false)
  expect(screen.getByRole('alert').textContent).toContain('Enter a complete date and time.')
})

it.each(['logs', 'usage'])('keeps the date and submitted timestamp when switching language in %s', kind => {
  const props = { filters: {}, apply: vi.fn(), reload: vi.fn(), loading: false }
  setLocale('en')
  render(kind === 'logs' ? <LogFilters {...props} audit={false} linkedLabel="" /> : <UsageFilters {...props} />)
  fireEvent.click(screen.getByRole('button', { name: 'More filters' }))
  const from = screen.getByLabelText('From')
  const date = '2026-12-18T15:45'
  expect(from.hasAttribute('data-empty-date')).toBe(true)
  fireEvent.input(from, { target: { value: date } })
  act(() => setLocale('zh-CN'))
  expect(screen.getByLabelText('起始时间')).toHaveProperty('value', date)
  expect(from.hasAttribute('data-empty-date')).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: '搜索' }))
  expect(props.apply).toHaveBeenCalledWith(expect.objectContaining({ from: new Date(date).toISOString() }))
  fireEvent.click(screen.getByRole('button', { name: '清除筛选' }))
  expect(from).toHaveProperty('value', '')
  expect(from.hasAttribute('data-empty-date')).toBe(true)
})
