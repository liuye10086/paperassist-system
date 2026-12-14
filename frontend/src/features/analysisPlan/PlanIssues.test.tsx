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
