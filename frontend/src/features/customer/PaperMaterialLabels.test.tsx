import {cleanup, render, screen} from '@testing-library/react'
import {afterEach, expect, it, vi} from 'vitest'
import {setLocale} from '../../shared/i18n'
import SciFileNote from './SciFileNote'
import ThesisLengthTarget from './ThesisLengthTarget'

afterEach(cleanup)

it('translates built-in material targets but preserves user headings and IDs', () => {
  setLocale('en')
  render(<SciFileNote projectId="p" file={{id:'f', filename:'原图.png', file_type:'png'}}
    registerLeaveGuard={() => () => {}} onDone={vi.fn()} figureTargets={[
      {id:'sci:figure:f', label:'发现 3'}, {id:'sci:section:introduction', label:'范围与背景'},
      {id:'sci:review-topic', label:'研究进展'}, {id:'sci:review:custom', label:'研究进展'},
      {id:'thesis:results:binding:custom', label:'发现 3'},
    ]}/>)
  const options = screen.getAllByRole('option') as HTMLOptionElement[]
  expect(options.slice(1).map(option => [option.value,option.textContent])).toEqual([
    ['sci:figure:f','Finding 3'], ['sci:section:introduction','Scope and background'],
    ['sci:review-topic','Review of the evidence'], ['sci:review:custom','研究进展'],
    ['thesis:results:binding:custom','发现 3'],
  ])
})

it('uses English parentheses around the original school requirement source', () => {
  setLocale('en')
  const {container} = render(<ThesisLengthTarget target={{scope:'whole',language:'en',unit:'words',
    source:'学校原文',source_kind:'school',minimum:1000,maximum:null,school_minimum:1000,school_maximum:null}}/>)
  expect(container.textContent).toContain(' (学校原文)')
})
