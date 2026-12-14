import {canLeaveDrafts,type LeaveGuard,type RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import {useCallback,useRef,useState} from 'react'
import {useI18n} from '../../shared/i18n'
import {basePath,validReference,validDetail,validPage,type Reference,type ReferenceDetail,type Page} from './literatureApi'
import {evidenceBase,validEvidenceConfig} from './evidenceApi'
import {useEvidenceResource} from './evidenceHooks'
import LiteratureMaterials,{EvidencePagination,type SelectedSource} from './LiteratureMaterials'
import LiteratureClaims,{type ClaimSelection} from './LiteratureClaims'
import LiteraturePmc from './LiteraturePmc'
import LiteratureAssistance from './LiteratureAssistance'
import {LiteratureActivity} from './LiteratureActivity'
import {useLiteratureRegister} from './literatureActivityContext'
import SavedSearchContext from './SavedSearchContext'
type Props={customerSci?:boolean;projectId:string;researchTopic:string;outputLanguage?:string;onOpenTask?:(id:string)=>void;onDenied?:()=>void}
export default function EvidenceWorkspace(props:Props){return <EvidenceScope key={props.projectId} {...props}/>}
function EvidenceScope({projectId,researchTopic,outputLanguage,onOpenTask,onDenied,customerSci=false}:Props){
 const {t,locale}=useI18n();const [denied,setDenied]=useState(false),[revision,setRevision]=useState(0),[referencePage,setReferencePage]=useState(1),[referenceId,setReferenceId]=useState(''),[sourcePage,setSourcePage]=useState(1),[searchId,setSearchId]=useState(''),[source,setSource]=useState<SelectedSource|null>(null),[claim,setClaim]=useState<ClaimSelection|null>(null)
 const parentRegister=useLiteratureRegister(),guards=useRef(new Set<LeaveGuard>());
 const register=useCallback<RegisterLeaveGuard>((guard,isDirty)=>{guards.current.add(guard);const unregister=parentRegister?.(guard,isDirty);return()=>{guards.current.delete(guard);unregister?.()}},[parentRegister]);
 const canReset=()=>canLeaveDrafts(guards.current);
 const materialsArea=useRef<HTMLDivElement>(null);const [taskView,setTaskView]=useState('sources')
 const deny=useCallback(()=>{setDenied(true);onDenied?.()},[onDenied])
 const config=useEvidenceResource(denied?null:`${evidenceBase(projectId)}/config`,v=>validEvidenceConfig(v,projectId),revision,deny)
 const references=useEvidenceResource<Page<Reference>>(denied?null:`${basePath(projectId)}/references?page=${referencePage}`,v=>validPage(v,projectId,referencePage,x=>validReference(x,projectId)),revision,deny)
 const params=new URLSearchParams({page:String(sourcePage)});if(searchId)params.set('search_id',searchId)
 const detail=useEvidenceResource<ReferenceDetail>(!denied&&referenceId?`${basePath(projectId)}/references/${encodeURIComponent(referenceId)}?${params}`:null,(v):v is ReferenceDetail=>validDetail(v,projectId,referenceId,sourcePage)&&(!searchId||v.source.search_id===searchId),revision,deny)
 if(denied)return <p role="alert">{t('项目不存在或无权访问。')}</p>
 return <LiteratureActivity active register={register}><section className="literature-evidence-workspace" aria-label={t('项目论述证据工作区')}><div className="literature-actions"><h2>{t('论述与证据核验')}</h2><button type="button" onClick={()=>{if(!canReset())return;setRevision(r=>r+1);setSource(null);setClaim(null)}}>{t('刷新证据记录')}</button></div><p>{t(customerSci?'从已保存摘要或用户材料中选择摘录，按论述版本保存人工核验。':'从已保存摘要、用户材料或 PMC 正文片段，按论述版本保存人工核验。')}</p>
 {config.error&&<p role="alert">{t(config.error)}</p>}{!customerSci&&config.data&&<p className="muted">{t('可读取用户材料与已保存 PMC 来源；新模型调用默认关闭；补搜最多 1 轮、20 篇。')}</p>}
 <nav className="literature-view-switcher" aria-label={t('证据任务视图')}>{([['sources',customerSci?'摘要来源':'摘要与 PMC'],['materials','全文与解析材料'],['claims','论述核验'],['assistance','辅助任务']] as const).filter(([value])=>!customerSci||value!=='assistance').map(([value,label])=><button type="button" key={value} aria-pressed={taskView===value} onClick={()=>setTaskView(value)}>{t(label)}</button>)}</nav>
 <div hidden={taskView!=='sources'}><LiteratureActivity active={taskView==='sources'}>
 <section className="literature-panel" aria-label={t('选择证据来源')}><h3>{t('选择证据来源')}</h3>{references.error&&<p role="alert">{t(references.error)}</p>}<label>{t('选择项目文献')}<select value={referenceId} onChange={e=>{if(!canReset())return;setReferenceId(e.target.value);setSearchId('');setSourcePage(1);setSource(null)}}><option value="">{t('请选择文献')}</option>{references.data?.items.map(r=><option key={r.id} value={r.id}>{r.record.title||t('题名未提供')} · PMID {r.pmid}</option>)}</select></label>{references.data&&<EvidencePagination page={referencePage} total={references.data.total} label="证据文献分页" onPage={p=>{if(!canReset())return;setReferencePage(p);setReferenceId('');setSearchId('');setSource(null)}}/>}
 {detail.error&&<p role="alert">{t(detail.error)}</p>}{detail.data&&<><h4 className="literature-original">{detail.data.record.title}</h4><label>{t('摘要的已保存检索来源')}<select value={detail.data.source.search_id} onChange={e=>{if(!canReset())return;setSearchId(e.target.value);setSource(null)}}>{[detail.data.source,...detail.data.sources.items.filter(s=>s.search_id!==detail.data!.source.search_id)].map(s=><option key={s.search_id} value={s.search_id}>{s.query} · {new Date(s.retrieved_at).toLocaleString(locale)}{s.source_kind==='synthetic_fixture'?` · ${t('合成测试资料')}`:''}</option>)}</select></label><EvidencePagination page={sourcePage} total={detail.data.sources.total} label="摘要来源分页" onPage={p=>{setSourcePage(p);setSource(null)}}/>
 <SavedSearchContext context={detail.data.source.source_context}/><p className="muted">{t('摘要摘录绑定所选检索快照，不使用手工输入的来源内容。')}</p>{detail.data.record.abstract_status==='available'?detail.data.record.abstract.map((a,i)=><article key={i}><p className="literature-original">{a.label&&<strong>{a.label}: </strong>}{a.text}</p><button type="button" disabled={!a.text} onClick={()=>{setSource({source_kind:'abstract',search_id:detail.data!.source.search_id,text:a.text});setTaskView('claims')}}>{t('从此摘要段摘录')}</button></article>):<p>{t('所选来源没有已保存摘要，可选择用户材料。')}</p>}</>}
 </section>
 {!customerSci&&<LiteraturePmc key={`pmc:${referenceId}:${revision}`} projectId={projectId} referenceId={referenceId} onSource={value=>{if(value?.project_reference_id&&value.project_reference_id!==referenceId&&!canReset())return;setSource(value);if(value?.project_reference_id&&value.project_reference_id!==referenceId){setReferenceId(value.project_reference_id);setSearchId('');setSourcePage(1)}}} onDenied={deny}/>}
 </LiteratureActivity></div>
 <div hidden={taskView!=='materials'}><LiteratureActivity active={taskView==='materials'}>
 <div ref={materialsArea} tabIndex={-1}><LiteratureMaterials key={`${referenceId}:${revision}`} projectId={projectId} referenceId={referenceId} onSource={setSource} onDenied={deny}/></div>
 </LiteratureActivity></div>
 <div hidden={taskView!=='claims'}><LiteratureActivity active={taskView==='claims'}>
 <LiteratureClaims customerSci={customerSci} key={`claims:${revision}`} projectId={projectId} outputLanguage={outputLanguage} referenceId={referenceId} referenceTitles={Object.fromEntries(references.data?.items.map(r=>[r.id,r.record.title||`PMID ${r.pmid}`])??[])} source={source} onDenied={deny} onSelection={setClaim} onOpenTask={onOpenTask} onAddMaterials={()=>setTaskView('materials')}/>
 </LiteratureActivity></div>
 {!customerSci&&<div hidden={taskView!=='assistance'}><LiteratureActivity active={taskView==='assistance'}>
 <LiteratureAssistance key={`assistance:${revision}`} projectId={projectId} researchTopic={researchTopic} outputLanguage={outputLanguage} referenceId={referenceId} selection={claim} onDenied={deny} onOpenTask={onOpenTask}/>
 </LiteratureActivity></div>}
 </section></LiteratureActivity>
}
