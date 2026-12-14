import DetailDialog from '../../shared/components/DetailDialog'
import PagedList from '../../shared/components/PagedList'
import {useI18n} from '../../shared/i18n'
import type {Observation} from './contracts'

type Label={id:string;label:string;duplicate:boolean}

export default function CellLabelDetails({labels,rows}:{labels:Label[];rows:Observation[]}){
 const {t}=useI18n()
 const duplicates=labels.filter(item=>item.duplicate)
 if(!duplicates.length)return null
 return <DetailDialog title={t('核对同名标签')} trigger={t('核对同名标签')}>
  <MatchingCells labels={duplicates} rows={rows}/>
 </DetailDialog>
}

function MatchingCells({labels,rows}:{labels:Label[];rows:Observation[]}){
 const {t}=useI18n()
 const cells=new Map(labels.map(item=>[item.id,[] as string[]]))
 for(const row of rows){
  if(row.retained!==false&&row.annotation_status==='assigned')cells.get(String(row.label_id))?.push(row.barcode)
 }
 return <PagedList items={labels}>{page=>page.map(({id,label})=><section key={id}>
  <h4>{label} · {t('细胞数')} {cells.get(id)?.length}</h4>
  <PagedList items={cells.get(id)??[]}>{barcodes=><p>{barcodes.join(' · ')}</p>}</PagedList>
 </section>)}</PagedList>
}
