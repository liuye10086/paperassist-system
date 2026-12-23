import {act,cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {setLocale} from '../../shared/i18n'
import ResearchSources from './ResearchSources'
import ReportFacts from './ReportFacts'
import type {Fact,Source} from './contracts'

afterEach(()=>{cleanup();vi.unstubAllGlobals();setLocale('zh-CN')})

it('switches generated research notices and method labels while preserving the source',async()=>{
 const source:Source={source_kind:'bio_processed_dataset_version',source_id:'version1',locator:{kind:'object'}}
 const catalog={
  source:{...source,title:'空间分析 / Spatial analysis version1'},
  limitations:['外部材料仅作有来源的结果或观察，未由本系统重新计算。'],
  warnings:['事实目录只展示已选行 1/9；完整结果表仍保留，导出不能据此截断。'],
  methods:[
   {id:'method-1',title:'原始质量核对 / Raw quality control',description:'已执行 / Completed',parameters:{},executed:true},
   {id:'method-2',title:'主成分分析 / PCA',description:'未完成 / Not completed: skipped',parameters:{},executed:false},
   {id:'method-3',title:'样本定量处理方法 / Sample quantitative processing',description:'示例步骤',parameters:{description_zh:'示例步骤',description_en:'Sample step'},executed:true},
  ],
 }
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.includes('/preview')?{catalogs:[catalog]}:{items:[],total:0,page:1,page_size:25})))
 render(<ResearchSources projectId="p1" value={[source]} active onChange={vi.fn()}/>)
 fireEvent.click(screen.getByRole('button',{name:'读取可引用事实与方法'}))
 await screen.findByText('原始质量核对 / Raw quality control')
 act(()=>setLocale('en'))
 expect(document.body.textContent).toContain('Raw quality control')
 expect(document.body.textContent).toContain('Sample step')
 expect(document.body.textContent).toContain('1/9')
 expect(document.body.textContent).toContain('skipped')
 expect(document.body.textContent).not.toMatch(/\p{Script=Han}/u)
 act(()=>setLocale('zh-CN'))
 expect(screen.getByText('原始质量核对 / Raw quality control')).toBeTruthy()
})

it('localizes system cautions on research facts without rewriting user text',()=>{
 const limitation='统计来源为已保存结果的投影，报告不会重新计算原检验；个体独立性由研究设计确认。'
 const facts=[{id:'test',display_value:'原始数据',locator:{kind:'object'},limitations:[limitation,'用户备注']}] as Fact[]
 setLocale('en')
 render(<ReportFacts facts={facts} sourceLimitations={[limitation]} showLocations/>)
 expect(document.body.textContent).not.toContain(limitation)
 expect(document.body.textContent).toContain('用户备注')
 expect(document.body.textContent).toContain('原始数据')
})
