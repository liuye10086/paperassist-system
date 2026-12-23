import {cleanup, fireEvent, render, screen} from '@testing-library/react'
import {afterEach, expect, it, vi} from 'vitest'
import {setLocale, translate} from '../../shared/i18n'
import MicrobiomeSetup from './MicrobiomeSetup'
import QpcrSetup from './QpcrSetup'
import ResourceUpload from './ResourceUpload'
import ResultImportSetup from './ResultImportSetup'
import SingleCellTopicSetup from './SingleCellTopicSetup'
import SingleCellTopicSummary from './SingleCellTopicSummary'
import {defaultConfig, defaultMicrobiomeConfig, defaultQpcrConfig, defaultSingleCellTopic, displayRaw, planIssues} from './state'

afterEach(cleanup)
const chinese = /[\u3400-\u9fff]/

it('localizes upload and import forms, including recomputation warnings', () => {
  setLocale('en')
  const config = {...defaultConfig('result_import'),recompute_q:true,complete_tested_universe:false}
  const {container} = render(<>
    <ResourceUpload projectId="p" onUploaded={vi.fn()}/>
    <ResultImportSetup config={config} sources={[]} onChange={vi.fn()}/>
  </>)
  expect(container.textContent).not.toMatch(chinese)
  expect(screen.getByRole('alert').textContent).toMatch(/Recalculating q-values/)
})

it('translates only new default names and the empty marker, preserving supplied values', () => {
  const existing = defaultConfig('comparison')
  setLocale('en')
  expect(existing.contrasts).toMatchObject([{name:'区域 A 相对区域 B'}])
  expect(defaultConfig('comparison').contrasts).toMatchObject([{name:'Region A vs. region B'}])
  expect(displayRaw(null)).toBe('NA (empty)')
  expect(displayRaw('区域 A 相对区域 B')).toBe('区域 A 相对区域 B')
})

it('localizes microbiome setup, option labels and validation messages', () => {
  setLocale('en')
  const config = defaultMicrobiomeConfig()
  const {container} = render(<MicrobiomeSetup config={config} sources={[]} onChange={vi.fn()}/>)
  expect(container.textContent).not.toMatch(chinese)
  expect(planIssues(config).map(issue => translate(issue)).join(' ')).not.toMatch(chinese)
})

it('translates dynamic qPCR field names and errors while keeping column keys and option values', () => {
  setLocale('en')
  const onChange = vi.fn()
  const config = {...defaultQpcrConfig(), quantification:'efficiency', excluded_wells:'['}
  const {container} = render(<QpcrSetup config={config} sources={[]} onChange={onChange}/>)
  expect(container.textContent).not.toMatch(chinese)
  expect(screen.getByLabelText('qPCR pair_id column (optional)')).toBeTruthy()
  expect(screen.getByLabelText('target efficiency value')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('qPCR design'), {target:{value:'paired'}})
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({design:'paired',method:'paired_t'}))
})

it.each(['genie3','cellchat'])('localizes %s options and result counts', method => {
  setLocale('en')
  const config = {...defaultSingleCellTopic('p'), method, condition_values:['A','B']}
  const summary = {topic_method:method,selected_cells:5,donor_count:2,unit_count:2,status:'succeeded',
    resource_id:'demo',resource_interactions:3,computable_units:2,tf_count:2,gene_count:5}
  const {container} = render(<>
    <SingleCellTopicSetup projectId="p" config={config} sources={[]} onChange={vi.fn()}/>
    <SingleCellTopicSummary result={{summary}}/>
  </>)
  expect(container.textContent).not.toMatch(chinese)
  expect(container.textContent).toContain(method === 'genie3' ? 'Genes: 5' : 'Selected interactions: 3')
})
