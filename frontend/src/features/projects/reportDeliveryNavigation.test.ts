import {expect, test} from 'vitest'
import {parseNavigation, serializeNavigation} from './projectNavigation'

const root='#project=p1&section=overview&view=deliveries'
const base=root+'&report=report1&word=word1'

test.each(['','&sheet=sheet1'])('retains the exact selected report and its requested files on reload %s',sheet=>{
  const hash=base+sheet+'&forRequirement=r1'
  const route=parseNavigation(hash)
  expect(route?.reportDelivery).toEqual({
    report:'report1',word:'word1',sheet:sheet?'sheet1':undefined,forRequirement:'r1',
  })
  expect(serializeNavigation(route!)).toBe(hash)
})
test.each([
  base,root+'&sheet=sheet1',root+'&forRequirement=r1',root+'&report=report1&forRequirement=r1',
  base+'&forRequirement=r1&delivery=d1',base+'&sheet=word1&forRequirement=r1',base+'&forRequirement=r%2F1',
  base.replace('deliveries','requirements')+'&forRequirement=r1',
])('rejects incomplete or conflicting targets %s',hash=>expect(parseNavigation(hash)).toBeNull())
