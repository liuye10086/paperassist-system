import {act,fireEvent,screen} from '@testing-library/react'
import {expect,vi} from 'vitest'

export async function expectCopiedRecord(expected:string,index=0,label='复制核对信息'){
 const old=Object.getOwnPropertyDescriptor(navigator,'clipboard')
 const writeText=vi.fn(async(_text:string)=>{})
 Object.defineProperty(navigator,'clipboard',{value:{writeText},configurable:true})
 try{
  const button=screen.getAllByRole('button',{name:label})[index]
  await act(async()=>{fireEvent.click(button)})
  expect(writeText).toHaveBeenCalledTimes(1)
  expect(writeText).toHaveBeenCalledWith(expected)
 }finally{
  if(old)Object.defineProperty(navigator,'clipboard',old)
  else Reflect.deleteProperty(navigator,'clipboard')
 }
}
