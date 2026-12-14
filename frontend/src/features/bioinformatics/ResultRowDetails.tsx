import DetailDialog from '../../shared/components/DetailDialog'
import PagedList from '../../shared/components/PagedList'
import {useI18n} from '../../shared/i18n'
import {resultCellValue,resultColumnLabel} from './resultColumns'
import ReadableDetails from '../../shared/components/ReadableDetails'
import './resultRows.css'

export default function ResultRowDetails({columns,row,labels,labelNames}:{columns:string[];row:Record<string,unknown>;labels?:Record<string,string>;labelNames?:unknown}){
 const {t}=useI18n()
 return <DetailDialog title={t('原始行明细')} trigger={t('查看行明细')}>
  <PagedList items={columns}>{page=><dl className="bio-row-fields">
   {page.map(name=>{
    const value=resultCellValue(name,row[name],t,labelNames)
    return <div key={name}>
     <dt>{resultColumnLabel(name,t,labels)}</dt>
     <dd>{typeof value==='string'?value:<ReadableDetails readerView value={value}/>}</dd>
    </div>
   })}
  </dl>}</PagedList>
 </DetailDialog>
}
