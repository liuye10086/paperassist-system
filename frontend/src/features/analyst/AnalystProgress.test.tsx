// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearApiSession, setApiSession } from '../../shared/api/client'
import { setLocale } from '../../shared/i18n'
import AnalystProgress, { AnalystWorkspaceFeedback } from './AnalystProgress'
import useAnalystWorkspace from './useAnalystWorkspace'

const url = '/api/v1/projects/p1/analyst-workspace'
const submittedAt = '2026-11-18T07:02:00Z'
const submission = {
  id: 's1', requirement_version: 2, file_ids: ['f1', 'f2'], note: '第 4 例样本编号已更正。', created_at: submittedAt,
  files: [{ id: 'f1', name: '对照组分组表.xlsx' }, { id: 'f2', name: '补充说明.docx' }],
}
let state: { status: string; note: string | null }
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  state = { status: 'materials_submitted', note: '请补充 6 例对照组的分组表。' }
  setApiSession('csrf', 'analyst')
  fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    if (input === url) return Response.json({
      assignment_revision: 2, requirement: { id: 'r2', version: 2 }, status: state.status, note: state.note,
      feedback: [], publications: [], submissions: [submission],
    })
    if (input === url + '/progress' && init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body))
      state = { status: body.status, note: body.note }
      return Response.json({ status: body.status })
    }
    return Response.json({ detail: { code: 'invalid_request' } }, { status: 422 })
  })
  vi.stubGlobal('fetch', fetchMock)
  window.localStorage.clear()
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); clearApiSession(); setLocale('zh-CN') })

function Harness() {
  const workspace = useAnalystWorkspace('p1', 2)
  return <><AnalystWorkspaceFeedback workspace={workspace}/>
    <AnalystProgress projectId="p1" workspace={workspace} onViewDelivery={vi.fn()}/></>
}
const writes = () => fetchMock.mock.calls.filter(([input, init]) => input === url + '/progress' && init?.method === 'PATCH')
  .map(([, init]) => JSON.parse(String(init?.body)))

it('shows the customer resubmission with notes and download links', async () => {
  render(<Harness/>)
  const card = within(await screen.findByRole('region', { name: '处理进度' }))
  expect(await card.findByText('已补交，等待核对')).toBeTruthy()
  const summary = card.getByText(/^客户已补交 2 个文件 · /)
  expect(summary.textContent).toBe(`客户已补交 2 个文件 · ${new Date(submittedAt).toLocaleString('zh-CN')}`)
  expect(card.getByText('客户说明：第 4 例样本编号已更正。')).toBeTruthy()
  expect(card.getByRole('link', { name: '下载 对照组分组表.xlsx' }).getAttribute('href')).toBe('/api/v1/projects/p1/files/f1/download')
  expect(card.getByRole('link', { name: '下载 补充说明.docx' }).getAttribute('href')).toBe('/api/v1/projects/p1/files/f2/download')
  expect(card.queryByLabelText('更新进度')).toBeNull()
  expect(card.getByRole('button', { name: '继续分析' }).className).toContain('button-primary')
})

it('switches resubmission labels, timestamp and placeholders while preserving submitted text and the current note', async () => {
  render(<Harness/>)
  const note = await screen.findByLabelText('给客户的说明')
  fireEvent.change(note, { target: { value: '未发送的说明' } })
  act(() => setLocale('en'))
  expect(screen.getByText('Materials resubmitted, awaiting review')).toBeTruthy()
  expect(screen.getByText(/^The customer resubmitted/).textContent).toContain(new Date(submittedAt).toLocaleString('en'))
  expect(screen.getByText('Customer note: 第 4 例样本编号已更正。')).toBeTruthy()
  expect(screen.getByText('补充说明.docx')).toBeTruthy()
  expect(screen.getByLabelText('Note to the customer')).toHaveProperty('value', '未发送的说明')
  expect(note).toHaveProperty('placeholder', 'Describe the files or sample information the customer should provide.')
  expect(screen.getByRole('button', {name: 'Request more materials again'})).toBeTruthy()
  expect(writes()).toHaveLength(0)
})

it('continues the analysis from a resubmission', async () => {
  render(<Harness/>)
  fireEvent.click(await screen.findByRole('button', { name: '继续分析' }))
  await waitFor(() => expect(writes()).toEqual([{ assignment_revision: 2, requirement_version_id: 'r2', status: 'analyzing', note: null }]))
  expect(await screen.findByText('分析中', { selector: 'strong' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: '继续分析' })).toBeNull()
})

it('uses the saved workspace immediately and sends no duplicate progress update', async () => {
  render(<Harness/>)
  const resume = await screen.findByRole('button', { name: '继续分析' })
  fetchMock.mockResolvedValueOnce(Response.json({
    assignment_revision: 2, requirement: { id: 'r2', version: 2 }, status: 'analyzing', note: null,
    feedback: [], publications: [], submissions: [submission],
  }))
  fireEvent.click(resume)
  expect((await screen.findByText('进度已保存。')).getAttribute('popover')).toBe('manual')
  expect(fetchMock.mock.calls.map(([input]) => input)).toEqual([url, url + '/progress'])
  expect(screen.getByText('分析中', { selector: 'strong' })).toBeTruthy()
  const button = screen.getByRole('button', { name: '保存进度' })
  expect(button).toHaveProperty('disabled', true)
  fireEvent.submit(button.closest('form')!)
  expect(writes()).toHaveLength(1)
  fireEvent.change(screen.getByLabelText('给客户的进度说明'), { target: { value: '最新进度' } })
  expect(button).toHaveProperty('disabled', false)
})

it('requests more materials again with a note', async () => {
  render(<Harness/>)
  const again = await screen.findByRole('button', { name: '再次请求补充资料' })
  expect(again.hasAttribute('disabled')).toBe(true)
  fireEvent.change(screen.getByLabelText('给客户的说明'), { target: { value: '请补充第 5 例样本。' } })
  fireEvent.click(again)
  await waitFor(() => expect(writes()).toEqual([{ assignment_revision: 2, requirement_version_id: 'r2', status: 'needs_materials', note: '请补充第 5 例样本。' }]))
})
