import {cleanup, fireEvent, render, screen, within} from '@testing-library/react'
import {afterEach, expect, it, vi} from 'vitest'
import {useState} from 'react'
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

function Paper({view='writing', thesis=true}:{view?:string;thesis?:boolean}) {
  const [params, setParams] = useState(() => new URLSearchParams({manuscript:'m1', revision:'1', writingRequest:'w1', view}))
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
  expect((await screen.findByRole('link',{name:'按学校模板下载 Word'})).getAttribute('href')).toBe(requestPath+'/draft-reader/word?revision=1')
  expect(fetcher.mock.calls.some(([url])=>url.endsWith('/review-context'))).toBe(false)
  fireEvent.click(screen.getByRole('button',{name:'正式审核与 Word'}))
  expect(await screen.findByRole('region',{name:'科学核对'})).toBeTruthy()
  expect(screen.getByRole('link',{name:'下载工作稿 Word'}).getAttribute('href')).toBe(requestPath+'/draft-reader/word?revision=1')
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
  expect(within(area).getByRole('link',{name:'下载工作稿 Word'}).getAttribute('href')).toBe(requestPath+'/draft-reader/word?revision=1')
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
