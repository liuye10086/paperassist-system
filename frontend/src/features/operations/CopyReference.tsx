import {useState} from 'react'
import {useI18n} from '../../shared/i18n'

// Operations filters still need the exact reference, but readers don't need the raw token.
export default function CopyReference({value,label}:{value?:string|null;label:string}) {
  const {t}=useI18n()
  const [notice,setNotice]=useState('')
  if (!value) return <>—</>
  async function copy(text:string) {
    try {
      await navigator.clipboard.writeText(text)
      setNotice('已复制')
    } catch {
      setNotice('无法复制，请检查剪贴板权限。')
    }
  }
  const name=t('复制{label}',{label:t(label)})
  return <button type="button" className="button-quiet copy-reference" aria-label={name} title={name}
    onClick={()=>void copy(value)} onBlur={()=>setNotice('')}>
    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
      <rect x="7" y="7" width="10" height="11" rx="2"/><path d="M13 5V4a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2"/>
    </svg>
    <span aria-live="polite">{t(notice||label)}</span>
  </button>
}
