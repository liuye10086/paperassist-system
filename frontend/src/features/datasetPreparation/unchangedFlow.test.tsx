import { assessmentFixture, lifecycleResponse } from '../files/lifecycleFixtures'
import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import StructureVersions from '../datasets/StructureVersions'
import { dataset, page, rowPage, version } from '../datasets/datasetFixtures'
import { PreparedAnalysisContext } from './preparedAnalysisContext'
import { baseVersion, qualityRecipe, qualityReview, qualitySummary, qualityTask, qualityVersion, rootSource } from './batch07Fixtures'

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })
const raw = { ...dataset, fields: ['Name', 'Score'].map((name, index) => ({
  ...dataset.fields[0], header_value: name, observed_types: [index ? 'number' : 'text'], letter: index ? 'B' : 'A', column: index + 1,
})), warnings: ['structure_first_row_candidate', 'structure_precision_preserved'] }
const fields = raw.fields.map(f => ({ column: f.column, name: f.header_value, unit: f.unit, trim_text: false, missing_markers: [] }))
const recipe = { header_row: 1, data_range: 'A2:B31', fields }
const summary = { ...baseVersion.summary, record_count: 30,
  columns: fields.map((f, i) => ({ ...f, observed_types: raw.fields[i].observed_types, missing_count: 0, non_missing_count: 30, trimmed_cell_count: 0, missing_marker_cell_count: 0 })),
  unresolved: fields.map(f => ({ code: 'unconfirmed_unit', column: f.column, count: 1 })) }
const input = { kind: 'dataset_preparation', workflow_version: 'dataset_preparation_v1', source: rootSource }
const task = { ...qualityTask, id: 'prepare', input_version: input }
const prepared = { ...baseVersion, recipe, summary, task_id: task.id }
const counts = { record_count: 30, missing_cell_count: 0, missing_row_count: 0, blank_row_count: 0, duplicate_group_count: 0, duplicate_member_count: 0, duplicate_extra_row_count: 0, outlier_candidate_count: 0 }
const rules = { ...qualityRecipe, fields: fields.map(({ column }) => ({ column, trim_text: false, missing_markers: [] })) }
const sheet = { ...qualityVersion.sheet, fields, data_range: recipe.data_range }
const checked = { ...qualitySummary, root_record_count: 30, base_record_count: 30, retained_record_count: 30, inherited_excluded_row_count: 0, manual_excluded_row_count: 0,
  duplicate_excluded_row_count: 0, cumulative_excluded_row_count: 0, changed_cell_count: 0, retained_changed_cell_count: 0, excluded_changed_cell_count: 0,
  changed_row_count: 0, trimmed_cell_count: 0, missing_marker_cell_count: 0, impact_count: 0, before_quality: counts, after_quality: counts }
const result = { ...qualityVersion, sheet, recipe: rules, summary: checked, task_id: qualityTask.id, quality_confirmed: true }
const quick = '按首行表头生成预览'
const publish = '发布原值并检查质量'
const analyze = '确认质控并进入分析'
const get = (name: string) => screen.findByRole('button', { name })
const double = async (name: string) => { const button = await get(name); fireEvent.click(button); fireEvent.click(button) }
function open(options: {
  first?: boolean; secondSheet?: boolean; deferRows?: Promise<void>
  header?: string; recipe?: unknown; summary?: unknown; counts?: unknown; rules?: unknown; result?: unknown
  deferRead?: Promise<void>; deferPublish?: Promise<void>; deferQuality?: Promise<void>; loseQualityResponse?: boolean
  quality?: Record<string, unknown>; deferReview?: Promise<void>; loseDecision?: boolean
  working?: () => Promise<boolean>
} = {}) {
  const source = { ...raw, fields: raw.fields.map((f, i) => i ? f : { ...f, header_value: options.header ?? f.header_value }) }
  const firstPage = rowPage()
  firstPage.rows[0].cells = source.fields.map(f => ({ ...firstPage.rows[0].cells[0], column: f.column, coordinate: f.letter + '1', kind: 'text', raw_type: 's', value: f.header_value }))
  const next = vi.fn()
  const posts: { path: string; key: string | null; body: Record<string, unknown> }[] = []
  let approved = false, confirmed = false
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') posts.push({ path: url, body: JSON.parse(String(init.body)), key: new Headers(init.headers).get('Idempotency-Key') })
    const created = {...version, datasets: options.secondSheet ? [source,{...source,id:'d2',sheet_index:1,sheet_name:'Other'}] : [source]}
    if (url.includes('/lifecycle/assessment')) {
      const impact=assessmentFixture('f1','reparse')
      impact.latest_versions.parse_versions=0
      return Response.json(impact)
    }
    if (url.includes('/lifecycle/tasks')) return lifecycleResponse(url,'f1')!
    if (url.endsWith('/structure-versions')) return Response.json(created)
    if (url.includes('/structure-versions?')) return Response.json(options.first && !posts.length
      ? {...page,latest_version:0,total:0,items:[]} : { ...page, items: [created] })
    if (url.includes('/d1/rows?')) { await options.deferRows; return Response.json({ ...firstPage, dataset: source }) }
    if (url.includes('/preparation-defaults?')) { await options.deferRead; return Response.json({ source: rootSource, recipe: options.recipe ?? recipe }) }
    if (url.endsWith('/dataset-preparations')) return Response.json(task)
    if (url.endsWith('/prepare/dataset-preparation/decision')) { approved = true; return Response.json({ ...task, status: 'queued', revision: 2 }) }
    if (url.endsWith('/prepare/dataset-preparation')) {
      if (approved) await options.deferPublish
      if (await options.working?.()) return Response.json({ task: { ...task, status: 'running' }, source: rootSource,
        checkpoint_id: 'v1', recipe_revision: 1, recipe, preview: null, wait: null, result: null, changes: [] })
      return Response.json({ task: approved ? { ...task, status: 'succeeded', revision: 3 } : task, source: rootSource, checkpoint_id: 'v1', recipe_revision: 1, recipe,
        preview: options.summary ?? summary, changes: [], preview_download_url: null, result: approved ? prepared : null,
        wait: approved ? null : { ...qualityReview.wait, id: 'v1-wait', input_version: input } })
    }
    if (url.endsWith('/pd1/quality-defaults')) {
      await options.deferQuality
      return Response.json({ source: prepared.source, recipe: options.rules ?? rules, sheet, summary: options.counts ?? counts })
    }
    if (url.includes('/prepared-dataset-versions?')) return Response.json({ items: [prepared], total: 1, page: 1, page_size: 5 })
    if (url.includes('/pd1/rows?')) return Response.json({ dataset: prepared, start_row: 2, limit: 20, total_rows: 0, has_more: false, rows: [] })
    if (url.endsWith('/dataset-quality-preparations')) {
      if (options.loseQualityResponse && posts.length === 3) throw new TypeError('offline')
      return Response.json(qualityTask)
    }
    if (url.endsWith('/t1/dataset-preparation/decision')) {
      if (options.loseDecision && posts.length === 4) throw new TypeError('offline')
      confirmed = true; return Response.json({ ...qualityTask, status: 'queued', revision: 2 }) }
    if (url.endsWith('/t1/dataset-preparation')) await options.deferReview
    if (url.endsWith('/t1/dataset-preparation')) return Response.json({ ...qualityReview, task: confirmed ? { ...qualityTask, status: 'succeeded', revision: 3 } : qualityTask,
      recipe: rules, preview: checked, changes: [], result: confirmed ? options.result ?? result : null, wait: confirmed ? null : qualityReview.wait, ...options.quality })
    throw new Error(url)
  })
  vi.stubGlobal('fetch', fetch)
  const tree = (active: boolean, linked = true) => <StrictMode><PreparedAnalysisContext.Provider value={linked ? next : null}>
    <StructureVersions projectId="p1" fileId="f1" filename="data.xlsx" active={active} onUnavailable={vi.fn()} />
  </PreparedAnalysisContext.Provider></StrictMode>
  const view = render(tree(true))
  return { next, posts, fetch, active: (active: boolean) => view.rerender(tree(active)), leave: () => view.rerender(tree(false, false)) }
}

const extract = '生成结构并预览原值'
it('uses one first extraction action to preview a simple sheet, without publishing it', async () => {
  const { posts, next } = open({first:true})
  await screen.findByText('尚未生成结构版本。')
  await double(extract)
  await get(publish)
  expect(posts.map(p=>p.path.split('/').pop())).toEqual(['structure-versions','dataset-preparations'])
  expect(posts[1].body).toEqual({dataset_id:'d1',recipe})
  expect(next).not.toHaveBeenCalled()
})
it.each([{secondSheet:true},{header:'Score'}])('waits for a worksheet or ambiguous header decision after extraction %o',async options=>{
  const { posts, fetch }=open({first:true,...options})
  await screen.findByText('尚未生成结构版本。')
  await double(extract)
  await get('查看单元格 A1 来源')
  expect(posts).toHaveLength(1)
  expect(fetch.mock.calls.some(([url])=>url.includes('preparation-defaults'))).toBe(false)
  expect(await get('整理数据')).toBeTruthy()
})
it('does not resume an extraction shortcut when returning after leaving the file',async()=>{
  let finish!:()=>void
  const {posts,fetch,active}=open({first:true,deferRows:new Promise<void>(resolve=>{finish=resolve})})
  await screen.findByText('尚未生成结构版本。')
  await double(extract)
  await waitFor(()=>expect(fetch.mock.calls.some(([url])=>url.includes('/d1/rows?'))).toBe(true))
  active(false)
  await act(async()=>finish())
  active(true)
  await get(quick)
  expect(posts).toHaveLength(1)
})
const keepAndOpen = '保留原值并进入分析'
it('opens analysis in two clicks only after a clean, unchanged quality receipt', async () => {
  const { posts, next } = open()
  await double(quick)
  await get(keepAndOpen)
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: '整理预览与确认' }))
  expect(posts.map(p => p.body)).toEqual([{ dataset_id: 'd1', recipe }])
  expect(screen.getByText('以下字段的单位尚未确认。')).toBeTruthy()
  await double(keepAndOpen)
  await waitFor(() => expect(next).toHaveBeenCalledWith(result.source))
  expect(next).toHaveBeenCalledTimes(1)
  expect(posts.map(p => p.body.operation)).toEqual([undefined, 'approve', undefined, 'approve'])
  expect(posts.map(p => p.body.wait_id)).toEqual([undefined, 'v1-wait', undefined, qualityReview.wait.id])
  expect(posts[2].body).toEqual({ base_dataset_id: 'pd1', recipe: rules })
  expect(posts[3].body).toMatchObject({ checkpoint_id: qualityReview.checkpoint_id, input_version: qualityTask.input_version, expected_task_revision: qualityTask.revision })
  expect(new Set(posts.map(p => p.key)).size).toBe(4)
})

it('stops before creating the quality task when the defaults show any issue', async () => {
  const { posts, next } = open({ counts: { ...counts, outlier_candidate_count: 1 } })
  await double(quick)
  await double(keepAndOpen)
  await get('生成质量预览')
  expect(screen.getByText(/异常候选 1 个/)).toBeTruthy()
  expect(posts).toHaveLength(2)
  expect(next).not.toHaveBeenCalled()
})
it.each([
  { preview: { ...checked, before_quality: { ...counts, duplicate_group_count: 1 } } },
  { preview: { ...checked, impact_count: 1, changed_cell_count: 1, retained_changed_cell_count: 1, changed_row_count: 1 } },
  { recipe_revision: 2 },
  { recipe: { ...rules, duplicate_policy: 'exact' } },
  { impact_download_url: null },
])('requires manual review if the first quality receipt is not unchanged %o', async quality => {
  const { posts, next } = open({ quality })
  await double(quick)
  await double(keepAndOpen)
  await screen.findByRole('heading', { name: '质量预览与确认' })
  await get('修改规则')
  expect(posts).toHaveLength(3)
  expect(next).not.toHaveBeenCalled()
})

it('rejects a malformed impact count without publishing or entering analysis', async () => {
  const { posts, next } = open({ quality: { preview: { ...checked, impact_count: 1, changed_cell_count: 1 } } })
  await double(quick)
  await double(keepAndOpen)
  await screen.findByText('整理任务读取失败，请重试。')
  expect(posts).toHaveLength(3)
  expect(next).not.toHaveBeenCalled()
})

it('never submits the quality decision after leaving and returning during its first read', async () => {
  let finish!: () => void
  const { posts, next, active, fetch } = open({ deferReview: new Promise<void>(resolve => { finish = resolve }) })
  await double(quick)
  await double(keepAndOpen)
  await waitFor(() => expect(fetch.mock.calls.some(([url]) => url.endsWith('/t1/dataset-preparation'))).toBe(true))
  active(false)
  await act(async () => finish())
  active(true)
  await get(analyze)
  expect(posts).toHaveLength(3)
  expect(next).not.toHaveBeenCalled()
})

it('retains the same request id for a lost quality decision and never retries it without an action', async () => {
  const { posts, next } = open({ loseDecision: true })
  await double(quick)
  await double(keepAndOpen)
  await screen.findByText('整理决定尚未确认，请重新读取任务。')
  expect(posts).toHaveLength(4)
  expect(next).not.toHaveBeenCalled()
  await double(analyze)
  await waitFor(() => expect(next).toHaveBeenCalledTimes(1))
  expect(posts).toHaveLength(5)
  expect(posts[4]).toEqual(posts[3])
})

it('requires three distinct clicks, publishes each stage only on its own approval and uses only that quality version', async () => {
  const { posts, next, fetch } = open()
  await get(quick)
  expect(fetch.mock.calls.some(([url]) => url.includes('preparation-defaults'))).toBe(false)
  await double(quick)
  await get(publish)
  expect(posts.map(p => p.body)).toEqual([{ dataset_id: 'd1', recipe }])
  expect(screen.getByText(/单位未确认 · 1/)).toBeTruthy()
  await double(publish)
  await get(analyze)
  expect(posts.map(p => p.body.operation)).toEqual([undefined, 'approve', undefined])
  expect(posts[2].body).toEqual({ base_dataset_id: 'pd1', recipe: rules })
  expect(fetch.mock.calls.some(([url]) => url.includes('/pd1/rows?'))).toBe(false)
  expect(next).not.toHaveBeenCalled()
  await double(analyze)
  await waitFor(() => expect(next).toHaveBeenCalledWith(result.source))
  expect(next).toHaveBeenCalledTimes(1)
  expect(posts.map(p => p.body.wait_id)).toEqual([undefined, 'v1-wait', undefined, qualityReview.wait.id])
  expect(new Set(posts.map(p => p.key)).size).toBe(4)
})
it('keeps row counts, unit uncertainty and no-impact decisions visible without loading empty impact pages', async () => {
  const { fetch } = open()
  await double(quick)
  await get(publish)
  expect(screen.getByText('30 行、2 列，保留全部原值。未修剪文本，未替换缺失标记。')).toBeTruthy()
  expect(screen.getByText('以下字段的单位尚未确认。')).toBeTruthy()
  expect(screen.getByText('Name、Score')).toBeTruthy()
  const fields = screen.getByText('查看字段和完整整理规则').closest('details')
  expect(fields?.open).toBe(false)
  expect(fields?.textContent).toContain('当前整理规则')
  await double(publish)
  await get(analyze)
  expect(screen.getByText('未发现缺失、空行、重复或异常候选。未改值，未排除记录。')).toBeTruthy()
  expect(screen.getByText('查看质量指标和完整规则').closest('details')?.open).toBe(false)
  expect(screen.getByText('下载完整质量回执')).toBeTruthy()
  expect(screen.queryByText('按操作筛选')).toBeNull()
  expect(fetch.mock.calls.some(([url]) => url.includes('/impacts?'))).toBe(false)
})
it('keeps an empty receipt from fetching impacts when the analysis route unlinks the retained review', async () => {
  const { next, leave, fetch } = open()
  await double(quick)
  await double(publish)
  await double(analyze)
  await waitFor(() => expect(next).toHaveBeenCalledWith(result.source))
  leave()
  expect(fetch.mock.calls.some(([url]) => url.includes('/impacts?'))).toBe(false)
})
it('offers one return to each destination and refreshes the active task instead of a hidden history list', async () => {
  open()
  await double(quick)
  await get(publish)
  expect(screen.queryByRole('button', { name: '原始结构' })).toBeNull()
  expect(screen.getByRole('button', { name: '返回原始结构' })).toBeTruthy()
  expect(screen.getByRole('button', { name: '整理版本历史' })).toBeTruthy()
  await double(publish)
  await get(analyze)
  expect(screen.getByRole('button', { name: '重新读取整理任务' })).toBeTruthy()
  expect(screen.getByRole('button', { name: '返回原始结构' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: '刷新整理版本' })).toBeNull()
  expect(screen.queryByRole('button', { name: '整理版本历史' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '返回整理版本列表' }))
  await get('查看整理版本')
  expect(screen.getByRole('button', { name: '刷新整理版本' })).toBeTruthy()
})
it('checks at three and five seconds before the regular interval and waits for every response', async () => {
  let finish!: (working: boolean) => void
  const working = vi.fn<() => Promise<boolean>>().mockResolvedValueOnce(true).mockResolvedValueOnce(true)
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve })).mockResolvedValueOnce(false)
  open({ working })
  const button = await get(quick)
  vi.useFakeTimers()
  const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  await act(async () => { fireEvent.click(button) })
  await advance(2999)
  expect(working).toHaveBeenCalledTimes(1)
  await advance(1)
  expect(working).toHaveBeenCalledTimes(2)
  await advance(1999)
  expect(working).toHaveBeenCalledTimes(2)
  await advance(1)
  expect(working).toHaveBeenCalledTimes(3)
  await advance(10000)
  expect(working).toHaveBeenCalledTimes(3)
  await act(async () => finish(true))
  await advance(4999)
  expect(working).toHaveBeenCalledTimes(3)
  await advance(1)
  expect(working).toHaveBeenCalledTimes(4)
  expect(screen.getByRole('button', { name: publish })).toBeTruthy()
})
it('keeps ambiguous headers on the manual path without starting a task', async () => {
  const { posts } = open({ header: 'Score' })
  await screen.findByText('data.xlsx · Sheet1 · 原始数据版本 1')
  expect(screen.queryByRole('button', { name: quick })).toBeNull()
  await double('整理数据')
  await get('生成预览')
  expect(posts).toHaveLength(0)
})
it.each([
  { ...recipe, data_range: 'A3:B31' }, { ...recipe, fields: fields.map(f => ({ ...f, trim_text: true })) },
  { ...recipe, fields: fields.map(f => ({ ...f, missing_markers: ['NA'] })) },
  { ...recipe, fields: fields.map(f => ({ ...f, unit: { status: 'confirmed', value: 'mg' } })) },
])('stops before creating a task when the suggested rules differ from the original data %#', async altered => {
  const { posts } = open({ recipe: altered })
  await double(quick)
  await get('生成预览')
  expect(posts).toHaveLength(0)
})
it('disables the shortcut when the preview changed cells', async () => {
  const { posts } = open({ summary: { ...summary, changed_cell_count: 1, changed_row_count: 1 } })
  await double(quick)
  await get('确认并发布')
  expect(screen.queryByRole('button', { name: publish })).toBeNull()
  expect(posts).toHaveLength(1)
})
it.each([
  { counts: { ...counts, duplicate_extra_row_count: 1 } }, { counts: { ...counts, missing_cell_count: 1 } },
  { counts: { ...counts, outlier_candidate_count: 1 } }, { counts: { ...counts, blank_row_count: 1 } },
  { rules: { ...rules, duplicate_policy: 'exact' } },
])('stops at the quality editor before any decision about issues %#', async options => {
  const { posts, next } = open(options)
  await double(quick)
  await double(publish)
  await get('生成质量预览')
  expect(posts).toHaveLength(2)
  expect(next).not.toHaveBeenCalled()
})
it('drops an unsubmitted intent when leaving during the suggestion read', async () => {
  let resolve!: () => void
  const { posts, active, fetch } = open({ deferRead: new Promise<void>(done => { resolve = done }) })
  await double(quick)
  await waitFor(() => expect(fetch.mock.calls.some(([url]) => url.includes('preparation-defaults'))).toBe(true))
  active(false)
  await act(async () => resolve())
  active(true)
  await get('生成预览')
  expect(posts).toHaveLength(0)
})
it('never follows a published result after leaving and returning during publication', async () => {
  let resolve!: () => void
  const { posts, active, fetch } = open({ deferPublish: new Promise<void>(done => { resolve = done }) })
  await double(quick)
  await double(publish)
  await waitFor(() => expect(posts).toHaveLength(2))
  active(false)
  await act(async () => resolve())
  active(true)
  await get('按此版本处理质量问题')
  expect(fetch.mock.calls.some(([url]) => url.includes('quality-defaults'))).toBe(false)
  expect(posts).toHaveLength(2)
})
it('issues only one quality check and drops its pending preview if the editor is hidden and reopened', async () => {
  let resolve!: () => void
  const { posts, fetch, active } = open({ deferQuality: new Promise<void>(done => { resolve = done }) })
  await double(quick)
  await double(publish)
  await screen.findByText('正在检查质量，不会改值或排除记录。')
  active(false)
  active(true)
  await act(async () => resolve())
  await get('生成质量预览')
  expect(fetch.mock.calls.filter(([url]) => url.endsWith('/quality-defaults'))).toHaveLength(1)
  expect(posts).toHaveLength(2)
})
it('reuses the quality request on manual retry after a lost response', async () => {
  const { posts } = open({ loseQualityResponse: true })
  await double(quick)
  await double(publish)
  await screen.findByText(/整理请求尚未确认/)
  await double('生成质量预览')
  await get(analyze)
  expect(posts[2]).toEqual(posts[3])
})
it('does not navigate on an unconfirmed quality receipt', async () => {
  const { next } = open({ result: { ...result, quality_confirmed: false } })
  await double(quick)
  await double(publish)
  await double(analyze)
  await screen.findByText(/已发布：原始数据 v1 · 整理数据 v2/)
  expect(next).not.toHaveBeenCalled()
})
