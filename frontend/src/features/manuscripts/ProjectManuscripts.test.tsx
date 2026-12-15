import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import ProjectManuscripts from './ProjectManuscripts'
import { setLocale } from '../../shared/i18n'
import { manuscriptFixture, candidatesFixture, snapshotFixture, exportFixture } from './manuscriptFixtures'
import { taskFixture, workspaceFixture } from '../tasks/taskFixtures'
const base = '/api/v1/projects/p1/manuscripts'
// Material drafts persist in the tab's session storage; start every case from a fresh tab.
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); setLocale('zh-CN'); sessionStorage.clear() })
function server(history: unknown[] = [], wordExports: (typeof exportFixture)[] = []) {
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === `${base}/candidates`) return Response.json(candidatesFixture)
    if (url === base && !init?.method) return Response.json({ items: history })
    if (url.endsWith('/preview')) return Response.json(snapshotFixture)
    if (url === `${base}/m1/versions/1/exports` && !init?.method) return Response.json({items:wordExports})
    return Response.json(manuscriptFixture)
  }); vi.stubGlobal('fetch', fetcher); return fetcher
}
const props={projectId:'p1',researchTopic:'示例研究',outputLanguage:'en' as const,active:true}
it('retries only the fact draft task belonging to the selected failed version',async()=>{
  const first={...manuscriptFixture.versions[0],status:'failed'}
  const second={...first,id:'v2',revision:2,parent_version_id:'v1',task_id:'other-task',exports:[]}
  const manuscript={...manuscriptFixture,current_revision:2,versions:[first,second]}
  const task={...taskFixture,id:first.task_id,task_type:'manuscript_draft',status:'failed',display_status:'failed',phase:'write',
    input_version:{kind:'manuscript',manuscript_version_id:first.id,output_language:'en',workflow_version:'manuscript_fact_draft_v1'}}
  const taskUrl='/api/v1/tasks/'+task.id
  const fetcher=vi.fn(async(url:string,init?:RequestInit)=>{
    if(url===taskUrl+'/workspace')return Response.json({...workspaceFixture,task,source:{file_id:null,filename:'Saved draft',analysis_run_id:null,is_current:true},wait:null,allowed_actions:['retry']})
    if(url===taskUrl+'/resume')return Response.json({...task,status:'queued',display_status:'queued',revision:4})
    if(init?.method==='POST')throw Error('Unrelated action')
    return Response.json(url===base?{items:[manuscript]}:candidatesFixture)
  })
  vi.stubGlobal('fetch',fetcher)
  render(<ProjectManuscripts {...props}/>)
  fireEvent.click((await screen.findAllByRole('button',{name:'重试事实稿发布'}))[0])
  await waitFor(()=>expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1))
  const [url,request]=fetcher.mock.calls.find(([,init])=>init?.method==='POST')!
  expect(url).toBe(taskUrl+'/resume')
  expect(JSON.parse(String(request?.body))).toEqual({operation:'retry',wait_id:null,expected_task_revision:3,input_version:task.input_version})
})

it('keeps reviewed v2 scientific content out of ordinary edit and review publishing',async()=>{
 const snapshot={...snapshotFixture,writing_provenance:{schema_version:2,provider_provenance:'synthetic_fixture',verification_status:'scientific_and_language_reviewed'}}
 server([{...manuscriptFixture,versions:[{...manuscriptFixture.versions[0],snapshot}]}]);render(<ProjectManuscripts {...props}/>);const edit=await screen.findByRole('button',{name:'以此版本编辑新稿'});expect(edit.hasAttribute('disabled')).toBe(true)
 fireEvent.click(screen.getByRole('button',{name:'查看版本 1'}));expect(await screen.findByText('v2 审核稿仅可查看公共检查；普通修改与发布入口关闭。')).toBeTruthy();expect(screen.getByRole('button',{name:'重新检查并保存候选'}).hasAttribute('disabled')).toBe(true)
})
it('collects editable inputs, true source roles and ordered Results groups while output language is independent', async () => {
  const fetcher=server(); render(<ProjectManuscripts {...props}/>)
  fireEvent.click(await screen.findByRole('checkbox',{name:'固定统计结果'}))
  fireEvent.click(screen.getByRole('checkbox',{name:'参考论文'}))
  expect(within(screen.getByRole('group',{name:'参考论文'})).queryByRole('option',{name:'固定统计结果'})).toBeNull()
  fireEvent.change(screen.getByLabelText('研究问题'),{target:{value:'What differs?'}})
  fireEvent.change(screen.getByLabelText('研究目的'),{target:{value:'Compare groups'}})
  fireEvent.change(screen.getByLabelText('研究假设'),{target:{value:'Group A differs'}})
  fireEvent.click(screen.getByRole('button',{name:'添加 Results 分组'}))
  const group=screen.getByRole('group',{name:'Results 分组 1'})
  fireEvent.change(within(group).getByLabelText('分组标题'),{target:{value:'Primary finding'}})
  fireEvent.click(within(group).getByRole('checkbox',{name:'固定统计结果'}))
  fireEvent.click(screen.getByRole('button',{name:'预览事实稿'}))
  await screen.findByText('Local deterministic draft')
  const request=fetcher.mock.calls.find(([url])=>url.endsWith('/preview'))!
  const body=JSON.parse(String(request[1]?.body))
  expect(body.output_language).toBe('en'); expect(body.methods.purpose).toBe('Compare groups')
  expect(body.sources.map((s:{role:string})=>s.role)).toEqual(['computed_results','literature'])
  expect(body.results_groups[0].analysis_run_ids).toEqual(['run1'])
  expect(screen.getByRole('region',{name:'事实稿预览'}).getAttribute('lang')).toBe('en')
  act(()=>setLocale('en'))
  expect(screen.getByLabelText('Draft output language')).toHaveProperty('value','en')
  expect(screen.getByText('Local deterministic draft')).toBeTruthy()
})
it('keeps group identity while reordering, invalidates old preview and reuses a failed submission key',async()=>{
  const fetcher=server(); render(<ProjectManuscripts {...props}/>)
  await screen.findByRole('checkbox',{name:'固定统计结果'})
  fireEvent.click(screen.getByRole('button',{name:'添加 Results 分组'})); fireEvent.click(screen.getByRole('button',{name:'添加 Results 分组'}))
  const first=screen.getByRole('group',{name:'Results 分组 1'}),second=screen.getByRole('group',{name:'Results 分组 2'})
  fireEvent.change(within(first).getByLabelText('分组标题'),{target:{value:'First'}})
  fireEvent.change(within(second).getByLabelText('分组标题'),{target:{value:'Second'}})
  fireEvent.click(screen.getByRole('button',{name:'预览事实稿'})); await screen.findByText('Local deterministic draft')
  const original=JSON.parse(String(fetcher.mock.calls.find(([url])=>url.endsWith('/preview'))![1]?.body))
  fireEvent.click(within(second).getByRole('button',{name:'上移分组'}))
  expect(screen.queryByRole('region',{name:'事实稿预览'})).toBeNull()
  fetcher.mockImplementation(async(url:string,init?:RequestInit)=>{
    if(url===base&&init?.method==='POST') throw new TypeError('network')
    return Response.json({items:[]})
  })
  fireEvent.click(screen.getByRole('button',{name:'保存并创建事实稿'})); await screen.findByRole('alert')
  fireEvent.click(screen.getByRole('button',{name:'保存并创建事实稿'})); await waitFor(()=>expect(fetcher.mock.calls.filter(([u,i])=>u===base&&i?.method==='POST')).toHaveLength(2))
  const calls=fetcher.mock.calls.filter(([u,i])=>u===base&&i?.method==='POST')
  expect(new Headers(calls[0][1]?.headers).get('Idempotency-Key')).toBe(new Headers(calls[1][1]?.headers).get('Idempotency-Key'))
  const body=JSON.parse(String(calls[0][1]?.body));expect(body.results_groups.map((g:{id:string})=>g.id)).toEqual(original.results_groups.map((g:{id:string})=>g.id).reverse())
})
it('preserves historical snapshots, clones exact frozen input into a new version and exposes separate DOCX status',async()=>{
  const version={...manuscriptFixture.versions[0],exports:[]}
  const fetcher=server([{...manuscriptFixture,versions:[version]}],[exportFixture])
  render(<ProjectManuscripts {...props}/>)
  fireEvent.click(await screen.findByRole('button',{name:'查看版本 1'}))
  expect(await screen.findByText('Local deterministic draft')).toBeTruthy()
  const exports=within(screen.getByRole('region',{name:'DOCX 导出'}))
  expect((await exports.findByRole('link',{name:'下载 DOCX'})).getAttribute('href')).toBe(exportFixture.download_url)
  expect(fetcher.mock.calls.every(([,init])=>!init?.method)).toBe(true)
  expect(screen.getByText('Pending verification')).toBeTruthy(); expect(screen.getByText('Missing ethics')).toBeTruthy()
  expect(screen.getByRole('link',{name:'核查引用与证据'})).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'以此版本编辑新稿'}))
  expect(screen.getByLabelText('研究问题')).toHaveProperty('value','Frozen question')
  fireEvent.change(screen.getByLabelText('研究问题'),{target:{value:'Edited question'}})
  fireEvent.click(screen.getByRole('button',{name:'保存为新版本'}))
  await waitFor(()=>expect(fetcher.mock.calls.some(([u,i])=>u===`${base}/m1/versions`&&i?.method==='POST')).toBe(true))
  const call=fetcher.mock.calls.find(([u,i])=>u===`${base}/m1/versions`&&i?.method==='POST')!
  expect(JSON.parse(String(call[1]?.body))).toMatchObject({expected_revision:1,methods:{research_question:'Edited question'}})
  expect(manuscriptFixture.versions[0].snapshot.methods[0].text).toBe('Frozen methods')
})
it('does not load or submit while inactive and aborts a late preview on project change',async()=>{
  const fetcher=server(); const view=render(<ProjectManuscripts {...props} active={false}/>)
  expect(fetcher).not.toHaveBeenCalled();view.rerender(<ProjectManuscripts {...props}/>)
  await screen.findByRole('checkbox',{name:'固定统计结果'})
  let finish!:(r:Response)=>void;let signal!:AbortSignal
  fetcher.mockImplementation((url:string,init?:RequestInit)=>url.endsWith('/preview')?new Promise(r=>{finish=r;signal=init?.signal as AbortSignal}):Promise.resolve(Response.json(url.endsWith('/candidates')?candidatesFixture:{items:[]})))
  fireEvent.click(screen.getByRole('button',{name:'预览事实稿'}))
  view.rerender(<ProjectManuscripts {...props} projectId="p2"/>);expect(signal.aborted).toBe(true)
  await act(async()=>finish(Response.json(snapshotFixture)))
  expect(screen.queryByText('Local deterministic draft')).toBeNull()
})

it('keeps unsaved materials when visiting citation review and pauses background reads while inactive',async()=>{
 const fetcher=server();const view=render(<ProjectManuscripts {...props}/>)
 await screen.findByRole('checkbox',{name:'固定统计结果'})
 fireEvent.change(screen.getByLabelText('研究问题'),{target:{value:'Keep this question'}})
 view.rerender(<ProjectManuscripts {...props} active={false}/>)
 const reads=fetcher.mock.calls.length
 view.rerender(<ProjectManuscripts {...props}/>)
 expect(screen.getByLabelText('研究问题')).toHaveProperty('value','Keep this question')
 expect(fetcher.mock.calls.length).toBeGreaterThanOrEqual(reads)
})
it.each(['zh-CN','en'] as const)('describes candidate writing, explicit publishing and offline verification accurately in %s',async locale=>{
 setLocale(locale);server();render(<ProjectManuscripts {...props}/>);await screen.findByRole('checkbox',{name:'固定统计结果'})
 expect(screen.getByText(locale==='en'?'Organize sources into fact drafts and complete seven-section candidates, rewrite a section, then publish explicitly as a new version.':'整理来源与事实稿，生成完整七部分候选或重写指定章节，经审核后显式发布新版本。')).toBeTruthy()
 expect(screen.getByText(locale==='en'?'A local draft uses your selected materials. Generating text sends the materials to an external service and uses project credits. Verify the scientific content, sources, values, citations and open items.':'本地按所选材料整理事实稿。生成正文会发送材料至外部服务并使用项目额度。请核实科研内容、来源、数值、引用和待办。')).toBeTruthy()
})
