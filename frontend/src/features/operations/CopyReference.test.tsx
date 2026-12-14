import {afterEach,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import CopyReference from './CopyReference'

afterEach(()=>{cleanup();vi.unstubAllGlobals()})

it('keeps the reference out of the UI but copies the exact value for operational checks',async()=>{
  const hash='ab'.repeat(32)
  const writeText=vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator',{clipboard:{writeText}})
  render(<CopyReference value={hash} label="校验值"/>)
  const control=screen.getByRole('button',{name:'复制校验值'})
  expect(document.body.innerHTML).not.toContain(hash)
  expect(writeText).not.toHaveBeenCalled()
  fireEvent.click(control)
  await screen.findByText('已复制')
  expect(writeText).toHaveBeenCalledWith(hash)
  fireEvent.blur(control)
  writeText.mockRejectedValueOnce(new Error('unavailable'))
  fireEvent.click(control)
  await screen.findByText('无法复制，请检查剪贴板权限。')
  expect(document.body.innerHTML).not.toContain(hash)
})
