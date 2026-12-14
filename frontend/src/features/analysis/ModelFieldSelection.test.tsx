import {useState} from 'react'
import {afterEach, expect, it, vi} from 'vitest'
import {cleanup, fireEvent, render, screen, within} from '@testing-library/react'
import ModelSelectionForm from './ModelSelectionForm'
import {initialModelSelection, type ModelMethod, type ModelSelection} from './modelSelection'
import {reviewFixture} from '../analysisPlan/analysisPlanFixtures'
import type {PreparedDatasetAnalysisSource} from './datasetSource'

const source = reviewFixture.source as PreparedDatasetAnalysisSource
const fields = [
  {column:'A', name:'Exposure', numeric:true, unit:'mg'},
  {column:'B', name:'Outcome', numeric:true, unit:'mm'},
  {column:'C', name:'Code', numeric:false},
]
const codes = [
  {kind:'number',value:'1',label:'1',count:12},
  {kind:'text',value:'1',label:'1',count:9},
]
function Form({method,manual=false}:{method:ModelMethod;manual?:boolean}) {
  const [value, set] = useState<ModelSelection>(initialModelSelection(source.sheet_name,method))
  return <><ModelSelectionForm value={value} onChange={set} projectId="p1" source={source} fields={manual?[]:fields}/>
    <output data-testid="draft">{JSON.stringify(value)}</output></>
}
const draft = () => JSON.parse(screen.getByTestId('draft').textContent!)
const input = (label:string) => screen.getByLabelText(label)
const pick = (label:string,value:string) => fireEvent.change(input(label),{target:{value}})
function options(values = codes) {
  const request = vi.fn(async (url:string) => Response.json({
    dataset_id:source.dataset_id,sheet_name:source.sheet_name,
    group_column:new URL(url,'http://test').searchParams.get('group_column'),
    options:values,row_count:values.reduce((sum,row)=>sum+row.count,0)+2,missing_count:2,
  }))
  vi.stubGlobal('fetch',request)
  return request
}
afterEach(()=>{cleanup(); vi.unstubAllGlobals()})

it('names outcome and covariate fields, carries known units and leaves optional identity empty',()=>{
  render(<Form method="ols"/>)
  const outcome=screen.getByRole('combobox',{name:'结局列'})
  expect(within(outcome).getByRole('option',{name:'B · Outcome'})).toBeTruthy()
  expect(within(outcome).getByRole('option',{name:'C · Code'})).toHaveProperty('disabled',true)
  pick('结局列','B')
  expect(draft().outcome_unit).toBe('mm')
  expect(draft().id_column).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'添加协变量'}))
  pick('协变量列','A')
  expect(draft().covariates[0]).toMatchObject({column:'A',unit:'mg'})
  pick('协变量列','C')
  expect(draft().covariates[0].unit).toBe('')
  expect(draft().outcome_unit).toBe('mm')
})

it.each(['logistic','roc_auc','kaplan_meier'] as const)('asks which exact typed value is the event for %s and binds only its unique complement',async method=>{
  const fetch=options()
  render(<Form method={method}/>)
  const survival=method==='kaplan_meier'
  const col=survival?'事件状态列':method==='roc_auc'?'二元结局列':'结局列'
  const primary=survival?'event':'positive',secondary=survival?'censored':'negative'
  pick(col,'C')
  const selector=await screen.findByRole('combobox',{name:survival?'事件编码':'阳性编码'})
  expect(draft()[primary]).toBeNull()
  expect(draft()[secondary]).toBeNull()
  const number=within(selector).getByRole<HTMLOptionElement>('option',{name:/1.*数值.*12/})
  const text=within(selector).getByRole<HTMLOptionElement>('option',{name:/1.*文本.*9/})
  expect(number.value).not.toBe(text.value)
  fireEvent.change(selector,{target:{value:text.value}})
  expect(draft()[primary]).toEqual({kind:'text',value:'1'})
  expect(draft()[secondary]).toEqual({kind:'number',value:'1'})
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(fetch.mock.calls[0][0]).toContain('/comparison-group-options?')
  pick(col,'')
  expect(draft()[primary]).toBeNull()
  expect(draft()[secondary]).toBeNull()
})

it('does not infer a binary variable with three observed categories',async()=>{
  options([...codes,{kind:'number',value:'0',label:'0',count:6}])
  render(<Form method="logistic"/>)
  pick('结局列','C')
  await screen.findByText(/检测到 3 种非缺失编码/)
  expect(draft().positive).toBeNull()
  expect(draft().negative).toBeNull()
})

it('keeps an explicitly chosen type even when a manual value has not been typed yet',()=>{
  render(<Form method="logistic" manual/>)
  fireEvent.change(screen.getAllByLabelText('编码类型')[0],{target:{value:'number'}})
  pick('阳性编码','1')
  expect(draft().positive).toEqual({kind:'number',value:'1'})
})

it('freezes typed categorical levels and discards the old reference on a new column',async()=>{
  const request=options()
  render(<Form method="ols"/>)
  fireEvent.click(screen.getByRole('button',{name:'添加协变量'}))
  pick('协变量列','C')
  pick('协变量类型','categorical')
  const ref=await screen.findByRole('combobox',{name:'参照水平'})
  const text=within(ref).getByRole<HTMLOptionElement>('option',{name:/1.*文本.*9/})
  fireEvent.change(ref,{target:{value:text.value}})
  expect(draft().covariates[0]).toMatchObject({column:'C',levels:[{kind:'number',value:'1'},{kind:'text',value:'1'}],
    reference:{kind:'text',value:'1'}})
  pick('协变量列','B')
  expect(draft().covariates[0]).toMatchObject({column:'B',levels:[],reference:null})
  expect(await screen.findByRole('combobox',{name:'参照水平'})).toHaveProperty('value','')
  expect(request).toHaveBeenCalledTimes(2)
})
it('bounds a large group list, finds labels beyond the page and preserves the chosen order for survival',async()=>{
  const request=options([...codes,...Array.from({length:190},(_,i)=>({kind:'text',value:'Cohort '+i,label:'Cohort '+i,count:1}))])
  render(<Form method="kaplan_meier"/>)
  pick('分组列（可选）','C')
  const search=await screen.findByRole('searchbox',{name:'搜索分组'})
  expect(screen.getAllByRole('checkbox').length).toBeLessThan(110)
  fireEvent.change(search,{target:{value:'cohort 189'}})
  fireEvent.click(screen.getByRole('checkbox',{name:/Cohort 189/}))
  fireEvent.change(search,{target:{value:'1'}})
  fireEvent.click(screen.getByRole('checkbox',{name:/1.*数值/}))
  expect(draft().groups).toEqual([{kind:'text',value:'Cohort 189'},{kind:'number',value:'1'}])
  fireEvent.click(screen.getByRole('button',{name:/将 .*数值.* 前移/}))
  expect(draft().groups).toEqual([{kind:'number',value:'1'},{kind:'text',value:'Cohort 189'}])
  fireEvent.change(search,{target:{value:'not present'}})
  expect(screen.getByText('没有匹配的分组。')).toBeTruthy()
  expect(draft().groups).toHaveLength(2)
  expect(request).toHaveBeenCalledTimes(1)
  pick('分组列（可选）','')
  expect(draft().groups).toEqual([])
})
