import {useState} from 'react'
import {useI18n} from '../../shared/i18n'

export default function ReviewedRelease({name,disabled,unresolved,onRelease}:{
  name:string; disabled:boolean; unresolved:boolean; onRelease:(title:string)=>void
}) {
  const {t}=useI18n()
  const [editedTitle,setTitle]=useState<string>()
  const title=editedTitle??name.slice(0,200)
  return <form className="analyst-delivery-row analyst-delivery-publish" onSubmit={event=>{
    event.preventDefault()
    if(!disabled && title.trim()) onRelease(title.trim())
  }}>
    <label>{t('交付标题')}<input value={title} required maxLength={200} disabled={disabled}
      onChange={event=>setTitle(event.target.value)}/></label>
    <p className="analyst-delivery-hint">{t('发布后将保存本次交付版本，客户可立即下载清单中的文件。')}</p>
    <button type="submit" className="button-primary" disabled={disabled || !title.trim()}>{t(unresolved?'已核对未决项，发布给客户':'发布给客户')}</button>
  </form>
}
