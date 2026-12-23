import ReadableDetails from '../../shared/components/ReadableDetails'
import DetailDialog from '../../shared/components/DetailDialog'
import PagedList from '../../shared/components/PagedList'
import {useMemo} from 'react'
import {useI18n} from '../../shared/i18n'
import type {DeliveryMember, DeliverySnapshot} from './deliveryPackageContracts'

type NoticeSnapshot=Pick<DeliverySnapshot,'members'|'source_notices'>

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const notice = (item:unknown):item is {path:string;value:unknown} =>
  record(item) && typeof item.path==='string' && Object.hasOwn(item,'value')
const fieldName=(path:string)=>path.slice(path.lastIndexOf('.')+1)
const warningFields=new Set(['conflicts','warnings','gaps','limitations','restrictions','license'])

// These values come from immutable JSON snapshots. Compare them in place
// instead of building a string containing every notice or every fact number.
function sameValue(a:unknown,b:unknown):boolean {
  if (a===b)return true
  if (Array.isArray(a))return Array.isArray(b)&&a.length===b.length&&a.every((value,i)=>sameValue(value,b[i]))
  if (!record(a)||!record(b))return false
  const keys=Object.keys(a)
  return keys.length===Object.keys(b).length&&keys.every(key=>Object.hasOwn(b,key)&&sameValue(a[key],b[key]))
}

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
  for (const item of notices) {
    if (!notice(item)) {
      groups.set('legacy'+groups.size, {label:'来源说明与限制', value:item, facts:[], scopes:[]})
      continue
    }
    const {path,value}=item
    const field=fieldName(path)
    const fact=/\.facts\[(\d+)\]\.[a-z_]+$/.exec(path)
    // Keep the parent source, field and exact value together. A single different
    // status or a limitation on another object stays independently visible.
    const key=JSON.stringify([fact?path.replace(fact[0],'.facts[].'+field):path,value])
    const scope=fact && /^\$\.finding\.content(?:\.sources\[(\d+)\]\.content)?$/.exec(path.slice(0, fact.index))
    const entry=groups.get(key) ?? {
      label:Object.hasOwn(labels,field)?labels[field]:'来源说明与限制',value,facts:[] as number[],
      scopes:scope?[scope[1]===undefined?0:Number(scope[1])+1]:[], field,
    }
    if (fact) entry.facts.push(Number(fact[1])+1)
    groups.set(key,entry)
  }
  // The finding often projects its source facts verbatim. Combine only
  // identical fields, values and fact ranges, retaining each scope's label.
  const statements=[...groups.values()]
  const shared=new Map<string,Statement[]>()
  return statements.filter(entry=>{
    if(!entry.scopes.length)return true
    const key=JSON.stringify([entry.field,entry.value,entry.facts.length,entry.facts[0]])
    const matching=shared.get(key)??[]
    const first=matching.find(row=>sameValue(row.facts,entry.facts))
    if(!first){matching.push(entry);shared.set(key,matching);return true}
    first.scopes.push(entry.scopes[0])
    return false
  })
}

function factRanges(facts:number[]) {
  const spans: string[]=[]
  for (let i=0;i<facts.length;i++) {
    const start=facts[i]
    while (facts[i+1]===facts[i]+1) i++
    spans.push(start===facts[i]?String(start):start+'–'+facts[i])
  }
  return spans
}

// Show linked files first and unlinked legacy notices last, in snapshot order.
function* noticeLists(snapshot:NoticeSnapshot) {
  const members=new Map(snapshot.members.map(m=>[m.id,m]))
  for(const linked of [true,false]){
    for (const item of snapshot.source_notices ?? []) {
      if(!record(item)||!Array.isArray(item.notices)){
        if(!linked)yield {items:[item]}
        continue
      }
      const file=typeof item.member_id==='string'?members.get(item.member_id):undefined
      if(!!file===linked&&item.notices.length)yield {file,items:item.notices}
    }
  }
}

function summary(snapshot:NoticeSnapshot) {
  const warnings=new Set<string>()
  let present=false
  for(const {items} of noticeLists(snapshot)) {
    present=true
    for(const item of items) {
      const structured=notice(item)
      if(structured&&!warningFields.has(fieldName(item.path)))continue
      const value=structured?item.value:item
      for(const text of Array.isArray(value)?value:[value]){
        if(typeof text==='string'&&text.trim())warnings.add(text)
        if(warnings.size===3)return [...warnings]
      }
    }
  }
  return present?[...warnings]:null
}

// Combine files only when their full ordered declarations match.
function groupedNotices(snapshot:NoticeSnapshot) {
  const groups:{files:DeliveryMember[];items:unknown[]}[]=[]
  const other:unknown[]=[]
  for(const {file,items} of noticeLists(snapshot)) {
    if(!file){for(const item of items)other.push(item);continue}
    const group=groups.find(group=>sameValue(group.items,items))
    if(group)group.files.push(file)
    else groups.push({files:[file],items})
  }
  if(other.length)groups.push({files:[],items:other})
  return groups.flatMap(({files,items})=>statements(items).map(item=>({...item,files})))
}

type NoticeProps={snapshot:NoticeSnapshot;memberLabel:(member:DeliveryMember)=>string}
export function DeliverySourceNotices({snapshot,memberLabel}:NoticeProps) {
  const {t}=useI18n()
  const warnings=useMemo(()=>summary(snapshot),[snapshot])
  if(!warnings)return null
  return <>
    <h4>{t('来源限制与材料声明')}</h4>
    {warnings.length>0&&<ul>{warnings.map(text=><li key={text}><ReadableDetails value={text} readerView/></li>)}</ul>}
    <DetailDialog trigger={t('查看来源依据')} title={t('来源限制与材料声明')}>
      <NoticeDetails snapshot={snapshot} memberLabel={memberLabel}/>
    </DetailDialog>
  </>
}

function NoticeDetails({snapshot,memberLabel}:NoticeProps) {
  const {t}=useI18n()
  const rows=useMemo(()=>groupedNotices(snapshot),[snapshot])
  return <PagedList items={rows} pageSize={20}>{(page,start)=>page.map(({label,value,facts,scopes,files},i)=><div key={start+i}>
      {files.length>0&&page[i-1]?.files!==files&&<h5>{files.map(memberLabel).join(t('、'))}</h5>}
      <dl><div>
        <dt>{t(label)}{facts.length>0&&<PagedList items={factRanges(facts)} pageSize={20}>
          {numbers=><span>{t('事实 {numbers}',{numbers:numbers.join(', ')})}</span>}
        </PagedList>}
          {scopes.some(n=>n>0)&&<> · <span>{scopes.map(n=>n?t('来源 {number}',{number:n}):t('研究成果')).join(t('、'))}</span></>}
        </dt>
        <dd><ReadableDetails value={value} readerView/></dd>
      </div></dl>
     </div>)}</PagedList>
}

export function DeliveryMemberDetails({snapshot,member}:{snapshot:NoticeSnapshot;member:DeliveryMember}) {
  const {source_notices,...metadata}=member.source_metadata ?? {}
  const shown=useMemo(()=>source_notices && snapshot.source_notices?.some(item=>record(item) && item.member_id===member.id
    && Array.isArray(item.notices) && sameValue(item.notices,source_notices)),[snapshot.source_notices,member.id,source_notices])
  const value={image:member.image,presentation:member.presentation,source_metadata:shown?metadata:member.source_metadata}
  return <ReadableDetails value={value} readerView/>
}
