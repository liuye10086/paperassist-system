import ReadableDetails from '../../shared/components/ReadableDetails'
import {useI18n} from '../../shared/i18n'
import type {DeliveryMember, DeliverySnapshot} from './deliveryPackageContracts'

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const labels: Record<string, string> = {
  limitations:'科学限制', warnings:'注意事项', gaps:'研究缺口', conflicts:'事实冲突', quality:'质量检查',
  license:'使用许可', restrictions:'使用限制', distribution:'分发范围', redistribution:'再次分发',
  scope:'适用范围', caption:'图注', panel_order:'图版顺序', panel_labels:'分图标签',
  text_verification:'文字核对', font_verification:'字体核对', semantic_verification:'内容语义核对',
  language_review:'语言核对', blind:'盲审交付', checks:'检查记录', verification_status:'核对状态',
  strength:'主张强度', review_decision:'审核决定', observation_level:'观察层级',
}

type Statement = {label:string; value:unknown; facts:number[]; scopes:number[]; field?:string}
function statements(notices: unknown[]) {
  const groups = new Map<string, Statement>()
  for (const notice of notices) {
    if (!record(notice) || typeof notice.path!=='string' || !Object.hasOwn(notice,'value')) {
      groups.set('legacy'+groups.size, {label:'来源说明与限制', value:notice, facts:[], scopes:[]})
      continue
    }
    const path=notice.path
    const field=path.split('.').at(-1) ?? ''
    const fact=/\.facts\[(\d+)\]\.[a-z_]+$/.exec(path)
    // Keep the parent source, field and exact value together. A single different
    // status or a limitation on another object stays independently visible.
    const key=JSON.stringify([fact?path.replace(fact[0],'.facts[].'+field):path,notice.value])
    const scope=fact && /^\$\.finding\.content(?:\.sources\[(\d+)\]\.content)?$/.exec(path.slice(0, fact.index))
    const entry=groups.get(key) ?? {
      label:Object.hasOwn(labels,field)?labels[field]:'来源说明与限制',value:notice.value,facts:[] as number[],
      scopes:scope?[scope[1]===undefined?0:Number(scope[1])+1]:[], field,
    }
    if (fact) entry.facts.push(Number(fact[1])+1)
    groups.set(key,entry)
  }
  // The finding often projects its source facts verbatim. Combine only
  // identical fields, values and fact ranges, retaining each scope's label.
  const statements=[...groups.values()]
  const shared=new Map<string,Statement>()
  return statements.filter(entry=>{
    if(!entry.scopes.length)return true
    const key=JSON.stringify([entry.field,entry.value,entry.facts])
    const first=shared.get(key)
    if(!first){shared.set(key,entry);return true}
    first.scopes.push(...entry.scopes)
    return false
  })
}

function factNumbers(facts:number[]) {
  const spans: string[]=[]
  for (let i=0;i<facts.length;i++) {
    const start=facts[i]
    while (facts[i+1]===facts[i]+1) i++
    spans.push(start===facts[i]?String(start):start+'–'+facts[i])
  }
  return spans.join(', ')
}

// Display the same source declarations once when the report and its result
// sheet carry identical notices. Original snapshot data stays untouched.
export function DeliverySourceNotices({snapshot,memberLabel}:{
  snapshot:DeliverySnapshot;memberLabel:(member:DeliveryMember)=>string
}) {
  const {t}=useI18n()
  const shared=new Map<string,{files:string[];items:unknown[]}>()
  const other:unknown[]=[]
  for (const item of snapshot.source_notices ?? []) {
    if(!record(item) || !Array.isArray(item.notices)){other.push(item);continue}
    const file=snapshot.members.find(member=>member.id===item.member_id)
    if(!file){other.push(item);continue}
    const key=JSON.stringify(item.notices)
    const group=shared.get(key) ?? {files:[] as string[],items:item.notices}
    group.files.push(memberLabel(file))
    shared.set(key,group)
  }
  return <>
    {[...shared.values()].map(({files,items},index)=><div key={index}>
      <h5>{files.join('、')}</h5>
      <dl>{statements(items).map(({label,value,facts,scopes},i)=><div key={i}>
        <dt>{t(label)}{facts.length>0 && <> · <span>{t('事实 {numbers}',{numbers:factNumbers(facts)})}</span></>}
          {scopes.some(n=>n>0)&&<> · <span>{scopes.map(n=>n?t('来源 {number}',{number:n}):t('研究成果')).join('、')}</span></>}
        </dt>
        <dd><ReadableDetails value={value} readerView/></dd>
      </div>)}</dl>
    </div>)}
    {other.length>0 && <ReadableDetails value={other} readerView/>}
  </>
}

export function DeliveryMemberDetails({snapshot,member}:{snapshot:DeliverySnapshot;member:DeliveryMember}) {
  const {source_notices,...metadata}=member.source_metadata ?? {}
  const shown=source_notices && snapshot.source_notices?.some(item=>record(item) && item.member_id===member.id
    && Array.isArray(item.notices) && JSON.stringify(item.notices)===JSON.stringify(source_notices))
  const value={image:member.image,presentation:member.presentation,source_metadata:shown?metadata:member.source_metadata}
  return <ReadableDetails value={value} readerView/>
}
