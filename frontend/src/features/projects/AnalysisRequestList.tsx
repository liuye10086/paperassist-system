import DelayedStatus from '../../shared/components/DelayedStatus'
import SingleCellExecutionGuide from './SingleCellExecutionGuide'
import AssayGuide from './AssayGuide'
import PagedList from '../../shared/components/PagedList'
import {bulkRoute} from '../bio-insights/bulkWorkflow'
import {getApiUserId} from '../../shared/api/client'
import useResearchDraft from '../research-results/useResearchDraft'
import {useI18n} from '../../shared/i18n'
import type {ProjectFile} from '../files/fileLibraryApi'
import type {Version} from '../research-intake/contracts'
import {localizedScopeTitle} from '../research-intake/analysisRequestChoices'
import type {AnalysisNavigation} from './analysisViews'
import {analysisScopes,customerRequestGroups,entryMethods,entrySources,scopeKind,sourceNavigation,type AnalysisScope,type EntryMethod,type EntrySource,type EntryImport} from './analysisEntryState'

type Props={guidedRna?:boolean;projectId?:string;focused?:boolean;version:Version;files:ProjectFile[];filesLoading?:boolean;filesError?:string;imports?:EntryImport[];importsUnknown?:boolean;onNavigate:(next:AnalysisNavigation)=>void;onFile?:(id:string)=>void;onRequirements?:(panel?:'materials')=>void;onUpload?:()=>void;onReloadFiles?:()=>void;onDeliveries?:()=>void;scopeId?:string;assigned?:boolean}
const bulkSteps=[
 ['导入计数矩阵与样本表','核对矩阵列与样本编号，发布数据集。'],
 ['运行样本质控','检查文库大小、样本分布和 PCA。'],
 ['配置差异分析','选择比较方向和配对方式，核对模型后运行。'],
] as const
const compatible=(source:EntrySource,method:EntryMethod)=>method.source==='table'?source.kind==='table':method.source==='bio'?['bio-original','bio-version'].includes(source.kind):false
export default function AnalysisRequestList(props:Props){
 return <RequestList key={`${getApiUserId()}:${props.projectId??props.version.project_id??'unscoped'}:${props.version.id}:${props.scopeId??'all'}`} {...props}/>
}
function RequestList(props:Props){
 const {t,locale}=useI18n(),allScopes=analysisScopes(props.version),groups=customerRequestGroups(allScopes,props.scopeId)
 const claimed=new Set(groups.flatMap(group=>[group.parent.id,...group.choices.map(item=>item.scope.id)]))
 const delivery=props.onDeliveries&&allScopes.find(scope=>scope.id==='customer.delivery.package'&&(!props.scopeId||scope.id===props.scopeId))
 if(delivery)claimed.add(delivery.id)
 const scopes=allScopes.filter(scope=>(!props.scopeId||scope.id===props.scopeId)&&!claimed.has(scope.id))
 const [selected,setSelected]=useResearchDraft(props.projectId??props.version.project_id??'unscoped',`analysis-task:${props.version.id}:${props.scopeId??'all'}`,()=> '');const current=scopes.some(s=>s.id===selected)?selected:scopes[0]?.id
 function openScope(scope:AnalysisScope,navigation:AnalysisNavigation){
  let fileId=navigation.fileId
  if(!fileId&&!props.filesLoading&&!props.filesError&&['setup','figure','report'].includes(navigation.view)){
   const books=props.files.filter(file=>file.file_type==='xlsx')
   const linked=props.version.material_refs?.filter(ref=>ref.file_id&&ref.availability==='provided')
   if(books.length===1&&books[0].parse_status==='parsed'&&(!linked?.length||linked.some(ref=>ref.file_id===books[0].id))){
    fileId=books[0].id
   }
  }
  props.onNavigate({...navigation,fileId,entry:{requirementVersionId:props.version.id,scopeItemId:scope.id}})
 }
 return <section className="analysis-request-list" aria-label={t('本次分析清单')}>
  {!props.assigned&&<header><h3>{t('本次分析清单')}</h3><span>{t('已保存需求')}</span>{props.onRequirements&&<button type="button" className="button-quiet" onClick={()=>props.onRequirements?.()}>{t('调整分析需求')}</button>}{props.onReloadFiles&&<button type="button" className="button-quiet" onClick={props.onReloadFiles}>{t('重新读取材料')}</button>}</header>}
  {!props.assigned&&!!scopes.length&&<p className="muted">{t('选择本次要执行的任务，核对来源后进入配置。')}</p>}
  {props.filesLoading&&!props.files.length&&<DelayedStatus>{t('正在核对材料状态……')}</DelayedStatus>}
  {props.filesError&&<p role="alert">{t('材料读取失败，请重试。')} {props.onReloadFiles&&<button type="button" onClick={props.onReloadFiles}>{t('重新读取材料')}</button>}</p>}
  {!scopes.length&&!groups.length&&!delivery&&<p>{t(props.scopeId?'该需求版本中没有此分析条目，请重新选择。':'还没有勾选分析项目。你也可以直接从下方的数据类型开始。')}</p>}
  {!!groups.length&&<div className="analysis-assay-grid">{groups.map(group=>{const {assay,title,primary,choices}=group
    if(props.guidedRna&&assay==='single_cell'&&!props.scopeId)return <SingleCellExecutionGuide key={assay} group={group} files={props.files} imports={props.imports??[]}
      checking={Boolean(props.filesLoading||props.filesError||props.importsUnknown)} open={openScope}/>
    if(props.guidedRna&&assay==='bulk'&&!props.scopeId)return <AssayGuide key={assay} name={t(title)} title={t('Bulk RNA-seq 分析流程')}
      steps={bulkSteps.map(([label,help])=>[label,t(help)])} actions={
        <button type="button" className="button-primary" onClick={()=>openScope(group.parent,bulkRoute('data'))}>{t('进入 Bulk RNA-seq 工作流')}</button>
      }/>
    return <article key={assay} className="analysis-request-row analysis-assay-card" aria-label={t(title)}>
    <header><h4>{t(title)}</h4></header>
    {!!primary.length&&<div className="intake-actions">{primary.map(({scope,label,navigation},index)=><button key={label} type="button" className={index===0?'button-primary':undefined} onClick={()=>openScope(scope,navigation)}>{t(label)}</button>)}</div>}
    {!!choices.length&&<ul className="analysis-assay-choices">{choices.map(({scope,label,navigation,title:choiceTitle})=><li key={scope.id}>
      <span>{t(choiceTitle)}</span><button type="button" onClick={()=>openScope(scope,navigation)}>{t(label)}</button>
    </li>)}</ul>}
  </article>})}</div>}
  {delivery&&<div className="intake-actions"><button type="button" onClick={props.onDeliveries}>{t('打开分析交付')}</button></div>}
  {props.focused&&scopes.length>1&&<nav className="analysis-task-picker" aria-label={t('选择本次任务')}>{scopes.map(scope=><button type="button" key={scope.id} aria-pressed={scope.id===current} onClick={()=>setSelected(scope.id)}>{localizedScopeTitle(scope,locale)}</button>)}</nav>}
  {scopes.filter(scope=>!props.focused||scope.id===current).map(scope=><RequestRow key={scope.id} {...props} scope={scope}/>)}
 </section>
}
function RequestRow({projectId,version,scope,files,filesLoading,filesError,imports,importsUnknown,onNavigate,onFile,onRequirements,onUpload,assigned}:Props&{scope:AnalysisScope}){
 const {t,locale}=useI18n(),kind=scopeKind(scope),sources=entrySources(version,kind,files,imports,locale),methods=entryMethods(kind)
 const [choice,setChoice]=useResearchDraft(projectId??version.project_id??'unscoped',`analysis-choice:${version.id}:${scope.id}`,()=>({method:'',source:''}))
 const chosenMethod=choice.method,chosenSource=choice.source
 // Only the declared raw data type can disambiguate QC or a table comparison.
 const inferable=kind==='qc'||kind==='differential'
 const allTable=sources.length>0&&sources.every(s=>s.kind==='table')
 const allBio=sources.length>0&&sources.every(s=>['bio-original','bio-version'].includes(s.kind))
 const needsImport=sources.some(s=>s.kind==='bio-original')
 const defaultId=methods.length===1?methods[0].id:inferable&&allTable?'table':inferable&&allBio?(kind==='qc'||needsImport?'bio':'comparison'):''
 const method=methods.find(m=>m.id===(chosenMethod||defaultId))
 const candidates=method?sources.filter(s=>compatible(s,method)):[]
 const source=chosenSource?candidates.find(s=>s.key===chosenSource):candidates.length===1?candidates[0]:undefined
 const unread=!!filesLoading||!!filesError||!!importsUnknown&&sources.some(s=>files.some(file=>file.id===s.fileId&&file.parse_status==='stored'))
 const blockedSource=method?.source!=='module'&&source&&!source.ready&&source.kind!=='bio-original'
 const canConfigure=!!method&&!unread&&(method.source==='module'||!!source&&!blockedSource)
 const missing=!!method&&method.source!=='module'&&!candidates.length
 const status=unread?'材料状态尚未核实':!method?'需选择分析方式':method.source==='module'?'待在配置中核对适用来源':missing?'待补充适用材料':!source?'需选择本项来源':source.status
 function open(){if(!method||!canConfigure)return;const entry={requirementVersionId:version.id,scopeItemId:scope.id};let next={...method.navigation,entry};if(method.source==='table')next={...next,fileId:source!.fileId!};if(method.source==='bio')next={...next,...sourceNavigation(source!)};onNavigate(next)}
 const title=localizedScopeTitle(scope,locale)||t('未命名分析需求')
 return <article className="analysis-request-row" aria-label={title}>
  <header><h4>{title}</h4><span className="analysis-preparation-status">{t(status)}</span></header>
  <PagedList items={sources} pageSize={5}>{rows=><ul className="analysis-entry-sources">{rows.map(item=><li key={item.key}><span>{item.label}</span><small>{t(unread?'材料状态尚未核实':item.status)}</small>{item.fileId&&onFile&&<button type="button" className="button-quiet" onClick={()=>onFile(item.fileId!)}>{t('查看关联文件')}</button>}</li>)}</ul>}</PagedList>
  {!unread&&!sources.length&&<p>{t(assigned?'尚未关联本项材料，可在分析配置中选择项目已有来源。':'尚未关联本项用途的材料；可返回需求补充，或在配置中选择已有来源。')}</p>}
  {methods.length>1&&<label>{t('分析方式')}<select aria-label={t('分析方式')} value={method?.id??''} onChange={e=>setChoice({method:e.target.value,source:''})}><option value="">{t('请选择')}</option>{methods.map(m=><option key={m.id} value={m.id}>{t(m.label)}</option>)}</select></label>}
  {(candidates.length>1||chosenSource&&!source&&candidates.length>0)&&<label>{t('本项使用的来源')}<select aria-label={t('本项使用的来源')} value={source?.key??''} onChange={e=>setChoice(old=>({...old,source:e.target.value}))}><option value="">{t('请选择')}</option>{candidates.map(s=><option key={s.key} value={s.key}>{s.label} · {t(s.status)}</option>)}</select></label>}
  {method&&<p className="muted">{t(method.help)}</p>}
  <div className="intake-actions">{blockedSource&&source?.fileId&&onFile?<button type="button" onClick={()=>onFile(source.fileId!)}>{t('查看材料')}</button>:missing&&onRequirements&&!assigned?<button type="button" onClick={()=>onRequirements('materials')}>{t('补充材料关联')}</button>:<button type="button" className="button-primary" disabled={!canConfigure} onClick={open}>{t(method?.source==='bio'&&source?.kind==='bio-original'?source.importId?'继续导入核对':'进入导入核对':'进入配置')}</button>}{missing&&onUpload&&<button type="button" onClick={onUpload}>{t('上传所需材料')}</button>}</div>
 </article>
}
