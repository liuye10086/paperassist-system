import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react'
import {afterEach, expect, it, vi} from 'vitest'
import {useState} from 'react'
import {getApiUserId} from '../../shared/api/client'
import CustomerSciWorkflow from './CustomerSciWorkflow'
import type {Project} from '../projects/projectTypes'
import {exportFixture, manuscriptFixture} from '../manuscripts/manuscriptFixtures'
import {bundleFixture, liveRequest, reviewContext, scienceReview} from '../manuscripts/writingLiveFixtures'

const project = {id:'p1', name:'Test paper', project_type:'sci', file_count:0} as Project
const base = '/api/v1/projects/p1/manuscripts/m1'
const requestPath = base + '/writing-requests/w1'
const detail = {
  project_id:'p1', manuscript_id:'m1', request_id:'w1', revision:1, status:'succeeded',
  previous_request_id:null, changes:[], can_revise:true, can_review:true, published_revision:null,
  draft:{title:'Test paper', output_language:'en', sections:[], references:[]},
}

function Paper({view='writing', thesis=true, landing=false}:{view?:string;thesis?:boolean;landing?:boolean}) {
  const [params, setParams] = useState(() => new URLSearchParams(landing?{}:{manuscript:'m1', revision:'1', writingRequest:'w1', view}))
  return <CustomerSciWorkflow project={thesis ? {...project, project_type:'thesis'} : project} params={params}
    headingRef={null} onDetails={()=>{}} onUpdateRoute={patch=>setParams(old=>{
      const next=new URLSearchParams(old)
      for(const [key,value] of Object.entries(patch)){
        if(value===undefined)next.delete(key)
        else next.set(key,String(value))
      }
      return next
    })}/>
}

afterEach(()=>{cleanup();sessionStorage.clear();vi.unstubAllGlobals()})

it('reads and downloads the exact historical thesis draft even when its chat has a later revision',async()=>{
  const cacheKey = `paperassist.research-draft.v1:${getApiUserId() ?? 'anonymous'}:p1:sci-revision:m1:w1`
  sessionStorage.setItem(cacheKey,JSON.stringify({feedback:'Revise the title', attemptKey:'attempt', createdId:'w2'}))
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
    if(url.endsWith('/sci-current-draft'))return Response.json({draft:{manuscript_id:'m1',revision:1,request_id:'w1'}})
    if(url.endsWith('/draft-history'))return Response.json({items:[
      {manuscript_id:'m1',revision:1,request_id:'w2',title:'Revised',previous_request_id:'w1',created_at:'2026-12-02T00:00:00Z'},
      {manuscript_id:'m1',revision:1,request_id:'w1',title:'Original',created_at:'2026-12-01T00:00:00Z'},
    ]})
    if(url.startsWith(requestPath+'/draft-reader'))return Response.json(detail)
    if(url.startsWith(base+'/writing-requests/w2/draft-reader'))return Response.json({...detail,
      request_id:'w2',previous_request_id:'w1',draft:{...detail.draft,title:'Revised paper'}})
    return Response.json({items:[]})
  }))
  render(<Paper/>)
  const download = '下载初稿 Word'
  await screen.findByRole('heading',{name:'Revised paper'})
  expect(screen.getByRole('link',{name:download}).getAttribute('href')).toContain('/w2/draft-reader/word')
  fireEvent.click(screen.getByRole('button',{name:'历史版本'}))
  const original = (await screen.findByText('Original')).closest('article')!
  fireEvent.click(within(original).getByRole('button',{name:'查看这版正文'}))
  expect((await screen.findByRole('link',{name:download})).getAttribute('href')).toBe(requestPath+'/draft-reader/word?revision=1')
  expect(screen.getByRole('heading',{name:'Test paper'})).toBeTruthy()
  expect(screen.getByText('正在查看历史版本，下载的是这一版。')).toBeTruthy()
  expect(screen.queryByText(/学校模板已更换/)).toBeNull()
  expect(JSON.parse(sessionStorage.getItem(cacheKey)!).createdId).toBe('w2')
  fireEvent.click(screen.getByRole('button',{name:'查看当前稿件'}))
  await screen.findByRole('heading',{name:'Revised paper'})
  expect(screen.queryByText(/正在查看历史版本/)).toBeNull()
  expect(screen.getByRole('link',{name:download}).getAttribute('href')).toContain('/w2/draft-reader/word')
  fireEvent.click(screen.getByRole('button',{name:'历史版本'}))
  const revised = (await screen.findByText('Revised')).closest('article')!
  fireEvent.click(within(revised).getByRole('button',{name:'查看这版正文'}))
  fireEvent.click(await screen.findByText('查看修改处'))
  const before = new URLSearchParams(screen.getByRole('link',{name:'阅读修改前的全文'}).getAttribute('href')!.slice(1))
  expect([before.get('view'),before.get('writingRequest'),before.get('revision')]).toEqual(['body','w1','1'])
})

it('keeps an exact draft download next to the formal review entry',async()=>{
  const fetcher=vi.fn(async(url:string)=>{
    if(url.startsWith(requestPath+'/draft-reader'))return Response.json(detail)
    if(url===requestPath)return Response.json(liveRequest)
    if(url===requestPath+'/review-context')return Response.json({...reviewContext,reviews:[]})
    if(url.endsWith('/writing-previews/b1'))return Response.json(bundleFixture())
    return Response.json({items:[]})
  })
  vi.stubGlobal('fetch',fetcher)
  render(<Paper/>)
  expect((await screen.findByRole('link',{name:'下载初稿 Word'})).getAttribute('href')).toBe(requestPath+'/draft-reader/word?revision=1')
  expect(fetcher.mock.calls.some(([url])=>url.endsWith('/review-context'))).toBe(false)
  fireEvent.click(screen.getByRole('button',{name:'正式审核与 Word'}))
  expect(await screen.findByRole('region',{name:'科学核对'})).toBeTruthy()
  expect(screen.getByRole('link',{name:'下载初稿 Word'}).getAttribute('href')).toBe(requestPath+'/draft-reader/word?revision=1')
  fireEvent.click(screen.getByRole('button',{name:'返回稿件'}))
  expect(await screen.findByRole('region',{name:'修改对话'})).toBeTruthy()
})

it('restores the adopted version and existing Word from the same formal view after a reload',async()=>{
  const artifact={...exportFixture,version_id:'v2'}
  const version={...manuscriptFixture.versions[0],id:'v2',revision:2,parent_version_id:'v1',exports:[artifact]}
  const fetcher=vi.fn(async(url:string,init?:RequestInit)=>{
    expect(init?.method??'GET').toBe('GET')
    if(url.startsWith(requestPath+'/draft-reader'))return Response.json({...detail,can_revise:false,can_review:false,published_revision:2})
    if(url===base+'/versions/2')return Response.json(version)
    if(url===base+'/versions/2/exports')return Response.json({items:[artifact]})
    throw new Error('Unexpected request '+url)
  })
  vi.stubGlobal('fetch',fetcher)
  render(<Paper view="formal"/>)
  const area=await screen.findByRole('region',{name:'正式审核与 Word'})
  expect((await within(area).findByRole('link',{name:'下载这份 Word'})).getAttribute('href')).toBe(artifact.download_url)
  expect(within(area).getByRole('link',{name:'下载初稿 Word'}).getAttribute('href')).toBe(requestPath+'/draft-reader/word?revision=1')
  expect(screen.queryByRole('region',{name:'科学核对'})).toBeNull()
})

it('starts language review with the title and keywords of the exact working draft',async()=>{
  const abstract={id:'abstract-en',title:'English Abstract',purpose:'abstract',output_language:'en',level:1,result_group_ids:[]}
  const draft={...detail.draft,english_title:'A customer-edited title',sections:[{
    id:abstract.id,heading:abstract.title,purpose:abstract.purpose,keywords:['body mass','penguin'],
  }]}
  const candidate={...scienceReview.candidate,thesis_context:{schema_version:1,
    profile:{revision:2,school:'测试学校',department:'',major:'',degree_type:'硕士',education_level:'研究生',applicable_version:'2026',bound_confirmation_id:'confirm1'},
    template_version_id:'template1',confirmation_id:'confirm1',confirmation_sha256:'a'.repeat(64),confirmation:{},source_files:[],chapters:[abstract]},
    sections:[{...abstract,paragraphs:[]}],school_content_report:{rules_version:'school_v1',issues:[],can_publish:true,scientifically_verified:false}}
  const review={...scienceReview,candidate}
  const fetcher=vi.fn(async(url:string,_init?:RequestInit)=>{
    if(url.startsWith(requestPath+'/draft-reader'))return Response.json({...detail,draft})
    if(url===requestPath)return Response.json(liveRequest)
    if(url===requestPath+'/review-context')return Response.json({...reviewContext,reviews:[review]})
    if(url.endsWith('/writing-previews/b1'))return Response.json(bundleFixture())
    return Response.json({items:[]})
  })
  vi.stubGlobal('fetch',fetcher)
  render(<Paper view="formal"/>)
  const language=await screen.findByRole('region',{name:'语言核对'})
  expect(within(language).getByLabelText('英文题名')).toHaveProperty('value','A customer-edited title')
  fireEvent.click(within(language).getByRole('button',{name:'开始语言核对'}))
  await vi.waitFor(()=>expect(fetcher.mock.calls.some(([url])=>url.endsWith('/language-context'))).toBe(true))
  const call=fetcher.mock.calls.find(([url])=>url.endsWith('/language-context'))
  expect(JSON.parse(String(call?.[1]?.body)).school).toMatchObject({
    english_title:'A customer-edited title',keywords:[{chapter_id:abstract.id,values:['body mass','penguin']}],
  })
})

it('allows a marked thesis working draft to download even when formal adoption is unavailable',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({...detail,can_review:false,
    draft:{...detail.draft,thesis_work_draft:{outline:'general',missing:['results']}}})))
  render(<Paper thesis/>)
  expect(await screen.findByRole('link',{name:'下载工作稿 Word'})).toBeTruthy()
  expect(screen.getByRole('heading',{name:'工作稿'})).toBeTruthy()
  expect(screen.queryByRole('link',{name:'下载初稿 Word'})).toBeNull()
  expect(screen.queryByRole('button',{name:'正式审核与 Word'})).toBeNull()
})

it('keeps SCI on its allowed draft flow even when given a formal manuscript bookmark',async()=>{
  const fetcher=vi.fn(async(url:string)=>Response.json(url.startsWith(requestPath+'/draft-reader')?detail:{items:[]}))
  vi.stubGlobal('fetch',fetcher)
  render(<Paper thesis={false} view="formal"/>)
  expect(await screen.findByRole('link',{name:'下载 Word'})).toBeTruthy()
  expect(screen.queryByRole('button',{name:'正式审核与 Word'})).toBeNull()
  expect(fetcher.mock.calls.some(([url])=>url.includes('review-context'))).toBe(false)
})

it('returns to the same thesis review when reopening the project and honors an explicit return to writing',async()=>{
 const fetcher=vi.fn(async(url:string,init?:RequestInit)=>{
  expect(init?.method??'GET').toBe('GET')
  if(url.endsWith('/sci-current-draft'))return Response.json({draft:{manuscript_id:'m1',revision:1,request_id:'w1'}})
  if(url.startsWith(requestPath+'/draft-reader'))return Response.json(detail)
  if(url===requestPath)return Response.json(liveRequest)
  if(url===requestPath+'/review-context')return Response.json({...reviewContext,reviews:[]})
  if(url.endsWith('/writing-previews/b1'))return Response.json(bundleFixture())
  return Response.json({items:[]})
 })
 vi.stubGlobal('fetch',fetcher)
 const first=render(<Paper/>)
 fireEvent.click(await screen.findByRole('button',{name:'正式审核与 Word'}))
 await screen.findByRole('region',{name:'科学核对'})
 first.unmount()
 const reopened=render(<Paper landing/>)
 await screen.findByRole('region',{name:'科学核对'})
 fireEvent.click(screen.getByRole('button',{name:'返回稿件'}))
 await screen.findByRole('region',{name:'修改对话'})
 reopened.unmount()
 render(<Paper landing/>)
 await screen.findByRole('region',{name:'修改对话'})
 expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(0)
})

const fixedWord = {...exportFixture,version_id:'v2'}
const fixedVersion = {...manuscriptFixture.versions[0],id:'v2',revision:2,parent_version_id:'v1',exports:[fixedWord]}
const adoptedHref = '下载第 2 版正式稿 Word'
function adoptedPage(version:unknown){
  const fetcher=vi.fn(async(url:string,init?:RequestInit)=>{
    if(init?.method&&init.method!=='GET')throw new Error('Unexpected write')
    if(url.startsWith(requestPath+'/draft-reader'))return Response.json({...detail,can_revise:false,can_review:false,published_revision:2})
    if(url===base+'/versions/2')return Response.json(version)
    throw new Error('Unexpected request '+url)
  })
  vi.stubGlobal('fetch',fetcher)
  render(<Paper/>)
  return fetcher
}

it('offers the downloaded adopted version first and labels the older draft separately without a write',async()=>{
  const blind={...fixedWord,id:'blind',download_url:base+'/exports/blind/download',presentation:{
    binding:{presentation_version_id:'p-old',language_view:'zh-CN',review_mode:'blind'},
    checks:[{code:'blind:images',status:'pending',message:'Images require blind review'}],
    quality:{scientific_semantic:'pending',word_wps:'pending',real_compliance:'pending'},
    blind:{known_identity_check:'passed',remaining:[],images:'pending_manual_review',exceptions:[],anonymity_verified:false}
  }}
  const pdf={...fixedWord,id:'pdf',filename:'report.pdf',download_url:base+'/exports/pdf/download'}
  const fetcher=adoptedPage({...fixedVersion,exports:[blind,pdf,fixedWord]})
  const official=await screen.findByRole('link',{name:adoptedHref})
  expect(official.getAttribute('href')).toBe(fixedWord.download_url)
  expect(screen.getAllByRole('link')[0]).toBe(official)
  expect(screen.queryByRole('region',{name:'修改对话'})).toBeNull()
  expect(screen.getByRole('region',{name:'稿件预览'})).toBeTruthy()
  expect(screen.getByRole('link',{name:'下载初稿 Word'}).getAttribute('href')).toBe(requestPath+'/draft-reader/word?revision=1')
  expect(screen.queryByRole('link',{name:'按学校模板下载 Word'})).toBeNull()
  expect(screen.getByRole('button',{name:'查看正式稿与 Word'})).toBeTruthy()
  expect(fetcher.mock.calls.map(([url,init])=>[url,init?.method??'GET'])).toEqual([
    [requestPath+'/draft-reader?revision=1','GET'],[base+'/versions/2','GET']
  ])
})

it.each([
  ['different revision',{...fixedVersion,revision:3}],
  ['different file binding',{...fixedVersion,exports:[{...fixedWord,version_id:'v3'}]}],
  ['not generated',{...fixedVersion,exports:[]}],
  ['failed output',{...fixedVersion,exports:[{...fixedWord,status:'failed',download_url:null}]}],
] as const)('keeps draft and version navigation without mislabeling an adopted file for %s',async(_,version)=>{
  const fetcher=adoptedPage(version)
  expect(await screen.findByRole('link',{name:'下载初稿 Word'})).toBeTruthy()
  await waitFor(() => expect(fetcher.mock.calls.map(([url])=>url)).toContain(base+'/versions/2'))
  expect(screen.getByRole('button',{name:'查看正式稿与 Word'})).toBeTruthy()
  expect(screen.queryByRole('link',{name:adoptedHref})).toBeNull()
  expect(fetcher.mock.calls.every(([,init])=>!init?.method||init.method==='GET')).toBe(true)
})
