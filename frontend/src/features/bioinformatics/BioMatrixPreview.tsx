import {PageControls} from '../../shared/components/PagedList'
import {useState} from 'react'
import {useI18n} from '../../shared/i18n'
import {projectBase} from './api'
import {useBioList} from './spatialHooks'
import {layerNames} from './bioPresentation'
type Axis=string|{id?:string;feature_id?:string;barcode?:string;sample_id?:string;symbol?:string}
type Preview={features:Axis[];observations:Axis[];features_total:number;observations_total:number;features_page:number;observations_page:number;values?:unknown[][];matrix?:unknown[][]}
export default function BioMatrixPreview({projectId,processedId,layers=['counts','normalized','log1p']}:{projectId:string;processedId:string;layers?:string[]}){
 const {t}=useI18n(),[layer,setLayer]=useState(layers[0]),[requested,setRequested]=useState(''),[fpage,setFpage]=useState(1),[opage,setOpage]=useState(1)
 const scope=`${projectBase(projectId)}/bio-processed-datasets/${encodeURIComponent(processedId)}/matrix-preview?layer=${requested}`
 const read=useBioList<Preview>(requested?`${scope}&features_page=${fpage}&observations_page=${opage}`:'',scope),data=read.displayed
 const label=(v:Axis)=>typeof v==='string'?v:v.id??v.feature_id??v.barcode??v.sample_id??'',symbol=(v:Axis)=>typeof v==='object'?v.symbol:null,values=data?.values??data?.matrix??[]

 return <section className="bio-workspace bio-matrix-preview" aria-busy={read.refreshing}>
  <h3>{t('原始与派生矩阵层核对')}</h3>
  <div className="bio-result-toolbar">
   <label>{t('矩阵数据层')}<select value={layer} onChange={e=>setLayer(e.target.value)}>
    {layers.map(v=><option key={v} value={v}>{t(layerNames[v]??'处理后的数据')}</option>)}
   </select></label>
   <button type="button" onClick={()=>{setRequested(layer);setFpage(1);setOpage(1);if(requested===layer)read.reload()}}>{t('预览所选数据层')}</button>
  </div>
  <p className="bio-result-note">{t('每页最多预览 20 个观测和 40 个特征，完整数据请从结果文件下载。')}</p>
  {read.error&&<p role="alert">{t(read.error)}</p>}
  {data&&<>
   <div className="bio-result-pagination-pair">
    {data.features_total!=null&&data.features_total>40&&<div><strong>{t('特征分页')}</strong>
     <PageControls label={t('特征分页')} page={data.features_page} total={data.features_total} size={40} onPage={setFpage}/>
    </div>}
    {data.observations_total!=null&&data.observations_total>20&&<div><strong>{t('观测分页')}</strong>
     <PageControls label={t('观测分页')} page={data.observations_page} total={data.observations_total} size={20} onPage={setOpage}/>
    </div>}
   </div>
   <div key={requested+':'+data.features_page+':'+data.observations_page} className="bio-table-scroll bio-result-data workspace-table-scroll" role="region" tabIndex={0} aria-label={t('矩阵预览')}>
    <table aria-label={t(layerNames[requested]??'处理后的数据')}>
     <thead><tr><th scope="col">{t('观测 / 特征')}</th>{data.features.map((v,i)=><th key={i} scope="col">
      <span>{label(v)}</span>{symbol(v)&&symbol(v)!==label(v)&&<><br/><span>{symbol(v)}</span></>}
     </th>)}</tr></thead>
     <tbody>{data.observations.map((v,i)=><tr key={i}><th scope="row">{label(v)}</th>{data.features.map((_,j)=><td key={j}>
      {typeof values[i]?.[j]==='number'?String(values[i][j]):'NA'}
     </td>)}</tr>)}</tbody>
    </table>
   </div>
  </>}
 </section>
}
