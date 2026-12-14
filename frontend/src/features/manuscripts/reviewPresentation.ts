import {methodLabels,type FrozenSource,type Snapshot} from './manuscriptTypes'
import {record,displayed,type Decision,type Fact,type Metadata} from './reviewTypes'
import type {Params} from '../../shared/i18n'
export const metadataLabels:Record<Metadata['field'],string>={unit:'单位',display_precision:'显示小数位',object:'研究对象',group:'分组',acronym:'术语缩写',statistical_mark:'统计标记',error_bar:'误差条含义'}
export function targetLabel(target:string){
 const label=methodLabels[target.split(':').at(-1) as keyof typeof methodLabels]
 if(label)return label
 if(/^(?:paragraph|body|section):/.test(target))return '正文'
 if(/^(?:figure|panel):/.test(target))return '图'
 if(/^table:/.test(target))return '表格'
 return /[:/]|[a-f\d]{8}-[a-f\d]{4}-|[a-f\d]{32}/i.test(target)?'研究资料':target
}
type Translate=(source:string,params?:Params)=>string
export function sourceLabel(source:FrozenSource,t:Translate,snapshot:Snapshot):string{
 const revision=source.content.setup_revision
 const original=record(source.content.source)?source.content.source.version:undefined
 const version=Number.isSafeInteger(revision)&&Number(revision)>0
  ?t('分析配置版本 {number}',{number:Number(revision)})
  :Number.isSafeInteger(original)&&Number(original)>0
   ?t('来源版本 {number}',{number:Number(original)})
   :t('固定来源')
 const index=snapshot.sources.findIndex(item=>item.id===source.id)
 return `${source.label} · ${version} · ${t('研究来源')} ${index+1}`
}
export function factLabel(fact:Fact,snapshot:Snapshot,t:Translate):string{
 const source=snapshot.sources.find(s=>s.id===fact.source_id)
 return `${source?sourceLabel(source,t,snapshot):t('研究来源')} · ${fact.path} = ${fact.value}`
}
export function decisionStatus(status:Decision['status']):string{
 return {supplied:'已补充',selected:'已选择',pending:'待核实',not_applicable:'不适用'}[status]
}
export function frozenDecisions(snapshot:Snapshot){
 const latest=new Map<string,NonNullable<Snapshot['review']>['decisions'][number]>()
 for(const decision of snapshot.review?.decisions??[]){
  latest.delete(decision.target_id)
  latest.set(decision.target_id,decision)
 }
 return [...latest.values()]
}
export function studyQuestion(snapshot:Snapshot,fallback:string,t:Translate):string{
 const confirmed=[...frozenDecisions(snapshot)].reverse().find(d=>['missing:research_question','conflict:research_question'].includes(d.target_id))
 if(confirmed)return confirmed.value||t(decisionStatus(confirmed.status))
 if(fallback)return fallback
 // A stable confirmed paragraph identity is evidence; its text is shown verbatim.
 const paragraph=displayed(snapshot).find(p=>p.id.startsWith('confirmed:')&&p.id.endsWith(':research_question')&&p.origin==='user_provided')
 return paragraph?.text??t('待补充')
}
