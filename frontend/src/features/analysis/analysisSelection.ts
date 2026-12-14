import {isStatisticsRoles,type StatisticsRoles} from './statisticsRoles'
import {isModelSelection,type ModelSelection} from './modelSelection'
import type { Selection } from './AnalysisSetup'
export type CorrelationSelection = { task_type: 'correlation'; sheet_name: string; method: 'pearson' | 'spearman'; mode: 'pair' | 'matrix'; columns: string[]; units: Record<string,string>; missing_policy: 'complete_cases'; assumptions: { independent_observations: boolean; relationship_form: 'unknown' | 'linear' | 'monotonic'; inference_assumptions_confirmed: boolean } }
export type ComparisonMethod = 'welch_t'|'mann_whitney_u'|'paired_t'|'wilcoxon'|'welch_anova'|'kruskal_wallis'
export type ComparisonGroup = {kind:'text'|'number'|'boolean';value:string}
export type ComparisonSelection = {paired_direction?:'after_minus_before';data_roles?:StatisticsRoles;task_type:'group_comparison';sheet_name:string;design:'independent'|'paired'|'multiple';method:ComparisonMethod;numeric_column:string|null;group_column:string|null;groups:ComparisonGroup[];pair_id_column:string|null;before_column:string|null;after_column:string|null;unit:string;missing_policy:'complete_cases'|'complete_pairs';posthoc:'none'|'all_pairs_holm';assumptions:{independent_units:boolean;distribution:'unknown'|'normal'|'symmetric_differences'|'rank';inference_confirmed:boolean}}
export type AnalysisSelection = (Selection | CorrelationSelection | ComparisonSelection | ModelSelection) & {data_roles?:StatisticsRoles}
export const comparisonMethods:Record<ComparisonMethod,string>={welch_t:'Welch t',mann_whitney_u:'Mann–Whitney U',paired_t:'配对 t',wilcoxon:'Wilcoxon 符号秩',welch_anova:'Welch 单因素 ANOVA',kruskal_wallis:'Kruskal–Wallis'}
export const object = (v: unknown): v is Record<string,unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
export const exact = (v: Record<string,unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every(k=>Object.hasOwn(v,k))
export function isAnalysisSelection(v: unknown): v is AnalysisSelection {
  if(object(v)&&Object.hasOwn(v,'data_roles')){
    if(!isStatisticsRoles(v.data_roles))return false
    if(Object.hasOwn(v,'paired_direction') && !['unknown','paired_wide'].includes(v.data_roles.structure))return false
    const {data_roles,...plain}=v
    if(plain.task_type==='group_comparison'&&plain.design==='paired'&&data_roles.structure==='paired_long')return isComparisonSelection({...plain,data_roles})
    return isAnalysisSelection(plain)
  }
  if (!object(v) || typeof v.sheet_name !== 'string' || !v.sheet_name) return false
  if (v.task_type === 'descriptive_boxplot') return exact(v,['task_type','sheet_name','numeric_column','group_column','unit','missing_policy']) && typeof v.numeric_column==='string' && (v.group_column===null || typeof v.group_column==='string') && typeof v.unit==='string' && v.missing_policy==='exclude_selected_missing'
  if(['regression','roc','survival'].includes(String(v.task_type)))return isModelSelection(v)
  if(v.task_type==='group_comparison') return isComparisonSelection(v)
  return v.task_type==='correlation' && exact(v,['task_type','sheet_name','method','mode','columns','units','missing_policy','assumptions']) && ['pearson','spearman'].includes(String(v.method)) && ['pair','matrix'].includes(String(v.mode)) && Array.isArray(v.columns) && v.columns.length>=2 && v.columns.length<=(v.mode==='pair'?2:10) && v.columns.every(c=>typeof c==='string' && /^[A-Z]{1,3}$/.test(c)) && new Set(v.columns).size===v.columns.length && object(v.units) && exact(v.units,v.columns) && Object.values(v.units).every(u=>typeof u==='string' && u.length<=80) && v.missing_policy==='complete_cases' && object(v.assumptions) && exact(v.assumptions,['independent_observations','relationship_form','inference_assumptions_confirmed']) && typeof v.assumptions.independent_observations==='boolean' && typeof v.assumptions.inference_assumptions_confirmed==='boolean' && ['unknown','linear','monotonic'].includes(String(v.assumptions.relationship_form))
}
export function sameSelection(a: unknown,b: unknown):boolean { if(a===b)return true; if(Array.isArray(a)||Array.isArray(b))return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>sameSelection(v,b[i])); return object(a)&&object(b)&&exact(a,Object.keys(b))&&Object.entries(a).every(([k,v])=>sameSelection(v,b[k])) }

export function initialCorrelation(sheet: string, columns: string[]=[]): CorrelationSelection { return {task_type:'correlation',sheet_name:sheet,method:'pearson',mode:'pair',columns,units:Object.fromEntries(columns.map(c=>[c,''])),missing_policy:'complete_cases',assumptions:{independent_observations:false,relationship_form:'unknown',inference_assumptions_confirmed:false}} }

export function comparisonDesign(method:ComparisonMethod):ComparisonSelection['design'] {return ['paired_t','wilcoxon'].includes(method)?'paired':['welch_anova','kruskal_wallis'].includes(method)?'multiple':'independent'}
export function initialComparison(sheet:string,method:ComparisonMethod='welch_t'):ComparisonSelection { const design=comparisonDesign(method);return {task_type:'group_comparison',sheet_name:sheet,design,method,numeric_column:null,group_column:null,groups:[],pair_id_column:null,before_column:null,after_column:null,unit:'',missing_policy:design==='paired'?'complete_pairs':'complete_cases',posthoc:'none',assumptions:{independent_units:false,distribution:'unknown',inference_confirmed:false}} }
export function groupIdentity(g:ComparisonGroup):string {return `${g.kind}:${g.value}`}
export function validComparisonGroup(v:unknown):v is ComparisonGroup {return object(v)&&exact(v,['kind','value'])&&typeof v.value==='string'&&v.value.length<=500&&(['text','number','boolean'].includes(String(v.kind)))&&(v.kind==='text'?!!v.value.trim():v.kind==='boolean'?['true','false'].includes(v.value):/^-?(?:0|[1-9]\d*)(?:\.\d*[1-9])?$/.test(v.value)&&v.value!=='-0')}
export function pairedMeasurements(value: Pick<ComparisonSelection,'paired_direction'|'before_column'|'after_column'>) {
  return value.paired_direction === 'after_minus_before'
    ? [value.after_column, value.before_column] : [value.before_column, value.after_column]
}
function isComparisonSelection(v:Record<string,unknown>):v is Record<string,unknown>&ComparisonSelection {
 if(Object.hasOwn(v,'paired_direction') && (v.design!=='paired'||v.paired_direction!=='after_minus_before'))return false
 const col=(c:unknown)=>typeof c==='string'&&/^[A-Z]{1,3}$/.test(c)
 if(!exact(v,['task_type','sheet_name','design','method','numeric_column','group_column','groups','pair_id_column','before_column','after_column','unit','missing_policy','posthoc','assumptions',...(v.paired_direction?['paired_direction']:[]),...(Object.hasOwn(v,'data_roles')?['data_roles']:[])])||!Object.hasOwn(comparisonMethods,String(v.method))||v.design!==comparisonDesign(v.method as ComparisonMethod)||typeof v.unit!=='string'||v.unit.length>80||!['none','all_pairs_holm'].includes(String(v.posthoc))||!Array.isArray(v.groups)||!v.groups.every(validComparisonGroup)||new Set(v.groups.map(groupIdentity)).size!==v.groups.length||!object(v.assumptions)||!exact(v.assumptions,['independent_units','distribution','inference_confirmed'])||typeof v.assumptions.independent_units!=='boolean'||typeof v.assumptions.inference_confirmed!=='boolean'||!['unknown','normal','symmetric_differences','rank'].includes(String(v.assumptions.distribution)))return false
 if(v.design==='paired'&&isStatisticsRoles(v.data_roles)&&v.data_roles.structure==='paired_long')return new Set([v.numeric_column,v.pair_id_column,v.data_roles.time]).size===3&&v.numeric_column===v.data_roles.endpoint&&v.pair_id_column===v.data_roles.individual_id&&v.before_column===null&&v.after_column===null&&v.group_column===null&&v.groups.length===0&&v.missing_policy==='complete_pairs'&&v.posthoc==='none'
 if(v.design==='paired')return v.numeric_column===null&&v.group_column===null&&v.groups.length===0&&col(v.pair_id_column)&&col(v.before_column)&&col(v.after_column)&&new Set([v.pair_id_column,v.before_column,v.after_column]).size===3&&v.missing_policy==='complete_pairs'&&v.posthoc==='none'
 return v.pair_id_column===null&&v.before_column===null&&v.after_column===null&&col(v.numeric_column)&&col(v.group_column)&&v.numeric_column!==v.group_column&&v.missing_policy==='complete_cases'&&v.groups.length>=(v.design==='multiple'?3:2)&&v.groups.length<=(v.design==='multiple'?6:2)&&(v.design==='multiple'||v.posthoc==='none')
}
export function confirmedComparison(v:ComparisonSelection,observation:unknown):boolean {return v.assumptions.independent_units&&v.assumptions.inference_confirmed&&observation===(v.design==='paired'?'paired':'independent')&&v.assumptions.distribution===(['welch_t','paired_t','welch_anova'].includes(v.method)?'normal':v.method==='wilcoxon'?'symmetric_differences':'rank')}
