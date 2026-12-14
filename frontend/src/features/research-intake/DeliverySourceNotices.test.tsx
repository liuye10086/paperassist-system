import {cleanup,fireEvent,render,screen,within} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {DeliveryMemberDetails,DeliverySourceNotices} from './DeliverySourceNotices'
import type {DeliveryMember} from './deliveryPackageContracts'

afterEach(cleanup)
const member:DeliveryMember={id:'report',name:'报告.docx',selection:{kind:'file',file_id:'f1'},format:'docx',size_bytes:40,sha256:'b'.repeat(64),source_metadata:{}}

it('stops after three distinct material warnings and reads the remaining 10,000 facts only on demand',()=>{
 const later=vi.fn(()=>'$.finding.content.facts[9999].verification_status')
 const notices=[
  {path:'$.checks',value:'质量核对'},
  {path:'$.warnings',value:['先核对样本','先核对样本','请核对单位']},
  {path:'$.limitations',value:'仅可描述'},
  {path:'$.restrictions',value:'限制转发'},
  ...Array.from({length:9999},(_,i)=>({path:'$.finding.content.facts['+i+'].verification_status',value:'verified'})),
  {get path(){return later()},value:'unverified'},
 ]
 const serialize=vi.fn(()=>undefined)
 Object.defineProperty(notices,'toJSON',{value:serialize})
 const snapshot={members:[member],source_notices:['原有说明',{member_id:member.id,notices}]}
 render(<DeliverySourceNotices snapshot={snapshot} memberLabel={file=>file.name}/>)
 expect(screen.getAllByRole('listitem').map(item=>item.textContent)).toEqual(['先核对样本','请核对单位','仅可描述'])
 expect(later).not.toHaveBeenCalled()
 expect(screen.queryByText('质量核对')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:/查看来源依据/}))
 const detail=within(screen.getByRole('dialog'))
 expect(later).toHaveBeenCalled()
 expect(detail.getByText('事实 1–9999')).toBeTruthy()
 expect(detail.getByText('事实 10000')).toBeTruthy()
 expect(detail.getByText('未核对')).toBeTruthy()
 expect(detail.getByText('限制转发')).toBeTruthy()
 expect(detail.getByText('原有说明')).toBeTruthy()
 expect(serialize).not.toHaveBeenCalled()
})

it('keeps legacy warnings after member warnings and does not discard divergent embedded metadata',()=>{
 const notices=[{path:'$.license',value:'仅限本人使用'}]
 const different={...member,source_metadata:{source_notices:[{path:'$.license',value:'核对授权范围'}]}}
 const snapshot={members:[different],source_notices:['旧说明',{member_id:'missing',notices:['旧附件说明']},{member_id:member.id,notices}]}
 render(<><DeliverySourceNotices snapshot={snapshot} memberLabel={file=>file.name}/>
  <DeliveryMemberDetails snapshot={snapshot} member={different}/></>)
 expect(screen.getAllByRole('listitem').slice(0,3).map(item=>item.textContent)).toEqual(['仅限本人使用','旧说明','旧附件说明'])
 expect(screen.getByText('核对授权范围')).toBeTruthy()
})
