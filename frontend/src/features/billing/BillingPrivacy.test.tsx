import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { webcrypto } from 'node:crypto'
import { clearApiSession, setApiSession } from '../../shared/api/client'
import { AuthIdentityContext } from '../auth/AuthIdentityContext'
import ArtifactCost from '../figures/ArtifactCost'
import ModelCallHistory from '../literature/ModelCallHistory'
import { validSavedModelCall } from '../literature/assistanceApi'
import { bundleFixture, hash, liveRequest } from '../manuscripts/writingLiveFixtures'
import { intactBundle } from '../manuscripts/useCustomerWritingSubmit'
import { validBundle, validLiveRequest, type Bundle } from '../manuscripts/writingLiveTypes'
import WritingBundlePreview from '../manuscripts/WritingBundlePreview'
import WritingNotice from '../manuscripts/WritingNotice'
import OperationsWorkspace from '../operations/OperationsWorkspace'
import ProjectInfoActions from '../projects/ProjectInfoActions'
import { isSuggestionPreview, isSuggestionView } from '../school-templates/suggestionContracts'
import TaskDetail from '../tasks/TaskDetail'
import { workspaceFixture } from '../tasks/taskFixtures'

const call = { model: 'test-model', status: 'completed', provider_status: 'completed', error_code: null,
  provenance: 'openai_live' as const, usage_status: 'estimated' as const, created_at: '2026-12-15T00:00:00Z',
  estimated_cost_micro_usd: 190000, usage: { input_tokens: 87654, output_tokens: 87655, cached_input_tokens: 301, total_tokens: 175309 } }
const project = { id: 'p1', project_type: 'research' as const, name: '项目', research_topic: '研究问题', file_count: 0, created_at: call.created_at, updated_at: call.created_at }
const preview = () => {
  const original = bundleFixture()
  const wire = JSON.parse(original.wire_json)
  delete wire.max_output_tokens
  const text = JSON.stringify(wire)
  const { input_token_allowance: _limit, reserved_micro_usd: _reserved, ...rest } = original
  return { ...rest, policy_json: { model: original.policy_json.model }, wire_json: text,
    wire_sha256: hash(text), wire_bytes: new TextEncoder().encode(text).length }
}

beforeEach(() => {
  setApiSession('csrf', 'u1')
  vi.stubGlobal('crypto', webcrypto)
})
afterEach(() => { cleanup(); clearApiSession(); vi.unstubAllGlobals() })

it('checks the redacted preview hash separately from the authorization hash', async () => {
  const value = preview()
  expect(value.wire_sha256).not.toBe(value.bundle_sha256)
  expect(validBundle(value, 'p1', 'm1')).toBe(true)
  expect(await intactBundle(value as Bundle)).toBe(true)
  expect(await intactBundle({ ...value, wire_json: value.wire_json + ' ' } as Bundle)).toBe(false)
  expect(validBundle({ ...value, wire_sha256: 'invalid' }, 'p1', 'm1')).toBe(false)
})

it('verifies and renders an external preview without needing price metadata', async () => {
  const value = preview()
  const verified = vi.fn()
  render(<WritingBundlePreview bundle={value as Bundle} onVerified={verified} />)
  await waitFor(() => expect(verified).toHaveBeenCalledWith(value.bundle_sha256))
  expect(document.body.textContent).not.toMatch(/Token|micro_usd|预计费用|完整 wire|完整请求原文/i)
})

it('omits the model limit even when opening an older, unredacted preview', async () => {
  const value = bundleFixture()
  const verified = vi.fn()
  const download = vi.fn((_file: Blob) => 'blob:preview')
  vi.stubGlobal('URL', { createObjectURL: download, revokeObjectURL: vi.fn() })
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  try {
    render(<WritingBundlePreview bundle={value} customerThesis onVerified={verified} />)
    await waitFor(() => expect(verified).toHaveBeenCalledWith(value.bundle_sha256))
    fireEvent.click(screen.getByRole('button', { name: '外发请求预览' }))
    expect(document.body.textContent).not.toContain('max_output_tokens')
    fireEvent.click(screen.getByRole('button', { name: '下载外发预览' }))
    const blob = download.mock.calls[0]?.[0]
    const reader = new FileReader()
    reader.readAsText(blob)
    await waitFor(() => expect(reader.readyState).toBe(FileReader.DONE))
    expect(reader.result).not.toContain('max_output_tokens')
    expect(JSON.parse(String(reader.result)).input).toEqual(JSON.parse(value.wire_json).input)
  } finally { click.mockRestore() }
})

it('accepts public writing, literature and template receipts with private fields removed', () => {
  const record = { id: 'c1', model: call.model, status: 'completed', provider_provenance: 'openai_live',
    bundle_id: 'b1', authorization_id: 'a1', logical_task_id: 'task-1' }
  expect(validLiveRequest({ ...liveRequest, model_calls: [record] }, 'p1', 'm1')).toBe(true)
  expect(validSavedModelCall({ ...call, usage: {}, estimated_cost_micro_usd: undefined })).toBe(true)
  expect(validSavedModelCall({ ...call, usage: { input_tokens: -10 } })).toBe(false)
  const digest = 'a'.repeat(64)
  const suggestion = { schema_version: 1, template_version_id: 's1', analysis_sha256: digest, bundle_sha256: digest }
  expect(isSuggestionPreview({ ...suggestion, notes: [], material: { capability_catalog_version: 'school-rule-capabilities-v1',
    notes: [], capabilities: [] }, policy: { model: 'test' }, real_calls_enabled: true }, 's1', digest, [])).toBe(true)
  expect(isSuggestionView({ ...suggestion, id: 'v1', artifact_sha256: null, task: { id: 't1', status: 'queued' },
    result: null, model_calls: [record] }, 's1', digest)).toBe(true)
})

it.each(['customer', 'analyst', 'user'])('never shows legacy prices or token counts to a %s', role => {
  render(<AuthIdentityContext.Provider value={{ id: 'u1', email: 'buyer@example.test', role }}>
    <WritingNotice action="draft" estimate={190000} split />
    <ArtifactCost config={{ configured: true, model: 'test-model', message: '', token_cost_limit_micro_usd: 190000 }} plot />
    <ModelCallHistory calls={[call]} />
  </AuthIdentityContext.Provider>)
  expect(document.body.textContent).toContain('写作材料')
  expect(document.body.textContent).not.toMatch(/87654|Token|估算费用|US\$|USD|0\.19|用量记录|单次调用预计/i)
})

it.each(['customer', 'analyst'])('does not expose a task or project usage tab on a %s deep link', async role => {
  const fetch = vi.fn(async (url: string) => url.endsWith('/workspace') ? Response.json(workspaceFixture) : new Response(null, { status: 404 }))
  vi.stubGlobal('fetch', fetch)
  render(<AuthIdentityContext.Provider value={{ id: 'u1', email: 'buyer@example.test', role }}>
    <TaskDetail projectId="p1" taskId="t1" onChanged={() => {}} view="usage" onViewChange={() => {}} />
    <ProjectInfoActions project={project} active view="usage" onViewChange={() => {}} onOpenJournals={() => {}}
      onOpenManuscripts={() => {}}><p>项目资料可读</p></ProjectInfoActions>
  </AuthIdentityContext.Provider>)
  await waitFor(() => expect(fetch).toHaveBeenCalled())
  expect(screen.queryByRole('button', { name: '用量' })).toBeNull()
  expect(screen.queryByRole('tab', { name: '项目用量' })).toBeNull()
  expect(fetch.mock.calls.some(([url]) => url.includes('model-usage'))).toBe(false)
})

it('keeps personal storage available without requesting model usage for an analyst', async () => {
  const fetch = vi.fn(async (_url: string) => new Response(null, { status: 404 }))
  vi.stubGlobal('fetch', fetch)
  render(<AuthIdentityContext.Provider value={{ id: 'u1', email: 'analyst@example.test', role: 'analyst' }}>
    <OperationsWorkspace><p>项目工作区内容</p></OperationsWorkspace>
  </AuthIdentityContext.Provider>)
  fireEvent.click(screen.getByRole('button', { name: '我的存储' }))
  await screen.findByRole('heading', { name: '我的存储' })
  expect(fetch.mock.calls.some(([url]) => url === '/api/v1/me/storage')).toBe(true)
  expect(fetch.mock.calls.some(args => String(args[0]).includes('/me/usage'))).toBe(false)
})
