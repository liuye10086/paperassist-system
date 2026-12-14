import {act,cleanup,render,screen} from '@testing-library/react'
import {afterEach,expect,it} from 'vitest'
import {setLocale,translateForLocale} from '../../shared/i18n'
import SingleCellInsightSummary from './SingleCellInsightSummary'
import type {Result} from './contracts'

afterEach(()=>{cleanup();setLocale('zh-CN')})

function summary(status:string,reason?:string|null){
 const descriptive=status==='not_requested'
 const result:Result={
  id:'c',kind:'comparison',run_id:'r',plan_version_id:'p',task_id:'t',task:{id:'t',status:'succeeded'},
  provenance:'system_computed',inference_scope:descriptive?'sample_exploratory':'donor_inference',
  summary:{total_cells:960,unit_count:16,labels_confirmed:true,inference_status:status,inference_reason:reason},
  methods:{config:{schema_version:5,method:'single_cell_composition',mode:descriptive?'descriptive':'donor_paired'}},
  manifest:{},manifest_sha256:'a'.repeat(64),members:[],
 }
 return render(<SingleCellInsightSummary result={result}/>)
}

it.each([['completed',null],['ok',''],['completed','   '],['completed',undefined]] as const)(
 'shows a localized %s status without appending an empty reason', (status,reason)=>{
  const {container}=summary(status,reason)
  expect(screen.getByText('实际推断状态 · 已完成')).toBeTruthy()
  expect(container.textContent).not.toContain('NA（空值）')
  act(()=>setLocale('en'))
  expect(screen.getByText('Inference status · Completed')).toBeTruthy()
 })

it('does not imply that a descriptive analysis performed a test',()=>{
 summary('not_requested')
 expect(screen.getByText('实际推断状态 · 仅描述，未做推断')).toBeTruthy()
 act(()=>setLocale('en'))
 expect(screen.getByText('Inference status · Descriptive only, no inference requested')).toBeTruthy()
})

it.each([
 ['design_rank_deficient','设计矩阵不满秩','The design matrix is rank deficient'],
 ['no_residual_degrees_of_freedom','没有剩余的残差自由度','No residual degrees of freedom'],
 ['no_testable_variation','细胞比例没有可检验的变异','No testable variation in cell proportions'],
 ['no_residual_variation','没有残差变异','No residual variation'],
])('explains the saved reason %s in both languages',(reason,zh,en)=>{
 summary('not_computable',reason)
 expect(screen.getByText('实际推断状态 · 无法计算 · '+zh)).toBeTruthy()
 act(()=>setLocale('en'))
 expect(screen.getByText('Inference status · '+translateForLocale('无法计算','en')+' · '+en)).toBeTruthy()
})

it('keeps unrecognized failure reasons visible',()=>{
 summary('failed','saved model warning')
 expect(screen.getByText('实际推断状态 · 执行失败 · saved model warning')).toBeTruthy()
})
