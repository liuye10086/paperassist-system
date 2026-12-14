import {act,cleanup,fireEvent,render,screen,within} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import DetailDialog from './DetailDialog'
import PagedList from './PagedList'
import ReadableDetails from './ReadableDetails'
import {setLocale} from '../i18n'

afterEach(()=>{cleanup();setLocale('zh-CN')})

it('only mounts the current page of a large review, preserves the original data and returns focus',()=>{
  const names=Array.from({length:50001},(_,i)=>`Cell-${i+1}`)
  const submit=vi.fn()
  const {container}=render(<form onSubmit={submit}>
    <DetailDialog trigger="核对条码" title="细胞条码" description="仅查看">
      <ReadableDetails value={names}/>
    </DetailDialog>
  </form>)
  const trigger=screen.getByRole('button',{name:'核对条码'})
  expect(screen.queryByText('Cell-1')).toBeNull()
  fireEvent.click(trigger)
  const dialog=screen.getByRole('dialog',{name:'细胞条码'})
  expect(container.contains(dialog)).toBe(false)
  expect(within(dialog).getAllByRole('listitem')).toHaveLength(20)
  expect(dialog.textContent).toContain('1–20，共 50001 条')
  fireEvent.click(screen.getByRole('button',{name:'下一页'}))
  expect(screen.getByText('Cell-21')).toBeTruthy()
  expect(screen.queryByText('Cell-1')).toBeNull()
  const input=screen.getByRole('spinbutton')
  input.focus()
  fireEvent.change(input,{target:{value:'230'}})
  fireEvent.keyDown(input,{key:'Enter'})
  expect(screen.getByText('Cell-4581')).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'最后一页'}))
  expect(within(dialog).getAllByRole('listitem')).toHaveLength(1)
  expect(screen.getByText('Cell-50001')).toBeTruthy()
  const search=screen.getByRole('searchbox',{name:'在全部记录中查找'})
  fireEvent.change(search,{target:{value:'cell-45831'}})
  expect(screen.getByText('Cell-45831')).toBeTruthy()
  expect(within(dialog).getAllByRole('listitem')).toHaveLength(1)
  fireEvent.change(search,{target:{value:'absent'}})
  expect(screen.getByText('没有匹配的记录')).toBeTruthy()
  fireEvent.change(search,{target:{value:''}})
  fireEvent.click(screen.getByRole('button',{name:'最后一页'}))
  act(()=>setLocale('en'))
  expect(screen.getByText('50001–50001 of 50001 records')).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'First page'}))
  expect(screen.getByText('Cell-1')).toBeTruthy()
  fireEvent(dialog,new Event('cancel',{cancelable:true}))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(trigger)
  expect(submit).not.toHaveBeenCalled()
  expect(names).toHaveLength(50001)
})

it('keeps row offsets accurate if the list shrinks, and never triggers the parent form',()=>{
  const submit=vi.fn()
  const view=(count:number)=><form onSubmit={submit}>
    <PagedList items={Array.from({length:count},(_,i)=>i)} pageSize={2}>
      {(rows,start)=><output>{start} / {rows.join(',')}</output>}
    </PagedList>
  </form>
  const {rerender}=render(view(15))
  fireEvent.click(screen.getByRole('button',{name:'最后一页'}))
  expect(screen.getByText('14 / 14')).toBeTruthy()
  rerender(view(3))
  expect(screen.getByText('2 / 2')).toBeTruthy()
  rerender(view(1))
  expect(screen.getByText('0 / 0')).toBeTruthy()
  expect(screen.queryByRole('navigation')).toBeNull()
  expect(submit).not.toHaveBeenCalled()
})

it('hides internal keys and values while retaining scientific identifiers and literal measurements',()=>{
  const uuid='818ffd64-9105-58d4-8838-76f815fb1423'
  const hash='b'.repeat(64)
  const data={jobId:'secret', sourceHash:'secret', checksum:'secret', fileFingerprint:'secret',
    unknown:uuid, refs:[hash,uuid,'TP53'], sample_id:'A-01', n:0, included:false, [hash]:'secret'}
  const {container}=render(<ReadableDetails value={data}/>)
  expect(container.textContent).not.toMatch(/secret|818ffd64|b{64}|内部记录/)
  for(const value of ['TP53','A-01','0','否']) expect(screen.getByText(value)).toBeTruthy()
  expect(data.unknown).toBe(uuid)
})
