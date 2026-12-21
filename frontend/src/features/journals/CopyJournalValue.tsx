import ActionToast from '../../shared/components/ActionToast'
import {useState} from 'react'
import {useI18n} from '../../shared/i18n'

export default function CopyJournalValue({label, value}: {label:string; value:string}) {
 const {t} = useI18n()
 const [status, setStatus] = useState('')
 async function copy() {
  try {
   await navigator.clipboard.writeText(value)
   setStatus('已复制')
  } catch {
   setStatus('无法复制，请检查浏览器剪贴板权限。')
  }
 }
 return <>
  <button type="button" onClick={()=>void copy()}>{label}</button>
  {status && <ActionToast tone={status === '已复制' ? 'success' : 'error'} onDismiss={() => setStatus('')}>{t(status)}</ActionToast>}
 </>
}
