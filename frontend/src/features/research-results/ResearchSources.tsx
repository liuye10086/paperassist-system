import {labelsChanged,methodDescription,methodLabel,methodParameters,sourceNamesFor,type SourceNames} from './researchDisplay'
import {useListResult} from '../../shared/hooks/useListResult'
import useResearchDraft from './useResearchDraft'
import ReadableDetails from '../../shared/components/ReadableDetails'
import {RESEARCH_LOADING_MESSAGE} from './api'
import {useEffect,useEffectEvent,useRef,useState} from 'react'
import {onApiSessionChanged} from '../../shared/api/client'
import {useI18n,safeError} from '../../shared/i18n'
import {projectBase,researchRequest,jsonRequest,useResearchRead} from './api'
import {sourceKinds,sourceLabels,type Source,type SourceKind,type SourceItem,type Page,type Locator,type Catalog} from './contracts'
import {readerSourceLabel,readerSourceOption,readerSourceTitle,sourceKey,sourceOptionLabel} from './state'
import {Paging,Notices} from './ResearchShared'
import {methodTitle,type StatisticsView} from './statisticsHandoff'
import {documentBase,type DocumentPage} from '../documents/documentApi'
type Props={statistics?:StatisticsView;autoPreview?:boolean;previewable?:boolean;readerView?:boolean;title?:string;projectId:string;active:boolean;value:Source[];onChange:(s:Source[])=>void;onCatalogs?:(v:Catalog[])=>void|boolean;allowedKinds?:SourceKind[]}
export default function ResearchSources({projectId,active,value,onChange,onCatalogs,allowedKinds,statistics,autoPreview=false,previewable=true,readerView=false,title='固定研究来源'}:Props){
 const{t,locale}=useI18n();const kinds=allowedKinds??[...sourceKinds];const[kind,setKind]=useState<SourceKind>(kinds[0]),[page,setPage]=useState(1),[selected,setSelected]=useState(''),[locatorKind,setLocatorKind]=useState<Locator['kind']>('object'),[field,setField]=useState(''),[sheet,setSheet]=useState(''),[cell,setCell]=useState(''),[pageNumber,setPageNumber]=useState(1),[rowField,setRowField]=useState(''),[rowValue,setRowValue]=useState(''),[column,setColumn]=useState(''),[rowKeys,setRowKeys]=useState<Record<string,string>>({}),[parse,setParse]=useState(''),[parsePage,setParsePage]=useState(1),[tableKey,setTableKey]=useState(''),[catalogs,setCatalogs]=useState<Catalog[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false),[valid,setValid]=useState(true)
 const request=useRef<AbortController|null>(null),sequence=useRef(0),signature=JSON.stringify(value),base=projectBase(projectId);const list=useResearchRead<Page<SourceItem>>(`${base}/research-results/sources?source_kind=${kind}&page=${page}`,active)
 const sourcePage=useListResult(list,active,base+'/'+kind)
 const selectedFile=kind==='original_file'?list.data?.items.find(s=>s.source_id===selected):undefined
 const parseEnabled=readerView&&!!selectedFile&&/\.(docx|pdf|png|jpe?g)$/i.test(selectedFile.title)&&locatorKind!=='cell'
 const records=useResearchRead<DocumentPage>(parseEnabled?documentBase(projectId,selected)+'?page='+parsePage:'',active&&parseEnabled)
 const parsedPage=useListResult(records,active&&parseEnabled,documentBase(projectId,selected))
 const [sourceNames,setSourceNames]=useResearchDraft<SourceNames>(projectId,readerView?'research-readable-source-labels':'research-source-labels',()=>({}))
 const option=(s:SourceItem)=>readerView?readerSourceOption(s,t,locale):sourceOptionLabel(s,t)
 useEffect(()=>{
  const entries=(list.data?.items??[]).map(item=>[`${projectId}:${item.source_kind}:${item.source_id}`,sourceNamesFor(item,readerView)] as const)
  if(labelsChanged(sourceNames,entries))setSourceNames(old=>({...old,...Object.fromEntries(entries)}))
 },[list.data,sourceNames,setSourceNames,projectId,readerView])
 useEffect(()=>{sequence.current++;request.current?.abort();request.current=null;queueMicrotask(()=>{setCatalogs([]);setBusy(false);setError('')});return()=>request.current?.abort()},[signature,projectId])
 useEffect(()=>onApiSessionChanged(()=>{sequence.current++;request.current?.abort();setValid(false);setCatalogs([]);setSelected('');setField('');setSheet('');setCell('');setRowKeys({})}),[])
 function selectSource(id:string){setSelected(id);setParse('');setParsePage(1)}
 function add(){
  try{
   const locator:Locator={schema_version:1,kind:locatorKind}
   if(locatorKind==='field')locator.field_path=field.trim()
   if(locatorKind==='cell'){locator.sheet=sheet.trim();locator.cell=cell.trim().toUpperCase()}
   if(locatorKind==='page')locator.page=pageNumber
   if(locatorKind==='row'){locator.row_key=rowKeys;locator.column=column.trim();if(!readerView&&tableKey.trim())locator.table=tableKey.trim()}
   if((!readerView||parseEnabled)&&parse.trim())locator.parse_version_id=parse.trim()
   const item=list.data?.items.find(s=>s.source_id===selected)
   if(!item)throw Error('请先选择固定来源。')
   if(locatorKind==='field'&&!field.trim()||locatorKind==='cell'&&(!sheet.trim()||!cell.trim())||locatorKind==='row'&&(!Object.keys(rowKeys).length||!column.trim()))throw Error('请补齐精确定位字段。')
   const source:Source={source_kind:kind,source_id:item.source_id,locator,...(item.sha256?{sha256:item.sha256}:{})}
   if(!value.some(s=>sourceKey(s)===sourceKey(source)))onChange([...value,source])
   setError('')
  }catch(cause){setError(safeError(cause,'来源定位不完整。'))}
 }
 const inspected=useRef(false)
 const inspect=useEffectEvent(()=>void preview())
 useEffect(()=>{
  if(!active||!valid||!previewable||!autoPreview||inspected.current)return
  const timer=window.setTimeout(()=>inspect(),0)
  return ()=>window.clearTimeout(timer)
 },[active,valid,previewable,autoPreview,signature,projectId])
 async function preview(){
  if(request.current||!value.length||!valid)return
  inspected.current=true
  const c=new AbortController(),seq=++sequence.current
  request.current=c;setBusy(true);setError('')
  try{
   const result=await researchRequest<{catalogs:Catalog[]}>(`${base}/research-results/preview`,{...jsonRequest({sources:value}),signal:c.signal})
   if(seq!==sequence.current||c.signal.aborted)return
   if(onCatalogs?.(result.catalogs)===false){setError('固定来源身份不匹配，请重新打开。');return}
   setCatalogs(result.catalogs)
  }catch(cause){if(seq===sequence.current&&!c.signal.aborted)setError(safeError(cause,'来源预览失败。'))}
  finally{if(request.current===c)request.current=null;if(seq===sequence.current)setBusy(false)}
 }
 return <section className="research-sources" aria-label={t(title)}><header className="result-source-heading"><h3>{t(title)}</h3><button type="button" disabled={!valid||busy} onClick={list.refresh}>{t('刷新来源')}</button></header><fieldset disabled={!valid||busy}><label>{t('来源类型')}<select value={kind} onChange={e=>{setKind(e.target.value as SourceKind);selectSource('');setPage(1);setLocatorKind('object');setTableKey('')}}>{kinds.map(k=><option key={k} value={k}>{t(readerView?readerSourceLabel(k):sourceLabels[k])}</option>)}</select></label>{list.loading&&!sourcePage&&<p role="status" className="visually-hidden">{t(RESEARCH_LOADING_MESSAGE)}</p>}{list.error&&<p role="alert">{t(list.error)}</p>}<label>{t(readerView?'选用资料':'固定来源版本')}<select aria-busy={list.loading} disabled={!list.data} value={selected} onChange={e=>selectSource(e.target.value)}><option value="">{t('请选择固定来源')}</option>{sourcePage?.items.map(s=><option key={s.source_id} value={s.source_id}>{option(s)}</option>)}</select></label>{sourcePage&&!sourcePage.items.length&&<p>{t('当前类型还没有固定来源。')}</p>}{sourcePage&&<Paging page={sourcePage.page} total={sourcePage.total} size={25} onPage={setPage}/>}
 <label>{t('精确位置')}<select value={locatorKind} onChange={e=>setLocatorKind(e.target.value as Locator['kind'])}>{(['object','field','row','cell','page','image'] as const).filter(k=>kind==='analysis_run'?['object','field','image'].includes(k):kind==='bio_insight_result_version'?['object','field','image'].includes(k):kind==='bio_insight_result_member'?['object','row','image'].includes(k):true).map(k=><option key={k} value={k}>{t(({object:readerView?'整份资料':'整个版本',field:'处理结果字段',row:'结果表行与列',cell:'XLSX 工作表与单元格',page:'原文页码',image:'图像观察'})[k])}</option>)}</select></label>
 {locatorKind==='field'&&<label>{t('字段路径')}<input value={field} placeholder="summary.n_spots" onChange={e=>setField(e.target.value)}/></label>}{locatorKind==='cell'&&<><label>{t('工作表名称')}<input value={sheet} onChange={e=>setSheet(e.target.value)}/></label><label>{t('单元格')}<input value={cell} placeholder="B2" onChange={e=>setCell(e.target.value)}/></label></>}{locatorKind==='page'&&<label>{t('页码')}<input type="number" min={1} max={100000} value={pageNumber} onChange={e=>setPageNumber(Number(e.target.value))}/></label>}
 {locatorKind==='row'&&<>{!readerView&&kind==='bio_insight_result_member'&&<label>{t('结果表 member key（可选）')}<input value={tableKey} onChange={e=>setTableKey(e.target.value)}/></label>}<label>{t('行标识字段')}<input value={rowField} placeholder="gene" onChange={e=>setRowField(e.target.value)}/></label><label>{t('行标识值')}<input value={rowValue} onChange={e=>setRowValue(e.target.value)}/></label><button type="button" disabled={!rowField.trim()||!rowValue.trim()||Object.keys(rowKeys).length>=8} onClick={()=>{setRowKeys({...rowKeys,[rowField.trim()]:rowValue.trim()});setRowField('');setRowValue('')}}>{t('添加行标识')}</button>{Object.entries(rowKeys).map(([k,v])=><p key={k}>{k} = {v} <button type="button" onClick={()=>setRowKeys(Object.fromEntries(Object.entries(rowKeys).filter(([key])=>key!==k)))}>{t('移除')}</button></p>)}<label>{t('结果列')}<input value={column} onChange={e=>setColumn(e.target.value)}/></label></>}
 {kind==='original_file'&&!readerView&&<label>{t('固定解析版本（如有）')}<input value={parse} onChange={e=>setParse(e.target.value)}/></label>}
 {parseEnabled&&<><label>{t('使用已解析的内容')}<select aria-busy={records.loading} disabled={!records.data} value={parse} onChange={e=>setParse(e.target.value)}><option value="">{t('不选解析记录')}</option>{parsedPage?.items.filter(v=>v.file_id===selected&&v.status==='succeeded').map(v=><option key={v.id} value={v.id}>{new Date(v.completed_at??v.created_at).toLocaleString(locale)}</option>)}</select></label>{records.error&&<p role="alert">{t(records.error)}</p>}{parsedPage&&<Paging page={parsedPage.page} total={parsedPage.total} size={parsedPage.page_size} onPage={setParsePage}/>}</>}
 <button type="button" disabled={!list.data||!selected||parseEnabled&&!!parse&&!records.data||readerView&&kind==='original_file'&&locatorKind==='page'&&!parse} onClick={add}>{t('加入固定来源')}</button></fieldset>
 <ol>{value.map((s,index)=><li key={sourceKey(s)}><strong>{t(readerView?readerSourceLabel(s.source_kind):sourceLabels[s.source_kind])}</strong> {sourceNames[`${projectId}:${s.source_kind}:${s.source_id}`]?.[locale]??`${t('已选固定来源')} ${index+1}（${t('名称待读取')}）`}<ReadableDetails value={s.locator} readerView={readerView}/><button type="button" disabled={!valid||busy} onClick={()=>onChange(value.filter(v=>sourceKey(v)!==sourceKey(s)))}>{t('移除')}</button></li>)}</ol>
 {previewable&&<button type="button" disabled={busy||!value.length||!valid} onClick={()=>void preview()}>{t('读取可引用事实与方法')}</button>}{busy&&<p role="status">{t(RESEARCH_LOADING_MESSAGE)}</p>}{error&&<p role="alert">{t(error)}</p>}{catalogs.map((c,i)=><section key={i}>{!statistics&&<><h4>{readerView||c.source.source_kind==='bio_processed_dataset_version'?readerSourceTitle(c.source,t):c.source.title}</h4><Notices title="来源缺口" items={c.gaps}/><Notices title="来源限制" items={c.limitations}/><Notices title="来源警告" items={c.warnings}/></>}{c.methods.map(m=><section className="research-detail-block" key={m.id}><h4>{methodLabel(methodTitle(m,statistics),t)}</h4><p>{methodDescription(m,locale,t)}</p><p>{t(m.executed?'已执行的方法':'仅记录的方法，未执行')}</p><ReadableDetails value={methodParameters(readerView?m.parameters:{...m.parameters,...m.software},locale)} readerView={readerView}/></section>)}</section>)}</section>
}
