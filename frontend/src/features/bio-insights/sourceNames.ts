import type {useI18n} from '../../shared/i18n'
import {kindLabels,sourceLabels,type Source,type InsightKind} from './contracts'

type Translate=ReturnType<typeof useI18n>['t']
type NamedSource=Pick<Source,'source_id'|'source_kind'|'title'>
const generatedId=/^(?:[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}|[a-f\d]{64})$/i

/** Render catalog titles without changing the saved title, locator or source identity. */
export function sourceName(item:NamedSource,index:number,t:Translate){
 const {title,source_kind:kind}=item
 if(!title||generatedId.test(title))return t(sourceLabels[kind])+' · '+(index+1)
 if(kind==='bio_processed_dataset_version'&&/ \/ processed [a-f\d]{8}$/i.test(title))
  return title.replace(/ \/ processed [a-f\d]{8}$/i,'')+' · '+t('处理数据')+' '+(index+1)
 if(kind==='bio_insight_result_version'){
  const [type,...rest]=title.split(' / ')
  const name=rest.join(' / ')
  if(Object.hasOwn(kindLabels,type)&&name)return t(kindLabels[type as InsightKind])+' · '+(generatedId.test(name)?index+1:name)
 }
 return title
}

export function cellLabelChoices(ids:string[],names:Map<string,string>,t:Translate){
 const counts=new Map<string,number>()
 for(const id of ids){
  const name=names.get(id)??id
  counts.set(name,(counts.get(name)??0)+1)
 }
 const seen=new Map<string,number>()
 return ids.map((id,index)=>{
  const name=names.get(id)??id
  const duplicate=(counts.get(name)??0)>1
  const position=(seen.get(name)??0)+1
  seen.set(name,position)
  const label=generatedId.test(name)?t('细胞标签')+' '+(index+1):duplicate?name+' · '+position:name
  return {id,label,duplicate}
 })
}
