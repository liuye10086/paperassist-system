import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { PlanIssue } from './analysisPlanApi'
import PlanIssues from './PlanIssues'

afterEach(cleanup)

const unknown = (field: string): PlanIssue => ({
  id: 'unit-' + field, code: 'unit_unconfirmed', severity: 'warning', count: 1, field,
  coordinates: [], message: '单位未经核验', allowed_resolutions: ['unknown'],
})
const fields = [{letter:'A', name:'Outcome'}, {letter:'B', name:'Group'}, {letter:'C', name:'Mass'}]
  .map(field => ({...field, declared_unit: {status:'unknown' as const, value:null}}))

test('a long warning keeps the decision on screen and reveals only the requested source coordinates', () => {
  const coordinates = Array.from({length:10000}, (_, i) => 'A' + (i+2))
  const issue: PlanIssue = {...unknown('A'), code:'selected_missing', coordinates, count:coordinates.length, allowed_resolutions:['exclude_selected_missing']}
  const change = vi.fn()
  render(<PlanIssues issues={[issue]} fields={fields} editable resolutions={{}} onChange={change}/>)
  expect(screen.getByRole('combobox')).toBeTruthy()
  expect(document.body.textContent).not.toContain('A10001')
  fireEvent.click(screen.getByRole('button', {name:'查看来源位置（10000）'}))
  expect(screen.getByRole('dialog').textContent).toContain('A2、A3')
  expect(screen.getByRole('dialog').textContent).not.toContain('A22')
  fireEvent.click(screen.getByRole('button', {name:'最后一页'}))
  expect(screen.getByRole('dialog').textContent).toContain('A10000、A10001')
  expect(change).not.toHaveBeenCalled()
})

test('one decision covers only the listed unitless fields and preserves all issue IDs', () => {
  const issues = [unknown('A'), unknown('B'), {...unknown('C'), allowed_resolutions:['declare_label']}]
  const change = vi.fn()
  render(<PlanIssues issues={issues} fields={fields} editable resolutions={{'unit-C':'declare_label'}} onChange={change}/>)
  expect(screen.getAllByRole('combobox')).toHaveLength(2)
  const shared = screen.getByRole('combobox', {name:/Outcome.*Group/})
  expect((shared as HTMLSelectElement).value).toBe('')
  expect(change).not.toHaveBeenCalled()
  fireEvent.change(shared, {target:{value:'unknown'}})
  expect(change).toHaveBeenCalledWith({'unit-A':'unknown','unit-B':'unknown','unit-C':'declare_label'})
})

test('a blocking issue stays separate and saved decisions cannot be edited on a completed plan', () => {
  const issues = [unknown('A'), {...unknown('B'), severity:'blocking' as const, allowed_resolutions:[]}]
  render(<PlanIssues issues={issues} fields={fields} resolutions={{'unit-A':'unknown'}} onChange={vi.fn()}/>)
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(screen.getByText(/A · Outcome/)).toBeTruthy()
  expect(screen.getByText(/B · Group/)).toBeTruthy()
  expect(screen.getByText('保持单位未知')).toBeTruthy()
})

test('a declaration never groups different labels, missing labels, conflicts, or real choices', () => {
  const declared = ['mg', 'mg', 'MG', null, null, 'mg', 'mg'].map((value,i) => ({
    letter:'ABCDEFG'[i], name:'field'+i, declared_unit:{status:'label' as const, value},
  }))
  const issues = declared.map(({letter}) => ({...unknown(letter), allowed_resolutions:['declare_label']}))
  issues[5].allowed_resolutions = ['unknown','declare_label']
  issues[6].code = 'unit_conflict'
  const change = vi.fn()
  render(<PlanIssues issues={issues} fields={declared} editable resolutions={{'unit-C':'declare_label'}} onChange={change}/>)
  expect(screen.getAllByRole('combobox')).toHaveLength(6)
  const combined = screen.getByRole('combobox',{name:/A · field0.*B · field1.*mg/})
  expect(combined).toHaveProperty('value','')
  expect(change).not.toHaveBeenCalled()
  fireEvent.change(combined,{target:{value:'declare_label'}})
  expect(change).toHaveBeenCalledWith({'unit-A':'declare_label','unit-B':'declare_label','unit-C':'declare_label'})
})
