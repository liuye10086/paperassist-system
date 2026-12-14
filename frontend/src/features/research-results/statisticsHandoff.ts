import {translateForLocale, type Locale} from '../../shared/i18n'
import {statisticsMethodTitles} from '../analysis/statisticsMethodTitles'
import type {Catalog, Fact, Source} from './contracts'
import {sourceKey} from './state'

type Group={label?:string}
type Run={
  id?:string;setup_revision?:number;completed_at?:string;selection?:{task_type?:string}
  groups?:Group[];check?:{groups?:Group[]}
}
export type StatisticsView={title:string;sourceId:string;sha256:string;groups?:Group[];checkGroups?:Group[]}
const hash=/^[a-f0-9]{64}$/

export function methodTitle(method:{id:string;title:string;source?:Source},statistics?:StatisticsView){
  if(!statistics||method.id!=='statistics-method-'+statistics.sourceId)return method.title
  const ref=method.source
  if(ref&&(ref.source_kind!=='analysis_run'||ref.source_id!==statistics.sourceId||ref.sha256!==statistics.sha256))return method.title
  return statistics.title
}

export function isStatisticsHandoff(source:Source|undefined,selected:Source[]){
  return source?.source_kind==='analysis_run' && /^[A-Za-z0-9_-]{1,200}$/.test(source.source_id)
    && (!source.sha256 || hash.test(source.sha256)) && source.locator?.kind==='object'
    && Object.keys(source.locator).every(key=>key==='kind'||key==='schema_version')
    && selected.length===1 && sourceKey(selected[0])===sourceKey(source)
}

export function statisticsLanguage(sources:Source[]):Locale|undefined {
  const source=sources[0]
  if(sources.length!==1||source?.source_kind!=='analysis_run'||!('content' in source))return
  const language=(source.content as Record<string,unknown>|null)?.output_language
  return language==='en'||language==='zh-CN'?language:undefined
}

export function statisticsPreview(projectId:string,selected:Source,catalogs:Catalog[],fallback:Locale){
  if(catalogs.length!==1)return
  const {source,facts}=catalogs[0]
  if(source.source_id!==selected.source_id||selected.sha256&&selected.sha256!==source.sha256)return
  return statisticsView(projectId,[source],facts,statisticsLanguage([source])??fallback)
}

/** Never use group names from another version, even if the field paths look alike. */
export function statisticsView(projectId:string,sources:Source[],facts:Fact[],language:Locale):StatisticsView|undefined{
  const source=sources?.[0]
  if(sources?.length!==1||!source||source.source_kind!=='analysis_run'||source.locator?.kind!=='object'
    ||!('project_id' in source)||source.project_id!==projectId||!('content' in source)
    ||!source.sha256||!hash.test(source.sha256))return
  const content=source.content as {result?:Run;result_sha256?:string}|undefined
  const result=content?.result
  if(!result||content?.result_sha256!==source.sha256||result.id!==source.source_id||!result.completed_at
    ||!Number.isSafeInteger(result.setup_revision)||!result.setup_revision||result.setup_revision<1||!facts?.length
    ||facts.some(f=>f.source_kind!==source.source_kind||f.source_id!==source.source_id||f.source_sha256!==source.sha256))return
  const method=statisticsMethodTitles[result.selection?.task_type??'']??'统计分析结果'
  const revision=translateForLocale('配置修订 {number}',language,{number:result.setup_revision})
  return {title:translateForLocale(method,language)+' · '+revision,sha256:source.sha256,sourceId:source.source_id,
    groups:result.groups,checkGroups:result.check?.groups}
}
