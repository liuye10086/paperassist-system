import {fireEvent,render,screen} from '@testing-library/react'
import {expect,it,vi} from 'vitest'
import ProjectionExclusions from './ProjectionExclusions'

it('opens and searches both exclusion scopes without concatenating or mounting rows on the main page',()=>{
  const population_excluded=[{row:2,reason:'outside_population'}]
  const combine=vi.spyOn(population_excluded,'concat')
  const excluded=Array.from({length:20000},(_,i)=>({row:i+5,reason:'missing_y'}))
  render(<ProjectionExclusions check={{population_excluded,excluded}}/>)
  expect(combine).not.toHaveBeenCalled()
  expect(screen.queryByRole('listitem')).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'查看排除原因（20001）'}))
  expect(screen.getAllByRole('listitem')).toHaveLength(20)
  expect(screen.getByText('原始行 2：不在已确认人群内')).toBeTruthy()
  fireEvent.change(screen.getByRole('searchbox'),{target:{value:'20004'}})
  expect(screen.getByText('原始行 20004：数值缺失')).toBeTruthy()
  expect(screen.getAllByRole('listitem')).toHaveLength(1)
  fireEvent.click(screen.getByRole('button',{name:'关闭详情'}))
  expect(screen.queryByRole('listitem')).toBeNull()
})
