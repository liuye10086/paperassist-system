import { intakeRequest, jsonRequest, projectBase } from '../research-intake/api'
import type { DeliveryKind } from '../research-intake/contracts'

export const customerBase = (projectId: string) => `${projectBase(projectId)}/customer-workspace`

export type Feedback = { id: string; message: string; created_at: string }
export type MaterialSubmission = {
  id: string
  requirement_version: number
  file_ids: string[]
  files: { id: string; name: string }[]
  note: string | null
  created_at: string
}
export type Progress = {
  status: 'draft' | 'pending_assignment' | 'assigned' | 'analyzing' | 'needs_materials' | 'materials_submitted' | 'delivered'
  requirement_version: number | null
  submitted_at: string | null
  updated_at: string | null
  note: string | null
  feedback: Feedback[]
  /** Every supplement submitted for the current requirement version, kept after reassignment. */
  submissions?: MaterialSubmission[]
}

/** “11-18 15:02” in the interface language, used beside requests and submissions. */
export function shortTime(value: string | null | undefined, locale: string) {
  const time = value ? new Date(value) : null
  return time && !Number.isNaN(time.getTime())
    ? time.toLocaleString(locale, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''
}

export function latestSubmission(progress: Progress | null | undefined) {
  return (progress?.submissions ?? []).reduce<MaterialSubmission | null>((latest, item) =>
    !latest || Date.parse(item.created_at) > Date.parse(latest.created_at) ? item : latest, null)
}

export async function submitMaterials(projectId: string, body: { requirement_version: number; file_ids: string[]; note: string | null },
  key: string, signal: AbortSignal) {
  const result = await intakeRequest<MaterialSubmission>(customerBase(projectId) + '/material-submissions',
    { ...jsonRequest(body, key), signal })
  if (!result?.id || !Array.isArray(result.file_ids) || !Number.isFinite(Date.parse(result.created_at))) {
    throw new Error('Invalid material submission receipt')
  }
  return result
}
export type DeliverySummary = {
  id: string
  delivery_id: string
  title: string
  kind: DeliveryKind
  revision: number
  published_at: string
  member_count: number
}
export type DeliveryMember = { id: string; name: string; format: string; size_bytes: number; download_url: string }
export type DeliveryDetail = DeliverySummary & {
  members: DeliveryMember[]
  package_url: string | null
  feedback: Feedback[]
}
