import ActionToast from '../../shared/components/ActionToast'
import {journalMaterialLabel} from './customerJournalText'
import useDraftLeaveGuard,{type RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import {useState} from 'react'
import {useI18n} from '../../shared/i18n'
import ProjectDownloadLink from '../../shared/components/ProjectDownloadLink'
import JournalMaterialPreview from './JournalMaterialPreview'
import {fieldLabels,materialKey,materialSelection,splitTags,syntheticLabel,type Evidence,type Field,type MaterialCandidate,type Profile,type ProfileRequest} from './contracts'
type DraftEvidence={status:Evidence['status'];value:string;currency:string;quote:string;location:string;conditions:string;verified_on:string;unconditional:boolean;article_types:string;oa:string}
const emptyEvidence=():DraftEvidence=>({status:'unknown',value:'',currency:'USD',quote:'',location:'',conditions:'',verified_on:'',unconditional:false,article_types:'',oa:''})
const empty=(name=''):ProfileRequest=>({name,source_type:'user_provided',official_url:'',source_url:'',source_text:'',source_status:'available',verified_on:new Date().toLocaleDateString('sv-SE'),conditions:'',permission:'',fields:{}})
export default function JournalSourceForm({projectId,profiles,materials,busy,onSave,onUnavailable,registerLeaveGuard,initialName='',customerSci=false}:{customerSci?:boolean;initialName?:string;projectId:string;profiles:Profile[];materials:MaterialCandidate[];busy:boolean;onSave:(p:ProfileRequest)=>Promise<boolean>;onUnavailable?:()=>void;registerLeaveGuard?:RegisterLeaveGuard}){
 const [dirty,setDirty]=useState(false);useDraftLeaveGuard(registerLeaveGuard,dirty,false)
 const {t}=useI18n();const [draft,setDraft]=useState(()=>empty(initialName));const [previous,setPrevious]=useState('');const [material,setMaterial]=useState('');const [fields,setFields]=useState<Partial<Record<Field,DraftEvidence>>>({});const [error,setError]=useState('')
 const parent=profiles.find(p=>p.id===previous)
 const chosenMaterial=materials.find(m=>materialKey(m)===material)??(parent?.material&&materialKey(parent.material)===material?parent.material:null)
 function baseVersion(id:string){
  if(registerLeaveGuard&&dirty&&!window.confirm(t('当前项目有未保存的修改。离开并放弃这些修改？')))return
  setPrevious(id);setError('')
  const p=profiles.find(v=>v.id===id)
  if(!p){setDraft(empty(initialName));setMaterial('');setFields({});return}
  setDraft({name:p.name,source_type:customerSci&&!p.synthetic?'user_provided':p.source_type,official_url:p.official_url,source_url:p.source_url,source_text:p.source_text,source_status:p.source_status,verified_on:p.verified_on,conditions:p.conditions,permission:p.permission,fields:{}})
  setMaterial(!customerSci&&p.material?materialKey(p.material):'')
  setFields(Object.fromEntries(Object.entries(p.fields).map(([key,evidence])=>{
   const {value,location,applicability}=evidence
   const fee=value!==null&&typeof value==='object'&&!Array.isArray(value)?value:null
   const fileLocation=customerSci&&p.material?.content?.items?.some(item=>item.id===location)
   return [key,{
    status:evidence.status,value:Array.isArray(value)?value.join(', '):String(fee?.amount??value??''),currency:fee?.currency??'USD',
    quote:evidence.quote,location:fileLocation?'':location,conditions:evidence.conditions??'',verified_on:evidence.verified_on??'',
    unconditional:!!applicability?.unconditional,article_types:applicability?.article_types?.join(', ')??'',oa:applicability?.oa==null?'':String(applicability.oa),
   }]
  })))
 }
 function update(key:Field,part:Partial<DraftEvidence>){setFields(old=>({...old,[key]:{...(old[key]??emptyEvidence()),...part}}))}
 async function save(){setError('');const output:Partial<Record<Field,Evidence>>={}
  if(!draft.source_text.trim()&&!chosenMaterial){setError(customerSci?'请粘贴来源原文。':'请提供来源原文或选择公共资料；网址本身不是证据。');return}
  for(const key of Object.keys(fieldLabels) as Field[]){const e=fields[key]??emptyEvidence();let value:Evidence['value']=null
   if(e.status==='verified'){
    if(!e.quote.trim()||!e.location.trim()||!e.value.trim()){setError('已核对字段必须填写值、原文引文和定位。');return}
    if(!chosenMaterial&&!draft.source_text.includes(e.quote)){setError('字段引文必须逐字出现在来源原文中。');return}
    if(key==='fee'){if(!Number.isFinite(Number(e.value))||Number(e.value)<0||!/^[A-Z]{3}$/.test(e.currency)){setError('费用和预算须为非负数字及三位大写币种。');return}value={amount:Number(e.value),currency:e.currency}}
    else if(key==='oa'){if(!['true','false'].includes(e.value)){setError('已核对字段必须填写值、原文引文和定位。');return}value=e.value==='true'}
    else value=key==='review_duration'?e.value:splitTags(e.value)
   }
   output[key]={value,status:e.status,quote:e.quote,location:e.location,...(e.conditions?{conditions:e.conditions}:{}),...(e.verified_on?{verified_on:e.verified_on}:{}),...(key==='fee'&&e.status==='verified'?{applicability:e.unconditional?{unconditional:true}:{article_types:splitTags(e.article_types),oa:e.oa===''?null:e.oa==='true'}}:{})}
  }
  if(draft.source_type==='synthetic'){
   if(!draft.name.toLowerCase().includes('synthetic')){setError('合成资料名称须含 synthetic，网址须使用 .test 或 .invalid。');return}
   for(const value of [draft.source_url,draft.official_url]){if(value){try{if(!/\.(test|invalid)$/.test(new URL(value).hostname))throw new Error()}catch{setError('合成资料名称须含 synthetic，网址须使用 .test 或 .invalid。');return}}}
  }
  if(await onSave({...draft,source_type:parent?.synthetic?'synthetic':draft.source_type,fields:output,material:chosenMaterial?materialSelection(chosenMaterial):null,...(previous?{previous_version_id:previous}:{})})){setDirty(false);setPrevious('');setDraft(empty());setMaterial('');setFields({})}
 }
 return <form onChangeCapture={()=>setDirty(true)} className="project-form journal-panel" aria-label={t('登记期刊资料')} onSubmit={e=>{e.preventDefault();void save()}}><fieldset disabled={busy}><legend>{t('登记期刊资料')}</legend><p>{t('来源网址仅登记，不访问外网。字段未注明时保留未知；已核对只代表所登记材料内部核对。')}</p>
 <label>{t('以已有资料另存新版本')}<select value={previous} onChange={e=>baseVersion(e.target.value)}><option value="">{t('新建独立资料')}</option>{profiles.map(p=><option key={p.id} value={p.id} disabled={profiles.some(v=>v.previous_version_id===p.id)}>{p.name} · {p.verified_on}</option>)}</select></label>
 <div className="project-fields">{(['name','official_url','source_url','verified_on','conditions','permission'] as const).map(key=><label key={key}>{t({name:'期刊及来源名称',official_url:'期刊官网',source_url:'来源 URL',verified_on:'核实日期',conditions:'来源条件',permission:'材料许可与使用依据'}[key])}<input type={key==='verified_on'?'date':key.endsWith('url')?'url':'text'} required={!key.endsWith('url')} maxLength={key==='name'?300:key==='conditions'?4000:2000} value={draft[key]} onChange={e=>setDraft(old=>({...old,[key]:e.target.value}))}/></label>)}</div>
 <div className="project-fields">{!customerSci&&<label>{t('来源类型')}<select disabled={parent?.synthetic} value={draft.source_type} onChange={e=>setDraft(old=>({...old,source_type:e.target.value as ProfileRequest['source_type']}))}>{['official_local','open_local','user_provided','synthetic'].map(kind=><option key={kind} value={kind}>{t({official_local:'本地官方材料',open_local:'本地开放材料',user_provided:'用户提供材料',synthetic:syntheticLabel}[kind]!)}</option>)}</select></label>}<label>{t('来源状态')}<select value={draft.source_status} onChange={e=>setDraft(old=>({...old,source_status:e.target.value as ProfileRequest['source_status']}))}>{['available','unavailable','expired'].map(v=><option key={v} value={v}>{t({available:'可用',unavailable:'来源不可用',expired:'来源已过期'}[v]!)}</option>)}</select></label></div>
 {draft.source_type==='synthetic'&&<p className="warning-panel">{t(syntheticLabel)}</p>}
 <label>{t('来源原文')}<textarea rows={5} maxLength={60000} value={draft.source_text} onChange={e=>setDraft(old=>({...old,source_text:e.target.value}))}/></label>
 {!customerSci&&<><label>{t('来源公共资料（可选）')}<select value={material} onChange={e=>setMaterial(e.target.value)}><option value="">{t('不选择资料')}</option>{materials.map(m=><option key={materialKey(m)} value={materialKey(m)}>{journalMaterialLabel(m)}</option>)}{parent?.material&&!materials.some(m=>materialKey(m)===materialKey(parent.material!))&&<option value={materialKey(parent.material)}>{parent.material.label??t('研究资料')} · {t('历史资料，保存时重新校验')}</option>}</select></label>
 {materials.find(m=>materialKey(m)===material)?.download_url&&<ProjectDownloadLink href={materials.find(m=>materialKey(m)===material)!.download_url!} filename="source">{t('查看来源文件')}</ProjectDownloadLink>}
 <p>{t('公共资料引文须使用材料中的原文及对应条目 ID；保存时后端逐字段校验。')}</p>
 {chosenMaterial&&<JournalMaterialPreview key={materialKey(chosenMaterial)} projectId={projectId} material={chosenMaterial} onUnavailable={onUnavailable}/>}</>}
 <div className="journal-field-grid">{(Object.keys(fieldLabels) as Field[]).map(key=>{const f=fields[key]??emptyEvidence();const heading=<>{t(fieldLabels[key])} · {t({verified:'材料内已核对',unknown:'未知',unavailable:'来源不可用'}[f.status])}</>;const body=<><label>{t('字段状态')}<select aria-label={t('{field}状态',{field:t(fieldLabels[key])})} value={f.status} onChange={e=>update(key,{status:e.target.value as Evidence['status']})}>{(['unknown','verified','unavailable'] as const).map(v=><option key={v} value={v}>{t({verified:'材料内已核对',unknown:'未知',unavailable:'来源不可用'}[v])}</option>)}</select></label>
 {f.status==='verified'&&<>{key==='oa'?<label>{t('字段值')}<select value={f.value} onChange={e=>update(key,{value:e.target.value})}><option value="">{t('请选择')}</option><option value="true">{t('是')}</option><option value="false">{t('否')}</option></select></label>:<label>{t(key==='fee'?'费用金额':key==='review_duration'?'时长条件原文':'字段值（逗号或换行分隔）')}<input type={key==='fee'?'number':'text'} min={key==='fee'?0:undefined} step={key==='fee'?'any':undefined} value={f.value} onChange={e=>update(key,{value:e.target.value})}/></label>}
 {key==='fee'&&<><label>{t('币种')}<input maxLength={3} value={f.currency} onChange={e=>update(key,{currency:e.target.value.toUpperCase()})}/></label><label><input type="checkbox" checked={f.unconditional} onChange={e=>update(key,{unconditional:e.target.checked})}/>{t('来源明确无条件适用')}</label>{!f.unconditional&&<><label>{t('费用适用文章类型')}<input value={f.article_types} onChange={e=>update(key,{article_types:e.target.value})}/></label><label>{t('费用适用 OA')}<select value={f.oa} onChange={e=>update(key,{oa:e.target.value})}><option value="">{t('未知')}</option><option value="true">{t('是')}</option><option value="false">{t('否')}</option></select></label></>}</>}
 <label>{t('逐字原文引文')}<textarea value={f.quote} onChange={e=>update(key,{quote:e.target.value})}/></label><label>{t(customerSci?'原文位置':'原文位置或片段定位编号')}<input value={f.location} onChange={e=>update(key,{location:e.target.value})}/></label><label>{t('字段核实日期（留空继承来源）')}<input type="date" value={f.verified_on} onChange={e=>update(key,{verified_on:e.target.value})}/></label><label>{t('字段适用条件（留空继承来源）')}<input value={f.conditions} onChange={e=>update(key,{conditions:e.target.value})}/></label></>}
 </>;return customerSci?<fieldset key={key}><legend>{heading}</legend>{body}</fieldset>:<details key={key}><summary>{heading}</summary>{body}</details>})}</div>{error&&<ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}<button type="submit" className="button-primary">{t('保存期刊资料新版本')}</button></fieldset></form>
}
