import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { apiFetch } from '../../shared/api/client'
import { setLocale } from '../../shared/i18n'
import type { LeaveGuard, RegisterLeaveGuard } from '../projects/useDraftLeaveGuard'
import type { Content, Intake, MaterialRef, Version } from '../research-intake/contracts'
import { emptyRequirement } from '../research-intake/state'
import CustomerRequirements from './CustomerRequirements'

vi.mock('../../shared/api/client', () => ({
  apiFetch: vi.fn(), getApiUserId: () => 'customer', onApiSessionChanged: () => () => {},
}))

const projectId = 'customer-project'
const base = `/api/v1/projects/${projectId}`
const singleCell = '单细胞 RNA 测序数据分析'
const bulk = 'RNA 转录组学分析'
const spatial = '空间转录组分析'
const excel = '普通 Excel 统计'

type Write = { expected_revision: number; operation: Version['operation']; content: Content; material_refs: MaterialRef[] }
function version(content: Content, operation: Version['operation'] = 'save', refs: MaterialRef[] = [], number = 1): Version {
  return { id: `v${number}`, project_id: projectId, version: number, operation, content,
    material_refs: refs, material_sources: [], sha256: 'a'.repeat(64), created_at: '2026-11-11T01:00:00Z' }
}

function server(current: Version | null = null) {
  const root: Intake = { project_id: projectId, revision: current ? 2 : 1, current_requirement: current,
    current_design: null, deliveries: [{ id: 'analysis-1', kind: 'analysis', name: 'analysis', active: true, origin: 'user_selected', revision: 1 }],
    capabilities: {}, gaps: [] }
  function commit(body: Write) {
    root.revision += 1
    root.current_requirement = version(body.content, body.operation, body.material_refs, (root.current_requirement?.version ?? 0) + 1)
    return Response.json({ project_id: projectId, revision: root.revision, version: root.current_requirement, gaps: [] }, { status: 201 })
  }
  vi.mocked(apiFetch).mockImplementation(async (url, init) => {
    if (url === `${base}/research-intake`) return Response.json(root)
    if (url === `${base}/requirements` && init?.method === 'POST') return commit(JSON.parse(String(init.body)))
    throw new Error(`Unexpected request ${url}`)
  })
  return { root, commit }
}

function writes() {
  return vi.mocked(apiFetch).mock.calls.filter(([url, init]) => url === `${base}/requirements` && init?.method === 'POST').map(([, init]) => ({
    body: JSON.parse(String(init?.body)) as Write,
    key: new Headers(init?.headers).get('Idempotency-Key'),
  }))
}

function checkbox(name: string) {
  return screen.getByRole('checkbox', { name }) as HTMLInputElement
}

function click(name: string) { fireEvent.click(screen.getByRole('button', { name })) }
async function open(onSubmitted = vi.fn(), registerLeaveGuard?: RegisterLeaveGuard) {
  const component = render(<CustomerRequirements projectId={projectId} onSubmitted={onSubmitted} registerLeaveGuard={registerLeaveGuard}/>)
  await screen.findByRole('checkbox', { name: singleCell })
  return component
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.resetAllMocks(); sessionStorage.clear() })

it('shows included steps for each selected type while keeping optional analyses independently editable', async () => {
  server()
  const page = await open()
  expect(screen.queryByRole('group', {name:'已包含的分析'})).toBeNull()
  expect(screen.getByText('必选，可多选')).toBeTruthy()
  expect(screen.getAllByText('选填').length).toBeGreaterThan(0)
  fireEvent.click(checkbox(singleCell))
  fireEvent.click(checkbox(bulk))
  const standard = within(screen.getByRole('group', {name:'已包含的分析'}))
  const stepsFor = (type: string) => within(standard.getByRole('group', {name:type}))
  expect(stepsFor(singleCell).getAllByRole('listitem')).toHaveLength(6)
  expect(stepsFor(bulk).getAllByRole('listitem')).toHaveLength(6)
  expect(stepsFor(singleCell).getByText('细胞聚类')).toBeTruthy()
  expect(stepsFor(bulk).getByText('样本聚类')).toBeTruthy()
  const optional = within(screen.getByRole('group', {name:'个性化分析'}))
  const bulkOptional = within(optional.getByRole('group', {name:bulk}))
  const differential = bulkOptional.getByRole('checkbox', {name:'差异表达'}) as HTMLInputElement
  expect(differential.checked).toBe(false)
  fireEvent.click(differential)
  expect(standard.queryByRole('checkbox')).toBeNull()
  fireEvent.click(checkbox(singleCell))
  expect(standard.queryByRole('group', {name:singleCell})).toBeNull()
  expect(differential.checked).toBe(true)
  expect(writes()).toHaveLength(0)
  click('保存草稿')
  expect((await screen.findByText('草稿已保存。')).getAttribute('popover')).toBe('manual')
  expect(writes()[0].body.content.scope_items).toHaveLength(2)
  page.unmount()
  await open()
  expect(screen.getByText('样本聚类')).toBeTruthy()
  fireEvent.click(checkbox(bulk))
  expect(screen.queryByRole('group', {name:'已包含的分析'})).toBeNull()
})

it('shows the included workflow in English when reopening a previously saved choice', async () => {
  server(version({...emptyRequirement(), scope_items:[
    {id:'customer.type.single_cell',title:singleCell,delivery_kind:'analysis'},
    {id:'customer.type.bulk',title:bulk,delivery_kind:'analysis'},
  ]}))
  setLocale('en')
  try {
    render(<CustomerRequirements projectId={projectId} onSubmitted={vi.fn()}/>)
    const standard = await screen.findByRole('group', {name:'Included analyses'})
    expect(within(standard).getByText('Cell clustering')).toBeTruthy()
    expect(within(standard).getByText('Sample clustering')).toBeTruthy()
    expect(standard.textContent).not.toMatch(/[\u4e00-\u9fff]/)
    expect(screen.getByRole('button',{name:'Import samples from a table'})).toBeTruthy()
  } finally {
    cleanup()
    setLocale('zh-CN')
  }
})

const group = {id:'g1', experiment_id:'trial', name:'对照组'}
const sample = {id:'s1', experiment_id:'trial', group_id:'g1', file_id:'csv'}

it('keeps the actual sample number and hidden group links when saving and reopening a draft', async () => {
  server()
  const first = await open()
  fireEvent.click(checkbox(excel))
  click('添加样本分组')
  fireEvent.change(screen.getByRole('textbox',{name:'分组名称'}),{target:{value:'首组'}})
  click('样本信息')
  click('添加样本信息')
  expect(screen.getByRole('option',{name:'首组'})).toBeTruthy()
  expect(screen.getByRole('textbox',{name:'样本编号'})).toHaveProperty('value','')
  fireEvent.change(screen.getByRole('textbox',{name:'样本编号'}),{target:{value:'客户A-001'}})
  click('保存草稿')
  await screen.findByText('草稿已保存。')
  expect(writes()[0].body.content.sample_information).toMatchObject({
    groups:[{id:'group_1', experiment_id:'experiment_1',name:'首组'}],
    samples:[{id:'客户A-001',experiment_id:'experiment_1',group_id:'group_1'}],
  })
  first.unmount()
  await open()
  expect(screen.queryByText('草稿已保存。')).toBeNull()
  click('样本信息')
  expect(screen.getByRole('textbox',{name:'样本编号'})).toHaveProperty('value','客户A-001')
})

it('saves and reopens Excel requirements across languages and submits without species or sample rows', async () => {
  server()
  const onSubmitted = vi.fn()
  const first = await open(onSubmitted)
  fireEvent.click(checkbox(excel))
  fireEvent.click(checkbox('描述统计'))
  fireEvent.click(checkbox('箱线图'))
  expect(screen.getByText('研究物种').parentElement?.textContent).toContain('选填')
  click('保存草稿')
  await screen.findByText('草稿已保存。')
  const scope = writes()[0].body.content.scope_items
  expect(scope).toMatchObject([
    {id:'customer.type.excel_statistics', title:excel},
    {id:'customer.analysis.excel_statistics.descriptive', title:excel+' · 描述统计'},
    {id:'customer.figure.excel_statistics.boxplot', title:excel+' · 箱线图'},
  ])
  first.unmount()
  setLocale('en')
  try {
    render(<CustomerRequirements projectId={projectId} onSubmitted={onSubmitted}/>)
    await screen.findByRole('checkbox', {name:'General Excel statistics'})
    expect(checkbox('General Excel statistics').checked).toBe(true)
    expect(checkbox('Descriptive statistics').checked).toBe(true)
    expect(checkbox('Boxplot').checked).toBe(true)
    click('Submit requirements')
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledOnce())
    expect(writes()[1].body).toMatchObject({expected_revision:2, operation:'confirm', content:{scope_items:scope}})
    expect(writes()[1].body.content.study_species).toBeUndefined()
    expect(writes()[1].body.content.sample_information).toBeUndefined()
  } finally {
    cleanup()
    setLocale('zh-CN')
  }
})

it('requires species when Excel statistics is combined with a biological analysis type', async () => {
  server()
  await open()
  fireEvent.click(checkbox(excel))
  fireEvent.click(checkbox(bulk))
  click('提交需求')
  expect(screen.getByRole('alert').textContent).toContain('请至少选择或填写一种研究物种。')
  expect(writes()).toHaveLength(0)
})

it('collects one or more study species before samples and restores them after saving', async () => {
  server()
  const submitted = vi.fn()
  const first = await open(submitted)
  const species = screen.getByRole('group', {name:'研究物种'})
  expect(species.compareDocumentPosition(screen.getByRole('button',{name:'样本分组'})) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  fireEvent.click(checkbox(bulk))
  click('提交需求')
  expect(screen.getByRole('alert').textContent).toContain('请至少选择或填写一种研究物种。')
  expect(writes()).toHaveLength(0)
  fireEvent.click(checkbox('人类'))
  fireEvent.click(checkbox('小鼠'))
  fireEvent.change(screen.getByRole('textbox', {name:'其他物种'}), {target:{value:'家兔、猕猴、家兔'}})
  click('保存草稿')
  await screen.findByText('草稿已保存。')
  expect(writes()[0].body.content.study_species).toEqual(['人类','小鼠','家兔','猕猴'])
  first.unmount()
  await open(submitted)
  expect(checkbox('人类').checked && checkbox('小鼠').checked).toBe(true)
  expect((screen.getByRole('textbox', {name:'其他物种'}) as HTMLInputElement).value).toBe('家兔、猕猴')
  fireEvent.click(checkbox('小鼠'))
  fireEvent.change(screen.getByRole('textbox', {name:'其他物种'}), {target:{value:''}})
  click('提交需求')
  await waitFor(() => expect(submitted).toHaveBeenCalledOnce())
  expect(writes()[1].body.content.study_species).toEqual(['人类'])
})

it('saves the sample sheet mapping and its file reference together with the customer requirement', async () => {
 const originalRef: MaterialRef = {file_id:'csv',purpose:'raw_data',availability:'provided'}
 const {root, commit} = server(version({...emptyRequirement(), sample_information:{groups:[group], samples:[]}}, 'save', [originalRef]))
 vi.mocked(apiFetch).mockImplementation(async (url, init) => {
  if (url === base+'/research-intake') return Response.json(root)
  if (url === base+'/files') return Response.json([
   {id:'xlsx', filename:'分组.xlsx', file_type:'xlsx'}, {id:'csv', filename:'样本.csv', file_type:'bio_component'},
   {id:'tsv', filename:'批次.tsv', file_type:'bio_component'}, {id:'pdf', filename:'说明.pdf', file_type:'pdf'},
  ])
  if (url === base+'/design-table-previews') return Response.json({samples:[sample],conflicts:[]})
  if (url === base+'/requirements') return commit(JSON.parse(String(init?.body)))
  throw new Error(String(url))
 })
 const submitted = vi.fn()
 await open(submitted)
 fireEvent.click(checkbox(bulk))
 click('从表格导入样本')
 const sources = within(screen.getByRole('combobox', {name:'样本表来源'}))
 expect(await sources.findByRole('option', {name:'样本.csv'})).toBeTruthy()
 expect(sources.getByRole('option', {name:'分组.xlsx'})).toBeTruthy()
 expect(sources.getByRole('option', {name:'批次.tsv'})).toBeTruthy()
 expect(sources.queryByRole('option', {name:'说明.pdf'})).toBeNull()
 expect(screen.queryByRole('combobox', {name:'所属实验'})).toBeNull()
 fireEvent.change(screen.getByRole('combobox', {name:'样本表来源'}), {target:{value:'csv'}})
 expect(screen.queryByDisplayValue('group_id')).toBeNull()
 expect(screen.queryByText(/工作表名称或序号/)).toBeNull()
 click('预览样本')
 await screen.findByText('预览样本 1 条')
 click('将预览样本加入草稿')
 expect(writes()).toHaveLength(0)
 click('保存草稿')
 await screen.findByText('草稿已保存。')
 const registration = {groups:[group], samples:[sample]}
 expect(writes()[0].body).toMatchObject({operation:'save',content:{sample_information:registration},
  material_refs:[expect.objectContaining(originalRef),expect.objectContaining({file_id:'csv',purpose:'sample_sheet',availability:'provided'})]})
 fireEvent.click(checkbox('人类'))
 click('提交需求')
 await waitFor(() => expect(submitted).toHaveBeenCalledOnce())
 expect(writes()[1].body.content.sample_information).toEqual(registration)
})

it('preserves mapped samples and server edits to separate fields when merging concurrent customer edits', async () => {
 const initial = {...emptyRequirement(),study_species:['人类'],sample_information:{groups:[group],samples:[]}}
 const {root, commit} = server(version(initial))
 vi.mocked(apiFetch).mockImplementation(async (url, init) => {
  if (url === base+'/research-intake') return Response.json(root)
  if (url === base+'/files') throw new TypeError('offline')
  if (url !== base+'/requirements') throw new Error(String(url))
  if (root.revision === 2) {
   root.revision = 3
   root.current_requirement = version({...initial, study_species:['人类','大鼠'], sample_information:{groups:[{...group, meaning:'服务器说明'}],samples:[sample]}}, 'save', [], 2)
   return Response.json({detail:{code:'research_revision_conflict'}}, {status:409})
  }
  return commit(JSON.parse(String(init?.body)))
 })
 await open()
 expect(await screen.findByText('样本来源列表读取失败，仍可手动填写样本信息。')).toBeTruthy()
 fireEvent.click(checkbox('人类'))
 fireEvent.click(checkbox('小鼠'))
 click('样本分组')
 fireEvent.change(screen.getByRole('textbox',{name:'分组名称'}), {target:{value:'编辑后的名称'}})
 click('保存草稿')
 await screen.findByRole('button',{name:'读取服务器版本并保留草稿'})
 click('读取服务器版本并保留草稿')
 await screen.findByRole('button',{name:'合并本地修改'})
 click('合并本地修改')
 click('保存草稿')
 await screen.findByText('草稿已保存。')
 expect(writes()[1].body).toMatchObject({expected_revision:3,content:{sample_information:{
  groups:[{...group,name:'编辑后的名称',meaning:'服务器说明'}], samples:[sample],
 }}})
 expect(writes()[1].body.content.study_species).toEqual(['大鼠','小鼠'])
})

it('shows all eight analysis types and disables the five under construction', async () => {
  server()
  await open()
  const types = within(screen.getByRole('group', { name: '分析类型' }))
  expect(types.getAllByRole('checkbox')).toHaveLength(8)
  expect(checkbox(excel).matches(':enabled')).toBe(true)
  expect(checkbox(singleCell).matches(':enabled')).toBe(true)
  expect(checkbox(bulk).matches(':enabled')).toBe(true)
  for (const name of [spatial, '代谢组学分析', '基因组学分析', '多组学联合分析', '肠道菌群16S-rRNA分析']) {
    const option = types.getByRole('checkbox', { name: `${name} 建设中` })
    expect(option).toHaveProperty('disabled', true)
    expect(option).toHaveProperty('checked', false)
  }
  expect(types.getAllByText('建设中')).toHaveLength(5)
  expect(writes()).toHaveLength(0)
})

it('groups dependent choices for every selected type and clears only the deselected type', async () => {
  server()
  await open()
  const analysis = within(screen.getByRole('group', { name: '个性化分析' }))
  const figures = within(screen.getByRole('group', { name: '图件与交付' }))
  expect(analysis.queryByRole('checkbox', { name: '拟时分析' })).toBeNull()
  expect(figures.getByRole('checkbox', { name: 'Word 报告' })).toBeTruthy()
  expect(figures.getByRole('checkbox', { name: '交付包' })).toBeTruthy()

  fireEvent.click(checkbox(singleCell))
  fireEvent.click(checkbox(bulk))
  const bulkAnalysis = within(analysis.getByRole('group', { name: bulk }))
  const singleCellAnalysis = within(analysis.getByRole('group', { name: singleCell }))
  const singleCellFigures = within(figures.getByRole('group', { name: singleCell }))
  expect(analysis.queryByRole('group', { name: spatial })).toBeNull()
  expect(bulkAnalysis.queryByRole('checkbox', { name: '拟时分析' })).toBeNull()
  fireEvent.click(singleCellAnalysis.getByRole('checkbox', { name: '拟时分析' }))
  fireEvent.click(singleCellFigures.getByRole('checkbox', { name: 'UMAP 图' }))
  fireEvent.click(bulkAnalysis.getByRole('checkbox', { name: '差异表达' }))
  fireEvent.click(figures.getByRole('checkbox', { name: 'Word 报告' }))

  fireEvent.click(checkbox(singleCell))
  expect(analysis.queryByRole('group', { name: singleCell })).toBeNull()
  expect(figures.queryByRole('group', { name: singleCell })).toBeNull()
  fireEvent.click(checkbox(singleCell))
  expect(checkbox('拟时分析').checked).toBe(false)
  expect(checkbox('UMAP 图').checked).toBe(false)
  expect((bulkAnalysis.getByRole('checkbox', { name: '差异表达' }) as HTMLInputElement).checked).toBe(true)
  expect(checkbox('Word 报告').checked).toBe(true)
})

it('keeps previously selected spatial scopes read-only and preserves them on save', async () => {
  const scope = [
    { id: 'customer.type.spatial', title: spatial, delivery_kind: 'analysis' },
    { id: 'customer.analysis.spatial.spatial_domains', title: '空间区域识别', delivery_kind: 'analysis' },
    { id: 'customer.figure.spatial.spatial_distribution', title: '空间分布图', delivery_kind: 'analysis' },
  ]
  server(version({ ...emptyRequirement(), scope_items: scope }))
  await open()
  const spatialChoice = screen.getByRole('checkbox', {name: spatial + ' 建设中'})
  expect(spatialChoice).toHaveProperty('checked', true)
  expect(spatialChoice).toHaveProperty('disabled', true)
  for (const text of ['空间区域识别', '空间分布图']) {
    expect(screen.getByText(text)).toBeTruthy()
    expect(screen.queryByRole('checkbox',{name:text})).toBeNull()
  }
  expect(screen.getAllByText(spatial)).toHaveLength(1)
  expect(screen.queryByRole('checkbox', { name: '差异表达' })).toBeNull()
  fireEvent.click(checkbox(bulk))
  click('保存草稿')
  await screen.findByText('草稿已保存。')
  expect(writes()[0].body.content.scope_items).toEqual([
    expect.objectContaining({ id: 'customer.type.bulk', title: 'RNA 转录组学分析（Bulk RNA-seq）' }),
    ...scope,
  ])
})

it.each([['genomics', '基因组学分析'], ['spatial', spatial]])('explains how to submit a draft with only the unavailable %s type', async (id, title) => {
  const type = { id: 'customer.type.' + id, title, delivery_kind: 'analysis' }
  server(version({ ...emptyRequirement(), study_species: ['人类'], scope_items: [type] }))
  await open()
  click('提交需求')
  expect(screen.getByRole('alert').textContent).toBe('已保留原选择，请再选一种已开放的分析类型。')
  expect(writes()).toHaveLength(0)
  fireEvent.click(checkbox(excel))
  click('提交需求')
  await waitFor(() => expect(writes()[0].body.content.scope_items).toContainEqual(type))
})

it('shows previously recorded unavailable types without adding excluded ones to the selection', async () => {
  const scope = [
    { id: 'customer.type.genomics', title: '基因组学分析', delivery_kind: 'analysis' },
    { id: 'customer.type.metabolomics', title: '代谢组学分析', delivery_kind: 'analysis', status: 'not_included' },
  ]
  server(version({ ...emptyRequirement(), scope_items: scope }))
  await open()
  expect(screen.getByRole('checkbox', {name:'基因组学分析 建设中'})).toHaveProperty('checked', true)
  expect(screen.getByRole('checkbox', {name:'代谢组学分析 建设中'})).toHaveProperty('checked', false)
  fireEvent.click(checkbox(excel))
  click('保存草稿')
  await screen.findByText('草稿已保存。')
  expect(writes()[0].body.content.scope_items).toEqual([...scope, expect.objectContaining({id:'customer.type.excel_statistics'})])
})

it('saves readable choices and restores them with legacy fields, delivery types and material references', async () => {
  const legacyScope = { id: 'legacy', title: '原有分析范围', delivery_kind: 'sci_draft', status: 'completed', source: '旧需求' }
  const refs = [{ file_id: 'file-1', purpose: 'sample_sheet', availability: 'provided', note: '已经关联' }] satisfies MaterialRef[]
  const previous = { ...emptyRequirement(), contact: { alias: { state: 'known', value: '旧称呼' } },
    services: ['sci_draft'], notes: '原说明', scope_items: [legacyScope] }
  server(version(previous, 'confirm', refs))
  const onSubmitted = vi.fn()
  const first = await open(onSubmitted)
  expect(screen.queryByRole('textbox', { name: '补充说明' })).toBeNull()
  fireEvent.click(checkbox(singleCell))
  fireEvent.click(checkbox('拟时分析'))
  fireEvent.click(checkbox('UMAP 图'))
  fireEvent.click(checkbox('Word 报告'))
  click('保存草稿')
  await screen.findByText('草稿已保存。')
  expect(writes()).toEqual([{ key: expect.any(String), body: {
    expected_revision: 2, operation: 'save', material_refs: [expect.objectContaining(refs[0])],
    content: { ...previous, services: ['sci_draft', 'analysis'], scope_items: expect.arrayContaining([
      legacyScope,
      expect.objectContaining({ id: 'customer.type.single_cell', title: singleCell, delivery_kind: 'analysis' }),
      expect.objectContaining({ id: 'customer.analysis.single_cell.pseudotime', title: expect.stringContaining('拟时分析') }),
      expect.objectContaining({ id: 'customer.figure.single_cell.umap', title: expect.stringContaining('UMAP 图') }),
      expect.objectContaining({ id: 'customer.delivery.word', title: 'Word 报告' }),
    ]) },
  } }])
  expect(onSubmitted).not.toHaveBeenCalled()
  first.unmount()

  await open(onSubmitted)
  expect(checkbox(singleCell).checked).toBe(true)
  expect(checkbox('拟时分析').checked).toBe(true)
  expect(checkbox('UMAP 图').checked).toBe(true)
  expect(checkbox('Word 报告').checked).toBe(true)
  fireEvent.click(checkbox(singleCell))
  fireEvent.click(checkbox('人类'))
  click('提交需求')
  await waitFor(() => expect(onSubmitted).toHaveBeenCalledOnce())
  expect(writes()[1].body).toMatchObject({ expected_revision: 3, operation: 'confirm', content: {
    notes: '原说明',
    scope_items: [legacyScope, expect.objectContaining({ id: 'customer.delivery.word' })],
  } })
})

it('allows an empty draft and requires an analysis type for a new submission', async () => {
  server(version({ ...emptyRequirement(), services: [] }))
  const onSubmitted = vi.fn()
  await open(onSubmitted)
  click('保存草稿')
  await screen.findByText('草稿已保存。')
  expect(writes()[0].body).toMatchObject({ operation: 'save', content: { notes: '', services: [], scope_items: [] } })

  fireEvent.click(checkbox('交付包'))
  click('提交需求')
  expect(screen.getByRole('alert').textContent).toContain('请选择至少一种分析类型。')
  expect(writes()).toHaveLength(1)
  expect(onSubmitted).not.toHaveBeenCalled()

  fireEvent.click(checkbox('交付包'))
  fireEvent.click(checkbox(bulk))
  fireEvent.click(checkbox('人类'))
  click('提交需求')
  await waitFor(() => expect(onSubmitted).toHaveBeenCalledOnce())
  expect(writes()[1].body).toMatchObject({ operation: 'confirm', content: {
    notes: '', services: ['analysis'], scope_items: [expect.objectContaining({ id: 'customer.type.bulk' })],
  } })
})

it('restores an unfinished request and retries its original confirmation after reopening', async () => {
  const { root, commit } = server()
  vi.mocked(apiFetch).mockImplementation(async (url, init) => {
    if (url === `${base}/research-intake`) return Response.json(root)
    if (writes().length === 1) throw new TypeError('response lost')
    return commit(JSON.parse(String(init?.body)))
  })
  const onSubmitted = vi.fn()
  const first = await open(onSubmitted)
  fireEvent.click(checkbox(bulk))
  fireEvent.click(checkbox('人类'))
  click('提交需求')
  await screen.findByRole('button', { name: '按原请求重试' })
  expect(onSubmitted).not.toHaveBeenCalled()
  first.unmount()

  await open(onSubmitted)
  expect(checkbox(bulk).checked).toBe(true)
  expect(checkbox(bulk).matches(':disabled')).toBe(true)
  click('按原请求重试')
  await waitFor(() => expect(onSubmitted).toHaveBeenCalledOnce())
  expect(writes()).toHaveLength(2)
  expect(writes()[1]).toEqual(writes()[0])
})

it('opens progress after finding the submitted version by its original request key', async () => {
  const { root, commit } = server()
  vi.mocked(apiFetch).mockImplementation(async (url, init) => {
    if (url === `${base}/research-intake`) return Response.json(root)
    if (url === `${base}/requirements/requests/${writes()[0].key}`) return Response.json(root.current_requirement)
    if (url === `${base}/requirements` && init?.method === 'POST') {
      commit(JSON.parse(String(init.body)))
      throw new TypeError('response lost after write')
    }
    throw new Error(`Unexpected request ${url}`)
  })
  const onSubmitted = vi.fn()
  await open(onSubmitted)
  fireEvent.click(checkbox(bulk))
  fireEvent.click(checkbox('人类'))
  click('提交需求')
  await screen.findByRole('button', { name: '核对保存结果' })
  expect(onSubmitted).not.toHaveBeenCalled()
  click('核对保存结果')
  await waitFor(() => expect(onSubmitted).toHaveBeenCalledOnce())
  expect(writes()).toHaveLength(1)
})

it('retains local edits on revision conflict and uses the latest unrelated fields on the next write', async () => {
  const singleCellScope = { id: 'customer.type.single_cell', title: singleCell, delivery_kind: 'analysis' }
  const bulkScope = { id: 'customer.type.bulk', title: bulk, delivery_kind: 'analysis' }
  const { root, commit } = server(version({ ...emptyRequirement(), scope_items: [singleCellScope] }))
  const baseline = { selected: [singleCellScope.id], notes: '' }
  sessionStorage.setItem(`paperassist.research-draft.v1:customer:${projectId}:customer-requirements`, JSON.stringify({
    draft: { revision: root.revision, baseline, input: { ...baseline, notes: '我的补充说明' } },
    pending: null,
  }))
  const addedScope = { id: 'server-only', title: '服务器新增范围', delivery_kind: 'analysis' }
  const addedRef = { file_id: 'new-file', purpose: 'other', availability: 'provided' } satisfies MaterialRef
  vi.mocked(apiFetch).mockImplementation(async (url, init) => {
    if (url === `${base}/research-intake`) return Response.json(root)
    if (writes().length !== 1) return commit(JSON.parse(String(init?.body)))
    root.revision = 3
    root.current_requirement = version({ ...emptyRequirement(), services: ['sci_draft'], scope_items: [addedScope, bulkScope] }, 'save', [addedRef], 2)
    return Response.json({ detail: { code: 'research_revision_conflict' } }, { status: 409 })
  })
  await open()
  expect(checkbox(singleCell).checked).toBe(true)
  fireEvent.click(checkbox('拟时分析'))
  click('保存草稿')
  await screen.findByRole('button', { name: '读取服务器版本并保留草稿' })
  expect(writes()[0].body.content.notes).toBe('我的补充说明')
  click('读取服务器版本并保留草稿')
  await screen.findByRole('button', { name: '合并本地修改' })
  click('合并本地修改')
  expect(checkbox(singleCell).checked).toBe(true)
  expect(checkbox(bulk).checked).toBe(true)
  expect(checkbox('拟时分析').checked).toBe(true)
  click('保存草稿')
  await screen.findByText('草稿已保存。')
  expect(writes()[1].key).not.toBe(writes()[0].key)
  expect(writes()[1].body).toMatchObject({ expected_revision: 3, material_refs: [addedRef], content: {
    services: ['sci_draft', 'analysis'], notes: '我的补充说明', scope_items: expect.arrayContaining([addedScope, bulkScope,
      expect.objectContaining({ id: 'customer.type.single_cell' }), expect.objectContaining({ id: 'customer.analysis.single_cell.pseudotime' })]),
  } })
})

it('warns before leaving a dirty project and retains its draft across steps', async () => {
  server()
  let guard: LeaveGuard | undefined
  const register: RegisterLeaveGuard = (next) => { guard = next; return () => { guard = undefined } }
  const ask = vi.spyOn(window, 'confirm').mockReturnValue(false)
  const first = await open(vi.fn(), register)
  expect(guard?.()).toBe(true)
  fireEvent.click(checkbox(singleCell))
  expect(guard?.()).toBe(false)
  expect(ask).toHaveBeenCalledOnce()
  expect(guard?.(true)).toBe(true)
  first.unmount()

  await open(vi.fn(), register)
  expect(checkbox(singleCell).checked).toBe(true)
  expect(writes()).toHaveLength(0)
})

it.each(['analyzing', 'materials_submitted', 'delivered'])('explains the impact of updating requirements once an analyst works on them (%s)', async status => {
  const { root } = server(version(emptyRequirement(), 'confirm'))
  const fallback = vi.mocked(apiFetch).getMockImplementation()!
  vi.mocked(apiFetch).mockImplementation(async (url, init) => url === `${base}/customer-workspace/progress`
    ? Response.json({ status, requirement_version: 1, submitted_at: root.current_requirement?.created_at, updated_at: null,
      note: null, feedback: [], submissions: [] })
    : fallback(url, init))
  await open()
  expect(await screen.findByText('更新后，分析员需要按新需求重新核对。已发布的交付仍可下载。')).toBeTruthy()
  expect(screen.getByRole('button', { name: '更新已提交的需求' })).toBeTruthy()
})

it('does not warn about analyst impact before an analyst is assigned', async () => {
  server(version(emptyRequirement(), 'confirm'))
  const fallback = vi.mocked(apiFetch).getMockImplementation()!
  vi.mocked(apiFetch).mockImplementation(async (url, init) => url === `${base}/customer-workspace/progress`
    ? Response.json({ status: 'pending_assignment', requirement_version: 1, submitted_at: null, updated_at: null, note: null, feedback: [], submissions: [] })
    : fallback(url, init))
  await open()
  await waitFor(() => expect(vi.mocked(apiFetch).mock.calls.some(([url]) => url === `${base}/customer-workspace/progress`)).toBe(true))
  expect(screen.queryByText('更新后，分析员需要按新需求重新核对。已发布的交付仍可下载。')).toBeNull()
  expect(screen.getByRole('button', { name: '提交需求' })).toBeTruthy()
})

it('submits explicit Excel goals without asking the customer to choose tests or enter sample records',async()=>{
  server()
  const submitted=vi.fn()
  await open(submitted)
  fireEvent.click(checkbox(excel))
  const requested=['配对分析','相关性分析','回归分析','ROC 分析','生存分析']
  for(const name of requested)fireEvent.click(checkbox(name))
  click('提交需求')
  await waitFor(()=>expect(submitted).toHaveBeenCalledOnce())
  const [write]=writes()
  expect(write.body.operation).toBe('confirm')
  expect(write.body.content.scope_items).toMatchObject([{id:'customer.type.excel_statistics'},
    ...['paired','correlation','regression','roc','survival'].map((key,i)=>({
      id:'customer.analysis.excel_statistics.'+key,title:excel+' · '+requested[i],
    }))])
  expect(write.body.content.sample_information).toBeUndefined()
  expect(write.body.content.study_species).toBeUndefined()
  expect(writes()).toHaveLength(1)
})
