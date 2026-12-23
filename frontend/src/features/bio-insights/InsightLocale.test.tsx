import {useState} from 'react'
import {act, cleanup, fireEvent, render, screen} from '@testing-library/react'
import {afterEach, expect, it} from 'vitest'
import {setLocale} from '../../shared/i18n'
import CandidateRecipe from './CandidateRecipe'
import EvidenceLinks from './EvidenceLinks'
import IntegrationSetup from './IntegrationSetup'
import {defaultConfig, defaultEvidenceMatrix} from './state'

afterEach(() => {
  cleanup()
  setLocale('zh-CN')
})

it('translates dynamic candidate controls and keeps original values on a locale change', () => {
  function Editor() {
    const [config, set] = useState(defaultEvidenceMatrix)
    return <EvidenceLinks projectId="p" config={config} onChange={set} sources={[]} allowRegistration={false}/>
  }
  setLocale('en')
  render(<Editor/>)
  fireEvent.click(screen.getByRole('button', {name: 'Add pinned candidate'}))
  expect(document.body.textContent).not.toMatch(/\p{Script=Han}/u)
  fireEvent.change(screen.getByLabelText('Candidate 1 Object ID'), {target: {value: '对象甲'}})
  act(() => setLocale('zh-CN'))
  expect(screen.getByLabelText('候选 1 对象 ID')).toHaveProperty('value', '对象甲')
  act(() => setLocale('en'))
  expect(screen.getByLabelText('Candidate 1 Object ID')).toHaveProperty('value', '对象甲')
})

it('translates selection steps, accessible names, and integration form options', () => {
  function Editor() {
    const [config, set] = useState(() => defaultConfig('integration'))
    return <IntegrationSetup config={config} onChange={set} sources={[]}/>
  }
  setLocale('en')
  render(<>
    <CandidateRecipe config={defaultConfig('candidate')} sources={[]} onChange={() => {}}/>
    <Editor/>
  </>)
  expect(screen.getByRole('button', {name: 'Move step 1 up'})).toBeTruthy()
  fireEvent.click(screen.getByRole('button', {name: 'Add prespecified feature pair'}))
  expect(screen.getByLabelText('Pair 1 left original feature ID')).toBeTruthy()
  expect(document.body.textContent).not.toMatch(/\p{Script=Han}/u)
})
