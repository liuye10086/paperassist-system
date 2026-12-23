import {useState} from 'react'
import {act,cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import ConfigurationDomainForms from './ConfigurationDomainForms'
import {configurationDomains,domainNames,isBundle,type ConfigBundle,type ConfigCatalog,type ConfigDomain} from './configurationTypes'
import {testBundle,testCatalog} from './configurationTestFixtures'
import {setLocale} from '../../shared/i18n'
afterEach(()=>{cleanup();setLocale('zh-CN')})
it('identifies literal review settings and keeps the configured wording intact in either language',()=>{
 const change=vi.fn()
 const bundle=structuredClone(testBundle)
 bundle.review.keywords.experiment=['experiment','实验']
 bundle.review.handling_notes.experiment='保留已确认的说明'
 render(<ConfigurationDomainForms domain="review" bundle={bundle} catalog={testCatalog} onChange={change}/>)
 const keywords=screen.getByLabelText('字面关键词：实验')
 const notes=screen.getByLabelText('处理说明：实验')
 act(()=>setLocale('en'))
 expect(screen.getByText(/Keywords and handling notes stay in their original language/)).toBeTruthy()
 expect(keywords).toHaveProperty('value','experiment\n实验')
 expect(notes).toHaveProperty('value','保留已确认的说明')
 expect(change).not.toHaveBeenCalled()
})
it.each(configurationDomains)('translates the %s fields in place without editing the saved settings',domain=>{
 const change=vi.fn()
 const bundle=structuredClone(testBundle)
 bundle.schools.heading_aliases.push({text:'Introduction',role:'heading1'})
 const {container}=render(<ConfigurationDomainForms domain={domain} bundle={bundle} catalog={testCatalog} onChange={change}/>)
 const control=container.querySelector('input, select, textarea')
 act(()=>setLocale('en'))
 expect(container.textContent).not.toMatch(/\p{Script=Han}/u)
 for(const field of container.querySelectorAll('[aria-label], [placeholder]')){
  expect(field.getAttribute('aria-label')??'').not.toMatch(/\p{Script=Han}/u)
  expect(field.getAttribute('placeholder')??'').not.toMatch(/\p{Script=Han}/u)
 }
 expect(container.querySelector('input, select, textarea')).toBe(control)
 expect(change).not.toHaveBeenCalled()
})
it('reads an enabled PubMed version and preserves its deployment identity when switching it off',()=>{
 const identity={alias:'ncbi-default',revision:'deployment-v1'} as const
 const bundle={...testBundle,ncbi:{...testBundle.ncbi,enabled:true,identity}}
 expect(isBundle(bundle)).toBe(true)
 const change=vi.fn()
 const catalog={...testCatalog,default_bundle:bundle,field_readonly:{...testCatalog.field_readonly,'ncbi.enabled':false}}
 render(<ConfigurationDomainForms domain="ncbi" bundle={bundle} catalog={catalog} onChange={change}/>)
 const toggle=screen.getByRole('checkbox',{name:'启用 PubMed 文献检索'})
 expect((toggle as HTMLInputElement).checked).toBe(true)
 expect(screen.getByText('NCBI 身份已登记')).toBeTruthy()
 expect(screen.queryByText(/ncbi-default|deployment-v1/)).toBeNull()
 fireEvent.click(toggle)
 expect(change.mock.calls[0][0].ncbi).toEqual({...bundle.ncbi,enabled:false})
})
function Harness({changed}:{changed:(b:ConfigBundle)=>void}){const[bundle,setBundle]=useState(structuredClone(testBundle) as ConfigBundle),[domain,setDomain]=useState<ConfigDomain>('models');return <><nav>{configurationDomains.map(d=><button key={d} onClick={()=>setDomain(d)}>{domainNames[d]}</button>)}</nav><ConfigurationDomainForms domain={domain} bundle={bundle} catalog={testCatalog as ConfigCatalog} onChange={b=>{setBundle(b);changed(b)}}/></>}
it('keeps business values visible and hides internal references across configuration sections',()=>{
 const view=render(<Harness changed={()=>{}}/>)
 expect(screen.getByLabelText('模型名称')).toHaveProperty('value',testBundle.models.writing.execution.policy.model)
 expect(screen.getByLabelText('价格版本')).toHaveProperty('value',testBundle.models.writing.execution.policy.price.version)
 expect(screen.getByText('模型凭据已登记')).toBeTruthy()
 const codes=['openai-default','deployment-v1','sci-writing-v2','manuscript_writing_v2','installed-v1','journal_recommendation_v1','journal-format-v1','school-template-openxml-v1','school-quality-v1','review-documents-v1']
 for(const key of configurationDomains){
   fireEvent.click(screen.getByRole('button',{name:domainNames[key]}))
   for(const code of codes)expect(view.container.textContent).not.toContain(code)
 }
 expect(screen.getByText('每行一个字面词，最多20个，每词1至40字。')).toBeTruthy()
 expect(screen.getByRole('textbox',{name:'字面关键词：实验'})).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'基础参数'}))
 expect(screen.getByText('重启 Worker 后生效，请在运行状态中核对实际并发数。')).toBeTruthy()
 expect(screen.getByText('对新请求生效')).toBeTruthy()
 expect(screen.queryByText('无需重启')).toBeNull()
})
it('edits actual controls in all seven domains without resetting the other domains or fixed gates',()=>{
 const changed=vi.fn();render(<Harness changed={changed}/>);
 fireEvent.change(screen.getByLabelText('输入价格（微美元/百万 Token）'),{target:{value:'25'}})
 fireEvent.click(screen.getByRole('button',{name:'有限说明与工作流'}));fireEvent.change(screen.getByRole('textbox',{name:/有限说明段/}),{target:{value:'Bounded synthetic preference'}})
 fireEvent.click(screen.getByRole('button',{name:'NCBI'}));fireEvent.change(screen.getByLabelText('缓存有效期（秒）'),{target:{value:'0'}})
 fireEvent.click(screen.getByRole('button',{name:'基础参数'}));fireEvent.change(screen.getByLabelText('最大行数（行）'),{target:{value:'90000'}})
 fireEvent.click(screen.getByRole('button',{name:'期刊规则'}));fireEvent.change(screen.getByLabelText('默认建议数量'),{target:{value:'2'}})
 fireEvent.click(screen.getByRole('button',{name:'学校模板规则'}));fireEvent.click(screen.getByRole('button',{name:'新增标题映射'}));fireEvent.change(screen.getByLabelText('映射文字 1'),{target:{value:'Synthetic heading'}})
 fireEvent.click(screen.getByRole('button',{name:'审稿与评审规则'}));fireEvent.change(screen.getByLabelText('默认文档语言'),{target:{value:'en'}});fireEvent.click(screen.getByRole('button',{name:'下移 实验'}))
 const final=changed.mock.calls.at(-1)![0] as ConfigBundle
 expect(final.models.writing.execution.policy.price.input_micro_usd_per_million).toBe(25);expect(final.prompts.writing_instruction).toBe('Bounded synthetic preference');expect(final.ncbi.cache_ttl_seconds).toBe(0);expect(final.basic.max_rows).toBe(90000);expect(final.journals.default_count).toBe(2);expect(final.schools.heading_aliases).toEqual([{text:'Synthetic heading',role:'heading1'}]);expect(final.review.category_order[1]).toBe('experiment');expect(final.review.default_language).toBe('en');expect(final.models.real_calls_enabled).toBe(false);expect(final.review.require_confirmation).toBe(true)
})
it('renders installed school support and fixed policy restrictions in English',()=>{
 setLocale('en');const b=structuredClone(testBundle) as ConfigBundle;b.models.literature=structuredClone(b.models.writing)
 const view=render(<ConfigurationDomainForms domain="schools" bundle={b} catalog={testCatalog as ConfigCatalog} onChange={()=>{}}/>);expect(screen.getByText('No supported school has passed real-material acceptance.')).toBeTruthy();expect(screen.getAllByText('Conflicts require manual confirmation').length).toBeGreaterThan(0)
 view.rerender(<ConfigurationDomainForms domain="models" bundle={b} catalog={testCatalog as ConfigCatalog} onChange={()=>{}}/>);fireEvent.change(screen.getByLabelText('Configured operation'),{target:{value:'literature'}});expect(screen.getByLabelText('Input price (micro-USD/million tokens)').closest('fieldset')?.disabled).toBe(true);expect(screen.queryByLabelText(/API key|endpoint|password/i)).toBeNull()
})
