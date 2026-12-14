import PagedList from '../../shared/components/PagedList'
import {useState} from 'react'
import {useI18n} from '../../shared/i18n'
import {queueResearchSource} from '../bio-insights/researchHandoff'
import BoxplotFigure from '../figures/BoxplotFigure'
import RunReport from '../reports/RunReport'
import ModelResults from './ModelResults'
import CorrelationResults from './CorrelationResults'
import ComparisonResults from './ComparisonResults'
import type {Result} from './StatisticsResults'

export default function StatisticsTaskArtifact({result,projectId,disabled=false}:{result:Result;projectId?:string;disabled?:boolean}){
 return <>
  <SavedResult result={result}/>
  {projectId&&result.file_id&&<ContinueRun key={JSON.stringify([projectId,result.file_id,result.id,result.setup_revision])}
    result={result} projectId={projectId} fileId={result.file_id} disabled={disabled}/>}
 </>
}

function ContinueRun({result,projectId,fileId,disabled}:{result:Result;projectId:string;fileId:string;disabled:boolean}){
 const {t}=useI18n()
 const [opened,setOpened]=useState(false)
 const [busy,setBusy]=useState(false)
 const base='/api/v1/projects/'+encodeURIComponent(projectId)+'/files/'+encodeURIComponent(fileId)
 const language=result.analysis_context?.plan.research_request?.output_language??'zh-CN'
 const modeling=result.result_type==='regression'||result.result_type==='roc'||result.result_type==='survival'
 const kind=result.result_type==='regression'?'forest':result.result_type==='roc'?'roc_curve':
   result.result_type==='survival'?'kaplan_meier':result.result_type==='group_comparison'?
   (result.selection.design==='paired'?'paired_connected':'group_boxplot'):result.result_type==='correlation'?
   (result.selection.mode==='pair'?'scatter':'correlation_heatmap'):'boxplot'
 if(result.source&&result.source.file_id!==fileId)return null
 return <section aria-label={t('继续使用此任务的统计结果')}>
   <RunReport base={base} result={result} disabled={disabled||busy} summaryOnly/>
   <div className="analysis-actions">
     <button type="button" disabled={disabled||busy} aria-expanded={opened} onClick={()=>setOpened(value=>!value)}>
       {t(opened?'收起图表与报告':'继续制图、解释与 Word 报告')}
     </button>
     <button type="button" disabled={disabled||busy} onClick={()=>{
       queueResearchSource(projectId,{source_kind:'analysis_run',source_id:result.id,locator:{schema_version:1,kind:'object'}})
       window.location.hash=new URLSearchParams({project:projectId,section:'analysis',view:'research-findings'}).toString()
     }}>{t('整理常规统计研究发现与报告')}</button>
   </div>
   {opened&&<BoxplotFigure base={base} runId={result.id} revision={result.setup_revision} source={result.source}
     filename={result.filename} legacyFallbackAllowed={result.schema_version===2&&language==='en'}
     artifactVersion={modeling?4:undefined} figureKind={kind} outputLanguage={language}
     comparison={result.result_type==='group_comparison'?result.selection:undefined} planSha={result.analysis_context?.plan.sha256}
     modern={result.schema_version===5||result.schema_version===4||result.schema_version===3||result.schema_version===2&&language==='en'}
     canGenerate={!disabled} disabled={disabled} onBusyChange={setBusy}/>}
 </section>
}

function SavedResult({result}:{result:Result}){
 const {t,locale}=useI18n()
 if(result.result_type==='correlation')return <CorrelationResults result={result}/>
 if(result.result_type==='group_comparison')return <ComparisonResults result={result}/>
 if(result.result_type==='regression'||result.result_type==='roc'||result.result_type==='survival')return <ModelResults result={result}/>
 if(result.result_type!==undefined)return null
 return <article aria-label={t('此任务的统计结果')}><h4>{t('描述统计结果')}</h4>
  <p>{result.filename} · {result.selection.sheet_name} · {new Date(result.completed_at).toLocaleString(locale)}</p>
  <PagedList items={result.groups}>{groups => <div className="field-table-scroll"><table className="field-table"><thead><tr>{['范围 / 分组','样本数 n','均值','样本标准差','中位数'].map(label=><th key={label} scope="col">{t(label)}</th>)}</tr></thead>
  <tbody>{[{label:t('总体（完整记录）'),statistics:result.overall},...groups].map((group,index)=><tr key={index}><th scope="row">{group.label}</th><td>{group.statistics.n}</td>{(['mean','std','median'] as const).map(key=><td key={key}>{group.statistics[key]===null?'—':new Intl.NumberFormat(locale,{maximumSignificantDigits:6}).format(group.statistics[key]!)}</td>)}</tr>)}</tbody></table></div>}</PagedList>
 </article>
}
