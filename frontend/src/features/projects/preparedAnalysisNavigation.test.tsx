import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import type { PreparedDatasetAnalysisSource } from '../analysis/datasetSource'
import { page, rowPage } from '../datasets/datasetFixtures'
import { baseVersion, qualityCounts, qualityRecipe, qualityReview, qualityTask, qualityVersion } from '../datasetPreparation/batch07Fixtures'
import ProjectResources from './ProjectResources'
import type { AnalysisNavigation } from './analysisViews'

vi.mock('../analysis/AnalysisSetup', () => ({
  default: ({ active, requestedSource, onRequestedSourceConsumed }: {
    active: boolean; requestedSource?: PreparedDatasetAnalysisSource; onRequestedSourceConsumed?: () => void
  }) => active && <button onClick={onRequestedSourceConsumed}>{requestedSource?.dataset_id ?? '未指定版本'}</button>,
}))
afterEach(() => { cleanup(); vi.unstubAllGlobals(); sessionStorage.clear() })

function Harness({ cancel = false, allow = true, tableEntry, previous, onSelect }: {
  cancel?: boolean; allow?: boolean; tableEntry?: AnalysisNavigation['entry']; previous?: AnalysisNavigation
  onSelect?: (next: AnalysisNavigation) => void
}) {
  const [route, setRoute] = useState<AnalysisNavigation | null>(null)
  return <>
    <button onClick={() => setRoute({ view:'setup', fileId:'f1' })}>手动前往配置</button>
    <ProjectResources projectId="p1" section={route ? 'analysis' : 'files'} onSectionChange={vi.fn()} onSaved={vi.fn()}
      resourceNavigation={{view:'quality', fileId:'f1', tableEntry}} allowNewAnalysis={allow}
      analysisNavigation={route ?? previous ?? { view:'overview', fileId:'' }}
      onAnalysisNavigate={next => { onSelect?.(next); if (!cancel) setRoute(next) }} />
  </>
}

async function openHistory(props = {}) {
  const file = {id:'f1', filename:'数据.xlsx', file_type:'xlsx', parse_status:'parsed', purposes:[], references:{},
    metadata_revision:1, size_bytes:100, source:{preview_available:false} }
  const fetch = vi.fn(async (url:string, _init?:RequestInit) => {
    if (url.endsWith('/files')) return Response.json([file])
    if (url.endsWith('/details')) return Response.json(file)
    if (url.includes('/structure-versions?')) return Response.json(page)
    if (url.includes('/prepared-dataset-versions?')) return Response.json({
      items:[{...qualityVersion, quality_confirmed:true}, baseVersion], total:2, page:1, page_size:5,
    })
    if (url.endsWith('/prepared-dataset-versions/pd1')) return Response.json(baseVersion)
    if (url.endsWith('/pd1/quality-defaults')) return Response.json({
      source:baseVersion.source, recipe:qualityRecipe, sheet:qualityVersion.sheet, summary:qualityCounts,
    })
    if (url.includes('/pd1/rows?')) return Response.json({dataset:baseVersion, start_row:2, limit:20, total_rows:0, has_more:false, rows:[]})
    if (url.endsWith('/dataset-quality-preparations')) return Response.json(qualityTask)
    if (url.endsWith('/dataset-preparation')) return Response.json({
      ...qualityReview, task:{...qualityTask,status:'succeeded'}, wait:null,
      result: {...qualityVersion, quality_confirmed:true, task_id:qualityTask.id},
    })
    if (url.includes('/rows?')) return Response.json(rowPage())
    if (url.endsWith('/research-intake')) return Response.json({current_requirement:null})
    return Response.json({items:[], page:1, page_size:5,total:0})
  })
  vi.stubGlobal('fetch',fetch)
  render(<Harness {...props}/>)
  fireEvent.click(await screen.findByRole('button',{name:'整理版本历史'}))
  await waitFor(() => expect(screen.getAllByRole('button',{name:'查看整理版本'})).toHaveLength(2))
  return fetch
}

it('passes only a chosen quality-confirmed source to setup and consumes it once', async () => {
  const fetch = await openHistory()
  const action = screen.getAllByRole('button',{name:'使用此版本分析'})
  expect(action).toHaveLength(1)
  fireEvent.click(action[0])
  fireEvent.click(await screen.findByRole('button',{name:'pd2'}))
  expect(screen.getByRole('button',{name:'未指定版本'})).toBeTruthy()
  expect(fetch.mock.calls.filter(([, init]) => init?.method && init.method !== 'GET')).toHaveLength(0)
})

it('restores the submitted table scope after a fresh quality page load', async () => {
  const entry = {requirementVersionId:'req1',scopeItemId:'customer.analysis.excel_statistics.descriptive'}
  const onSelect=vi.fn()
  await openHistory({tableEntry:entry, onSelect})
  fireEvent.click(screen.getByRole('button',{name:'使用此版本分析'}))
  expect(onSelect).toHaveBeenCalledWith({view:'setup',fileId:'f1',entry,intent:'table'})
})

it('does not apply an inactive table request to a file opened from the library', async () => {
  const onSelect=vi.fn()
  await openHistory({previous:{view:'setup',fileId:'f2',entry:{requirementVersionId:'req1',scopeItemId:'old'},intent:'table'}, onSelect})
  fireEvent.click(screen.getByRole('button',{name:'使用此版本分析'}))
  expect(onSelect).toHaveBeenCalledWith({view:'setup',fileId:'f1'})
})

it('does not retain a requested version when navigation was cancelled', async () => {
  await openHistory({cancel:true})
  fireEvent.click(screen.getByRole('button',{name:'使用此版本分析'}))
  fireEvent.click(screen.getByRole('button',{name:'手动前往配置'}))
  expect(await screen.findByRole('button',{name:'未指定版本'})).toBeTruthy()
})

it('does not offer analysis when the workspace disallows a new analysis', async () => {
  await openHistory({allow:false})
  expect(screen.queryByRole('button',{name:'使用此版本分析'})).toBeNull()
})

it('continues from a completed quality review without selecting the result in history again', async () => {
  const fetch = await openHistory()
  fireEvent.click(screen.getAllByRole('button',{name:'按此版本处理质量问题'})[1])
  fireEvent.click(await screen.findByRole('button',{name:'生成质量预览'}))
  await screen.findByText('已发布：原始数据 v1 · 整理数据 v2')
  fireEvent.click(screen.getByRole('button',{name:'使用此版本分析'}))
  expect(await screen.findByRole('button',{name:'pd2'})).toBeTruthy()
  expect(fetch.mock.calls.filter(([,init]) => init?.method === 'POST')).toHaveLength(1)
})
