import {useI18n} from '../../shared/i18n'
import DetailDialog from '../../shared/components/DetailDialog'
import ReadableDetails from '../../shared/components/ReadableDetails'
import type {Evidence,RevisionLocation} from './revisionTypes'
import {customerChangeText,customerEvidenceExcerpt,customerEvidenceLabel} from './customerReviewDisplay'

type Props = {evidence: Evidence; customer?: boolean; names?: ReadonlyMap<string, string>}

export function EvidenceLabel({evidence,names,customer}:Props) {
 const {t}=useI18n()
 if(!customer&&typeof evidence.content==='string'){
  const text=customerEvidenceExcerpt(evidence,t)
  if(text)return <>{text}</>
 }
 return <>{customerEvidenceLabel(evidence,t,names)}</>
}

export default function FixedEvidenceDetails({evidence,customer,names}:Props) {
 const {t}=useI18n()
 if(customer) {
  const excerpt=customerEvidenceExcerpt(evidence,t)
  return <div className="review-reader-evidence">
   <strong>{customerEvidenceLabel(evidence,t,names)}</strong>
   {excerpt&&<p>{excerpt}</p>}
  </div>
 }
 return <DetailDialog title={t('固定证据正文')} trigger={<EvidenceLabel evidence={evidence} names={names}/>}>
  <ReadableDetails value={evidence.content} readerView/>
 </DetailDialog>
}

export function FixedChangeValue({value,kind,before,customer,locations}:{
 value:unknown;kind?:string;before?:unknown;customer?:boolean;locations?:RevisionLocation[]
}){
 const {t}=useI18n()
 if(customer||kind==='reorder_paragraphs')return <>{customerChangeText(value,t,kind,before,locations)}</>
 if(value==null||typeof value!=='object')return <>{value==null?'—':String(value)}</>
 const title=t('展开固定结构化内容')
 const label=kind==='bind_citation'?customerChangeText(value,t,kind):title
 return <DetailDialog title={title} trigger={label+(Array.isArray(value)?' · '+t('{number} 项',{number:value.length}):'')}>
  {kind==='bind_citation'&&<p>{label}</p>}
  <ReadableDetails value={value} readerView/>
 </DetailDialog>
}
