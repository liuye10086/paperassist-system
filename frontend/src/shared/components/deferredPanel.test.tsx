import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { setLocale } from '../i18n/auth'
import { deferredPanel } from './deferredPanel'

afterEach(() => { cleanup(); setLocale('zh-CN') })

it('loads on first visit, then keeps the draft when another section is active', async () => {
  const load = vi.fn(async () => ({
    default: ({active}: {active: boolean}) => <div hidden={!active}><input aria-label="draft" /></div>,
  }))
  const Editor = deferredPanel(load, props => props.active)
  const {rerender} = render(<Editor active={false} />)
  expect(load).not.toHaveBeenCalled()
  rerender(<Editor active />)
  expect(screen.getByRole('status').textContent).toBe('正在加载工作台……')
  const input = await screen.findByRole('textbox')
  fireEvent.change(input, {target: {value: 'revised title'}})
  rerender(<Editor active={false} />)
  expect(screen.queryByRole('textbox')).toBeNull()
  rerender(<Editor active />)
  expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('revised title')
  expect(load).toHaveBeenCalledTimes(1)
})

it('keeps surrounding navigation available when a feature fails to load', async () => {
  setLocale('en')
  const Feature = deferredPanel(async () => { throw new Error('private network detail') })
  const back = vi.fn()
  render(<><button onClick={back}>Back</button><Feature /></>)
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toMatch(/refresh/i)
  expect(alert.textContent).not.toContain('private')
  fireEvent.click(screen.getByText('Back'))
  expect(back).toHaveBeenCalledOnce()
})
