import {useState} from 'react'
import {afterEach, expect, it, vi} from 'vitest'
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react'
import {reviewFixture} from '../analysisPlan/analysisPlanFixtures'
import {PlanFields} from '../analysisPlan/RequirementSelection'
import {emptyResearchRequest} from '../analysisPlan/researchRequest'
import {initialComparison, isAnalysisSelection, type AnalysisSelection} from './analysisSelection'
import type {PreparedDatasetAnalysisSource} from './datasetSource'

afterEach(()=>{cleanup(); vi.unstubAllGlobals()})
const source = reviewFixture.source as PreparedDatasetAnalysisSource
const fields = [
  {column:'A', name:'ID', numeric:false}, {column:'B', name:'Visit', numeric:true},
  {column:'C', name:'Measure', numeric:true, unit:'kg'}, {column:'D', name:'After', numeric:true, unit:'kg'},
]
function setup(labels=['0.0','1.0'], missing=0) {
  const fetch = vi.fn(async(url:string)=>{
    const column = new URL(url,'https://local.test').searchParams.get('group_column')
    return Response.json({dataset_id:source.dataset_id, sheet_name:source.sheet_name, group_column:column,
      row_count:labels.length*3+missing, missing_count:missing,
      options:labels.map((label,i)=>({kind:'number',value:String(i),count:3,label}))})
  })
  vi.stubGlobal('fetch',fetch)
  const edit=vi.fn()
  function Form() {
    const [selection, setSelection] = useState<AnalysisSelection>(initialComparison(source.sheet_name,'paired_t'))
    const [research,setResearch] = useState(emptyResearchRequest)
    return <PlanFields source={source} projectId="p1" fields={fields} value={selection} research={research}
      onChange={next=>{setSelection(next);edit(next)}} onResearch={setResearch} editRoles/>
  }
  render(<Form/>)
  const change=(name:string,value:string)=>fireEvent.change(screen.getByLabelText(name),{target:{value}})
  change('配对 ID 列','A')
  change('配对数据格式','paired_long')
  expect(screen.getByLabelText('配对 ID 列')).toHaveProperty('value','A')
  expect(screen.queryByLabelText('前测量列')).toBeNull()
  change('终点字段','C')
  change('时间字段','B')
  return {change, fetch, last:()=>edit.mock.lastCall?.[0]}
}

it('uses the frozen numeric labels once and requires a direction, never an inferred order',async()=>{
  const {change,fetch,last}=setup()
  const chooser=await screen.findByLabelText('配对差值方向')
  expect(chooser).toHaveProperty('value','')
  expect(isAnalysisSelection(last())).toBe(false)
  expect(screen.getByLabelText('测量单位')).toHaveProperty('value','kg')
  expect(screen.getByRole('option',{name:'1.0 − 0.0'})).toBeTruthy()
  change('配对差值方向','reverse')
  expect(isAnalysisSelection(last())).toBe(true)
  expect(last()).toMatchObject({numeric_column:'C',pair_id_column:'A',before_column:null,after_column:null,
    data_roles:{endpoint:'C',time:'B',individual_id:'A',time_order:['1.0','0.0']}})
  expect(screen.getByLabelText('观察结构')).toHaveProperty('value','unknown')
  expect(fetch).toHaveBeenCalledTimes(1)
  const url=new URL(fetch.mock.calls[0][0],'https://local.test')
  expect(Object.fromEntries(url.searchParams)).toEqual({dataset_id:source.dataset_id,sheet:source.sheet_name,group_column:'B',paired_time:'true'})
  change('配对差值方向','forward')
  expect(last().data_roles.time_order).toEqual(['0.0','1.0'])
  change('时间字段','D')
  expect(last().data_roles.time_order).toEqual([])
  expect(isAnalysisSelection(last())).toBe(false)
  await waitFor(()=>expect(fetch).toHaveBeenCalledTimes(2))
  await screen.findByLabelText('配对差值方向')
  change('配对数据格式','paired_wide')
  expect(screen.queryByLabelText('配对差值方向')).toBeNull()
  expect(last()).toMatchObject({numeric_column:null,pair_id_column:'A'})
  expect(last().data_roles?.time ?? null).toBeNull()
  change('前测量列','C')
  change('后测量列','D')
  expect(screen.getByLabelText('配对差值方向')).toHaveProperty('value','before_minus_after')
  expect(last()).not.toHaveProperty('paired_direction')
  change('配对差值方向','after_minus_before')
  expect(screen.getByRole('option',{name:'After − Measure'})).toHaveProperty('selected',true)
  expect(last()).toMatchObject({pair_id_column:'A',before_column:'C',after_column:'D',paired_direction:'after_minus_before'})
  expect(isAnalysisSelection(last())).toBe(true)
  expect(isAnalysisSelection({...last(), paired_direction:'invalid'})).toBe(false)
  change('配对差值方向','before_minus_after')
  expect(last()).not.toHaveProperty('paired_direction')
  change('配对差值方向','after_minus_before')
  change('配对数据格式','paired_long')
  expect(last()).not.toHaveProperty('paired_direction')
  change('配对数据格式','paired_wide')
  change('前测量列','C')
  change('后测量列','D')
  expect(isAnalysisSelection(last())).toBe(true)
})

it.each([[['0.0','1.0','2.0'],0],[['0.0','1.0'],1]] as [string[],number][])(
  'prevents selecting a contrast for unsupported visits %j with %i missing',async(labels,missing)=>{
    const {last}=setup(labels,missing)
    await screen.findByText(/长表配对需要两个非空时点/)
    expect(screen.queryByLabelText('配对差值方向')).toBeNull()
    expect(isAnalysisSelection(last())).toBe(false)
  })
