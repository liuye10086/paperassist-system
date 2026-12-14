import {describe,it,expect,vi} from 'vitest'
import {render,screen,fireEvent} from '@testing-library/react'
import {useState} from 'react'
import {emptyStatisticsRoles,type StatisticsRoles} from './statisticsRoles'
import StatisticsDataRoles from './StatisticsDataRoles'
import {isAnalysisSelection,initialComparison} from './analysisSelection'
import ComparisonResults from './ComparisonResults'
import {resultForMethod} from './comparisonFixtures'
import type {ComparisonResult} from './comparisonResult'
import {sourceKinds,sourceLabels} from '../research-results/contracts'
describe('statistics roles and typed research entry',()=>{
 it('accepts optional metadata while preserving old selections',()=>{
  const old={task_type:'descriptive_boxplot',sheet_name:'Sheet',numeric_column:'C',group_column:null,unit:'',missing_policy:'exclude_selected_missing'}
  expect(isAnalysisSelection(old)).toBe(true)
  expect(isAnalysisSelection({...old,data_roles:{schema_version:1,individual_id:'A',endpoint:'C',group:null,pair:null,time:'B',dose:null,structure:'repeated_long',time_order:[],dictionary:[],test_family:''}})).toBe(true)
  expect(isAnalysisSelection({...old,data_roles:{individual_id:'../secret'}})).toBe(false)
 })
 it('edits explicit individual roles through the real form',()=>{
  const change=vi.fn()
  render(<StatisticsDataRoles value={undefined} onChange={change} fields={[{column:'A',name:'ID',numeric:false,unit:''},{column:'B',name:'Time',numeric:false,unit:''},{column:'C',name:'BMI',numeric:true,unit:''}]}/>)
  fireEvent.click(screen.getByLabelText('记录数据角色与字典'))
  expect(change).toHaveBeenCalledWith(expect.objectContaining({structure:'unknown',schema_version:1}))
 })
 it('offers formal statistical runs as a typed research source',()=>{
  expect(sourceKinds).toContain('analysis_run')
  expect(sourceLabels.analysis_run).toBe('常规统计固定运行')
 })
 it('accepts two explicitly ordered long-table timepoints for paired inference',()=>{
  const x=initialComparison('Sheet','paired_t')
  expect(isAnalysisSelection({...x,numeric_column:'C',pair_id_column:'A',data_roles:{schema_version:1,individual_id:'A',endpoint:'C',group:null,pair:null,time:'B',dose:null,structure:'paired_long',time_order:['t0','t1'],dictionary:[],test_family:''}})).toBe(true)
 })
})

it('counts biological pairs rather than long input rows in the result',()=>{
 const result=resultForMethod('paired_t') as unknown as ComparisonResult
 result.selection={...result.selection,numeric_column:'C',before_column:null,after_column:null,data_roles:{schema_version:1,individual_id:'A',endpoint:'C',group:null,pair:null,time:'B',dose:null,structure:'paired_long',time_order:['t0','t1'],dictionary:[],test_family:''}}
 result.check={...result.check,row_count:10,valid_count:10}
 render(<ComparisonResults result={result}/>)
 expect(screen.getByText('纳入 5 个完整对；排除 0 行。')).toBeTruthy()
})

it('edits one dictionary entry at a time while retaining other columns and their order',()=>{
  const fields=Array.from({length:100},(_,i)=>({
    column:String.fromCharCode(65+Math.floor(i/26))+String.fromCharCode(65+i%26),
    name:'Field '+i,numeric:true,unit:''
  }))
  const save=vi.fn()
  function Dictionary(){
    const [roles,setRoles]=useState<StatisticsRoles|undefined>(emptyStatisticsRoles)
    return <StatisticsDataRoles fields={fields} value={roles} onChange={next=>{setRoles(next);save(next)}}/>
  }
  render(<Dictionary/>)
  fireEvent.click(screen.getByText(/字段字典、单位/))
  expect(screen.getAllByLabelText('字段说明')).toHaveLength(1)
  const choose=(column:string)=>fireEvent.change(screen.getByLabelText('编辑字段说明'),{target:{value:column}})
  const change=(label:string,value:string)=>fireEvent.change(screen.getByLabelText(label),{target:{value}})
  choose('DV')
  expect(screen.getByLabelText('字段说明')).toHaveProperty('value','Field 99')
  change('单位标签','cm')
  choose('AA')
  expect(screen.getByLabelText('单位标签')).toHaveProperty('value','')
  change('字段说明','Score')
  choose('DV')
  expect(screen.getByLabelText('单位标签')).toHaveProperty('value','cm')
  change('排除说明','invalid length')
  expect(save.mock.lastCall?.[0].dictionary).toEqual([
    expect.objectContaining({column:'DV',unit_status:'declared',exclusion:'invalid length'}),
    expect.objectContaining({column:'AA',name:'Score'})])
  fireEvent.click(screen.getByRole('button',{name:'移除本列说明'}))
  expect(save.mock.lastCall?.[0].dictionary).toEqual([expect.objectContaining({column:'AA',name:'Score'})])
  expect(screen.getByLabelText('单位标签')).toHaveProperty('value','')
  choose('AA')
  expect(screen.getByLabelText('字段说明')).toHaveProperty('value','Score')
  expect(screen.getAllByLabelText('缺失值定义')).toHaveLength(1)
})
