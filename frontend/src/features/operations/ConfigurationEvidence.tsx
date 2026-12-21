import ActionToast from '../../shared/components/ActionToast'
import {configurationDiffValue} from './configurationDiffValues'
import {useEffect,useRef,useState} from 'react'
import {safeError,useI18n} from '../../shared/i18n'
import {configurationRequest} from './configurationApi'
import {OperationsError} from './operationsApi'
import {DateValue, Table} from './OperationsCommon'
import {categoryNames,basicFields,type VersionSummary,configurationFieldNames,businessNames,domainNames,object,validationMatches,type ConfigBinding,type ConfigCatalog,type ConfigDiff,type ConfigurationValidation,type ConfigurationVersion} from './configurationTypes'
function validationErrorName(code:string){
 if(code==='max_rows_exceeds_deployment')return '最大行数超过部署上限。'
 if(code==='default_count_exceeds_max_count')return '默认建议数不能超过最大建议数。'
 if(code==='duplicate_heading_alias')return '标题映射存在重复。'
 if(code.endsWith('exceeds_deployment'))return '参数超过部署上限。'
 if(code.includes('price_')||code.includes('unverified_price'))return '价格来源与核实状态不一致。'
 if(code.includes('not_registered'))return '身份引用尚未登记。'
 if(code.includes('incompatible_policy')||code.includes('fixed_provider_policy')||code.includes('model_not_installed')||code.includes('deployment_policy_missing'))return '政策与已安装业务不兼容。'
 return '验证问题待核对。'
}
export function ValidationEvidence({value,version,catalog,dirty}:{value:ConfigurationValidation|undefined;version:ConfigurationVersion;catalog:ConfigCatalog;dirty:boolean}){
 const {t}=useI18n()
 const stale=!!value&&(dirty||!validationMatches(value,version,catalog)&&value.status==='passed')
 return <section className="configuration-validation" aria-label={t('离线验证')}>
   <div><strong>{t(!value?'尚未离线验证':stale?'验证依据已过期':value.status==='passed'?'离线验证通过':'离线验证失败')}</strong>
     <small>{t('真实连通未测试')}</small></div>
   {value&&Object.entries(value.domains).map(([domain,result])=>result&&<div key={domain}>
     <span>{t(domainNames[domain as keyof typeof domainNames]??'未知')}</span>
     {result.errors.length?result.errors.map(code=><span role="alert" key={code}>{t(validationErrorName(code))}</span>)
       :<span>{t(result.status==='failed'?'离线验证失败':result.mode==='reused'?'复用域验证':'验证通过')}</span>}
   </div>)}
 </section>
}

export function DiffEvidence({diff}:{diff:ConfigDiff}){
 const {t}=useI18n()
 function field(path:string){
   const basic=basicFields.find(([key])=>path==='basic.'+key)
   if(basic)return t(basic[1])
   const [domain,key,category]=path.split('.')
   const operation=businessNames[(domain==='prompts'?key?.replace('_instruction',''):key) as keyof typeof businessNames]
   if(domain==='review'&&(key==='keywords'||key==='handling_notes')&&category){
     return t(categoryNames[category as keyof typeof categoryNames]??'未分类')+' · '+t(configurationFieldNames[key])
   }
   const label=path==='ncbi.enabled'?'PubMed 文献检索':path.endsWith('.price.version')?'价格版本':configurationFieldNames[path.split('.').at(-1)??'']
   return (operation?t(operation)+' · ':'')+t(label??domainNames[domain as keyof typeof domainNames]??'字段')
 }
 return <section className="configuration-diff" aria-label={t('查看配置差异')}>
   {diff.changes.length===0?<p>{t('没有字段差异。')}</p>:<Table headers={['字段','变更前','变更后']}>
     {diff.changes.map(row=>{
       const before=configurationDiffValue(row.path,row.before,t)
       const after=configurationDiffValue(row.path,row.after,t)
       return <tr key={row.path}>
       <th scope="row">{field(row.path)}</th>
       <td data-label={t('变更前')}>{before}</td>
       <td data-label={t('变更后')}>{before===after?t('内容已更新'):after}</td>
     </tr>})}
   </Table>}
 </section>
}
const kinds=[['task','任务绑定'],['writing_bundle','外发预览包绑定'],['review_round','审稿轮次绑定'],['school_confirmation','学校确认绑定'],['journal_confirmation','期刊确认绑定']] as const
export function BindingEvidence({onForbidden,active=true,versions=[]}:{onForbidden:()=>void;active?:boolean;versions?:VersionSummary[]}){
 const{t}=useI18n(),[kind,setKind]=useState<string>('task'),[id,setId]=useState(''),[result,setResult]=useState<ConfigBinding|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),request=useRef<AbortController|null>(null)
 useEffect(()=>()=>{request.current?.abort()},[])
 // eslint-disable-next-line react/set-state-in-effect
 useEffect(()=>{if(!active){request.current?.abort();request.current=null;setBusy(false)}},[active])
 async function read(){if(!active||request.current||!id.trim())return;const controller=new AbortController();request.current=controller;setBusy(true);setError('');setResult(null);try{const value=await configurationRequest<ConfigBinding>('/bindings/'+kind+'/'+encodeURIComponent(id.trim()),controller.signal);if(!object(value)||!['bound','legacy_unbound'].includes(value.status))throw new Error();if(!controller.signal.aborted)setResult(value)}catch(cause){if(!controller.signal.aborted){if(cause instanceof OperationsError&&cause.status===403)onForbidden();else setError(safeError(cause,'运营信息读取失败，请重试。'))}}finally{if(request.current===controller)request.current=null;if(!controller.signal.aborted)setBusy(false)}}
 const linked=versions.find(version=>version.id===result?.version_id)
 return <section aria-label={t('安全配置绑定')}>
   <form className="admin-account-toolbar" onSubmit={e=>{e.preventDefault();void read()}}>
     <div className="admin-filter-options">
       <label>{t('绑定对象类型')}<select disabled={busy} value={kind} onChange={e=>{setKind(e.target.value);setResult(null)}}>
         {kinds.map(([key,label])=><option key={key} value={key}>{t(label)}</option>)}
       </select></label>
     </div>
     <div className="admin-account-filters admin-search-fields">
       <label>{t('绑定对象标识')}<input type="search" disabled={busy} required maxLength={128} value={id} onChange={e=>{setId(e.target.value);setResult(null)}}/></label>
       <button disabled={!active||busy||!id.trim()}>{t('搜索')}</button>
     </div>
   </form>
   {error&&<ActionToast tone="error">{t(error)}</ActionToast>}
   {result&&<div role="status" className="configuration-summary">
     <div><span className="configuration-status" data-current={result.status==='bound'}>{t(result.status==='bound'?'已绑定':'历史对象缺少配置绑定依据')}</span>
       {result.status==='bound'&&linked&&<span>{t('创建时间')} <DateValue value={linked.created_at}/></span>}
     </div>
   </div>}
 </section>
}
