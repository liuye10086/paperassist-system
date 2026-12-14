import {cleanup, fireEvent, render, screen, within} from '@testing-library/react'
import {afterEach, expect, test, vi} from 'vitest'
import ComparisonResults from './ComparisonResults'
import CorrelationResults from './CorrelationResults'
import ModelResults from './ModelResults'
import {resultForMethod} from './comparisonFixtures'
import {correlationResult} from './correlationFixtures'
import {modelingRocFixture} from './modelFixtures'
import {initialModelSelection} from './modelSelection'
import type {ModelResult} from './modelResult'
import type {ComparisonResult} from './comparisonResult'
import type {CorrelationResult} from './correlationResult'

afterEach(() => {cleanup(); vi.restoreAllMocks()})

const count = 10_000
const rows = Array.from({length: count}, (_, i) => 100 + i)
const check = {...modelingRocFixture.check, row_count: count, valid_count: count}
const rowAudit = {...modelingRocFixture.row_audit, included_rows: rows}
function click(name: string | RegExp) { fireEvent.click(screen.getByRole('button', {name})) }

test('per-row diagnostics format only the open page and keep absolute offsets for every measure', () => {
  const fitted = rows.map(row => row + 100)
  const result = {...modelingRocFixture, result_type: 'regression', selection: initialModelSelection('Sheet1','ols'),
    row_audit: rowAudit, check, statistics: {
      method:'ols', n:count, p:1, df_residual:count-1, coefficients:[], r_squared:.5, adjusted_r_squared:.4, residual_sd:1,
      diagnostics:{rank:1,condition_number:1,converged:true,gradient_max:null, fitted,
        residuals:rows.map(row=>-row), leverage:rows.map(()=>.1), cooks_distance:rows.map(()=>.2)}, warnings:[],
    }}
  const join = vi.spyOn(rows, 'join')
  const map = vi.spyOn(rows, 'map')
  render(<ModelResults result={result as unknown as ModelResult}/>)
  expect(screen.getByText('纳入 10000 条完整观察；排除 0 行。')).toBeTruthy()
  expect(screen.queryByRole('table', {name:'逐行模型诊断'})).toBeNull()
  expect(document.body.textContent!.length).toBeLessThan(2000)
  expect(document.body.querySelectorAll('*').length).toBeLessThan(250)
  click('逐行模型诊断')
  const table = screen.getByRole('table', {name:'逐行模型诊断'})
  expect(within(table).getAllByRole('row')).toHaveLength(21)
  click('下一页')
  const values = (row: Element) => Array.from(row.children, cell => cell.textContent)
  expect(values(within(table).getAllByRole('row')[1])).toEqual(['120','220','-120','0.1','0.2'])
  click('最后一页')
  expect(values(within(table).getAllByRole('row').at(-1)!)).toEqual(['10099','10199','-10099','0.1','0.2'])
  click('关闭详情')
  click('查看纳入行（10000）')
  expect(screen.getByRole('dialog').textContent).not.toContain('10099')
  click('最后一页')
  expect(screen.getByRole('dialog').textContent).toContain('10098, 10099')
  expect(join).not.toHaveBeenCalled()
  expect(map).not.toHaveBeenCalled()
})

test('ROC keeps AUC visible without mounting all thresholds', () => {
  const points = rows.map(row => ({...modelingRocFixture.statistics.points[1], threshold: row}))
  render(<ModelResults result={{...modelingRocFixture, row_audit:rowAudit, check,
    statistics:{...modelingRocFixture.statistics, n:count, positive_n:5000, negative_n:5000, points},
  } as unknown as ModelResult}/>)
  expect(screen.getByText(/AUC = 1/)).toBeTruthy()
  expect(screen.queryByRole('table')).toBeNull()
  click('ROC 阈值与曲线数据')
  click('最后一页')
  const table = within(screen.getByRole('table', {name:'ROC 曲线数据'}))
  expect(table.getAllByRole('row')).toHaveLength(21)
  expect(table.getByRole('rowheader', {name:'10099'})).toBeTruthy()
})

test('survival summary stays visible and long time series are paged inside the group dialog', () => {
  const points = rows.map(time => ({time, n_at_risk:count, n_event:0, n_censored:0, survival:1, ci_low:null, ci_reason:'survival_one'}))
  const group = {identity:null, label:'Overall', n:count, event_n:0, censored_n:count, max_time:10099,
    median:null, median_reason:'not_reached', points, risk_table:[{time:0,n_at_risk:count,events_before:0,censored_before:0}]}
  render(<ModelResults result={{...modelingRocFixture, result_type:'survival', selection:initialModelSelection('Sheet1','kaplan_meier'),
    row_audit:rowAudit, check, statistics:{method:'kaplan_meier', n:count, groups:[group], warnings:[]},
  } as unknown as ModelResult}/>)
  expect(screen.getByRole('table', {name:'生存分组摘要'})).toBeTruthy()
  expect(screen.queryByRole('table', {name:'生存曲线数据'})).toBeNull()
  click(/风险人数与生存曲线数据/)
  click('下一页')
  const table = within(screen.getByRole('table', {name:'生存曲线数据'}))
  expect(table.getAllByRole('row')).toHaveLength(21)
  expect(table.getByRole('rowheader', {name:'120'})).toBeTruthy()
  expect(screen.getByRole('table', {name:'固定风险人数表'})).toBeTruthy()
})

test.each(['paired','correlation'])('%s keeps exclusion reasons and original coordinates accessible without printing all rows', method => {
  const reason = method==='paired' ? 'incomplete_pair' : 'selected_missing'
  const excluded_rows = rows.map(row => ({row, coordinates:['C'+row], reason}))
  const base = method==='paired' ? resultForMethod('wilcoxon') : correlationResult
  const result = {...base, row_audit:{...base.row_audit, excluded_rows},
    check:{...base.check, excluded_count:count, row_count:base.check.valid_count + count}}
  render(method==='paired' ? <ComparisonResults result={result as ComparisonResult}/> : <CorrelationResults result={result as CorrelationResult}/>)
  expect(document.body.textContent).not.toContain('C100')
  click('查看排除原因（10000）')
  click('最后一页')
  expect(within(screen.getByRole('dialog')).getAllByRole('listitem')).toHaveLength(20)
  expect(screen.getByRole('dialog').textContent).toContain('来源行 10099 · C10099 · '+(method==='paired'?'缺少另一时点或终点值，整对排除':'所选字段缺失'))
})
