import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { setLocale, translateForLocale } from '../../shared/i18n'
import RequirementScopeEditor from './RequirementScopeEditor'
import { emptyRequirement } from './state'

afterEach(cleanup)

it('localizes generated scope fields on language changes without modifying saved values or custom text', () => {
  const item = { id: 'questionnaire.analysis.differential', title: '差异分析', source: '客户需求分步选择', delivery_kind: 'analysis', status: 'planned' }
  const customer = { ...item, id: 'customer.analysis.single_cell.differential', title: '单细胞 RNA 测序数据分析 · 差异表达', source: '客户需求选择' }
  const custom = { ...item, id: 'custom' }
  const edited = { ...customer, id: 'customer.analysis.single_cell.enrichment', title: '差异分析', source: '我方备注' }
  const value = { ...emptyRequirement(), scope_items: [item, customer, custom, edited] }
  const change = vi.fn()
  render(<RequirementScopeEditor value={value} disabled={false} onChange={change}/>)
  act(() => setLocale('en'))
  const titles = screen.getAllByLabelText<HTMLInputElement>('Scope title')
  const sources = screen.getAllByLabelText<HTMLTextAreaElement>('Scope source')
  expect(titles.map(el => el.value)).toEqual(['Differential analysis',
    customer.title.split(' · ').map(label => translateForLocale(label, 'en')).join(' · '), custom.title, edited.title])
  expect(sources.map(el => el.value)).toEqual(['Customer questionnaire', 'Customer selection', custom.source, edited.source])
  expect(change).not.toHaveBeenCalled()
  fireEvent.change(titles[0], {target:{value:'My analysis'}})
  expect(change).toHaveBeenCalledWith({...value, scope_items:[{...item, title:'My analysis'}, customer, custom, edited]})
  act(() => setLocale('zh-CN'))
  expect(titles[0].value).toBe(item.title)
  expect(sources[1].value).toBe(customer.source)
})
