import {createContext} from 'react'
import type {Candidate, SnapshotWrite} from '../research-intake/deliveryPackageContracts'

export type ReportDelivery = {report:string; word:string; sheet?:string; forRequirement:string}
export const ReportDeliveryContext = createContext<{project:string; requirement:string} | null>(null)

export function reportFiles(target:ReportDelivery, candidates:Candidate[]) {
  const match = (id:string,format:string) => candidates.find(c => c.status==='succeeded' && c.review_mode!=='blind' && c.format===format &&
    c.selection.kind==='research_report_member' && c.selection.version_id===target.report && c.selection.member_id===id)
  const word=match(target.word,'docx')
  const sheet=target.sheet && match(target.sheet,'xlsx')
  if(!word || target.sheet && !sheet) return null
  return {
    name:word.label.replace(/\.docx$/i,''),
    members:sheet?[word.selection,sheet.selection]:[word.selection],
  }
}

export type ReviewedPublication = {
  delivery_id:string
  preview_sha256:string
  reviewed_quality_items?:true
  snapshot:SnapshotWrite
  title:string
}
