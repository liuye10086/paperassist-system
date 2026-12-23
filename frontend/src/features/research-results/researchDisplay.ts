import {analystResultsMessages} from '../../shared/i18n/analystResultsMessages'
import {translateForLocale,type Locale,type Params} from '../../shared/i18n'
import type {Catalog,SourceItem} from './contracts'
import {readerSourceOption,sourceOptionLabel} from './state'

type Translate = (source:string,params?:Params)=>string
type Method = Catalog['methods'][number]
export type SourceNames = Record<string,Record<Locale,string>>

// Selections outlive the page that supplied their label. Save both display strings,
// without copying source data into the session or changing any selection payload.
export function sourceNamesFor(item:SourceItem,readerView=false) {
  const label=(locale:Locale)=>{
    const t=(text:string)=>translateForLocale(text,locale)
    return readerView?readerSourceOption(item,t,locale):sourceOptionLabel(item,t)
  }
  return {en:label('en'),'zh-CN':label('zh-CN')}
}

export function plainSourceNames(title:string) {
  return {en:title,'zh-CN':title}
}

export function labelsChanged(cache:SourceNames,entries:readonly (readonly [string,Record<Locale,string>])[]) {
  return entries.some(([key,labels])=>cache[key]?.en!==labels.en||cache[key]?.['zh-CN']!==labels['zh-CN'])
}

// Only translate fixed system messages. Preserve user notes, findings and literal results.
export function researchNotice(value:string,t:Translate) {
  if(Object.hasOwn(analystResultsMessages,value))return t(value)
  const rows=/^事实目录只展示已选行 (\d+)\/(\d+)；完整结果表仍保留，导出不能据此截断。$/.exec(value)
  if(rows)return t('事实目录只展示已选行 {count}/{total}；完整结果表仍保留，导出不能据此截断。',{count:rows[1],total:rows[2]})
  const donor='donor/组别的独立重复设计未确认：'
  if(value.startsWith(donor))return t('donor/组别的独立重复设计未确认：{reason}',{reason:value.slice(donor.length)})
  const mito='线粒体规则未确定：'
  if(value.startsWith(mito))return t('线粒体规则未确定：{reason}',{reason:value.slice(mito.length)})
  return value
}

export function methodLabel(title:string,t:Translate) {
  const prefix='常规统计 / Saved statistics: '
  if(title.startsWith(prefix))return t('常规统计 / Saved statistics: {method}',{method:title.slice(prefix.length)})
  return researchNotice(title,t)
}

export function methodDescription(method:Method,locale:Locale,t:Translate) {
  const {description,parameters}=method
  if(!description)return description
  const prefix='未完成 / Not completed: '
  if(description.startsWith(prefix))return t('未完成 / Not completed: {reason}',{reason:description.slice(prefix.length)})
  if(locale==='en'&&description===parameters?.description_zh&&typeof parameters.description_en==='string'&&parameters.description_en.trim())return parameters.description_en
  return researchNotice(description,t)
}

export function methodParameters(parameters:Method['parameters'],locale:Locale) {
  if(locale!=='en'||typeof parameters?.description_en!=='string'||!parameters.description_en.trim())return parameters
  const result={...parameters}
  delete result.description_zh
  return result
}
