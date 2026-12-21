import ActionToast from '../../shared/components/ActionToast'
import DetailDialog from '../../shared/components/DetailDialog'
import PagedList from '../../shared/components/PagedList'
import {useState} from 'react'
import {useI18n} from '../../shared/i18n'

type RecordItem={label:string;id?:string|null;digest?:string|null}

export function CopyRecord({text,label}:{text:string;label:string}){
 const {t}=useI18n()
 const [message,setMessage]=useState('')
 async function copy(){
  try{
   await navigator.clipboard.writeText(text)
   setMessage('已复制')
  }catch{
   setMessage('复制失败，请检查浏览器剪贴板权限。')
  }
 }
 return <><button type="button" onClick={()=>void copy()}>{label}</button>{message&&<ActionToast tone={message === '已复制' ? 'success' : 'error'} onDismiss={() => setMessage('')}>{t(message)}</ActionToast>}</>
}

export default function WritingRecordDetails({title,items}:{title:string;items:RecordItem[]}){
 const {t}=useI18n()
 return <DetailDialog title={title} trigger={title}>
  <PagedList items={items}>{page=><dl>{page.map(({label,id,digest},index)=><div key={index}>
   <dt>{label}</dt>
   <dd><CopyRecord label={t('复制核对信息')} text={[id,digest].filter(Boolean).join('\n')}/></dd>
  </div>)}</dl>}</PagedList>
 </DetailDialog>
}
