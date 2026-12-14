import type {Content, SampleRegistration, Version} from './contracts'

export function confirmedSampleRegistration(requirement?: Version | null): SampleRegistration | null {
 if(requirement?.operation!=='confirm')return null
 const value=requirement.content.sample_information as Partial<SampleRegistration> | undefined
 return value && Array.isArray(value.groups) && Array.isArray(value.samples)
  ? {groups:value.groups,samples:value.samples} : null
}

export function assignedDesignContent(draft:Content,requirement:Version|null,saved:Version|null,defaultType:string):Content {
 const registration=confirmedSampleRegistration(requirement)??{
  groups:(saved?.content.groups??[]) as SampleRegistration['groups'],
  samples:(saved?.content.samples??[]) as SampleRegistration['samples'],
 }
 const draftExperiments=(draft.experiments??[]) as Record<string,unknown>[]
 const experiments=[...draftExperiments]
 const experimentIds=new Set(experiments.map(row=>row.id))
 for(const group of registration.groups){
  if(typeof group.experiment_id==='string'&&!experimentIds.has(group.experiment_id)){
   experiments.push({id:group.experiment_id,data_type:''})
   experimentIds.add(group.experiment_id)
  }
 }
 if(!saved && !draftExperiments.length && experiments.length===1)experiments[0].data_type=defaultType
 return {...draft,...registration,experiments}
}
