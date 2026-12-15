import WritingRecordDetails,{CopyRecord} from './WritingRecordDetails'
import DetailDialog from '../../shared/components/DetailDialog'
import {useEffect,useState} from 'react'
import {useI18n} from '../../shared/i18n'
import {object,writingSkillsWorkflow,type Bundle} from './writingLiveTypes'
import {intactBundle} from './useCustomerWritingSubmit'
import type {Snapshot} from './manuscriptTypes'
import {plannedSectionTitle} from './paperPlan'
import {readingScopeName} from '../literature/evidenceApi'
import VersionLabel from '../../shared/VersionLabel'
import ReadableDetails from '../../shared/components/ReadableDetails'
const records=(value:unknown)=>Array.isArray(value)?value.filter(object):[]
// Older saved previews may still contain the provider's internal output budget.
// Keep the signed original untouched for authorization, including all customer inputs.
function publicPreview(text:string){
 try {
  const request:unknown=JSON.parse(text)
  if(!object(request)||!Object.hasOwn(request,'max_output_tokens'))return text
  delete request.max_output_tokens
  return JSON.stringify(request)
 } catch {return ''}
}
const strings=(value:unknown)=>Array.isArray(value)?value.filter((item):item is string=>typeof item==='string'):[]
const ruleLabels = new Map([
 ['sci_narrative_review','综述写作规则'],
 ['sci_research_article','研究论文写作规则'],
 ['thesis_initial_draft','毕业论文写作规则'],
])
const omittedLabels:Record<string,string>={
 attachments:'文件附件',binary_images:'图片的像素原件',local_paths:'本机文件路径',private_configuration:'私有配置',
 unselected_sources:'未选择的来源与段落',prior_reviews:'以往复核记录',school_identity:'学校与个人身份字段',
 manual_chapters:'声明、签名等人工章节',school_template:'学校模板原件',
}

function WireText({value}:{value:unknown}){
 return typeof value==='string'&&value?<p className="paper-plan-note">{value}</p>:null
}

function WireTable({columns,rows}:{columns:string[];rows:string[][]}){
 return <div className="field-table-scroll"><table className="field-table">
  <thead><tr>{columns.map((cell,index)=><th scope="col" key={index}>{cell}</th>)}</tr></thead>
  <tbody>{rows.map((row,index)=><tr key={index}>{row.map((cell,column)=><td key={column}>{cell}</td>)}</tr>)}</tbody>
 </table></div>
}

// materialsOnly: the customer one-confirmation page shows its own check and external-send notice, and names the
// base version as “第 N 版 · 时间” when it is given savedAt.
function ReadableWritingBundle({bundle,snapshot,wire,verified,failed,materialsOnly=false,savedAt}:{bundle:Bundle;snapshot:Snapshot;wire:unknown;verified:boolean;failed:boolean;materialsOnly?:boolean;savedAt?:string}){
 const {t}=useI18n()
 type View='content'|'omitted'|'request'|'rules'
 const [view,setView]=useState<View>('content')
 const contract=bundle.execution_contract
 const skill=object(contract)?contract.skills_snapshot:null
 const ruleLabel=ruleLabels.get(writingSkillsWorkflow(bundle) ?? '')
 const rules=ruleLabel&&verified&&object(skill)&&skill.schema_version===1&&typeof skill.instructions==='string'&&skill.instructions
  &&object(wire)&&typeof wire.instructions==='string'&&wire.instructions.includes(skill.instructions)?skill.instructions:null
 const views:Array<[View,string]>=[['content','发送内容'],['omitted','未外发材料清单']]
 if(rules&&ruleLabel)views.push(['rules',ruleLabel])
 if(!materialsOnly)views.push(['request','外发请求预览'])
 const activeView=view==='rules'&&!rules?'content':view
 const rawInput=object(wire)?wire.input:undefined
 const content=records(records(rawInput)[0]?.content)
 const imageCount=content.filter(part=>part.type==='input_image').length
 let input:Record<string,unknown>=object(rawInput)?rawInput:{}
 const inputText=content.find(part=>part.type==='input_text')?.text
 if(typeof inputText==='string'){
  try{const decoded:unknown=JSON.parse(inputText);if(object(decoded))input=decoded}catch{/* Leave unreadable material empty. */}
 }
 const headings=new Map<string,string>()
 for(const section of records(input.article_structure))if(typeof section.id==='string'&&typeof section.heading==='string')headings.set(section.id,section.heading)
 for(const section of records(input.chapters))if(typeof section.alias==='string'&&typeof section.title==='string')headings.set(section.alias,section.title)
 const sectionTitle=(id:unknown)=>typeof id==='string'?(headings.get(id)??plannedSectionTitle(snapshot,id)):undefined
 const targetIds=object(input.writing_scope)?strings(input.writing_scope.output_section_ids):typeof input.target_section==='string'?[input.target_section]:[...headings.keys()]
 const names=targetIds.map(sectionTitle).filter((name):name is string=>!!name)
 const chapterPlan=object(input.chapter_plan) && input.chapter_plan.version===1 ? input.chapter_plan : null
 const steps=records(chapterPlan?.steps)
 const corrections=bundle.execution_contract?.max_corrections
 const keywords=strings(input.keywords)
 const sources=records(input.sources)
 const sourceLabels=new Map(snapshot.sources.map(source=>[source.id,source.label]))
 const notes=records(input.paper_notes).filter(note=>typeof note.text==='string')
 const evidence=records(input.evidence).filter(item=>typeof item.quote==='string')
 const sharedReferences=new Map(records(input.bibliography).map(item=>[item.alias,item]))
 const paragraphs=records(input.context).filter(section=>records(section.paragraphs).length)
 const illustrations=records(input.illustrations)
 const shownText=new Set([
  ...paragraphs.flatMap(section=>records(section.paragraphs).map(paragraph=>paragraph.text)),
  ...notes.map(note=>note.text),
  ...illustrations.flatMap(item=>[item.title,item.caption,...records(item.panels).map(panel=>panel.description)]),
 ])
 const additionalText=[...new Set(records(input.numeric_context)
  .filter(item=>item.origin==='user_provided'&&typeof item.text==='string'&&!shownText.has(item.text))
  .map(item=>String(item.text)))]
 const omitted=strings(bundle.omitted_manifest).filter(key=>Object.hasOwn(omittedLabels,key))
 const customerTitle=materialsOnly&&savedAt!==undefined
 return <section aria-label={t(materialsOnly?'本次写作材料':'外发内容预览')}>
  {!materialsOnly&&<h4>{t('外发内容预览')}</h4>}
  <p>{snapshot.title} · {customerTitle?<VersionLabel revision={bundle.request_json.base_revision} savedAt={savedAt}/>:t('固定版本 {number}',{number:bundle.request_json.base_revision})}</p>
  {!materialsOnly&&<><p role={failed?'alert':'status'}>{t(failed?'发送材料未通过完整性核对，无法授权或执行。':verified?'已核对发送材料。此次预览未调用模型。':'正在核对发送材料……')}</p>
  <p>{t('模型')} {bundle.policy_json.model}</p>
  <p>{t('授权并提交后，后台响应会由模型服务商保存。')}</p></>}
  <nav className="manuscript-view-nav" aria-label={t('发送材料视图')}>
   {views.map(([id,label])=><button type="button" key={id} aria-pressed={activeView===id} onClick={()=>setView(id)}>{t(label)}</button>)}
  </nav>
  {activeView==='omitted'&&<ul>{omitted.map(key=><li key={key}>{t(omittedLabels[key])}</li>)}</ul>}
  {activeView==='request'&&<CopyRecord label={t('复制外发请求预览')} text={publicPreview(bundle.wire_json)}/>}
  {activeView==='rules'&&<pre className="paper-plan-note" style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{rules}</pre>}
  {activeView==='content'&&<>
  {imageCount>0&&<p>{t('本次会随写作材料发送 {count} 张图片。',{count:imageCount})}</p>}
  {steps.length>0 ? <details>
    <summary>{t('分章写作计划 · {count} 步',{count:steps.length})}</summary>
    <ol>{steps.map((step,i)=><li key={i}>
      {strings(step.aliases).map(sectionTitle).join('、')}{typeof step.part==='number' && typeof step.parts==='number' &&
        <> · {t('第 {part}/{parts} 段',{part:step.part,parts:step.parts})}</>}{typeof step.target==='number' &&
        <> · {t(chapterPlan?.unit==='words' ? '{count} 词':'{count} 个汉字',{count:step.target})}</>}
    </li>)}</ol>
    {steps.some(step=>step.kind==='abstracts') && <p>{t('系统根据已完成的正文撰写摘要。')}</p>}
    {typeof corrections==='number' && corrections>0 && <p>{t('生成整稿时最多自动修正 {count} 次，自动修正不额外扣减额度。',{count:corrections})}</p>}
  </details> : names.length>0&&<p><strong>{t('写作章节')}</strong> · {names.join(' · ')}</p>}
  {keywords.length>0&&<p><strong>{t('关键词')}</strong> · {keywords.join(' · ')}</p>}
  {typeof input.research_topic==='string'&&input.research_topic&&input.research_topic!==snapshot.title&&
    <><h5>{t('研究主题')}</h5><WireText value={input.research_topic}/></>}
  {typeof input.instructions==='string'&&input.instructions&&<p className="paper-plan-note"><strong>{t('写作要求')}</strong> · {input.instructions}</p>}
  {typeof input.acknowledgements==='string'&&input.acknowledgements&&<><h5>{t('致谢')}</h5><WireText value={input.acknowledgements}/></>}
  {paragraphs.length>0&&<section><h5>{t('将发送的原稿与方法段落')}</h5>
   {paragraphs.map((section,index)=><article key={index}>
    <h6>{sectionTitle(section.id)??t('正文')}</h6>
    {records(section.paragraphs).map((paragraph,position)=><WireText key={position} value={paragraph.text}/>)}
   </article>)}
  </section>}
  {sources.length>0&&<section><h5>{t('已选来源')}</h5>
   {sources.map((source,index)=>{
    const label=typeof source.alias==='string'?sourceLabels.get(bundle.local_manifest.sources[source.alias]):undefined
    const facts=records(source.facts),labels=records(source.labels),methods=records(source.methods)
    return <article key={index}>
     <h6>{label??t('来源 {number}',{number:index+1})}</h6>
     {records(source.result_tables).map((table,position)=><details key={position}>
       <summary>{t('结果表 {number}',{number:position+1})}{typeof table.worksheet_name==='string' && <> · {table.worksheet_name}</>}</summary>
       <WireTable columns={strings(table.columns)} rows={Array.isArray(table.rows)?table.rows.map(strings):[]}/>
     </details>)}
     <WireText value={source.report_text}/>
     {source.report_text_truncated===true&&<p>{t('发送的是固定报告摘录。')}</p>}
     <WireText value={source.document_excerpt}/>
     {source.document_excerpt_truncated===true&&<p>{t('本次仅发送该文档的部分正文。')}</p>}
     {methods.map((method,position)=><div key={position}>
      <WireText value={method.title}/><WireText value={method.description}/>
      {method.parameters!==undefined&&<><strong>{t('方法参数')}</strong><ReadableDetails readerView value={method.parameters}/></>}
      {method.software!==undefined&&<><strong>{t('软件')}</strong><ReadableDetails readerView value={method.software}/></>}
     </div>)}
     {labels.map((item,position)=><WireText key={position} value={item.value}/>)}
     {facts.length>0&&<WireTable columns={[t('数值位置'),t('数值')]} rows={facts.map((fact,position)=>[
      typeof fact.label==='string'&&fact.label?fact.label:t('数值 {number}',{number:position+1}),String(fact.value??''),
     ])}/>}
     {[...strings(source.gaps),...strings(source.warnings)].map((value,position)=><WireText key={position} value={value}/>)}
    </article>
   })}
  </section>}
  {additionalText.length>0&&<section><h5>{t('将发送的补充方法与结果')}</h5>
   {additionalText.map(value=><WireText key={value} value={value}/>)}
  </section>}
  {notes.length>0&&<><h5>{t('已选的写作材料')}</h5>{notes.map((note,index)=><article key={index}>{sectionTitle(note.section_id)&&<strong>{sectionTitle(note.section_id)}</strong>}<p className="paper-plan-note">{String(note.text)}</p></article>)}</>}
  {illustrations.length>0&&<section><h5>{t('将发送的图表文字与数值')}</h5>
   {illustrations.map((item,index)=><article key={index}>
    <h6>{t(item.kind==='table'?'表':'图')} {String(item.number??'')} {sectionTitle(item.section_id)}</h6>
    <WireText value={item.title}/><WireText value={item.caption}/>
    {item.kind==='table'?<WireTable columns={strings(item.columns)} rows={Array.isArray(item.rows)?item.rows.map(strings):[]}/>:<>
     {records(item.panels).map((panel,position)=><p key={position} className="paper-plan-note"><strong>{String(panel.label??'')}</strong> {String(panel.description??'')}</p>)}
    </>}
   </article>)}
  </section>}
  <h5>{t('已选引用证据')}</h5>{evidence.length?evidence.map((item,index)=>{
   const bibliography=object(item.bibliography)?item.bibliography:sharedReferences.get(item.reference_alias)??{}
   const reference=[...strings(bibliography.authors),bibliography.journal,bibliography.year,bibliography.doi].filter(Boolean).join(' · ')
   return <article key={index}>
    {typeof bibliography.title==='string'&&<strong>{bibliography.title}</strong>}
    <WireText value={reference}/><blockquote>{String(item.quote)}</blockquote>{typeof item.reading_scope==='string'&&<p>{t(readingScopeName(item.reading_scope))}</p>}
   </article>
  }):<p>{t('未选择已核验的引用证据。')}</p>}
  </>}
 </section>
}

export default function WritingBundlePreview({bundle,onVerified,customerThesis=false,readableSnapshot,materialsOnly=false,savedAt}:{bundle:Bundle;onVerified?:(sha:string)=>void;customerThesis?:boolean;readableSnapshot?:Snapshot;materialsOnly?:boolean;savedAt?:string}){
 const {t}=useI18n(),[verified,setVerified]=useState(false),[failed,setFailed]=useState(false)
 useEffect(()=>{
  let current=true
  void intactBundle(bundle).then(matches=>{
   if(!current)return
   setVerified(matches)
   setFailed(!matches)
   if(matches)onVerified?.(bundle.bundle_sha256)
  })
  return()=>{current=false}
 },[bundle,onVerified])
 const preview=publicPreview(bundle.wire_json)
 let wire:unknown;try{wire=JSON.parse(preview);if(object(wire)&&typeof wire.input==='string')wire={...wire,input:JSON.parse(wire.input)}}catch{wire=null}
 function download(){const url=URL.createObjectURL(new Blob([preview],{type:'application/json;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download=`writing-preview-${bundle.id}.json`;link.click();URL.revokeObjectURL(url)}
 const [reviewView,setReviewView]=useState<'wire'|'raw'|'omitted'>('wire')
 const reviewViews=[
  ['wire','逐项查看外发材料与响应格式',<ReadableDetails readerView key="wire" value={wire}/>],
  ['raw','外发请求预览',<CopyRecord key="raw" label={t('复制外发请求预览')} text={preview}/>],
  ['omitted','未外发材料清单',<ReadableDetails readerView key="omitted" value={bundle.omitted_manifest}/>],
 ] as const
 if(readableSnapshot)return <ReadableWritingBundle bundle={bundle} snapshot={readableSnapshot} wire={wire} verified={verified} failed={failed} materialsOnly={materialsOnly} savedAt={savedAt}/>
 return <section aria-label={t('外发内容预览')}><h4>{t('外发内容预览')}</h4><p>{t('基础版本')} {bundle.request_json.base_revision} · {t(bundle.request_json.output_language==='zh-CN'?'中文':'英文')} · {bundle.wire_bytes} {t('字节')}</p>
  <WritingRecordDetails title={t('核对预览版本')} items={[{label:t('稿件'),id:bundle.manuscript_id},{label:t('外发内容预览'),id:bundle.id,digest:bundle.wire_sha256}]}/><p role={failed?'alert':'status'}>{t(failed?'外发预览校验失败，无法授权或执行。':verified?'已核对预览字节数和摘要。':'正在核对外发预览……')}</p><p>{bundle.policy_json.model}</p><p><code>https://api.openai.com/v1/responses</code></p><p>{t('固定官方端点；服务等级 default；无工具；不自动重试 POST。后台响应由供应商保存。账户模型可用性未验证。')}</p>{customerThesis?<>
  <nav className="manuscript-view-nav" aria-label={t('外发内容预览')}>{reviewViews.map(([key,label])=><button key={key} type="button" aria-pressed={reviewView===key} onClick={()=>setReviewView(key)}>{t(label)}</button>)}</nav>
  {reviewViews.find(([key])=>key===reviewView)?.[2]}
 </>:reviewViews.map(([key,label,content])=><DetailDialog key={key} title={t(label)} trigger={t(label)}>{content}</DetailDialog>)}
 <button type="button" disabled={!verified} onClick={download}>{t('下载外发预览')}</button></section>
}
