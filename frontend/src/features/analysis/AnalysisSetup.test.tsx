import {taskFixture} from '../tasks/taskFixtures'
import { version as structureFixture, dataset as datasetFixture } from '../datasets/datasetFixtures'
import { afterEach, expect, test, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AnalysisSetup from './AnalysisSetup'
import { setLocale } from '../../shared/i18n'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); sessionStorage.clear() })

const files = [{ id: 'f1', filename: '研究.xlsx', file_type: 'xlsx', uploaded_at: '2026-09-29T01:00:00Z', parse_status: 'parsed' as const },
  { id: 'f2', filename: '另一份.xlsx', file_type: 'xlsx', uploaded_at: '2026-09-29T02:00:00Z', parse_status: 'parsed' as const }]
const selection = { task_type: 'descriptive_boxplot', sheet_name: '数据 & 表', numeric_column: 'A', group_column: 'B',
  unit: 'mg/L', missing_policy: 'exclude_selected_missing' }
const check = { ready: true, row_count: 25, valid_count: 23, excluded_count: 2, groups: [{ label: 'A组', count: 23 }], issues: [], warnings: ['有 2 行缺失。'] }
const source = { kind: 'dataset_version', schema_version: 1, dataset_id: 'd1', structure_id: 's1', dataset_version: 1, file_id: 'f1', source_sha256: 'a'.repeat(64), dataset_sha256: 'b'.repeat(64), dataset_size_bytes: 100, dataset_schema_version: 1, sheet_index: 0, sheet_name: '数据 & 表', parser_version: 'openpyxl-3.1.5-structure-v1' }
const saved = { source, file_id: 'f1', source_sha256: 'a'.repeat(64), status: 'configured', revision: 1,
  selection, check, updated_at: '2026-09-29T03:00:00Z' }
const column = { id: 'A', name: '指标', type: 'number', non_missing_count: 24, missing_count: 1, numeric_count: 24,
  can_be_numeric: true, can_be_group: true, issue_cells: [] }
const profile = { sheet_name: '数据 & 表', row_count: 25, warnings: [], columns: [column,
  { ...column, id: 'B', name: '指标', type: 'text', numeric_count: 0, can_be_numeric: false },
  { ...column, id: 'C', name: '混合值', type: 'mixed', numeric_count: 23, can_be_numeric: false, can_be_group: false, issue_cells: ['C26'] }] }
const stats = { n: 23, mean: 2.5, std: 1.25, min: 0, q1: 1.5, median: 2.5, q3: 3.5, max: 5, iqr: 2, warnings: [] }
const analysisResult = { source, id: 'run-1', file_id: 'f1', filename: '研究.xlsx', file_type: 'xlsx', source_sha256: 'a'.repeat(64),
  setup_revision: 1, selection, check, numeric_name: '指标', group_name: '组别',
  engine: { id: 'descriptive_statistics_v1', python_version: '3.11.4', openpyxl_version: '3.1.5', std_ddof: 1, quantile_method: 'linear_inclusive' },
  started_at: '2026-09-29T03:00:00Z', completed_at: '2026-09-29T03:00:01Z', overall: stats,
  groups: [{ label: 'A组', statistics: { ...stats, n: 1, std: null, warnings: ['有效记录不足 2 条，样本标准差无法计算。'] } }] }

function statisticsTask(revision=1) {
  return {...taskFixture,id:'statistics-1',task_type:'statistics_compute',status:'succeeded',display_status:'succeeded',reason_code:null,error_code:null,
    input_version:{kind:'statistics_compute',setup_revision:revision,output_language:'zh-CN',source,analysis_plan_id:null,workflow_version:'statistics_compute_v1'},
    result_analysis_run_id:'run-1',execution_receipt:{schema_version:1,status:'succeeded',nodes:[]}}
}

function api(options: { existing?: boolean; conflict?: boolean; invalid?: boolean; failOnce?: boolean; slowProfile?: Promise<Response>
  existingResult?: boolean; runFailOnce?: boolean; resultFailOnce?: boolean; runConflict?: boolean; slowRun?: Promise<Response> } = {}) {
  let current: typeof saved | null = options.existing ? saved : null
  let result: typeof analysisResult | null = options.existingResult ? analysisResult : null
  const mock = vi.fn(async (url: string, init?: RequestInit) => {
    const fileId = url.includes('/f2/') ? 'f2' : 'f1'
    const structure = { ...structureFixture, file_id: fileId, datasets: [{ ...datasetFixture, file_id: fileId, sheet_name: '数据 & 表' }, { ...datasetFixture, id: 'd-empty', file_id: fileId, sheet_index: 1, sheet_name: '空表' }] }
    if (url.includes('/structure-versions?')) return Response.json({ items: [structure], total: 1, page: 1, page_size: 5, latest_version: 1 })
    if (url.endsWith('/structure-versions/s1')) return Response.json(structure)
    if (url.endsWith('/profile')) {
      const empty = url.includes('/d-empty/')
      const sheetName = empty ? '空表' : source.sheet_name
      return Response.json({ schema_version: 1, rules_version: 'excel_profile_v1', source: { ...source, file_id: fileId, dataset_id: empty ? 'd-empty' : 'd1', sheet_index: empty ? 1 : 0, sheet_name: sheetName }, filename: fileId === 'f1' ? '研究.xlsx' : '另一份.xlsx', sheet_name: sheetName, data_range: empty ? null : 'A2:C26', record_count: empty ? 0 : 25, blank_row_count: 0, duplicate_groups: 0, duplicate_rows: 0, duplicate_extra_rows: 0, fields: [] })
    }
    if (url === '/api/v1/ai/plot-config') return Response.json({ configured: true, model: 'test-model', message: '' })
    if (url.endsWith('/boxplot')) return Response.json({ current_revision: current?.revision ?? null,
      is_current: result?.setup_revision === current?.revision, figure: null, job: null })
    if (url.endsWith('/analysis-result')) {
      if (options.resultFailOnce) { options.resultFailOnce = false; throw new TypeError('offline') }
      return Response.json({ current_revision: current?.revision ?? null, is_current: !!result && result.setup_revision === current?.revision, result })
    }
    if (url.endsWith('/analysis-runs')) {
      if (options.runFailOnce) { options.runFailOnce = false; throw new TypeError('offline') }
      if (options.runConflict) return Response.json({ detail: { code: 'setup_conflict', params: {}, message: 'ignored legacy text' } }, { status: 409 })
      result = { ...analysisResult, setup_revision: current!.revision, selection: current!.selection }
      if(options.slowRun)return options.slowRun
      return Response.json(statisticsTask(current!.revision),{status:202})
    }
    if(url.endsWith('/analysis-runs/run-1'))return Response.json(result??analysisResult)
    if (url.endsWith('/preview')) return Response.json({ sheets: [{ name: '数据 & 表' }, { name: '空表' }] })
    if (url.includes('/analysis-profile?')) {
      if (options.failOnce) { options.failOnce = false; throw new TypeError('offline') }
      if (options.slowProfile && url.includes('/f1/')) return options.slowProfile
      return Response.json(url.includes(encodeURIComponent('空表')) ? { ...profile, sheet_name: '空表', row_count: 0, columns: [] } : profile)
    }
    if (url.endsWith('/analysis-check')) return Response.json(options.invalid
      ? { ...check, ready: false, valid_count: 0, issues: ['选中字段没有完整记录。'] } : check)
    if (url.endsWith('/analysis-setup')) {
      if (init?.method === 'PUT') {
        if (options.conflict) return Response.json({ detail: { code: 'setup_conflict', params: {}, message: 'ignored legacy text' } }, { status: 409 })
        const body = JSON.parse(init.body as string)
        const { dataset_id: _datasetId, expected_revision: _revision, ...submitted } = body
        current = { ...saved, revision: body.expected_revision + 1, selection: submitted }
      }
      return Response.json(current ? { ...current, file_id: fileId, source: { ...current.source, file_id: fileId } } : null)
    }
    throw new Error(`Unexpected API: ${url}`)
  })
  vi.stubGlobal('fetch', mock)
  return mock
}

async function chooseFile(user: ReturnType<typeof userEvent.setup>) {
  await user.selectOptions(screen.getByLabelText('用于分析的文件'), 'f1')
  const versions = await screen.findByLabelText('原始数据版本') as HTMLSelectElement
  if (!versions.value) { await user.selectOptions(versions, 's1'); await user.selectOptions(screen.getByLabelText('分析工作表'), 'd1') }
  await screen.findByLabelText('数值列')
}

test('the full workbook name and local upload time remain available after changing language', async () => {
  api({existing:true})
  const file = {...files[0], filename:'Workbook with a particularly long file name - 我的数据.xlsx'}
  const {container} = render(<AnalysisSetup projectId="p1" files={[file]} />)
  const picker = screen.getByLabelText<HTMLSelectElement>('用于分析的文件')
  for (const language of ['zh-CN', 'en'] as const) {
    act(() => setLocale(language))
    expect(picker.title).toBe(file.filename + ' · ' + new Date(file.uploaded_at).toLocaleString(language))
    expect(picker.title).toBe(picker.selectedOptions[0].textContent)
    expect(container.contains(picker)).toBe(true)
  }
  await userEvent.setup().selectOptions(picker, '')
  expect(picker.title).toBe('')
})

test('statistics reads the only eligible workbook and its saved result without navigating or submitting', async () => {
  const mock = api({ existing: true, existingResult: true })
  const onFileChange = vi.fn()
  const user = userEvent.setup()
  render(<AnalysisSetup projectId="p1" stage="statistics" fileId="" onFileChange={onFileChange}
    files={[files[0], { ...files[1], parse_status: 'failed' }]} />)
  const picker = screen.getByLabelText<HTMLSelectElement>('用于分析的文件')
  expect(picker.value).toBe('f1')
  expect(await screen.findByRole('table', { name: '描述统计结果' })).toBeTruthy()
  expect(mock.mock.calls.filter(([url]) => url.endsWith('/f1/analysis-setup'))).toHaveLength(1)
  expect(mock.mock.calls.every(([, init]) => !init?.method)).toBe(true)
  expect(onFileChange).not.toHaveBeenCalled()
  await user.selectOptions(picker, '')
  expect(onFileChange).toHaveBeenCalledWith('')
  expect(picker.value).toBe('')
  expect(screen.queryByRole('table', { name: '描述统计结果' })).toBeNull()
})

test('automatic workbook selection waits for an active, unambiguous list and respects explicit file routes', async () => {
  const mock = api({ existing: true })
  const single = { projectId: 'p1', files: [files[0]] }
  const view = render(<AnalysisSetup {...single} active={false} />)
  view.rerender(<AnalysisSetup {...single} filesLoading />)
  view.rerender(<AnalysisSetup {...single} filesError="文件列表读取失败" />)
  view.rerender(<AnalysisSetup {...single} fileId="f2" />)
  view.rerender(<AnalysisSetup {...single} files={files} />)
  expect(mock).not.toHaveBeenCalled()
  view.rerender(<AnalysisSetup {...single} />)
  const unit = await screen.findByLabelText<HTMLInputElement>('数值单位（可选）')
  await userEvent.setup().type(unit, ' draft')
  view.rerender(<AnalysisSetup {...single} files={files} />)
  expect(screen.getByLabelText('数值单位（可选）')).toBe(unit)
  expect(unit.value).toBe('mg/L draft')
  view.rerender(<AnalysisSetup {...single} files={files} fileId="f2" />)
  expect(screen.getByLabelText<HTMLSelectElement>('用于分析的文件').value).toBe('f2')
  await screen.findByLabelText('数值单位（可选）')
  expect(mock.mock.calls.every(([, init]) => !init?.method)).toBe(true)
})

test('file list reload failure preserves selected analysis and unsaved fields', async () => {
  api({ existing: true })
  const user = userEvent.setup()
  const reload = vi.fn()
  const view = render(<AnalysisSetup projectId="p1" files={files} onReloadFiles={reload} />)
  await chooseFile(user)
  const unit = screen.getByLabelText('数值单位（可选）') as HTMLInputElement
  await user.type(unit, ' draft')
  view.rerender(<AnalysisSetup projectId="p1" files={files} filesLoading onReloadFiles={reload} />)
  expect(screen.getByLabelText('数值单位（可选）')).toBe(unit)
  view.rerender(<AnalysisSetup projectId="p1" files={files} filesError="文件列表读取失败，请确认后端服务正常后重试。" onReloadFiles={reload} />)
  expect(screen.getByRole('alert').textContent).toContain('文件列表读取失败')
  expect(unit.value).toBe('mg/L draft')
  await user.click(screen.getByRole('button', { name: '刷新文件列表' }))
  expect(reload).toHaveBeenCalledOnce()
  expect((screen.getByLabelText('用于分析的文件') as HTMLSelectElement).value).toBe('f1')
})

test.each(['图表', '分析解释', 'Word报告'])('statistics loading and failure are recoverable from %s without generating', async step => {
  const mock = api({ existing: true, existingResult: true })
  const original = mock.getMockImplementation()!
  let rejectResult!: (error: Error) => void
  let first = true
  mock.mockImplementation((url: string, init?: RequestInit) => {
    if (url.endsWith('/analysis-result') && first) {
      first = false
      return new Promise((_resolve, reject) => { rejectResult = reject })
    }
    return original(url, init)
  })
  const user = userEvent.setup()
  render(<AnalysisSetup projectId="p1" files={files} />)
  await chooseFile(user)
  await user.click(screen.getByRole('button', { name: step }))
  expect(screen.queryByRole('status')).toBeNull()
  expect((await screen.findByRole('status')).textContent).toContain('正在读取统计结果')
  await act(async () => { rejectResult(new TypeError('offline')) })
  expect(screen.getByRole('alert').textContent).toContain('重新读取统计结果')
  expect(screen.queryByText('请先完成描述统计，再生成图表、解释和报告。')).toBeNull()
  await user.click(screen.getByRole('button', { name: '重新读取统计结果' }))
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  await user.click(screen.getByRole('button', { name: '统计结果' }))
  expect(await screen.findByRole('table', { name: '描述统计结果' })).toBeTruthy()
  expect(mock.mock.calls.every(([, init]) => !init?.method)).toBe(true)
})

test('failed statistics reread keeps the saved result and blocks execution until recovered', async () => {
  const mock = api({ existing: true, existingResult: true })
  const user = userEvent.setup()
  render(<AnalysisSetup projectId="p1" files={files} />)
  await chooseFile(user)
  await user.click(screen.getByRole('button', { name: '统计结果' }))
  const table = await screen.findByRole('table', { name: '描述统计结果' })
  mock.mockRejectedValueOnce(new TypeError('offline'))
  await user.click(screen.getByRole('button', { name: '重新读取统计结果' }))
  await screen.findByRole('alert')
  expect(screen.getByRole('table', { name: '描述统计结果' })).toBe(table)
  expect((screen.getByRole('button', { name: '执行描述统计' }) as HTMLButtonElement).disabled).toBe(true)
})

test('restored statistics expose an explicit OpenAI generation action without submitting', async () => {
  const mock = api({ existing: true, existingResult: true })
  const user = userEvent.setup()
  render(<AnalysisSetup projectId="p1" files={files} />)
  await chooseFile(user)
  await user.click(screen.getByRole('button', { name: '图表' }))
  expect(await screen.findByRole('button', { name: '使用 OpenAI 生成箱线图' })).toBeTruthy()
  expect(mock.mock.calls.some(call => call[0].endsWith('/boxplot') && call[1]?.method === 'POST')).toBe(false)
})

test('real plot submission stays stable across views while busy and queued work releases the workspace', async () => {
  const mock = api({ existing: true, existingResult: true })
  const original = mock.getMockImplementation()!
  let submitted = false
  let finishPost!: (response: Response) => void
  const queued = { current_revision: 1, is_current: true, figure: null, job: null,
    task: { input_version: { kind: 'dataset_analysis', setup_revision: 1, output_language: 'zh-CN', source }, id: 'task', status: 'queued', revision: 1, reason_code: null, error_code: null } }
  mock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/boxplot/disclosure')) return Response.json({ version: 2, source: { filename: '研究.xlsx', sheet_name: '数据 & 表', dataset_version: 1 }, provider: 'openai',
      task_type: 'boxplot', source_digest: 'synthetic-source', has_saved_result: false,
      summary: { valid_count: 23, excluded_count: 2, group_count: 1 }, labels: [
        { key: 'numeric_name', value: '指标' }, { key: 'unit', value: 'mg/L' },
        { key: 'group_name', value: '组别' }, { key: 'group:0', value: 'A组' }] })
    if (url.endsWith('/boxplot') && init?.method === 'POST') {
      submitted = true
      return new Promise<Response>(resolve => { finishPost = resolve })
    }
    if (url.endsWith('/boxplot') && submitted) return Response.json(queued)
    return original(url, init)
  })
  const user = userEvent.setup()
  render(<AnalysisSetup projectId="p1" files={files} />)
  await chooseFile(user)
  await user.click(screen.getByRole('button', { name: '图表' }))
  const generate = await screen.findByRole('button', { name: '使用 OpenAI 生成箱线图' })
  await waitFor(() => expect((generate as HTMLButtonElement).disabled).toBe(false))
  expect(submitted).toBe(false)
  await user.click(generate)
  await waitFor(() => expect(submitted).toBe(true))
  expect(screen.queryByRole('button', {name:'确认发送并生成'})).toBeNull()
  await user.click(screen.getByRole('button', { name: '字段配置' }))
  await waitFor(() => expect((screen.getByLabelText('数值列') as HTMLSelectElement).disabled).toBe(true))
  await user.click(screen.getByRole('button', { name: '统计结果' }))
  expect((screen.getByRole('button', { name: '执行描述统计' }) as HTMLButtonElement).disabled).toBe(true)
  await user.click(screen.getByRole('button', { name: '图表' }))
  await user.click(screen.getByRole('button', { name: '字段配置' }))
  expect(mock.mock.calls.filter(([url, init]) => url.endsWith('/boxplot') && init?.method === 'POST')).toHaveLength(1)
  expect((screen.getByLabelText('用于分析的文件') as HTMLSelectElement).disabled).toBe(false)
  await act(async () => { finishPost(Response.json(queued)) })
  await waitFor(() => expect((screen.getByLabelText('数值列') as HTMLSelectElement).disabled).toBe(false))
  await user.click(screen.getByRole('button', { name: '统计结果' }))
  expect((screen.getByRole('button', { name: '执行描述统计' }) as HTMLButtonElement).disabled).toBe(false)
})

test('chooses fields, checks complete rows and saves configuration without running statistics', async () => {
  const mock = api()
  const user = userEvent.setup()
  render(<AnalysisSetup projectId="p1" files={files} />)
  await chooseFile(user)
  expect(screen.getByText('整表检查：25 行数据')).toBeTruthy()
  const invalid = screen.getByLabelText('数值列').querySelector('option[value="C"]') as HTMLOptionElement
  expect(invalid.disabled).toBe(true)
  await user.selectOptions(screen.getByLabelText('数值列'), 'A')
  await user.selectOptions(screen.getByLabelText('分组列（可选）'), 'B')
  await user.type(screen.getByLabelText('数值单位（可选）'), 'mg/L')
  expect((screen.getByRole('button', { name: '保存分析配置' }) as HTMLButtonElement).disabled).toBe(true)
  await user.click(screen.getByRole('button', { name: '检查字段' }))
  expect(await screen.findByText('可用 23 行，排除 2 行。')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: '保存分析配置' }))
  expect(await screen.findByText(/已保存分析配置/)).toBeTruthy()
  const call = mock.mock.calls.find(([, init]) => init?.method === 'PUT')!
  expect(JSON.parse(call[1]!.body as string)).toEqual({ ...selection, dataset_id: 'd1', expected_revision: 0 })
  expect(mock.mock.calls.every(([url]) => !url.includes('/run'))).toBe(true)
})

test('restores saved fields after remount and invalidates checks when input changes', async () => {
  api({ existing: true })
  const user = userEvent.setup()
  const first = render(<AnalysisSetup projectId="p1" files={files} />)
  await chooseFile(user)
  expect((screen.getByLabelText('分组列（可选）') as HTMLSelectElement).value).toBe('B')
  expect((screen.getByLabelText('数值单位（可选）') as HTMLInputElement).value).toBe('mg/L')
  await user.selectOptions(screen.getByLabelText('分组列（可选）'), '')
  expect((screen.getByRole('button', { name: '保存分析配置' }) as HTMLButtonElement).disabled).toBe(true)
  first.unmount()
  render(<AnalysisSetup projectId="p1" files={files} />)
  await chooseFile(user)
  expect((screen.getByLabelText('分组列（可选）') as HTMLSelectElement).value).toBe('B')
})

test('empty sheet disables field checking and saving', async () => {
  api()
  const user = userEvent.setup()
  render(<AnalysisSetup projectId="p1" files={files} />)
  await chooseFile(user)
  await user.selectOptions(screen.getByLabelText('分析工作表'), 'd-empty')
  expect(await screen.findByText('当前工作表没有数据行，请选择其他工作表。')).toBeTruthy()
  expect((screen.getByRole('button', { name: '检查字段' }) as HTMLButtonElement).disabled).toBe(true)
})

test('invalid complete-record check prevents save', async () => {
  const mock = api({ invalid: true })
  const user = userEvent.setup()
  render(<AnalysisSetup projectId="p1" files={files} />)
  await chooseFile(user)
  await user.selectOptions(screen.getByLabelText('数值列'), 'A')
  await user.click(screen.getByRole('button', { name: '检查字段' }))
  expect(await screen.findByText('选中字段没有完整记录。')).toBeTruthy()
  expect((screen.getByRole('button', { name: '保存分析配置' }) as HTMLButtonElement).disabled).toBe(true)
  expect(mock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)
})

test('save conflict gives recovery action instead of claiming success', async () => {
  api({ existing: true, conflict: true })
  const user = userEvent.setup()
  render(<AnalysisSetup projectId="p1" files={files} />)
  await chooseFile(user)
  await user.click(screen.getByRole('button', { name: '检查字段' }))
  await screen.findByText('可用 23 行，排除 2 行。')
  await user.click(screen.getByRole('button', { name: '保存分析配置' }))
  expect((await screen.findByRole('alert')).textContent).toContain('分析配置已变化')
  expect(screen.getByRole('button', { name: '重新载入分析配置' })).toBeTruthy()
})

test('profile failure can be retried', async () => {
  api({ failOnce: true })
  const user = userEvent.setup()
  render(<AnalysisSetup projectId="p1" files={files} />)
  await user.selectOptions(screen.getByLabelText('用于分析的文件'), 'f1')
  await user.selectOptions(await screen.findByLabelText('原始数据版本'), 's1')
  await user.selectOptions(screen.getByLabelText('分析工作表'), 'd1')
  await screen.findByRole('alert')
  await user.click(screen.getByRole('button', { name: '重试字段检查' }))
  expect(await screen.findByLabelText('数值列')).toBeTruthy()
})

test('late profile response stays bound to its hidden file and cannot replace another file', async () => {
  let finish: (response: Response) => void = () => {}
  api({ slowProfile: new Promise(resolve => { finish = resolve }) })
  const user = userEvent.setup()
  render(<AnalysisSetup projectId="p1" files={files} />)
  await user.selectOptions(screen.getByLabelText('用于分析的文件'), 'f1')
  await user.selectOptions(await screen.findByLabelText('原始数据版本'), 's1')
  await user.selectOptions(screen.getByLabelText('分析工作表'), 'd1')
  await screen.findByText('正在检查整张工作表……')
  await user.selectOptions(screen.getByLabelText('用于分析的文件'), 'f2')
  const secondVersion = await screen.findByRole('combobox', { name: '原始数据版本' }) as HTMLSelectElement
  if (!secondVersion.value) { await user.selectOptions(secondVersion, 's1'); await user.selectOptions(screen.getByRole('combobox', { name: '分析工作表' }), 'd1') }
  await screen.findByRole('combobox', { name: '数值列' })
  await act(async () => { finish(Response.json({ ...profile, row_count: 999 })) })
  await user.click(screen.getByRole('button', { name: '数据概况' }))
  expect(screen.getByText('整表检查：999 行数据').closest('[hidden]')).toBeTruthy()
  expect(screen.getByText('整表检查：25 行数据').closest('[hidden]')).toBeNull()
  expect((screen.getByLabelText('用于分析的文件') as HTMLSelectElement).value).toBe('f2')
})

test('executes saved configuration and shows actual statistics, provenance and undefined SD', async () => {
  const mock = api({ existing: true })
  const user = userEvent.setup()
  render(<AnalysisSetup projectId="p1" files={files} />)
  await chooseFile(user)
  await user.click(screen.getByRole('button', { name: '统计结果' }))
  await user.click(await screen.findByRole('button', { name: '执行描述统计' }))
  const table = await screen.findByRole('table', { name: '描述统计结果' })
  expect(within(table).getByRole('row', { name: /总体/ }).textContent).toContain('2.5')
  expect(within(table).getByRole('row', { name: /A组/ }).textContent).toContain('—')
  expect(screen.getByText('有效记录不足 2 条，样本标准差无法计算。')).toBeTruthy()
  expect(screen.getByText(/结果已保存/)).toBeTruthy()
  expect(screen.getByText(/工作表：数据 & 表/, { selector: 'p:not(.analysis-source)' })).toBeTruthy()
  const call = mock.mock.calls.find(([url]) => url.endsWith('/analysis-runs'))!
  expect(JSON.parse(call[1]!.body as string)).toEqual({ expected_revision: 1, idempotency_key: expect.any(String) })
})

test('restores persisted statistics without automatically executing', async () => {
  const mock = api({ existing: true, existingResult: true })
  const user = userEvent.setup()
  render(<AnalysisSetup projectId="p1" files={files} />)
  await chooseFile(user)
  await user.click(screen.getByRole('button', { name: '统计结果' }))
  await screen.findByRole('table', { name: '描述统计结果' })
  expect(mock.mock.calls.some(([url]) => url.endsWith('/analysis-runs'))).toBe(false)
})

test('unsaved fields disable execution and label the previous result', async () => {
  api({ existing: true, existingResult: true })
  const user = userEvent.setup()
  render(<AnalysisSetup projectId="p1" files={files} />)
  await chooseFile(user)
  await user.click(screen.getByRole('button', { name: '统计结果' }))
  await screen.findByRole('table', { name: '描述统计结果' })
  await user.click(screen.getByRole('button', { name: '字段配置' }))
  await user.type(screen.getByLabelText('数值单位（可选）'), ' changed')
  await user.click(screen.getByRole('button', { name: '统计结果' }))
  expect((screen.getByRole('button', { name: '执行描述统计' }) as HTMLButtonElement).disabled).toBe(true)
  expect(screen.getByText(/当前字段尚未保存/)).toBeTruthy()
  expect(screen.getByText(/数值：A · 指标；单位：mg\/L/)).toBeTruthy()
})

test('new saved revision marks old result until new calculation succeeds', async () => {
  api({ existing: true, existingResult: true })
  const user = userEvent.setup()
  render(<AnalysisSetup projectId="p1" files={files} />)
  await chooseFile(user)
  await user.click(screen.getByRole('button', { name: '统计结果' }))
  await screen.findByRole('table', { name: '描述统计结果' })
  await user.click(screen.getByRole('button', { name: '字段配置' }))
  await user.clear(screen.getByLabelText('数值单位（可选）'))
  await user.type(screen.getByLabelText('数值单位（可选）'), 'mmol/L')
  await user.click(screen.getByRole('button', { name: '检查字段' }))
  await screen.findByText('可用 23 行，排除 2 行。')
  await user.click(screen.getByRole('button', { name: '保存分析配置' }))
  await user.click(screen.getByRole('button', { name: '统计结果' }))
  await screen.findByText(/以下为历史结果/)
  await user.click(screen.getByRole('button', { name: '执行描述统计' }))
  expect(await screen.findByText(/工作表：数据 & 表/, { selector: 'p:not(.analysis-source)' })).toBeTruthy()
  expect(screen.queryByText(/以下为历史结果/)).toBeNull()
})

test('failed execution can read results before retrying', async () => {
  api({ existing: true, runFailOnce: true })
  const user = userEvent.setup()
  render(<AnalysisSetup projectId="p1" files={files} />)
  await chooseFile(user)
  await user.click(screen.getByRole('button', { name: '统计结果' }))
  await user.click(await screen.findByRole('button', { name: '执行描述统计' }))
  await screen.findByRole('alert')
  expect(screen.queryByText(/结果已保存/)).toBeNull()
  await user.click(screen.getByRole('button', { name: '重新读取统计结果' }))
  await screen.findByText('尚未执行当前配置的描述统计。')
  await user.click(screen.getByRole('button', { name: '核实并继续同一统计请求' }))
  await screen.findByRole('table', { name: '描述统计结果' })
})

test('failed result loading has a retry and does not silently enable execution', async () => {
  api({ existing: true, existingResult: true, resultFailOnce: true })
  const user = userEvent.setup()
  render(<AnalysisSetup projectId="p1" files={files} />)
  await chooseFile(user)
  await user.click(screen.getByRole('button', { name: '统计结果' }))
  await screen.findByRole('alert')
  expect((screen.getByRole('button', { name: '执行描述统计' }) as HTMLButtonElement).disabled).toBe(true)
  await user.click(screen.getByRole('button', { name: '重新读取统计结果' }))
  await screen.findByRole('table', { name: '描述统计结果' })
})

test('configuration conflict tells the user to reload instead of claiming a result', async () => {
  api({ existing: true, runConflict: true })
  const user = userEvent.setup()
  render(<AnalysisSetup projectId="p1" files={files} />)
  await chooseFile(user)
  await user.click(screen.getByRole('button', { name: '统计结果' }))
  await user.click(await screen.findByRole('button', { name: '执行描述统计' }))
  expect((await screen.findByRole('alert')).textContent).toContain('读取当前配置')
  expect(screen.queryByRole('table', { name: '描述统计结果' })).toBeNull()
})

test('pending run disables inputs, prevents duplicate posts and cannot replace another file', async () => {
  let finish: (response: Response) => void = () => {}
  const mock = api({ existing: true, slowRun: new Promise(resolve => { finish = resolve }) })
  const user = userEvent.setup()
  render(<AnalysisSetup projectId="p1" files={files} />)
  await chooseFile(user)
  await user.click(screen.getByRole('button', { name: '统计结果' }))
  await user.dblClick(await screen.findByRole('button', { name: '执行描述统计' }))
  await user.click(screen.getByRole('button', { name: '字段配置' }))
  expect((screen.getByLabelText('数值列') as HTMLSelectElement).disabled).toBe(true)
  expect(mock.mock.calls.filter(([url]) => url.endsWith('/analysis-runs'))).toHaveLength(1)
  await user.selectOptions(screen.getByLabelText('用于分析的文件'), 'f2')
  const secondVersion = await screen.findByRole('combobox', { name: '原始数据版本' }) as HTMLSelectElement
  if (!secondVersion.value) { await user.selectOptions(secondVersion, 's1'); await user.selectOptions(screen.getByRole('combobox', { name: '分析工作表' }), 'd1') }
  await screen.findByRole('combobox', { name: '数值列' })
  await act(async () => { finish(Response.json(statisticsTask(),{status:202})) })
  await waitFor(() => expect(screen.queryByRole('table', { name: '描述统计结果' })).toBeNull())
})


test('workflow preserves selected fields across steps and exposes no technical metadata', async () => {
  api({ existing: true, existingResult: true })
  const user = userEvent.setup()
  render(<AnalysisSetup projectId="p1" files={files} />)
  await chooseFile(user)
  const numeric = screen.getByLabelText('数值列') as HTMLSelectElement
  await user.click(screen.getByRole('button', { name: '统计结果' }))
  expect(await screen.findByRole('table', { name: '描述统计结果' })).toBeTruthy()
  expect(numeric.closest('[hidden]')).toBeTruthy()
  expect(screen.queryByText(/配置版本：/)).toBeNull()
  expect(screen.queryByText('run-1')).toBeNull()
  expect(screen.queryByText('a'.repeat(64))).toBeNull()
  await user.click(screen.getByRole('button', { name: '图表' }))
  expect(await screen.findByRole('button', { name: '使用 OpenAI 生成箱线图' })).toBeTruthy()
  await user.click(screen.getByRole('button', { name: '字段配置' }))
  expect(screen.getByLabelText('数值列')).toBe(numeric)
  expect(numeric.value).toBe('A')
})

test('workflow offers data navigation and explains missing prerequisites', async () => {
  const user = userEvent.setup()
  const openFiles = vi.fn()
  render(<AnalysisSetup projectId="p1" files={files} onOpenFiles={openFiles} />)
  await user.click(screen.getByRole('button', { name: '返回上传文件' }))
  expect(openFiles).toHaveBeenCalledOnce()
  for (const step of ['图表', '分析解释', 'Word报告']) {
    expect(screen.getByRole('button', { name: step })).toHaveProperty('disabled',true)
    expect(screen.getByRole('button', { name: step }).title).toContain('先选择')
  }
})

test('workflow keeps a running statistics request alive when returning to setup', async () => {
  let resolveRun!: (response: Response) => void
  const slowRun = new Promise<Response>(resolve => { resolveRun = resolve })
  const mock = api({ existing: true, slowRun })
  const user = userEvent.setup()
  render(<AnalysisSetup projectId="p1" files={files} />)
  await chooseFile(user)
  expect(screen.getByLabelText('用于分析的文件').textContent).not.toContain('f1')
  await user.click(screen.getByRole('button', { name: '统计结果' }))
  const execute = await screen.findByRole('button', { name: '执行描述统计' })
  await waitFor(() => expect((execute as HTMLButtonElement).disabled).toBe(false))
  await user.click(execute)
  const request = mock.mock.calls.find(([url]) => url.endsWith('/analysis-runs'))!
  await user.click(screen.getByRole('button', { name: '字段配置' }))
  expect((screen.getByLabelText('数值列') as HTMLSelectElement).disabled).toBe(true)
  expect(request[1]?.signal?.aborted).toBe(false)
  resolveRun(Response.json(statisticsTask(),{status:202}))
  await waitFor(() => expect((screen.getByLabelText('数值列') as HTMLSelectElement).disabled).toBe(false))
  await user.click(screen.getByRole('button', { name: '统计结果' }))
  expect(await screen.findByRole('table', { name: '描述统计结果' })).toBeTruthy()
  expect(mock.mock.calls.filter(([url]) => url.endsWith('/analysis-runs'))).toHaveLength(1)
})
