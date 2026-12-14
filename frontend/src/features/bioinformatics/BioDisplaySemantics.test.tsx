import {afterEach,expect,it} from 'vitest'
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react'
import {BioChecks,BioMembers} from './BioDetails'
import BioQcSummary from './BioQcSummary'
import {BioResultSteps} from './BioResultPanels'
import BioAdvancedRecords from './BioAdvancedRecords'
import {processedFixture} from './spatialFixtures'
import {setLocale} from '../../shared/i18n'
afterEach(()=>{cleanup();setLocale('zh-CN')})
it('translates the selected subgroup and method details without leaking technical field names in English',()=>{
 setLocale('en')
 const view=render(<BioQcSummary observationLabel="cell" summary={{exclusion_reason_counts:{outside_parent_selection:4}}}/>)
 expect(screen.getByText('Outside the selected subset')).toBeTruthy()
 view.rerender(<BioAdvancedRecords result={{...processedFixture,manifest:{assay:'single_cell'},
  shape:{single_cell_integration:{technical_covariates:{columns:['log1p_total_counts'],status:'completed',applied:true}}}}}/>)
 fireEvent.click(screen.getByRole('button',{name:/batch integration/i}))
 const dialog=screen.getByRole('dialog')
 expect(dialog.textContent).toContain('Log-transformed total counts')
 expect(dialog.textContent).not.toMatch(/log1p_total_counts|[\u4e00-\u9fff]/)
})
it('shows the selected subgroup separately from QC exclusions and keeps the distinct count',()=>{
 const {container}=render(<BioQcSummary observationLabel="cell" summary={{
  raw_observations:960,retained_observations:418,excluded_observations:542,exclusion_union_count:542,
  exclusion_reason_counts:{outside_parent_selection:540,min_counts:2,min_genes:2},
 }}/>)
 expect(screen.getByText('未纳入本次亚群选择')).toBeTruthy()
 expect(screen.getByText('总计数低于下限')).toBeTruthy()
 expect(screen.getByText('检出基因数低于下限')).toBeTruthy()
 expect(screen.getByText(/去重后共排除 542 条/)).toBeTruthy()
 expect(container.textContent).not.toMatch(/outside_parent_selection|min_counts|min_genes/)
})
it('names actual QC and integration steps and explains inherited and blocked results',()=>{
 const {container}=render(<BioResultSteps steps={[
  {key:'scdblfinder',status:'not_requested',reason:'inherited_parent_qc',params:{}},
  {key:'technical_covariates',status:'completed',reason:null,params:{}},
  {key:'harmony',status:'not_computable',reason:'batch_values_missing',params:{}},
  {key:'cell_sample_donor_aggregation',status:'not_computable',reason:'cell_sample_donor_mapping_incomplete',params:{}},
 ]}/>)
 expect(screen.getByText('scDblFinder 双细胞预测')).toBeTruthy()
 expect(screen.getByText('沿用原分析的质控结果')).toBeTruthy()
 expect(screen.getByText('技术协变量校正')).toBeTruthy()
 expect(screen.getByText('Harmony 批次整合')).toBeTruthy()
 expect(screen.getByText('缺少完整批次信息')).toBeTruthy()
 expect(screen.getByText('细胞与样本、供者的对应关系不完整')).toBeTruthy()
 expect(container.textContent).not.toMatch(/其他处理步骤|inherited_parent_qc|technical_covariates/)
})
it('only renders advanced metrics by default and lets users search 20000 selected cells on demand',()=>{
 const ids=Array.from({length:20000},(_,i)=>'sample:BC-'+i)
 render(<BioAdvancedRecords result={{...processedFixture,
  manifest:{assay:'single_cell',params:{target_sum:10000,seed:0},resources:{peak_rss_kib:123456}},
  shape:{retained_observations:20000,clusters:7,subset:{selected_cell_ids:ids,qc:'inherited_parent'},filter_stages:{spot_threshold_kept:24000}},
 }}/>)
 expect(screen.getByText('保留细胞数')).toBeTruthy()
 expect(screen.getByText('7')).toBeTruthy()
 expect(screen.queryByText(/sample:BC-|peak rss|123456|inherited_parent|实际资源记录/)).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'亚群细胞条码'}))
 let dialog=within(screen.getByRole('dialog'))
 expect(dialog.getAllByRole('listitem')).toHaveLength(20)
 fireEvent.change(dialog.getByRole('searchbox'),{target:{value:'BC-19999'}})
 expect(dialog.getByText(ids[19999])).toBeTruthy()
 fireEvent.click(dialog.getByRole('button',{name:'关闭详情'}))
 expect(screen.queryByText(ids[19999])).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'分析参数'}))
 dialog=within(screen.getByRole('dialog'))
 expect(dialog.getByText('随机种子')).toBeTruthy()
 expect(dialog.getByText('0')).toBeTruthy()
 expect(dialog.queryByText('质控阈值')).toBeNull()
})
it('pages large imports and shows outstanding checks before they scroll into view',()=>{
 const checks=Array.from({length:2001},(_,i)=>({name:'Check '+i,status:i===2000?'warning':'passed'}))
 const view=render(<BioChecks layout="table" checks={checks}/>)
 expect(screen.getByText('共 1 项核对需留意')).toBeTruthy()
 expect(screen.getAllByRole('row')).toHaveLength(21)
 expect(screen.queryByText('Check 2000')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'最后一页'}))
 expect(screen.getByText('Check 2000')).toBeTruthy()
 expect(screen.getByText('需留意')).toBeTruthy()
 const files=Array.from({length:2001},(_,i)=>({id:'f'+i,filename:'sample-'+i+'.tsv',role:'matrix',verification_state:'verified'}))
 view.rerender(<BioMembers members={files} projectId="p"/>)
 expect(screen.getAllByRole('row')).toHaveLength(21)
 expect(screen.queryByText('sample-2000.tsv')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'最后一页'}))
 expect(screen.getByText('sample-2000.tsv')).toBeTruthy()
})
it('renders long check values only while their detail dialog is open',()=>{
 const value=Array.from({length:999},(_,i)=>'report '+i)
 render(<BioChecks checks={[{name:'Samples',status:'warning',value}]}/>)
 expect(screen.queryByText('report 0')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'查看 999 项明细'}))
 const dialog=within(screen.getByRole('dialog'))
 expect(dialog.getAllByRole('listitem')).toHaveLength(20)
 expect(dialog.queryByText('report 998')).toBeNull()
 fireEvent.click(dialog.getByRole('button',{name:'最后一页'}))
 expect(dialog.getByText('report 998')).toBeTruthy()
})
it('labels single-cell spatial checks not applicable and retains Visium checks and cell QC units',()=>{
 const checks=[{code:'positions_count',status:'passed',value:0},{code:'matrix_matches_in_tissue',status:'passed',value:'not_applicable'},{code:'structure',status:'passed'}]
 const view=render(<><BioChecks checks={checks} singleCell/><BioQcSummary summary={{}} observationLabel="cell"/></>)
 expect(screen.getAllByText(/不适用/)).toHaveLength(2)
 expect(within(screen.getByRole('table')).getByText('细胞')).toBeTruthy()
 expect(screen.queryByText('cell')).toBeNull()
 expect(screen.getAllByText(/已通过/)).toHaveLength(1)
 view.rerender(<BioChecks checks={checks} singleCell hideNotApplicable/>)
 expect(screen.queryByText(/不适用/)).toBeNull()
 expect(screen.getByText(/文件结构 · 已通过/)).toBeTruthy()
 view.rerender(<BioChecks checks={[{code:'matrix_matches_in_tissue',status:'passed',value:true},{code:'positions_count',status:'passed',value:4}]}/>)
 expect(screen.queryByText(/不适用/)).toBeNull()
 expect(screen.getAllByText(/已通过/)).toHaveLength(2)
})
