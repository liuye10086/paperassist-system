import {useContext} from 'react'
import {useI18n} from '../../shared/i18n'
import {homeRoute,serializeNavigation,validId} from '../projects/projectNavigation'
import type {Member} from '../research-results/contracts'
import {ReportDeliveryContext} from './reportDelivery'

export default function ReportDeliveryLink({project,report,items,onOpen}:{project:string; report:string; items:Member[];onOpen?:()=>void}) {
  const target=useContext(ReportDeliveryContext)
  const {t}=useI18n()
  const fallback=onOpen?<button type="button" onClick={onOpen}>{t('打开分析交付')}</button>:null
  if(!target || project!==target.project || !validId(report)) return fallback
  const docs=items.filter(m=>m.role==='docx' && m.format==='docx')
  const sheets=items.filter(m=>m.role==='xlsx' && m.format==='xlsx')
  if(docs.length!==1 || sheets.length>1 || !validId(docs[0].id) || sheets.length && !validId(sheets[0].id)) return fallback
  const href=serializeNavigation({...homeRoute(),workspaceView:'project',projectId:project,overviewView:'deliveries',
    reportDelivery:{report,word:docs[0].id,sheet:sheets[0]?.id,forRequirement:target.requirement}})
  return <div className="intake-actions"><a href={href}>
    {t(onOpen?'打开分析交付':sheets.length?'交付 Word 和配套表格':'交付此 Word')}
  </a></div>
}
