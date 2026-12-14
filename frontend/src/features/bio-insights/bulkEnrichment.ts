import {bulkEnrichmentContrast,type BulkPlanSeed} from './bulk'
import type {Config, EnrichmentResourceIdentity, EnrichmentSourceIdentity, Result} from './contracts'
import {defaultConfig} from './state'

const reasons:Record<string,string> = {
 empty_foreground:'固定筛选得到空前景。',
 insufficient_resource_background:'映射后与资源相交的背景不足。',
 empty_effective_foreground:'前景映射后与资源没有有效交集。',
 no_eligible_terms:'没有满足当前基因集大小范围的可计算条目。',
 ranking_all_equal:'所有可用排序分值相同，无法形成有意义的排序。',
 ranking_all_zero_or_insufficient:'可用有符号排序不足或分值全为零。',
 no_applicable_enrichment_families:'各比较或资源均不适用。',
}
export const bulkEnrichmentReason = (reason:string) => reasons[reason]??reason
type Counts = Partial<Record<'original_count'|'mapped_count'|'unmapped_count'|'ambiguous_count'|'invalid_count'|
 'many_to_one_collapse_count'|'many_to_one_conflict_count'|'out_of_resource_count'|'effective_count'|'tied_rank_count',number>>
type ScopeCounts = {resource_gene_count?:number;effective_count?:number;out_of_resource_count?:number;eligible_term_count?:number;not_applicable_reason?:string|null}
export type Coverage = ScopeCounts&{
 result_source_id:string;contrast_id:string;resource_id:string
 background?:Counts;foreground?:Counts;ranking?:Counts;resources?:Record<string,ScopeCounts>
}
type BulkMethods = {
 source_reference:EnrichmentSourceIdentity;resource_references:Record<string,Omit<EnrichmentResourceIdentity,'resource_id'>>;coverage:Coverage[]
}
export const bulkEnrichmentMethods = (result:Result) => result.methods.bulk_enrichment as BulkMethods

export function bulkEnrichmentFigureSeed(result:Result,contrast:string,choice:{style:'dot'|'bar'}|{termRowKey:string}):BulkPlanSeed {
 const config:Config = {...defaultConfig('figure'),result_source_id:result.id,contrast_id:contrast,bulk_enrichment_render:true,
  ...('style' in choice?{figure_type:'enrichment',enrichment_style:choice.style,enrichment_order:'adjusted_metric_term_id'}
   :{figure_type:'gsea',term_row_key:choice.termRowKey})}
 return {config,source:{source_kind:'bio_insight_result_version',source_id:result.id,sha256:result.manifest_sha256,role:'result',locator:{kind:'object'}}}
}

export function bulkEnrichmentResultContrast(result:Result) {
 const config = result.methods?.config as Config|undefined
 return bulkEnrichmentMethods(result).coverage[0]?.contrast_id??(config?bulkEnrichmentContrast(config):'')
}
