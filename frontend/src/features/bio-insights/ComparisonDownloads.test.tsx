import {act,cleanup,fireEvent,render,screen,within} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {apiFetch} from '../../shared/api/client'
import {setLocale,translateForLocale} from '../../shared/i18n'
import {isTechnicalResultFile,resultFileName} from '../bioinformatics/bioPresentation'
import InsightResults from './InsightResults'

vi.mock('../../shared/api/client',()=>({apiFetch:vi.fn(),getApiUserId:()=> 'owner',captureApiSession:()=>()=>{},onApiSessionChanged:()=>()=>{}}))
afterEach(()=>{cleanup();setLocale('zh-CN');vi.restoreAllMocks()})

const donorTables={
 comparison_results:['差异比较结果','Differential comparison results'],
 feature_exclusions:['特征排除记录','Feature exclusions'],
 observation_exclusions:['观测排除记录','Observation exclusions'],
 common_features:['共有特征','Shared features'],
 aggregation_units:['供者与条件聚合单元','Donor and condition aggregation units'],
 aggregation_members:['聚合单元成员明细','Aggregation unit members'],
 pseudobulk_counts:['伪批量原始计数','Pseudobulk raw counts'],
}
const modelTables={
 comparison_results:donorTables.comparison_results,
 feature_exclusions:donorTables.feature_exclusions,
 common_features:donorTables.common_features,
 feature_sample_counts:['逐特征样本数','Sample counts by feature'],
 sample_exclusions:['样本排除记录','Sample exclusions'],
 posthoc_results:['事后比较结果','Post hoc comparisons'],
 technical_replicate_qc:['技术重复质控','Technical replicate QC'],
 model_counts:['模型原始计数','Raw model counts'],
 model_normalized_counts:['模型标准化计数','Normalized model counts'],
 model_sample_metadata:['模型样本信息','Model sample metadata'],
 size_factors:['样本大小因子','Sample size factors'],
 model_convergence:['模型收敛状态','Model convergence'],
}
async function renderResult(tables:Record<string,string[]>,cell:boolean){
 const members=Object.keys(tables).sort().map(key=>({key,id:key,role:key,format:'tsv',download_url:'/api/v1/projects/p/bio/'+key}))
 const actual_units=[{contrast_id:'c',observation_level:'donor',spots_numerator:222,spots_denominator:191}]
 const result={id:'r',kind:'comparison',inference_scope:'donor_inference',task:{id:'t',status:'succeeded'},members,
  summary:{actual_units,result_member_key:'comparison_results'},methods:{actual_units,single_cell_selection:cell?{label_ids:['T']}:null},manifest:{}}
 vi.mocked(apiFetch).mockImplementation(async url=>Response.json(url.includes('/tables/')?
  {columns:['spots_numerator','spots_denominator'],items:actual_units,total:1,matched_total:1}:
  url.endsWith('/figures')?{items:[]}:result))
 render(<InsightResults projectId="p" resultId="r" active onResearch={()=>{}}/>)
 await screen.findByRole('table',{name:'完整结果表'})
}

it.each([donorTables,modelTables])('keeps comparison downloads and the result selector distinct in both languages',async tables=>{
 await renderResult(tables,tables===donorTables)
 const select=screen.getByRole('combobox',{name:'完整结果表'})
 for(const [i,locale] of (['zh-CN','en'] as const).entries()){
  act(()=>setLocale(locale))
  for(const [key,names] of Object.entries(tables)){
   expect(within(select).getByRole('option',{name:names[i]})).toHaveProperty('value',key)
   expect(screen.getByRole('link',{name:names[i]+'.tsv'}).getAttribute('href')).toBe('/api/v1/projects/p/bio/'+key)
  }
 }
})

it('uses cell counts for donor DE labels without changing the original column identifiers',async()=>{
 await renderResult(donorTables,true)
 expect(screen.getByRole('combobox',{name:'完整结果表'})).toHaveProperty('value','comparison_results')
 const table=screen.getByRole('table',{name:'完整结果表'})
 expect(within(table).getByRole('columnheader',{name:'分子组细胞 n'})).toBeTruthy()
 expect(within(table).getByText('222')).toBeTruthy()
 expect(screen.queryAllByText(/spots[ _](numerator|denominator)/)).toHaveLength(0)
 const column=screen.getByRole('combobox',{name:'引用到研究发现的结果列'})
 fireEvent.change(column,{target:{value:'spots_denominator'}})
 expect(column).toHaveProperty('value','spots_denominator')
 act(()=>setLocale('en'))
 expect(within(table).getByRole('columnheader',{name:'Denominator cell count'})).toBeTruthy()
})

it('does not label spatial donor observations as cells',async()=>{
 await renderResult(donorTables,false)
 expect(screen.getByRole('columnheader',{name:'分子组 spot 数'})).toBeTruthy()
 expect(screen.getByRole('combobox',{name:'引用到研究发现的结果列'})).toHaveProperty('value','spots_numerator')
 expect(screen.queryByText('分子组细胞 n')).toBeNull()
 act(()=>setLocale('en'))
 expect(screen.getByRole('columnheader',{name:'Numerator spots'})).toBeTruthy()
})

it('names all published composition files and keeps technical JSON hidden',()=>{
 const en=(text:string)=>translateForLocale(text,'en')
 const files=[
  ['composition_assignments','tsv','细胞组成归属明细','Cell composition assignments'],
  ['composition_counts','tsv','细胞组成计数','Cell composition counts'],
  ['composition_units','tsv','细胞组成统计单元','Cell composition units'],
  ['composition_results','tsv','细胞组成结果','Cell composition results'],
  ['composition_plot','png','供者细胞组成图','Donor cell composition plot'],
 ]
 for(const [key,format,zhName,enName] of files){
  expect(resultFileName({key,format},text=>text)).toBe(zhName+'.'+format)
  expect(resultFileName({key,format},en)).toBe(enName+'.'+format)
 }
 for(const key of ['composition_methods','composition_design','propeller_native'])expect(isTechnicalResultFile(key,'json')).toBe(true)
})

it.each([['volcano','差异表达火山图','Differential expression volcano plot'],['single_cell_composition','供者细胞组成图','Donor cell composition plot']])(
 'uses the same name for all three %s figure formats', (kind,zhName,enName)=>{
  for(const format of ['png','svg','tiff']){
   const member={key:'figure_'+format,format}
   expect(resultFileName(member,text=>text,kind)).toBe(zhName+'.'+format)
   expect(resultFileName(member,text=>translateForLocale(text,'en'),kind)).toBe(enName+'.'+format)
  }
  expect(resultFileName({key:'other',format:'svg'},text=>text,kind)).toBe('分析成果.svg')
 })
