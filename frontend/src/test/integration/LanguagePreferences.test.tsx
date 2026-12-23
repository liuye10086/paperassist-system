import '../preloadWorkspaces'
import { StrictMode } from 'react'
import html from '../../../index.html?raw'
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import App from '../../app/App'
import { clearApiSession } from '../../shared/api/client'
import { setLocale } from '../../shared/i18n'
import ProjectDetails from '../../features/projects/ProjectDetails'

afterEach(() => { cleanup(); clearApiSession(); setLocale('zh-CN'); vi.useRealTimers(); vi.unstubAllGlobals(); window.location.hash = '' })
const session = { user: { id: 'a', email: 'a@example.com', role: 'customer', ui_language: 'en' }, csrf_token: 'token' }
const project = { id: 'p', name: '中文研究名', research_topic: '原文主题', project_type: 'sci' as const,
  default_output_language: 'zh-CN' as const, file_count: 0, created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z' }
function empty(url: string) {
  const params = new URL(url, 'http://localhost').searchParams
  return Response.json({ items: [], total: 0, page: Number(params.get('page')), page_size: Number(params.get('page_size')) })
}

it('serves a brand-only title until the account language is known', () => {
  const page = new DOMParser().parseFromString(html, 'text/html')
  expect(page.documentElement.lang).toBe('en')
  expect(page.title).toBe('PaperAssist')
})

it('opens in English and allows switching to Chinese without using browser storage', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 401 })))
  render(<StrictMode><App /></StrictMode>)
  expect(await screen.findByLabelText('Email')).toBeTruthy()
  expect(screen.getByLabelText('Interface language')).toHaveProperty('value', 'en')
  expect(document.documentElement.lang).toBe('en')
  expect(document.title).toBe('PaperAssist — Research workspace')
  fireEvent.change(screen.getByLabelText('Interface language'), { target: { value: 'zh-CN' } })
  expect(screen.getByLabelText('邮箱')).toBeTruthy()
  expect(document.documentElement.lang).toBe('zh-CN')
  expect(document.title).toBe('PaperAssist — 科研论文辅助系统')
  expect(localStorage.length).toBe(0)
  expect(sessionStorage.length).toBe(0)
})

it.each([undefined, 'fr', 'zh-CN'])('restores a saved language of %s or falls back to English', async language => {
  const user = { ...session.user, ui_language: language }
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/me') ? Response.json({ ...session, user }) : empty(url)))
  render(<App />)
  const chinese = language === 'zh-CN'
  expect(await screen.findByRole('heading', { name: chinese ? '我的项目' : 'My projects' })).toBeTruthy()
  expect(document.documentElement.lang).toBe(chinese ? 'zh-CN' : 'en')
  expect(document.title).toBe(chinese ? 'PaperAssist — 科研论文辅助系统' : 'PaperAssist — Research workspace')
})

it.each(['research', 'sci', 'thesis'])('shows English labels and an objective example when creating a %s project', async projectType => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/me') ? Response.json(session) : empty(url)))
  render(<App />)
  const sidebar = within(await screen.findByRole('complementary', { name: 'Main navigation' }))
  fireEvent.click(await sidebar.findByRole('button', { name: 'New project' }))
  const form = within(screen.getByRole('dialog'))
  fireEvent.change(form.getByLabelText('Project type'), { target: { value: projectType } })
  expect(form.getByRole('textbox', { name: 'Project name' }).getAttribute('placeholder')).toBeNull()
  expect(form.getByRole('textbox', { name: 'Research objective' }).getAttribute('placeholder')).toBe('For example, compare measurements between two groups.')
})

it('restores the user language and persists changes without reloading projects or losing drafts', async () => {
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/me')) return Response.json(session)
    if (url.endsWith('/preferences')) {
      expect(new Headers(init?.headers).get('X-CSRF-Token')).toBe('token')
      return Response.json({ ui_language: JSON.parse(String(init?.body)).ui_language })
    }
    return empty(url)
  })
  vi.stubGlobal('fetch', fetcher)
  render(<App />)
  const sidebar = within(await screen.findByRole('complementary', { name: 'Main navigation' }))
  fireEvent.click(await sidebar.findByRole('button', { name: 'New project' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Project name' }), { target: { value: '草稿' } })
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  const before = fetcher.mock.calls.filter(([url]) => url.startsWith('/api/v1/projects')).length
  fireEvent.change(screen.getByLabelText('Interface language'), { target: { value: 'zh-CN' } })
  fireEvent.click(await sidebar.findByRole('button', { name: '新建项目' }))
  expect(screen.getByRole('textbox', { name: '项目名称' })).toHaveProperty('value', '草稿')
  expect(fetcher.mock.calls.filter(([url]) => url.startsWith('/api/v1/projects')).length).toBe(before)
})

it('keeps the saved language on failure and never displays untrusted server text', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/me') ? Response.json(session)
    : url.endsWith('/preferences') ? Response.json({ detail: { code: 'unknown', message: 'SECRET SQL' } }, { status: 500 }) : empty(url)))
  render(<App />)
  await screen.findByLabelText('Interface language')
  await screen.findByRole('heading', { name: 'My projects' })
  fireEvent.change(screen.getByLabelText('Interface language'), { target: { value: 'zh-CN' } })
  await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/language.*save|save.*language/i))
  expect(document.documentElement.lang).toBe('en')
  expect(document.body.textContent).not.toContain('SECRET SQL')
})

it('ignores a delayed preference response after logout', async () => {
  let finish!: () => void
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/me')) return Response.json(session)
    if (url.endsWith('/preferences')) return new Promise<Response>(resolve => { finish = () => resolve(Response.json({ ui_language: 'zh-CN' })) })
    if (url.endsWith('/logout')) return new Response(null, { status: 204 })
    return empty(url)
  }))
  render(<App />)
  await screen.findByRole('heading', { name: 'My projects' })
  fireEvent.change(screen.getByLabelText('Interface language'), { target: { value: 'zh-CN' } })
  await waitFor(() => expect(finish).toBeTypeOf('function'))
  fireEvent.click(screen.getByRole('button', { name: /^(Account|账号)$/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Log out' }))
  await screen.findByLabelText('Email')
  await act(async () => finish())
  expect(document.documentElement.lang).toBe('en')
})

it('saves project output language separately and keeps original project content', async () => {
  const updated = vi.fn()
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    expect(url).toBe('/api/v1/projects/p/language')
    expect(JSON.parse(String(init?.body))).toEqual({ default_output_language: 'en' })
    return Response.json({ ...project, default_output_language: 'en' })
  }))
  render(<ProjectDetails project={project} onUpdated={updated} />)
  fireEvent.change(screen.getByLabelText('项目默认输出语言'), { target: { value: 'en' } })
  fireEvent.click(screen.getByRole('button', { name: '保存输出语言' }))
  await waitFor(() => expect(updated).toHaveBeenCalledWith(expect.objectContaining({ default_output_language: 'en' })))
  expect(screen.getByText('中文研究名')).toBeTruthy()
  expect(screen.getByText('原文主题', { selector: 'p' })).toBeTruthy()
})

it('prevents metadata editing while an output language update is pending', async () => {
  let finish!: () => void
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { finish = () => resolve(Response.json({ ...project, default_output_language: 'en' })) })))
  render(<ProjectDetails project={project} onUpdated={vi.fn()} />)
  fireEvent.change(screen.getByLabelText('项目默认输出语言'), { target: { value: 'en' } })
  fireEvent.click(screen.getByRole('button', { name: '保存输出语言' }))
  expect((screen.getByLabelText('修改项目名称') as HTMLInputElement).disabled).toBe(true)
  await act(async () => finish())
  expect((screen.getByLabelText('修改项目名称') as HTMLInputElement).disabled).toBe(false)
})

it('times out preference writes, ignores their late body and allows retry', async () => {
  vi.useFakeTimers()
  let finish!: () => void
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/me')) return Response.json(session)
    if (url.endsWith('/preferences')) return new Promise<Response>(resolve => { finish = () => resolve(Response.json({ ui_language: 'zh-CN' })) })
    return empty(url)
  }))
  render(<App />)
  await act(async () => {})
  fireEvent.change(screen.getByLabelText('Interface language'), { target: { value: 'zh-CN' } })
  await act(async () => vi.advanceTimersByTime(15_000))
  expect(screen.getByRole('alert').textContent).toMatch(/timed out/)
  await act(async () => finish())
  expect(document.documentElement.lang).toBe('en')
  expect((screen.getByRole('button', { name: 'Retry saving language' }) as HTMLButtonElement).disabled).toBe(false)
})

it('keeps original project text when it happens to match a translation key', () => {
  setLocale('en')
  render(<ProjectDetails project={{ ...project, name: '项目中心', research_topic: '退出登录' }} onUpdated={vi.fn()} />)
  expect(screen.getByRole('heading', { name: '项目中心' })).toBeTruthy()
  expect(screen.getByText('退出登录', { selector: 'p' })).toBeTruthy()
  expect(screen.getByLabelText('Default project output language')).toBeTruthy()
})
