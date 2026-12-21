import DelayedStatus from '../../shared/components/DelayedStatus'
import {useBioList} from './spatialHooks'
import {useLayoutEffect,useRef,useState} from 'react'
import {useI18n} from '../../shared/i18n'
import {PageControls} from '../../shared/components/PagedList'
import {projectBase} from './api'

import type {BioTable} from './spatialContracts'
import {resultTableLabels} from './bioPresentation'
import {hasStructuredValue,primaryColumns,resultCellText,resultColumnLabel,scientificColumns} from './resultColumns'
import ResultRowDetails from './ResultRowDetails'
export default function BioResultTable({projectId,processedId,tableKey,title,onSelectGene}:{projectId:string;processedId:string;tableKey:string;title?:string;onSelectGene?:(id:string)=>void}){
 const {t}=useI18n(),[page,setPage]=useState(1),[query,setQuery]=useState(''),[search,setSearch]=useState(''),[cluster,setCluster]=useState(''),[filter,setFilter]=useState(''),[sort,setSort]=useState(''),[sortColumn,setSortColumn]=useState(''),[direction,setDirection]=useState('asc'),[order,setOrder]=useState('asc')
 const path=`${projectBase(projectId)}/bio-processed-datasets/${encodeURIComponent(processedId)}/tables/${encodeURIComponent(tableKey)}`
 const read=useBioList<BioTable>(`${path}?page=${page}&page_size=50${search?'&query='+encodeURIComponent(search):''}${filter?'&cluster='+encodeURIComponent(filter):''}${sortColumn?'&sort_by='+encodeURIComponent(sortColumn)+'&order='+order:''}`,path),data=read.displayed
 const table=useRef<HTMLDivElement>(null)
 const ready=!!read.value
 useLayoutEffect(()=>{if(ready&&table.current)table.current.scrollTop=0},[ready])
 const available=scientificColumns(data?.columns??[])
 const sampleQc=tableKey==='sample_qc'
 const columns=sampleQc&&available.length>10
  ?available.filter(name=>['sample_id','condition','donor','missing_count','detected_features','total_counts','kept','outlier_advisory'].includes(name))
  :primaryColumns(available)
 const searchLabel=t(available.includes('barcode')?'查找条码或样本':available.includes('sample_id')&&!available.includes('feature_id')?'搜索样本':title?'基因搜索':'搜索稳定基因 ID 或符号')
 const tableName=title??t(resultTableLabels[tableKey]??'分析结果表')
 const showDetails=columns.length!==available.length||data?.items.some(row=>columns.some(name=>hasStructuredValue(row[name])))
 return <section className="bio-result-table" aria-busy={read.refreshing}>
  {!title&&<div className="bio-result-toolbar">
   <h3>{tableName}</h3>
   {data&&<button type="button" onClick={read.reload}>{t('重新读取')}</button>}
  </div>}
  <form className="bio-result-toolbar bio-result-filters" onSubmit={e=>{
   e.preventDefault();setSearch(query);setFilter(cluster);setSortColumn(sort);setOrder(direction);setPage(1)
  }}>
   <label><span>{searchLabel}</span><input aria-label={searchLabel} value={query} onChange={e=>setQuery(e.target.value)}/></label>
   {tableKey.includes('marker')&&<label className="bio-cluster-filter">{t('聚类')}<input value={cluster} onChange={e=>setCluster(e.target.value)}/></label>}
   {data&&<>
    <label>{t('排序列')}<select value={sort} onChange={e=>setSort(e.target.value)}>
     <option value="">{t('默认顺序')}</option>{available.map(c=><option key={c} value={c}>{resultColumnLabel(c,t)}</option>)}
    </select></label>
    <label>{t('排序方向')}<select value={direction} onChange={e=>setDirection(e.target.value)}>
     <option value="asc">{t('升序')}</option><option value="desc">{t('降序')}</option>
    </select></label>
   </>}
   <button type="submit">{t('筛选结果表')}</button>
   {title&&<button type="button" onClick={read.reload}>{t('重新读取')}</button>}
  </form>
  <p className="bio-result-note">{t(sampleQc?'NA 表示未计算或缺失，0 表示实际零值。':'重名符号保留独立稳定 ID；NA 表示未计算或缺失，0 表示实际零值。')}</p>
  {read.error&&<p role="alert">{t(read.error)}</p>}
  {!data&&!read.error&&<DelayedStatus>{t('正在读取固定版本……')}</DelayedStatus>}
  {data&&<>
   <PageControls page={data.page} size={data.page_size} total={data.total} disabled={read.refreshing} onPage={setPage} label={t('结果表分页')}/>
   <div ref={table} className="bio-table-scroll bio-result-data workspace-table-scroll" role="region" aria-label={tableName} tabIndex={0}>
    <table aria-label={tableName}>
     <thead><tr>{columns.map(c=><th key={c} scope="col">{resultColumnLabel(c,t)}</th>)}{showDetails&&<th>{t('原始行明细')}</th>}{onSelectGene&&<th scope="col">{t('稳定 ID 选择')}</th>}</tr></thead>
     <tbody inert={read.refreshing}>{data.items.map((row,i)=>{
      const id=String(row.feature_id??row.gene_id??row.id??'')
      return <tr key={id+'-'+i}>{columns.map(c=><td key={c}>{resultCellText(c,row[c],t)}</td>)}
       {showDetails&&<td><ResultRowDetails row={row} columns={available}/></td>}
       {onSelectGene&&<td><button type="button" disabled={!id||read.refreshing} aria-label={t('选择 {id}',{id})} onClick={()=>onSelectGene(id)}>{t('选择')}</button></td>}</tr>
     })}</tbody>
    </table>
   </div>
   {!data.items.length&&<p>{t('此筛选条件下暂无结果')}</p>}
  </>}
 </section>
}
