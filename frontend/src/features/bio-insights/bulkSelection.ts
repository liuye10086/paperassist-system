import {bulkComparisonLabel,validBulkSelection,type BulkSelection} from './bulk'
import type {BulkWorkflowComparison} from './bulkWorkflow'

export type BulkSelectionDraft = Omit<BulkSelection,'q_threshold'|'minimum_absolute_effect'> & {
  q_threshold:string
  minimum_absolute_effect:string
}

export const bulkDirections = {both:'双向 DEG',up:'上调 DEG',down:'下调 DEG'} as const

export function newBulkSelectionDraft(contrastId=''):BulkSelectionDraft {
  return {contrast_id:contrastId,q_column:'q_within_contrast',q_threshold:'0.05',minimum_absolute_effect:'1',direction:'both'}
}

export function toBulkSelection(draft:BulkSelectionDraft,contrasts:BulkWorkflowComparison['contrasts']) {
  if(!draft.q_threshold.trim()||!draft.minimum_absolute_effect.trim()||!contrasts.some(c=>c.contrast_id===draft.contrast_id)) return null
  const value={...draft,q_threshold:Number(draft.q_threshold),minimum_absolute_effect:Number(draft.minimum_absolute_effect)}
  return validBulkSelection(value)?value:null
}

export function bulkComparisonOptions(items:BulkWorkflowComparison[], locale:string) {
  const names=new Map<BulkWorkflowComparison,string>()
  const groups=new Map<string,BulkWorkflowComparison[]>()
  for(const item of items){
    const recorded=item.created_at&&new Date(item.created_at).toLocaleString(locale)
    const directions=item.contrasts.map(contrast=>bulkComparisonLabel(contrast))
    const label=[item.label,...directions,recorded].filter(Boolean).join(' · ')
    const matches=groups.get(label)
    if(matches) matches.push(item)
    else groups.set(label,[item])
  }
  for(const [label,variants] of groups){
    variants.forEach((item,index)=>names.set(item,variants.length===1?label:`${label} (${index+1}/${variants.length})`))
  }
  return names
}

export function sensitivityCompatible(left:BulkWorkflowComparison,right:BulkWorkflowComparison,
  contrast:BulkWorkflowComparison['contrasts'][number]) {
  const lineage=left.sensitivity_lineage??[], otherLineage=right.sensitivity_lineage??[]
  const keys=(values:string[][])=>values.map(value=>JSON.stringify(value)).sort()
  if(!lineage.length||JSON.stringify(keys(lineage))!==JSON.stringify(keys(otherLineage))) return false
  if(!left.sensitivity_identity||!right.sensitivity_identity||
     JSON.stringify(left.sensitivity_identity)!==JSON.stringify(right.sensitivity_identity)) return false
  const selected=(values:string[][])=>values.filter(([,condition])=>condition===contrast.numerator||condition===contrast.denominator)
    .map(([identity])=>identity)
  const samples=new Set(selected(left.sensitivity_samples??[]))
  return selected(right.sensitivity_samples??[]).some(key=>samples.has(key))
}
