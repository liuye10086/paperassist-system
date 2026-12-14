import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import type {Result} from './StatisticsResults'
import {correlationResult} from './correlationFixtures'
import StatisticsTaskArtifact from './StatisticsTaskArtifact'

const result = correlationResult as unknown as Result
afterEach(()=>{cleanup();sessionStorage.clear();vi.unstubAllGlobals()})

it('lets the analyst continue on the same saved run and only opens figure reads on demand',async()=>{
  const fetch=vi.fn(async()=>Response.json({},{status:404}))
  vi.stubGlobal('fetch',fetch)
  render(<StatisticsTaskArtifact result={result} projectId="p1" disabled={false}/>)
  expect((screen.getByRole('button',{name:'生成统计摘要 Word'}) as HTMLButtonElement).disabled).toBe(false)
  expect((screen.getByRole('button',{name:'整理常规统计研究发现与报告'}) as HTMLButtonElement).disabled).toBe(false)
  expect(fetch).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button',{name:'继续制图、解释与 Word 报告'}))
  expect(fetch).toHaveBeenCalledWith('/api/v1/projects/p1/files/f1/analysis-runs/run3/boxplot',expect.anything())
})

it('does not offer submissions for a read-only task',()=>{
  render(<StatisticsTaskArtifact result={result}/>)
  expect(screen.queryByRole('button',{name:'生成统计摘要 Word'})).toBeNull()
  expect(screen.queryByRole('button',{name:'继续制图、解释与 Word 报告'})).toBeNull()
})
