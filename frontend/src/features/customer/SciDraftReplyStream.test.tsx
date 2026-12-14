import {act,cleanup,render,screen} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import SciDraftReplyStream from './SciDraftReplyStream'

afterEach(()=>{cleanup();vi.unstubAllGlobals()})

it('announces the new reply on same-length replacement without following callback churn',()=>{
 vi.stubGlobal('matchMedia',()=>({matches:true}))
 const reveal=vi.fn()
 const view=(section:string,text:string)=><SciDraftReplyStream sections={[]} parts={[{section_id:section,text}]} onReveal={()=>reveal()}/>
 const page=render(view('discussion','解释'))
 expect(reveal).toHaveBeenCalledTimes(1)
 page.rerender(view('discussion','解释'))
 expect(reveal).toHaveBeenCalledTimes(1)
 page.rerender(view('results','结果'))
 expect(screen.getByText('结果')).toBeTruthy()
 expect(screen.queryByText('解释')).toBeNull()
 expect(reveal).toHaveBeenCalledTimes(2)
})

it('keeps a grapheme whole and cancels the previous section before animating the next one',()=>{
 vi.stubGlobal('matchMedia',()=>({matches:false}))
 const frames=new Map<number,FrameRequestCallback>()
 let id=0
 vi.stubGlobal('requestAnimationFrame',(callback:FrameRequestCallback)=>{frames.set(++id,callback);return id})
 vi.stubGlobal('cancelAnimationFrame',(frame:number)=>frames.delete(frame))
 function advance(){
  expect(frames.size).toBe(1)
  const [frame,callback]=[...frames][0]
  frames.delete(frame)
  act(()=>callback(16))
 }
 const view=(section:string,text:string)=><SciDraftReplyStream sections={[]} parts={[{section_id:section,text}]}/>
 const page=render(view('discussion','👩‍🔬讨论'))
 advance()
 expect(screen.getByText('👩‍🔬')).toBeTruthy()
 page.rerender(view('results','研究结果'))
 expect(screen.queryByText('👩‍🔬')).toBeNull()
 expect(screen.queryByText('研')).toBeNull()
 advance()
 expect(screen.getByText('研')).toBeTruthy()
 page.unmount()
 expect(frames.size).toBe(0)
})
