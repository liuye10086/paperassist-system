import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react'
import {afterEach, expect, it, vi} from 'vitest'
import CustomerThesisRequirements, {ThesisTemplateOrganizer} from './CustomerThesisRequirements'
import {thesisBasicsDraft, type ThesisRequirements} from './thesisProjectRequirements'

const requirements: ThesisRequirements = {revision:2, language:'zh-CN',school:'示例大学',education_level:'硕士',
  title:'运动成绩分析',keywords:['cohort','training','performance','sports'],template:{name:'体育学模板',confirmation_id:'school1',
    source_file:{file_id:'template-word',filename:'学校模板.docx'},
    chapters:[{id:'methods',title:'研究方法',level:1},{id:'results',title:'研究结果',level:1},
      {id:'discussion',title:'讨论',level:1}]},
  sections:[{chapter_id:'methods',purpose:'materials_and_methods',content:'先说明入组要求。'}]}
const common = {projectId:'p1',registerLeaveGuard:vi.fn(() => () => {})}
it('distinguishes the capped school draft from the complete thesis and saves a shorter draft', async () => {
  const target = {scope:'body' as const,unit:'characters' as const,language:'zh-CN' as const,minimum:null,maximum:15000,
    school_minimum:30000,school_maximum:null,source_kind:'draft' as const,source:'初稿上限',draft_body_maximum:15000,
    reference_requirements:[{scope:'body' as const,language:'zh-CN' as const,unit:'characters' as const,minimum:30000,
      maximum:null,source_kind:'school' as const,source:'GS501 正文条款'}]}
  const state = {...requirements,thesis_type:'empirical' as const,length_default:target,length_target:target,length_override:null}
  const writes = serve(state)
  const page = render(<ThesisTemplateOrganizer {...common} onOpenTemplate={vi.fn()}/>)
  expect(await screen.findByText(/GS501 正文条款/)).toBeTruthy()
  expect(screen.getByText(/学校完整论文要求/)).toBeTruthy()
  expect(screen.getByText(/最多 15000/)).toBeTruthy()
  page.unmount()
  render(<CustomerThesisRequirements {...common} onLanguageChanged={vi.fn()}/>)
  fireEvent.click(await screen.findByRole('button',{name:'编辑资料'}))
  const upper = screen.getByRole('spinbutton',{name:'篇幅上限'})
  expect(upper).toHaveProperty('value','15000')
  fireEvent.change(upper,{target:{value:'11000'}})
  fireEvent.click(screen.getByRole('button',{name:'保存并继续 上传资料'}))
  await waitFor(()=>expect(writes()[0]?.basics.length_override).toEqual({minimum:null,maximum:11000}))
})
it('prefills English word counts when switching a project with a custom Chinese length', async () => {
  const chinese = {scope:'body',unit:'characters',language:'zh-CN',minimum:10000,maximum:15000,
    source_kind:'product',source:'产品建议',draft_body_maximum:15000}
  const custom = {minimum:11000,maximum:13000}
  const english = {...chinese,unit:'words',language:'en',minimum:5000,maximum:7500,draft_body_maximum:7500}
  const project = {...requirements,length_default:chinese,length_target:{...chinese,...custom},length_override:custom}
  const api = vi.fn(async (url:string,init?:RequestInit) => {
    if (url.startsWith('/api/v1/projects/thesis-length-suggestion?')) return Response.json(english)
    return Response.json(init?.method === 'PUT' ? {...project,language:'en',length_override:null,
      length_default:english,length_target:english,revision:3} : project)
  })
  vi.stubGlobal('fetch',api)
  render(<CustomerThesisRequirements {...common} onLanguageChanged={vi.fn()}/>)
  fireEvent.click(await screen.findByRole('button',{name:'编辑资料'}))
  const upper = screen.getByRole('spinbutton',{name:'篇幅上限'})
  expect(upper).toHaveProperty('value','13000')
  fireEvent.change(screen.getByRole('combobox',{name:'论文语种'}),{target:{value:'en'}})
  await waitFor(()=>expect(upper).toHaveProperty('value','7500'))
  fireEvent.click(screen.getByRole('button',{name:'保存并继续 上传资料'}))
  await waitFor(()=>expect(api.mock.calls.find(([,init])=>init?.method==='PUT')).toBeTruthy())
  const put = api.mock.calls.find(([,init])=>init?.method==='PUT')!
  expect(JSON.parse(String(put[1]?.body))).toMatchObject({language:'en',basics:{length_override:null}})
})
function serve(input:ThesisRequirements) {
  let saved = structuredClone(input)
  const api = vi.fn(async (url:string, init?:RequestInit) => {
    if (url !== '/api/v1/projects/p1/thesis-requirements') throw new Error(url)
    if (init?.method === 'PUT') {
      const update = JSON.parse(String(init.body))
      saved = {...saved,...update.basics,language:update.language,revision:saved.revision+1,
        sections:update.chapter_plan?.sections ?? saved.sections}
    }
    return Response.json(saved)
  })
  vi.stubGlobal('fetch',api)
  return () => api.mock.calls.flatMap(([, init]) => init?.method === 'PUT' ? [JSON.parse(String(init.body))] : [])
}
afterEach(() => {cleanup();vi.unstubAllGlobals();sessionStorage.clear()})

it.each([true,false])('saves just the thesis basics and continues to uploads with or without a school template (%s)', async adopted => {
  const writes = serve({...requirements,template:adopted ? requirements.template : null})
  const next = vi.fn()
  render(<CustomerThesisRequirements {...common} onLanguageChanged={vi.fn()} onContinue={next}/>)
  const edit = await screen.findByRole('button',{name:'编辑资料'})
  expect(within(edit.closest('header')!).getByRole('heading',{name:'毕业论文需求'})).toBeTruthy()
  fireEvent.click(edit)
  expect(screen.queryByRole('button',{name:/学校模板/})).toBeNull()
  expect(screen.queryByRole('group',{name:'材料与方法章节'})).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'保存并继续 上传资料'}))
  await waitFor(() => expect(next).toHaveBeenCalledOnce())
  expect(writes()).toEqual([{basics:{title:requirements.title,school:requirements.school,education_level:'硕士',keywords:['cohort','training','performance','sports']},
    language:'zh-CN',expected_revision:2,expected_language:'zh-CN'}])
})
it('shows the adopted original and saves content directly from its chapters', async () => {
  const writes = serve(requirements)
  const open = vi.fn(), notifyMaterials = vi.fn()
  render(<ThesisTemplateOrganizer {...common} onOpenTemplate={open} onSectionsSaved={notifyMaterials}/>)
  fireEvent.click(await screen.findByRole('button',{name:'更换模板'}))
  expect(open).toHaveBeenCalledWith(true)
  expect(screen.getByRole('link',{name:'下载模板原件'}).getAttribute('href')).toBe('/api/v1/projects/p1/files/template-word/download')
  expect(notifyMaterials).not.toHaveBeenCalled()
  expect(screen.queryByRole('button',{name:'编辑资料'})).toBeNull()
  const outline = within(screen.getByRole('navigation',{name:'模板目录'}))
  expect(screen.getByRole('textbox',{name:'章节内容'})).toHaveProperty('value','先说明入组要求。')
  fireEvent.click(outline.getByRole('button',{name:'研究结果'}))
  fireEvent.change(screen.getByRole('textbox',{name:'章节内容'}),{target:{value:'报告组间差异。'}})
  fireEvent.click(outline.getByRole('button',{name:'讨论'}))
  fireEvent.change(screen.getByRole('textbox',{name:'章节内容'}),{target:{value:'讨论样本来源的局限。'}})
  fireEvent.click(screen.getByRole('button',{name:'保存章节内容'}))
  expect((await screen.findByRole('status')).textContent).toContain('章节内容已保存。')
  expect(notifyMaterials).toHaveBeenCalledOnce()
  expect(writes()).toEqual([{basics:{title:requirements.title,school:requirements.school,education_level:'硕士',keywords:['cohort','training','performance','sports']},
    language:'zh-CN',expected_revision:2,expected_language:'zh-CN',
    chapter_plan:{confirmation_id:'school1',sections:[...requirements.sections,{chapter_id:'results',purpose:'results',content:'报告组间差异。'},
      {chapter_id:'discussion',purpose:'discussion',content:'讨论样本来源的局限。'}]}}])
  expect(screen.queryByRole('button',{name:/下一步/})).toBeNull()
})
it('offers the upload entry only in the organizer until a template is adopted', async () => {
  serve({...requirements,template:null,sections:[]})
  const open = vi.fn()
  render(<ThesisTemplateOrganizer {...common} onOpenTemplate={open}/>)
  fireEvent.click(await screen.findByRole('button',{name:'上传学校模板'}))
  expect(open).toHaveBeenCalledWith(false)
  expect(screen.queryByRole('navigation',{name:'模板目录'})).toBeNull()
})
it('displays the automatic contents page in the outline with its editing disabled', async () => {
  serve({...requirements,template:{...requirements.template!,chapters:[
    {id:'toc',title:'目  录',level:1},...requirements.template!.chapters,
  ]}})
  render(<ThesisTemplateOrganizer {...common} onOpenTemplate={vi.fn()}/>)
  fireEvent.click(await screen.findByRole('button',{name:/目\s*录/}))
  expect(screen.getByRole('textbox',{name:'章节内容'})).toHaveProperty('readOnly',true)
  expect(screen.getByRole('button',{name:'保存章节内容'})).toHaveProperty('disabled',true)
})
it.each(['customer-thesis-requirements','customer-thesis-chapter-requirements'])('preserves pending chapter edits across a successful basics save (%s)', async scope => {
  const writes = serve(requirements), next = vi.fn()
  const sections = [{...requirements.sections[0], content:'上次尚未保存的研究设计。'}]
  sessionStorage.setItem('paperassist.research-draft.v1:anonymous:p1:' + scope,JSON.stringify({
    revision:2,expectedLanguage:'zh-CN',confirmationId:'school1',basics:thesisBasicsDraft(requirements),sections,
  }))
  const first = render(<CustomerThesisRequirements {...common} onLanguageChanged={vi.fn()} onContinue={next}/>)
  if (scope === 'customer-thesis-chapter-requirements') fireEvent.click(await screen.findByRole('button',{name:'编辑资料'}))
  fireEvent.click(await screen.findByRole('button',{name:'保存并继续 上传资料'}))
  await waitFor(() => expect(next).toHaveBeenCalledOnce())
  expect(writes()[0].chapter_plan).toBeUndefined()
  first.unmount()
  render(<ThesisTemplateOrganizer {...common} onOpenTemplate={vi.fn()}/>)
  expect(await screen.findByRole('textbox',{name:'章节内容'})).toHaveProperty('value',sections[0].content)
  fireEvent.click(screen.getByRole('button',{name:'保存章节内容'}))
  await waitFor(() => expect(writes()).toHaveLength(2))
  expect(writes()[1]).toMatchObject({expected_revision:3,chapter_plan:{confirmation_id:'school1',sections}})
})
