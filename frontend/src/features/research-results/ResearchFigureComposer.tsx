import DelayedStatus from '../../shared/components/DelayedStatus'
import {useListResult} from '../../shared/hooks/useListResult'
import PagedList from '../../shared/components/PagedList'
import {factLocationLabel} from './factLabels'
import {hasPendingResult,useResultSelection} from './resultPending'
import type {WritingSource} from '../projects/projectNavigation'
import ReadableDetails from '../../shared/components/ReadableDetails'
import ResearchSourceChanges from './ResearchSourceChanges'
import ManuscriptImage from '../manuscripts/ManuscriptImage'
import useResearchCompletion from './useResearchCompletion'
import {useEffect,useEffectEvent,useState} from 'react'
import {useI18n} from '../../shared/i18n'
import {projectBase,useResearchRead,RESEARCH_LOADING_MESSAGE,RESEARCH_TIMEOUT_MS} from './api'
import type {Figure,FigureConfig,Page,Source,Catalog,Member} from './contracts'
import ResearchSources from './ResearchSources'
import useResearchDraft from './useResearchDraft'
import useResearchOperation from './useResearchOperation'
import {OperationStatus,Paging,Members,TaskStatus} from './ResearchShared'
import useDraftLeaveGuard,{type RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import {sourceKey,selectionOnly} from './state'
import {resultFileName} from '../bioinformatics/bioPresentation'
const initial=():FigureConfig=>({expected_revision:0,mode:'reuse',panels:[],title:'',caption:'',caption_fact_ids:[],caption_sources:[],language:'zh-CN',figure_language:'original',width_mm:180,dpi:300,columns:2,background:'#ffffff',margin_mm:3,font_size_pt:10,formats:['png','tiff']})
export default function ResearchFigureComposer({projectId,active,selectedId:incomingId,onSelect,onWriting,readerView=false,registerLeaveGuard}:{projectId:string;active:boolean;selectedId:string;onSelect:(id:string)=>void;onWriting?:(source:WritingSource)=>void;readerView?:boolean;registerLeaveGuard?:RegisterLeaveGuard}){
 const selectedId=useResultSelection(projectId,'figure',incomingId,active)
 const{t,locale}=useI18n(),base=projectBase(projectId),[page,setPage]=useState(1);const list=useResearchRead<Page<Figure>>(`${base}/research-figures?page=${page}&page_size=20`,active,v=>v.items.some(f=>['queued','running'].includes(f.task.status))),detail=useResearchRead<Figure>(selectedId?`${base}/research-figures/${selectedId}`:'',active&&!!selectedId,v=>['queued','running'].includes(v.task.status))
 const [editingId,setEditingId]=useState(()=>hasPendingResult(projectId,'figure',selectedId||'new')?selectedId||'new':''),[editorBlocked,setEditorBlocked]=useState(false),[editorRoute,setEditorRoute]=useState(selectedId),[detailPanel,setDetailPanel]=useState('preview')
 if(editorRoute!==selectedId){setEditorRoute(selectedId);setEditingId(hasPendingResult(projectId,'figure',selectedId||'new')?selectedId||'new':'')}
 const current=detail.data?.id===selectedId?detail.data:null,editing=!!selectedId&&editingId===selectedId&&!!current
 const creating=!selectedId&&editingId==='new',listing=!selectedId&&!creating
 const displayed=useListResult(list,active&&listing,base)
 const back=()=>{setEditingId('');onSelect('')}
 return <section hidden={!active} className="research-panel result-module"><header className="result-panel-heading"><h2>{t('研究单图与组图')}</h2><div>{listing?<><button type="button" onClick={()=>{list.refresh();detail.refresh()}}>{t('刷新图版本')}</button><button type="button" className="button-primary" onClick={()=>setEditingId('new')}>{t('新建研究图')}</button></>:<button type="button" disabled={editorBlocked} onClick={back}>{t('返回图版本列表')}</button>}</div></header>
 {listing&&<div className="result-module-body">{list.error&&<p role="alert">{t(list.error)}</p>}{list.loading&&!displayed&&<DelayedStatus>{t(RESEARCH_LOADING_MESSAGE)}</DelayedStatus>}{displayed&&!displayed.items.length&&<p className="summary-empty">{t('暂无研究图，可复用已有图像创建。')}</p>}<ul className="research-version-list" aria-busy={list.loading} inert={displayed!==list.data}>{displayed?.items.map(f=><li key={f.id}><button type="button" onClick={()=>{onSelect(f.id);setEditingId('');setDetailPanel('preview')}}>{f.config.title||t('研究图')}{readerView?f.task.updated_at&&' · '+new Date(f.task.updated_at).toLocaleString(locale):' · v'+f.revision} · {t(({queued:'待执行',running:'运行中',succeeded:'已完成',failed:'执行失败'} as Record<string,string>)[f.task.status]??f.task.status)}</button></li>)}</ul>{displayed&&<Paging page={displayed.page} total={displayed.total} size={20} onPage={setPage}/>}</div>}
 {selectedId&&detail.loading&&!current&&<DelayedStatus>{t(RESEARCH_LOADING_MESSAGE)}</DelayedStatus>}{selectedId&&detail.error&&<p role="alert">{t(detail.error)} <button type="button" onClick={detail.refresh}>{t('重新读取')}</button></p>}
 {current&&!editing&&<article className="research-result-detail result-detail-workspace"><header className="result-panel-heading"><h3>{current.config.title}{readerView?current.task.updated_at&&' · '+new Date(current.task.updated_at).toLocaleString(locale):' · v'+current.revision}</h3><div>{onWriting&&current.task.status==='succeeded'&&<button type="button" onClick={()=>onWriting({kind:'research_figure_version',id:current.id})}>{t('用于写作')}</button>}<button type="button" onClick={()=>setEditingId(selectedId)}>{t('以此版本另存新图版本')}</button></div></header><TaskStatus projectId={projectId} task={current.task}/>
 <nav className="result-view-tabs" aria-label={t('研究图详情视图')}>{[['preview','图像预览'],['downloads','下载文件'],['sources','来源与参数']].map(([key,label])=><button type="button" key={key} aria-pressed={detailPanel===key} onClick={()=>setDetailPanel(key)}>{t(label)}</button>)}</nav>
 <div className="result-module-body" hidden={detailPanel!=='preview'}><p>{current.config.caption}</p><p>{t('图注语言')} {current.config.language} · {t('图内语言')} {current.config.figure_language}</p>{current.members.filter(m=>m.role==='figure'&&m.format==='png').map(m=><ManuscriptImage key={m.id} url={m.download_url} title={current.config.title} timeoutMs={RESEARCH_TIMEOUT_MS}/>)}</div>
 <div className="result-module-body" hidden={detailPanel!=='downloads'}><Members items={current.members} title={readerView?current.config.title||t("分析图件"):undefined}/></div>
 <div className="result-module-body" hidden={detailPanel!=='sources'}>{current.manifest&&<section className="research-detail-block"><h4>{t('实际尺寸、有效 DPI 与语言例外')}</h4><ReadableDetails value={current.manifest} readerView={readerView}/></section>}<ResearchSourceChanges readerView={readerView} key={current.id} projectId={projectId} sources={[...current.config.panels.map(p=>p.source),...current.config.caption_sources]}/><ol>{current.config.panels.map((p,i)=><li key={i}>{p.label}{p.source.source_kind==='bio_figure_version'&&<a href={`#project=${encodeURIComponent(projectId)}&section=analysis&view=bio-figure&figure=${encodeURIComponent(p.source.source_id)}`}>{t('打开原生信单图配置并重绘')}</a>}</li>)}</ol></div></article>}
 {(creating||editing&&current)&&<FigureEditor readerView={readerView} onBlockedChange={setEditorBlocked} key={editing?current!.id:'new'} projectId={projectId} active={active} existing={editing?current:null} registerLeaveGuard={registerLeaveGuard} onSaved={id=>{list.refresh();onSelect(id);setEditingId('');setDetailPanel('preview')}}/>}</section>
}

function FigureEditor({projectId,active,readerView,existing,onSaved,registerLeaveGuard,onBlockedChange}:{projectId:string;active:boolean;readerView:boolean;existing:Figure|null;onSaved:(id:string)=>void;registerLeaveGuard?:RegisterLeaveGuard;onBlockedChange:(blocked:boolean)=>void}){
 const{t}=useI18n(),base=projectBase(projectId),[draft,setDraft]=useResearchDraft<FigureConfig>(projectId,`figure:${existing?.id??'new'}`,()=>existing?{...existing.config,root_id:existing.root_id,expected_revision:existing.revision,panels:existing.config.panels.map(p=>({...p,source:selectionOnly(p.source)})),caption_sources:existing.config.caption_sources.map(selectionOnly)}:initial()),[catalogs,setCatalogs]=useState<Catalog[]>([]),operation=useResearchOperation<Figure>(projectId,'figure',existing?.id??'new');const change=(p:Partial<FigureConfig>)=>setDraft(d=>({...d,...p}));const facts=catalogs.flatMap(c=>c.facts)
 useEffect(()=>{onBlockedChange(operation.busy||operation.unknown||hasPendingResult(projectId,'figure',existing?.id??'new'));return()=>onBlockedChange(false)},[operation.busy,operation.unknown,onBlockedChange,projectId,existing?.id])
 useResearchCompletion(operation.value?.id??operation.found?.id,onSaved);useDraftLeaveGuard(registerLeaveGuard,JSON.stringify(draft)!==JSON.stringify(existing?{...existing.config,root_id:existing.root_id,expected_revision:existing.revision,panels:existing.config.panels.map(p=>({...p,source:selectionOnly(p.source)})),caption_sources:existing.config.caption_sources.map(selectionOnly)}:initial()),operation.busy||operation.unknown)
 function panels(sources:Source[]){change({panels:sources.map((s,i)=>draft.panels.find(p=>sourceKey(p.source)===sourceKey(s))??{source:s,member_key:null,label:draft.mode==='composite'?String.fromCharCode(65+i):'',note:''})})}
 const [step,setStep]=useState(0)
 const [settings,setSettings]=useState('caption')
 const [members,setMembers]=useState<Record<string,string[]>>({})
 const retiredPdf=(draft.formats as string[]).includes('pdf')
 const wrong=draft.mode==='reuse'?draft.panels.length!==1:draft.panels.length<2||draft.panels.length>6
 const missingImage=draft.panels.some(({source,member_key})=>{
  if(!memberRoute(source))return false
  const keys=members[sourceKey(source)]
  return !keys||(member_key?!keys.includes(member_key):keys.length!==1)
 })
 const locked=operation.busy||operation.unknown||!operation.valid||!active
 const title=draft.title.trim()||t(draft.mode==='reuse'?'研究图':'研究组图')
 const labels=draft.panels.map(panel=>panel.label).filter(Boolean)
 const invalidLabels=labels.some(label=>!/^[A-Za-z0-9]+$/.test(label))||new Set(labels).size!==labels.length
 const incomplete=wrong||missingImage||invalidLabels
 const invalidLayout=draft.width_mm<85||draft.width_mm>240||draft.margin_mm<0||draft.margin_mm>20||
  !Number.isInteger(draft.font_size_pt)||draft.font_size_pt<6||draft.font_size_pt>24||!draft.formats.length
 function generate(){
  const url=existing?`${base}/research-figures/${existing.root_id}/versions`:`${base}/research-figures`
  void operation.submit(url,{...draft,title})
 }
 function move(index:number,delta:number){const panels=[...draft.panels];[panels[index],panels[index+delta]]=[panels[index+delta],panels[index]];change({panels})}
 return <div className="project-form research-result-editor result-editor-workspace"><nav className="result-view-tabs" aria-label={t('研究图制作顺序')}>{['选择图像','图注与排版'].map((label,index)=><button type="button" key={label} aria-current={step===index?'step':undefined} disabled={locked||index>0&&incomplete} onClick={()=>setStep(index)}>{index+1}. {t(label)}</button>)}</nav><div className="result-editor-body"><fieldset disabled={locked}><div hidden={step!==0}><div className="result-basic-fields"><label>{t('排版模式')}<select value={draft.mode} onChange={e=>change({mode:e.target.value as FigureConfig['mode']})}><option value="reuse">{t('复用一个固定图')}</option><option value="composite">{t('组合 2–6 个面板')}</option></select></label></div><ResearchSources readerView={readerView} title="图像来源" previewable={false} projectId={projectId} active={active} allowedKinds={['analysis_run','bio_figure_version','original_file','research_figure_version','bio_insight_result_version','bio_insight_result_member']} value={draft.panels.map(p=>p.source)} onChange={panels}/><ol>{draft.panels.map((p,index)=><li key={sourceKey(p.source)}><h4>{t('图像 {number}',{number:index+1})}</h4>{draft.mode==='composite'&&<label>{t('面板标记')}<input maxLength={8} value={p.label} onChange={e=>change({panels:draft.panels.map((v,i)=>i===index?{...v,label:e.target.value}:v)})}/></label>}
 <FigureMemberPicker projectId={projectId} active={active} source={p.source} value={p.member_key??''}
  onMembers={keys=>setMembers(current=>({...current,[sourceKey(p.source)]:keys}))}
  onChange={key=>change({panels:draft.panels.map((v,i)=>i===index?{...v,member_key:key||null}:v)})}/>
 <button type="button" disabled={!index} onClick={()=>move(index,-1)}>{t('上移')}</button><button type="button" disabled={index===draft.panels.length-1} onClick={()=>move(index,1)}>{t('下移')}</button></li>)}</ol>
 {invalidLabels&&<p role="alert">{t('面板标记可留空，填写时请使用不重复的字母或数字。')}</p>}
 </div><div hidden={step!==1}><nav className="result-view-tabs" aria-label={t('研究图设置视图')}>{[['caption','图注与依据'],['layout','排版参数']].map(([key,label])=><button type="button" key={key} aria-pressed={settings===key} onClick={()=>setSettings(key)}>{t(label)}</button>)}</nav><div hidden={settings!=='layout'}><section className="result-editor-section"><h3>{t('尺寸与输出')}</h3><div className="project-fields"><label>{t('宽度 mm')}<input type="number" min={85} max={240} value={draft.width_mm} onChange={e=>change({width_mm:Number(e.target.value)})}/></label><label>DPI<select value={draft.dpi} onChange={e=>change({dpi:Number(e.target.value) as FigureConfig['dpi']})}>{[150,300,600].map(v=><option key={v}>{v}</option>)}</select></label><label>{t('列数')}<select value={draft.columns} onChange={e=>change({columns:Number(e.target.value)})}>{[1,2,3].map(v=><option key={v}>{v}</option>)}</select></label><label>{t('边距 mm')}<input type="number" min={0} max={20} value={draft.margin_mm} onChange={e=>change({margin_mm:Number(e.target.value)})}/></label><label>{t('标记字号 pt')}<input type="number" min={6} max={24} value={draft.font_size_pt} onChange={e=>change({font_size_pt:Number(e.target.value)})}/></label><label>{t('背景颜色')}<input type="color" value={draft.background} onChange={e=>change({background:e.target.value})}/></label></div>
 {retiredPdf&&<p role="alert">{t('PDF 图件不再支持，请移除 PDF 后继续；其他草稿内容保留。')}<button type="button" onClick={()=>change({formats:draft.formats.filter(f=>String(f)!=='pdf')})}>{t('移除 PDF 格式')}</button></p>}<fieldset className="result-formats"><legend>{t('输出格式')}</legend>{(['png','tiff','svg'] as const).map(v=><label key={v}><input type="checkbox" checked={draft.formats.includes(v)} onChange={e=>change({formats:e.target.checked?[...draft.formats,v]:draft.formats.filter(f=>f!==v)})}/>{v.toUpperCase()}</label>)}<p>{t('SVG 可封装位图；实际有效 DPI 与 bitmap-only 信息以生成成员为准。')}</p></fieldset></section></div><div hidden={settings!=='caption'}><label>{t('图标题')}<input value={draft.title} maxLength={200} onChange={e=>change({title:e.target.value})}/></label><p className="muted">{t('标题留空时自动命名，可按需修改。')}</p><section className="result-editor-section result-caption-fields"><h3>{t('语言与图注')}</h3><label>{t('图注语言')}<select value={draft.language} onChange={e=>change({language:e.target.value as FigureConfig['language']})}><option value="zh-CN">{t('简体中文')}</option><option value="en">English</option></select></label><label>{t('图内语言')}<select value={draft.figure_language} onChange={e=>change({figure_language:e.target.value as FigureConfig['figure_language']})}>{(['original','unknown','zh-CN','en'] as const).map(v=><option key={v}>{v}</option>)}</select></label><label>{t('图注')}<textarea maxLength={10000} value={draft.caption} onChange={e=>change({caption:e.target.value})}/></label></section>
 <ResearchSources readerView={readerView} title="图注事实依据" projectId={projectId} active={active} value={draft.caption_sources} onChange={sources=>{change({caption_sources:sources,caption_fact_ids:[]});setCatalogs([])}} onCatalogs={setCatalogs}/><PagedList items={facts}>{(rows,start)=>rows.map((f,i)=><label key={f.id}><input type="checkbox" checked={draft.caption_fact_ids.includes(f.id)} onChange={e=>change({caption_fact_ids:e.target.checked?[...draft.caption_fact_ids,f.id]:draft.caption_fact_ids.filter(id=>id!==f.id)})}/>{factLocationLabel(f.locator,start+i,t)} · {f.display_value} {f.unit}</label>)}</PagedList></div></div>
 {(step===1||!wrong)&&<section className="result-editor-section">
  <h3>{title}</h3>
  <p>{t('已选 {count} 个图像来源',{count:draft.panels.length})} · {draft.width_mm} mm · {draft.dpi} DPI · {draft.formats.join(' / ').toUpperCase()}</p>
  <p>{t('复用固定图像或按顺序组合 2–6 个面板。此处排版不会重新分析或改变原图数据。')}</p>
  {(invalidLayout||retiredPdf)&&<p role="alert">{t('请在排版参数中检查尺寸、字号与输出格式。')}</p>}
  <button className="button-primary" type="button" disabled={incomplete||retiredPdf||invalidLayout} onClick={generate}>
   {t('生成固定研究图版本')}
  </button>
 </section>}
 </fieldset>
 <OperationStatus operation={operation}/>
 </div>
 <footer className="result-editor-footer">
  {step===1?<button type="button" disabled={locked} onClick={()=>setStep(0)}>{t('上一步')}</button>:
   <button type="button" disabled={locked||incomplete} onClick={()=>setStep(1)}>{t('下一步：图注与排版')}</button>}
 </footer></div>
}

const memberRoutes={bio_figure_version:'bio-figures',research_figure_version:'research-figures',bio_insight_result_version:'bio-insight-results'} as const

function memberRoute(source:Source){
 return memberRoutes[source.source_kind as keyof typeof memberRoutes]
}

function FigureMemberPicker({projectId,active,source,value,onChange,onMembers}:{
 projectId:string;active:boolean;source:Source;value:string;onChange:(v:string)=>void;onMembers:(keys:string[])=>void
}){
 const {t}=useI18n()
 const route=memberRoute(source)
 const read=useResearchRead<{members:Member[]}>(route?projectBase(projectId)+'/'+route+'/'+encodeURIComponent(source.source_id):'',active&&!!route)
 const options=read.data?.members.filter(m=>['png','jpeg'].includes(m.format)&&(source.source_kind!=='research_figure_version'||m.role==='figure'))??[]
 const publish=useEffectEvent(()=>onMembers(read.error?[]:options.map(m=>m.key)))
 useEffect(()=>{if(read.data||read.error)publish()},[read.data,read.error])
 if(!route)return null
 if(read.error)return <p role="alert">{t(read.error)} <button type="button" onClick={read.refresh}>{t('重新读取')}</button></p>
 if(!read.data)return <DelayedStatus>{t(RESEARCH_LOADING_MESSAGE)}</DelayedStatus>
 if(!options.length)return <p role="alert">{t('所选来源没有可用的 PNG 或 JPEG 图件。')}</p>
 if(!value&&options.length===1)return null
 return <label>{t('选用图件')}<select value={value} onChange={e=>onChange(e.target.value)}><option value="">{t('请选择图件')}</option>
  {value&&!options.some(m=>m.key===value)&&<option value={value}>{t('已选图件')}</option>}
  {options.map((m,index)=><option key={m.id} value={m.key}>{resultFileName(m,t)}{options.length>1?' · '+t('第 {number} 张',{number:index+1}):''}</option>)}
 </select></label>
}
