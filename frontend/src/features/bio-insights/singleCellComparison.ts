import type {Config,Contrast,Observation,Result,Source} from './contracts'
import {defaultConfig,strings} from './state'
export type SingleCellSelection={processed_source_id:string;annotation_source_id?:string;label_ids:string[];labels_confirmed?:boolean;label_basis?:string}

// Donor comparisons share their stored observation fields with spatial results.
export const cellCountLabels:Record<string,string>={
 spots_numerator:'分子组细胞 n',spots_denominator:'分母组细胞 n',spot_count:'聚合单元细胞数',
}
export function isCellComposition(result:Result){
 return result.kind==='comparison'&&(result.methods.config as Config|undefined)?.schema_version===5
}
export function isCellComparison(result:Result){
 const config=result.methods.config as Config|undefined
 return isCellComposition(result)||(result.kind==='comparison'&&!!(result.methods.single_cell_selection??config?.single_cell_selection))
}

export function updateCellSelection(config:Config,next:SingleCellSelection):Config {
 const composition=config.schema_version===5
 const current=(composition?config:config.single_cell_selection) as SingleCellSelection
 const changed=current.processed_source_id!==next.processed_source_id||current.annotation_source_id!==next.annotation_source_id
   ||JSON.stringify(current.label_ids)!==JSON.stringify(next.label_ids)
 const selection=changed?{...next,labels_confirmed:false,label_basis:''}:next
 const result=composition?{...config,...selection}:{...config,single_cell_selection:selection}
 if(!changed)return result
 return resetCellGroups(result)
}

function resetCellGroups(config:Config):Config {
 const reset={...config,mapping_confirmed:false,independence_confirmed:false}
 if(config.schema_version===5)return reset
 return {...reset,contrasts:(config.contrasts as Contrast[]).map(c=>({...c,
  numerator:{...c.numerator,observation_keys:[]},denominator:{...c.denominator,observation_keys:[]}
 }))}
}

export function bindSingleCellSources(config:Config,sources:Source[],previous?:Source[]):Config {
 if(config.kind!=='comparison'||(!config.single_cell_selection&&config.schema_version!==5))return config
 const current=(config.schema_version===5?config:config.single_cell_selection) as SingleCellSelection
 function selected(kind:Source['source_kind'],id?:string){
  const matches=sources.filter(s=>s.source_kind===kind)
  if(id&&matches.some(s=>s.source_id===id))return id
  return matches.length===1?matches[0].source_id:''
 }
 const processed=selected('bio_processed_dataset_version',current.processed_source_id)
 const annotation=selected('bio_annotation_version',current.annotation_source_id)
 if(processed!==current.processed_source_id||annotation!==current.annotation_source_id){
  return updateCellSelection(config,{...current,processed_source_id:processed,annotation_source_id:annotation,label_ids:[]})
 }
 const maps=(list:Source[])=>list.filter(s=>s.source_kind==='bio_observation_map_version').map(s=>s.source_id).sort()
 return previous&&JSON.stringify(maps(previous))!==JSON.stringify(maps(sources))?resetCellGroups(config):config
}
export function defaultSingleCellComposition():Config{return{kind:'comparison',schema_version:5,method:'single_cell_composition',output_language:'zh-CN',processed_source_id:'',annotation_source_id:'',label_ids:[],labels_confirmed:false,label_basis:'',mode:'descriptive',numerator:'',denominator:'',mapping_confirmed:false,independence_confirmed:false,independence_basis:'',batch_adjustment:false,transform:'asin',purpose:''}}
export function defaultSingleCellDE():Config{return{...defaultConfig('comparison'),mode:'donor_unpaired',single_cell_selection:{processed_source_id:'',annotation_source_id:'',label_ids:[],labels_confirmed:false,label_basis:''}}}
export function selectedSingleCellRows(rows:Observation[],selection:SingleCellSelection,condition:string){
 const labels=new Set(strings(selection.label_ids))
 return rows.filter(r=>r.retained!==false&&r.processed_version_id===selection.processed_source_id
   &&r.annotation_status==='assigned'&&labels.has(String(r.label_id??''))&&r.condition===condition)
}
export function compositionOverview(rows:Observation[],processedId:string,conditions:string[],labels:string[]){
 const groups=new Set(conditions),selectedLabels=new Set(labels)
 const selected=rows.filter(r=>r.retained!==false&&r.processed_version_id===processedId&&groups.has(String(r.condition??''))),categories={label:0,other:0,unknown:0,uncertain:0,conflict:0,unlabeled:0}
 for(const r of selected){const status=r.annotation_status;const category=status==='assigned'?(selectedLabels.has(String(r.label_id??''))?'label':'other'):status==='unknown'?'unknown':status==='uncertain'?'uncertain':status==='ambiguous'||status==='conflict'?'conflict':'unlabeled';categories[category]++}
 return{totalCells:selected.length,donors:new Set(selected.map(r=>r.donor).filter(Boolean)).size,unknownDonorCells:selected.filter(r=>!r.donor).length,categories}
}

export function selectSavedCellFigure(config:Config,type:string):Config {
 const next:Config={...config,figure_type:type,sample_groups:[],expression_groups:[],feature_ids:[],z_score:false,result_source_ids:[],selected_sets:[]}
 for(const key of ['processed_source_id','contrast_id','figure_stratum','x_column','y_column','member_key','term_row_key','q_column',
   'q_threshold','minimum_absolute_effect','regulation_top_n','cellchat_colormap','enrichment_order','intersection_mode','intersection_k']) delete next[key]
 if(type==='topic_genie3') next.regulation_top_n=20
 return next
}
