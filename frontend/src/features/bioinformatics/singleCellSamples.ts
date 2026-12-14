export type CellSampleDraft={sample_id:string;library_id:string;donor:string;batch:string;group:string;species_taxon_id?:string;reference_id?:string;reference_version?:string;library_chemistry?:string;pair_id?:string;file_ids:string[]}
export type CellSample={sample_id:string;library_id:string;donor:string|null;batch:string|null;group:string|null;species_taxon_id:number|null;reference_id:string|null;reference_version:string|null;library_chemistry:string|null;pair_id:string|null;file_ids:string[]}

export function cellSamplesBody(rows:CellSampleDraft[],selected:string[]):CellSample[]|null{
 if(!rows.length)return []
 const all=rows.flatMap(row=>row.file_ids)
 if(all.length!==selected.length||new Set(all).size!==all.length||all.some(id=>!selected.includes(id)))return null
 if(new Set(rows.map(row=>row.library_id.trim())).size!==rows.length)return null
 if(rows.some(row=>!row.sample_id.trim()||!row.file_ids.length||!/^[A-Za-z0-9_.-]{1,100}$/.test(row.library_id.trim())))return null
 if(rows.some(row=>row.species_taxon_id?.trim()&&(!/^[1-9]\d*$/.test(row.species_taxon_id.trim())||!Number.isSafeInteger(Number(row.species_taxon_id)))))return null
 const result=rows.map(row=>({sample_id:row.sample_id.trim(),library_id:row.library_id.trim(),donor:row.donor.trim()||null,batch:row.batch.trim()||null,group:row.group.trim()||null,
  species_taxon_id:row.species_taxon_id?.trim()?Number(row.species_taxon_id):null,reference_id:row.reference_id?.trim()||null,reference_version:row.reference_version?.trim()||null,library_chemistry:row.library_chemistry?.trim()||null,pair_id:row.pair_id?.trim()||null,file_ids:row.file_ids}))
 for(const field of ['species_taxon_id','reference_id','reference_version'] as const)if(new Set(result.map(row=>row[field]).filter(value=>value!==null)).size>1)return null
 const assignments=new Map<string,string>()
 for(const row of result){const value=JSON.stringify([row.donor,row.group]);if(assignments.has(row.sample_id)&&assignments.get(row.sample_id)!==value)return null;assignments.set(row.sample_id,value)}
 return result
}
