import {act,cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {useEffect,useState} from 'react'
import InsightResources,{ResourceForm} from './InsightResources'
import {defaultResource} from './state'
import {apiFetch} from '../../shared/api/client'
import {setLocale} from '../../shared/i18n'
vi.mock('../../shared/api/client',()=>({apiFetch:vi.fn(),getApiUserId:()=> 'owner',onApiSessionChanged:()=>()=>{}}))
afterEach(cleanup)
it('waits for the requested page before allowing another jump from the displayed list',async()=>{
 let finish!: (response: Response) => void
 const pending = new Promise<Response>(resolve => { finish = resolve })
 vi.mocked(apiFetch).mockImplementation(async url => {
  if (String(url).includes('bio-resources?page=2')) return pending
  const total = String(url).includes('bio-resources?page=1') ? 41 : 0
  return Response.json({items:[],total,page:1,page_size:20})
 })
 render(<InsightResources projectId="p1" active onSelect={vi.fn()}/>)
 const next = await screen.findByRole('button',{name:'下一页'})
 fireEvent.click(next)
 expect(next).toHaveProperty('disabled',true)
 expect(screen.getByLabelText('跳转到页码')).toHaveProperty('disabled',true)
 await act(async()=>finish(Response.json({items:[],total:41,page:2,page_size:20})))
 expect(next).toHaveProperty('disabled',false)
})

it('identifies an unsupported character on the resource version field before preflight',async()=>{
 vi.mocked(apiFetch).mockImplementation(async()=>Response.json({items:[],total:0,page:1,page_size:20}))
 render(<InsightResources projectId="p1" active onSelect={vi.fn()}/>)
 const input=await screen.findByLabelText('资源 release')
 const preview=screen.getByRole('button',{name:'预检资源身份与使用范围'})
 fireEvent.change(input,{target:{value:'MGI GAF / QA'}})
 expect(input.getAttribute('aria-invalid')).toBe('true')
 const hint=document.getElementById(input.getAttribute('aria-describedby')!)
 expect(hint?.getAttribute('role')).toBe('alert')
 expect(hint?.textContent).toContain('资源版本名不能包含斜杠')
 expect(preview).toHaveProperty('disabled',true)
 try {
  act(()=>setLocale('en'))
  expect(hint?.textContent).toContain('The resource version name cannot contain slashes')
 } finally {
  act(()=>setLocale('zh-CN'))
 }
 fireEvent.change(input,{target:{value:'MGI GAF - QA'}})
 expect(hint?.getAttribute('role')).toBeNull()
 expect(preview).toHaveProperty('disabled',false)
})
it('requires explicit resource provenance and maps only an existing file identity, never server paths',async()=>{vi.mocked(apiFetch).mockResolvedValue(Response.json({items:[{source_kind:'original_file',source_id:'f1',sha256:'a'.repeat(64),title:'local.tsv',filename:'local.tsv',parse_version_id:'parse1'}],total:1,page:1,page_size:20}));let body=defaultResource();function Harness(){const[v,set]=useState(body);useEffect(()=>{body=v},[v]);return <ResourceForm projectId="p1" value={v} onChange={set}/>};render(<Harness/>);await screen.findByRole('option',{name:/local.tsv/});fireEvent.change(screen.getByLabelText('资源文件版本'),{target:{value:'f1'}});fireEvent.click(screen.getByRole('button',{name:'加入资源文件'}));fireEvent.change(screen.getByLabelText('资源 release'),{target:{value:'synthetic-v1'}});fireEvent.change(screen.getByLabelText('使用依据'),{target:{value:'synthetic internal engineering fixture'}});expect(body.files[0]).toMatchObject({file_id:'f1',parse_version_id:'parse1',role:'term_gene',format:'tsv'});expect(body.release).toBe('synthetic-v1');expect(JSON.stringify(body)).not.toContain('path');expect(screen.getByText(/不代表完成序列/)).toBeTruthy()})
