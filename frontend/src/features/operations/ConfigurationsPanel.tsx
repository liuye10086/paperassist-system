import ActionToast from '../../shared/components/ActionToast'
import DelayedStatus from '../../shared/components/DelayedStatus'
import {useCallback,useEffect,useRef,useState} from 'react'
import {WorkspaceIcon} from '../projects/WorkspaceShell'
import ConfigurationHistory from './ConfigurationHistory'
import {onApiSessionChanged} from '../../shared/api/client'
import {safeError,useI18n} from '../../shared/i18n'
import {OperationsError} from './operationsApi'
import {DateValue} from './OperationsCommon'
import {configurationRequest,readConfigurationHeader,readConfigurationVersion} from './configurationApi'
import {configurationDomains,domainNames,object,reviewCategories,validationMatches,type ConfigBundle,type ConfigCatalog,type ConfigDiff,type ConfigDomain,type ConfigurationCurrent,type ConfigurationEvent,type ConfigurationValidation,type ConfigurationVersion,type VersionSummary} from './configurationTypes'
import ConfigurationDomainForms from './ConfigurationDomainForms'
import {BindingEvidence,DiffEvidence,ValidationEvidence} from './ConfigurationEvidence'
import useDraftLeaveGuard,{type RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import './usageViews.css'
import './configurationViews.css'
type SwitchIntent={id:string;operation:'activate'|'rollback';body:{expected_revision:number;reason:string;request_key:string}}
const panes=[['overview','配置概览'],['versions','版本列表'],['selected','所选版本'],['verification','对比与验证'],['switch','启用与回退'],['events','操作事件'],['bindings','运行绑定']] as const
type Pane=typeof panes[number][0]
const paneIcons={overview:'chart',versions:'files',selected:'file',verification:'receipt',switch:'arrow',events:'receipt',bindings:'folder'} as const
export default function ConfigurationsPanel({onForbidden,active=true,registerLeaveGuard}:{onForbidden:()=>void;active?:boolean;registerLeaveGuard?:RegisterLeaveGuard}){
 const{t}=useI18n(),[available,setAvailable]=useState(true),[current,setCurrent]=useState<ConfigurationCurrent|null>(null),[catalog,setCatalog]=useState<ConfigCatalog|null>(null),[versions,setVersions]=useState<VersionSummary[]>([]),[events,setEvents]=useState<ConfigurationEvent[]>([]),[selected,setSelected]=useState<ConfigurationVersion|null>(null),[draft,setDraft]=useState<ConfigBundle|null>(null),[domain,setDomain]=useState<ConfigDomain>('models'),[validation,setValidation]=useState<ConfigurationValidation>(),[diff,setDiff]=useState<ConfigDiff|null>(null),[against,setAgainst]=useState('current'),[reason,setReason]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[pending,setPending]=useState<SwitchIntent|null>(null)
 const[draftUncertain,setDraftUncertain]=useState(false),[pane,setPane]=useState<Pane>('overview'),[reading,setReading]=useState(false)
 const activeRef=useRef(active),bootstrapped=useRef(false)
 const mutation=useRef<AbortController|null>(null),reads=useRef(new Set<AbortController>()),readOperation=useRef<{controller:AbortController;pane:Pane}|null>(null),alive=useRef(true),form=useRef<HTMLFormElement|null>(null)
 const dirty=!!draft&&!!selected&&JSON.stringify(draft)!==JSON.stringify(selected.bundle)
 useDraftLeaveGuard(registerLeaveGuard,available&&(dirty||!!reason.trim()),available&&(busy||!!pending||draftUncertain))
 const accept=useCallback((value:ConfigurationVersion)=>{bootstrapped.current=true;setSelected(value);setDraft(structuredClone(value.bundle));setValidation(value.validations?.[0]);setDiff(null);setNotice('');setPending(null);setDraftUncertain(false)},[])
 const denied=useCallback(()=>{setAvailable(false);setCurrent(null);setCatalog(null);setSelected(null);setDraft(null);setVersions([]);setEvents([]);setPending(null);setValidation(undefined);setDiff(null);setReason('');setError('');setNotice('');setDraftUncertain(false);setBusy(false);mutation.current?.abort();for(const controller of reads.current)controller.abort();onForbidden()},[onForbidden])
 const refresh=useCallback(async(initial=false)=>{if(!activeRef.current)return;const controller=new AbortController();reads.current.add(controller);try{const[header,list,history]=await Promise.all([readConfigurationHeader(controller.signal),configurationRequest<{items:VersionSummary[]}>('',controller.signal),configurationRequest<{items:ConfigurationEvent[]}>('/events',controller.signal)]);if(!Array.isArray(list.items)||!Array.isArray(history.items))throw new Error('配置响应无效，请重新读取。');if(!alive.current||controller.signal.aborted)return;const initialVersion=initial&&!bootstrapped.current&&header.current.version?await readConfigurationVersion(header.current.version.id,controller.signal):null;if(alive.current&&!controller.signal.aborted){setCurrent(header.current);setCatalog(header.catalog);setVersions(list.items);setEvents(history.items);if(initialVersion)accept(initialVersion);bootstrapped.current=true;return true}}catch(cause){if(alive.current&&!controller.signal.aborted){if(cause instanceof OperationsError&&cause.status===403)denied();else setError(safeError(cause,'运营信息读取失败，请重试。'))}}finally{reads.current.delete(controller);if(alive.current&&!controller.signal.aborted)setLoading(false)}},[accept,denied])
 // Initial restoration reads the server; no configuration state is derived from props.
 useEffect(()=>{alive.current=true;const unsubscribe=onApiSessionChanged(()=>{setAvailable(false);setSelected(null);setDraft(null);setCurrent(null);setCatalog(null);setVersions([]);setEvents([]);setPending(null);setValidation(undefined);setDiff(null);setReason('');setError('');setNotice('');setDraftUncertain(false);setBusy(false);mutation.current?.abort();for(const controller of reads.current)controller.abort()});const controllers=reads.current;return()=>{alive.current=false;unsubscribe();mutation.current?.abort();for(const controller of controllers)controller.abort()}},[])
 // Visibility pauses reads while preserving mounted forms and submitted mutations.
 // eslint-disable-next-line react/set-state-in-effect
 useEffect(()=>{const controllers=reads.current;activeRef.current=active;if(active&&available)void refresh(true);else{for(const controller of controllers)controller.abort();readOperation.current=null;setReading(false)}return()=>{for(const controller of controllers)controller.abort()}},[active,available,refresh])
 // A pane's detail/diff GET is disposable; submitted POST requests remain independent.
 // eslint-disable-next-line react/set-state-in-effect
 useEffect(()=>{if((readOperation.current)&&readOperation.current.pane!==pane){readOperation.current.controller.abort();readOperation.current=null;setReading(false)}},[pane])
 async function runRead(action:(signal:AbortSignal)=>Promise<void>){if(!activeRef.current||mutation.current||readOperation.current||!available)return;const controller=new AbortController();readOperation.current={controller,pane};reads.current.add(controller);setReading(true);setError('');setNotice('');try{await action(controller.signal)}catch(cause){if(alive.current&&!controller.signal.aborted){if(cause instanceof OperationsError&&cause.status===403)denied();else setError(safeError(cause,'运营信息读取失败，请重试。'))}}finally{reads.current.delete(controller);if(readOperation.current?.controller===controller){readOperation.current=null;if(alive.current)setReading(false)}}}
 async function run(action:(signal:AbortSignal)=>Promise<void>){if(!activeRef.current||mutation.current||readOperation.current||!available)return;const controller=new AbortController();mutation.current=controller;setBusy(true);setError('');setNotice('');try{await action(controller.signal)}catch(cause){if(!alive.current||controller.signal.aborted)return;if(cause instanceof OperationsError&&cause.status===403){denied();return}setError(safeError(cause,'运营信息读取失败，请重试。'));if(cause instanceof OperationsError&&cause.status>=400&&cause.status<500)setPending(null);if(cause instanceof OperationsError&&cause.status===409)await refresh()}finally{if(mutation.current===controller)mutation.current=null;if(alive.current&&!controller.signal.aborted)setBusy(false)}}
 async function writeVersion(path:string,signal:AbortSignal,body:unknown){try{return await configurationRequest<ConfigurationVersion>(path,signal,body)}catch(cause){if(!(cause instanceof OperationsError)&&!signal.aborted){setDraftUncertain(true);throw new Error('草稿保存结果尚未确认，请读取历史版本核对，避免重复创建。')}throw cause}}
 function adopt(value:ConfigurationVersion,message:string){if(!alive.current)return;accept(value);setNotice(message);void refresh()}
 function checkDraft(){if(!draft||!form.current?.reportValidity())return false;if(draft.journals.default_count>draft.journals.max_count){setError('默认建议数不能超过最大建议数。');return false}const aliases=draft.schools.heading_aliases.map(v=>v.text.toLocaleLowerCase());if(new Set(aliases).size!==aliases.length){setError('标题映射存在重复。');return false}if(reviewCategories.some(k=>draft.review.keywords[k].length>20||draft.review.keywords[k].some(w=>w.length>40||!w.trim()))){setError('每行一个字面词，最多20个，每词1至40字。');return false}return true}
 async function choose(id:string){if(dirty){setError('先保存或放弃本地修改，再选择其他版本。');return}await runRead(async signal=>{const value=await readConfigurationVersion(id,signal);if(!signal.aborted&&alive.current){accept(value);setPane('selected')}})}
 function save(){if(!selected||!checkDraft())return;void run(async signal=>adopt(await writeVersion('/'+encodeURIComponent(selected.id)+'/save',signal,{bundle:draft}),'草稿已保存为新修订。'))}
 function switchVersion(operation:'activate'|'rollback'){if(!selected||!current)return;if(reason.trim().length<5||reason.trim().length>500){setError('填写5至500字的具体理由。');return}const intent:SwitchIntent={id:selected.id,operation,body:{expected_revision:current.revision,reason:reason.trim(),request_key:crypto.randomUUID()}};setPending(intent);void sendSwitch(intent)}
 async function sendSwitch(intent:SwitchIntent){await run(async signal=>{try{await configurationRequest('/'+encodeURIComponent(intent.id)+'/'+intent.operation,signal,intent.body)}catch(cause){if(!(cause instanceof OperationsError)&&!signal.aborted){setError('操作结果尚未确认，请先读取当前配置与事件。');return}throw cause}if(signal.aborted||!alive.current)return;setPending(null);setNotice('配置已切换，仅影响以后新操作。');await refresh()})}
 if(!available)return <p>{t('管理员权限已变化，请核对账号权限。')}</p>
 const valid=!!selected&&!!catalog&&validationMatches(validation,selected,catalog)&&!dirty
 const canSwitch=valid&&selected?.sha256!==current?.version?.sha256
 const wasActive=events.some(e=>e.after_version_id===selected?.id)
 const version=current?.version
 const overview=version?.bundle??catalog?.default_bundle
 const locked=reading||busy||loading
 function reload(){
   setLoading(true)
   setError('')
   void refresh(true).then(ok=>{if(ok)setDraftUncertain(false)})
 }
 return <section className="configuration-panel configuration-layered admin-report-panel admin-selects" aria-label={t('配置治理')}>
   <div className="admin-account-toolbar usage-navigation">
     <nav className="usage-view-tabs" aria-label={t('配置治理视图')}>
       {panes.map(([key,label])=><button type="button" key={key} aria-pressed={pane===key} onClick={()=>setPane(key)}><WorkspaceIcon name={paneIcons[key]}/>{t(label)}</button>)}
     </nav>
     {pane==='overview'&&<button type="button" className="admin-account-refresh" disabled={locked} onClick={reload}>{t('刷新')}</button>}
   </div>
   {loading&&!current&&<DelayedStatus>{t('正在读取运营信息……')}</DelayedStatus>}
   {error && (current && !pending && !draftUncertain ? <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>
     : <p className="error-panel" role="alert">{t(error)}</p>)}
   {dirty&&<p role="status">{t('有未保存的修改')}</p>}
   {notice&&<ActionToast onDismiss={() => setNotice('')}>{t(notice)}</ActionToast>}
   {pane==='overview'&&overview&&<section className="configuration-overview">
     <div className="configuration-summary">
       <div>
         <span className="configuration-status" data-current={!!version}>{t(version?'当前有效':'尚无有效配置')}</span>
         {version?<DateValue value={version.created_at}/>:<strong>{t('安装默认值')}</strong>}
       </div>
       {version
         ?<button disabled={locked||!!pending} onClick={()=>selected?.id===version.id?setPane('selected'):void choose(version.id)}>{t('查看当前配置')}</button>
         :<button disabled={locked||draftUncertain||dirty||!!pending} onClick={()=>void run(async signal=>{adopt(await writeVersion('/baseline',signal,{}),'草稿已建立。');setPane('selected')})}>{t('从已安装设置创建基线草稿')}</button>}
     </div>
     <dl className="configuration-metrics">
       <div><dt>{t('真实模型调用')}</dt><dd>{t(overview.models.real_calls_enabled?'已开启':'已关闭')}</dd></div>
       <div><dt>{t('PubMed 文献检索')}</dt><dd>{t(overview.ncbi.enabled?'已开启':'已关闭')}</dd></div>
       <div><dt>{t('任务并发数')}</dt><dd>{overview.basic.worker_concurrency}</dd></div>
       <div><dt>{t('最大行数（行）')}</dt><dd>{overview.basic.max_rows.toLocaleString()}</dd></div>
     </dl>
   </section>}
   {(['versions','events'] as const).map(view=><div key={view} hidden={pane!==view}>
     <ConfigurationHistory view={view} versions={versions} events={events} currentId={version?.id} disabled={locked||!!pending}
       choose={choose} loading={locked} refresh={reload}/>
   </div>)}
   {!selected&&['selected','verification','switch'].includes(pane)&&!loading&&<section className="configuration-placeholder">
     <p>{t('先从版本列表选择修订，或从当前配置建立草稿。')}</p>
     <button onClick={()=>setPane('versions')}>{t('查看版本列表')}</button>
   </section>}
   {selected&&catalog&&draft&&<>
     {['selected','verification','switch'].includes(pane)&&<div className="configuration-summary">
       <div>
         <span className="configuration-status" data-current={version?.id===selected.id}>{t(version?.id===selected.id?'当前有效':wasActive?'曾经生效':'已保存修订')}</span>
         <DateValue value={selected.created_at}/>
       </div>
       {pane==='selected'&&(dirty
         ?<button disabled={reading||busy} onClick={()=>{setDraft(structuredClone(selected.bundle));setError('')}}>{t('放弃本地修改')}</button>
         :<button disabled={reading||busy||!!pending||draftUncertain} onClick={()=>void run(async signal=>adopt(await writeVersion('/'+encodeURIComponent(selected.id)+'/copy',signal,{}),'草稿已建立。'))}>{t('复制为草稿')}</button>)}
     </div>}
     <div hidden={pane!=='selected'} className="configuration-view">
       <nav className="configuration-domain-nav" aria-label={t('配置分区')}>
         {configurationDomains.map(key=><button key={key} disabled={reading||busy||!!pending} aria-pressed={domain===key} onClick={()=>setDomain(key)}>{t(domainNames[key])}</button>)}
       </nav>
       <form ref={form} onSubmit={e=>{e.preventDefault();save()}}>
         {configurationDomains.map(key=><fieldset key={key} hidden={domain!==key} aria-label={t(domainNames[key])} disabled={reading||busy||!!pending||selected.id===version?.id||domain!==key}>
           <ConfigurationDomainForms domain={key} bundle={draft} catalog={catalog} onChange={value=>{setDraft(value);setDiff(null);setNotice('')}}/>
         </fieldset>)}
         <button disabled={reading||busy||!dirty||!!pending||draftUncertain}>{t('保存为新修订')}</button>
       </form>
     </div>
     <div hidden={pane!=='verification'} className="configuration-view">
       <div className="configuration-actions admin-filter-options"><label>{t('对比依据')}<select value={against} disabled={reading||busy} onChange={e=>{setAgainst(e.target.value);setDiff(null)}}><option value="current">{t('与当前配置对比')}</option><option value="parent">{t('与父版本对比')}</option></select></label><button disabled={reading||busy||dirty||!!pending||draftUncertain} onClick={()=>void runRead(async signal=>{const againstId=against==='current'?current?.version?.id:selected.parent_id;const value=await configurationRequest<ConfigDiff>('/'+encodeURIComponent(selected.id)+'/diff'+(againstId?'?against='+encodeURIComponent(againstId):''),signal);if(!Array.isArray(value.changes))throw new Error('配置响应无效，请重新读取。');if(!signal.aborted)setDiff(value)})}>{t('查看配置差异')}</button>
     <button disabled={reading||busy||dirty||!!pending||draftUncertain} onClick={()=>void run(async signal=>{const value=await configurationRequest<ConfigurationValidation>('/'+encodeURIComponent(selected.id)+'/validate',signal,{});if(!object(value)||!['passed','failed'].includes(value.status)||!object(value.domains)||value.version_id!==selected.id||value.sha256!==selected.sha256)throw new Error('配置响应无效，请重新读取。');if(!signal.aborted)setValidation(value)})}>{t('离线验证')}</button></div>
       {diff&&<DiffEvidence diff={diff}/>}
       <ValidationEvidence value={validation} version={selected} catalog={catalog} dirty={dirty}/>
     </div>
     <div hidden={pane!=='switch'} className="configuration-view configuration-switch">
       <label>{t('配置变更理由')}
         <textarea aria-label={t('配置变更理由')} minLength={5} maxLength={500} disabled={reading||busy||!!pending} placeholder={t('填写5至500字的具体理由。')} value={reason} onChange={e=>setReason(e.target.value)}/>
       </label>
       <p>{t('变更仅影响新任务和后续操作。')} <span>{t('并发数是否生效，请查看运行状态。')}</span></p>
       {!valid&&<p>{t('请先保存并通过离线验证。')}</p>}
       <div className="configuration-actions">
         <button disabled={reading||busy||!canSwitch||!!pending} onClick={()=>switchVersion('activate')}>{t('启用此修订')}</button>
         <button disabled={reading||busy||!canSwitch||!wasActive||!!pending} onClick={()=>switchVersion('rollback')}>{t('回退到此版本')}</button>
         {pending&&<button disabled={reading||busy} onClick={()=>void sendSwitch(pending)}>{t('重试原配置操作')}</button>}
       </div>
     </div>
   </>}
   <div hidden={pane!=='bindings'} className="configuration-view">
     <BindingEvidence onForbidden={denied} active={active&&pane==='bindings'} versions={versions}/>
   </div>
 </section>
}
