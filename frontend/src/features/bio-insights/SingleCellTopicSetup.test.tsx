import {useState} from 'react'
import {act,cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,expect,it} from 'vitest'
import SingleCellTopicSetup,{defaultSingleCellTopic} from './SingleCellTopicSetup'
import SingleCellTopicSummary from './SingleCellTopicSummary'
import {planIssues,buildPlan} from './state'
import type {Config,Source} from './contracts'
import {setLocale} from '../../shared/i18n'

afterEach(cleanup)
it('shows the plot sizing controls and defaults in English',()=>{
 setLocale('en')
 try {
  render(<SingleCellTopicSetup projectId="p" config={defaultSingleCellTopic('p')} sources={[]} onChange={()=>{}}/>)
  expect(screen.getByRole('group',{name:'PNG figure size'})).toBeTruthy()
  expect(screen.getByLabelText('Customize PNG size')).toBeTruthy()
  expect(screen.getByText('Default size is 8 × 5 inches at 180 DPI.')).toBeTruthy()
 } finally {cleanup();setLocale('zh-CN')}
})
it('can set the original topic PNG size and GENIE3 edge count',()=>{
 let latest:Config={...defaultSingleCellTopic('p'),method:'genie3'}
 function Editor(){const[c,set]=useState(latest);return <SingleCellTopicSetup projectId="p" config={c} sources={[]} onChange={v=>{latest=v;set(v)}}/>}
 render(<Editor/>)
 fireEvent.click(screen.getByLabelText('自定义 PNG 尺寸'))
 fireEvent.change(screen.getByLabelText('宽度（英寸）'),{target:{value:'6'}})
 fireEvent.change(screen.getByLabelText('显示调控边 Top N'),{target:{value:'40'}})
 expect(latest).toMatchObject({plot_size:{width_inches:6,height_inches:5,dpi:180},regulation_top_n:40})
 fireEvent.change(screen.getByLabelText('专题方法'),{target:{value:'slingshot'}})
 expect(latest).not.toHaveProperty('regulation_top_n')
})
const sources:Source[]=[{source_kind:'bio_processed_dataset_version',source_id:'p',title:'PBMC',role:'processed',sha256:'a'.repeat(64),locator:{kind:'object'}}]
it('switches Slingshot setup text to English and preserves the selected root',()=>{
 try {
  render(<SingleCellTopicSetup projectId="p1" config={{...defaultSingleCellTopic('p'),root_cluster:'1'}} sources={sources} onChange={()=>{}}/>)
  expect(screen.getByRole('heading',{name:'单细胞可选专题'})).toBeTruthy()
  act(()=>setLocale('en'))
  expect(screen.getByRole('heading',{name:'Optional single-cell analyses'})).toBeTruthy()
  expect((screen.getByLabelText('Root cluster ID') as HTMLInputElement).value).toBe('1')
  expect(screen.getByRole('button',{name:'Load cells, clusters and donors'})).toBeTruthy()
  expect(screen.getByText(/cannot be interpreted as real time or causality/)).toBeTruthy()
 } finally {cleanup();setLocale('zh-CN')}
})
it('switches the Slingshot result and its interpretation to English',()=>{
 const result={summary:{topic_method:'slingshot',selected_cells:12,donor_count:0,unit_count:1,status:'succeeded',
  lineage_count:2,uncovered_cells:3}}
 try {
  render(<SingleCellTopicSummary result={result}/>)
  expect(screen.getByRole('heading',{name:'Slingshot 轨迹结果'})).toBeTruthy()
  act(()=>setLocale('en'))
  expect(screen.getByRole('heading',{name:'Slingshot trajectory results'})).toBeTruthy()
  expect(screen.getByText(/Branches: 2 · Uncovered cells: 3/)).toBeTruthy()
  expect(screen.getByText(/retain NA/)).toBeTruthy()
 } finally {cleanup();setLocale('zh-CN')}
})
it('requires a root and its basis before a trajectory plan can run',()=>{
 let latest:Config=defaultSingleCellTopic('p')
 function Editor(){const[c,set]=useState(latest);return <SingleCellTopicSetup projectId="p1" config={c} sources={sources} onChange={v=>{latest=v;set(v)}}/>}
 render(<Editor/>);expect(planIssues(latest).length).toBeGreaterThan(0)
 fireEvent.change(screen.getByLabelText('根聚类 ID'),{target:{value:'0'}})
 fireEvent.change(screen.getByLabelText('根节点选择依据'),{target:{value:'工程验证根，不代表真实时间'}})
 expect(planIssues(latest)).toEqual([])
 expect(buildPlan('轨迹',latest,sources,0,'draft').config.schema_version).toBe(2)
})
it('retains explicit TF selection and two different seeds',()=>{
 const config={...defaultSingleCellTopic('p'),method:'genie3',gene_ids:['g1','g2'],tf_ids:['g1'],tf_basis:'文献清单'}
 render(<SingleCellTopicSetup projectId="p1" config={config} sources={sources} onChange={()=>{}}/>)
 expect(screen.getByLabelText('TF 基因 ID（必须包含在目标基因集合中）')).toBeTruthy()
 expect(planIssues(config)).toEqual([])
 expect(planIssues({...config,stability_seed:0}).length).toBeGreaterThan(0)
})
it('marks the LR resource as a limited literature demonstration',()=>{
 render(<SingleCellTopicSetup projectId="p1" config={{...defaultSingleCellTopic('p'),method:'cellchat'}} sources={sources} onChange={()=>{}}/>)
 expect(screen.getByText(/3 条文献 LR/)).toBeTruthy()
 expect(screen.getByText(/细胞置换 P/)).toBeTruthy()
})
it('records explicit species for old inputs without guessing it',()=>{
 let latest:Config={...defaultSingleCellTopic('p'),method:'cellchat',annotation_source_id:'a',label_ids:['T','B']}
 function Editor(){const[c,set]=useState(latest);return <SingleCellTopicSetup projectId="p1" config={c} sources={sources} onChange={v=>{latest=v;set(v)}}/>}
 render(<Editor/>);expect(latest.species_taxon_id).toBeUndefined()
 fireEvent.change(screen.getByLabelText('物种'),{target:{value:'9606'}})
 expect(latest.species_taxon_id).toBe(9606);expect(planIssues(latest).length).toBeGreaterThan(0)
 fireEvent.change(screen.getByLabelText('物种依据（补充物种时填写）'),{target:{value:'Original sample metadata: Homo sapiens'}})
 expect(planIssues(latest)).toEqual([])
 fireEvent.change(screen.getByLabelText('专题方法'),{target:{value:'slingshot'}})
 expect(latest.species_taxon_id).toBeUndefined();expect(latest.species_basis).toBeUndefined()
})
