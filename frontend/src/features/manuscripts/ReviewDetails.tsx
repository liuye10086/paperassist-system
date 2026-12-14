import ReadableDetails from '../../shared/components/ReadableDetails'
import DetailDialog from '../../shared/components/DetailDialog'
import {useI18n} from '../../shared/i18n'

export function AssociationSummary({value}:{value:{method_ids:string[];source_ids:string[];paragraph_ids:string[];figure_ids:string[]}}){
 const {t}=useI18n()
 return <>{t('研究方法')} {value.method_ids.length} · {t('研究来源')} {value.source_ids.length} · {t('段落')} {value.paragraph_ids.length} · {t('图')} {value.figure_ids.length}</>
}

export function ReviewValue({label,value}:{label:string;value:unknown}){
 if(value&&typeof value==='object')return <DetailDialog title={label} trigger={label}><ReadableDetails readerView value={value}/></DetailDialog>
 return <p>{label} · <ReadableDetails readerView value={value}/></p>
}
