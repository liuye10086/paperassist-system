import PagedList from '../../shared/components/PagedList'
import DetailDialog from '../../shared/components/DetailDialog'
import {useI18n} from '../../shared/i18n'
import type {AnalysisNavigation} from '../projects/analysisViews'
import {BioJson} from './BioSpatialShared'
import {layerNames} from './bioPresentation'

type QcMetric = Record<string, number>
type BulkQcSummary = Record<string, unknown> & {
  qc_metrics?: {
    total_counts?: QcMetric
    detected_features?: QcMetric
    zero_fraction?: QcMetric
    expression_distribution?: Record<string, unknown>
  }
  outlier_advisories?: {sample_id: string; reasons?: string[]; advisory?: string; basis?: string}[]
  layers?: Record<string, string>
  analysis_object?: {format?: string; round_trip?: string}
}

function numericEntries(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  return Object.entries(value as Record<string, unknown>).filter(([, item]) => typeof item === 'number') as [string, number][]
}
const advisoryLabels:Record<string,string>={library_size_low:'样本总计数偏低',library_size_high:'样本总计数偏高',detected_features_low:'检出的特征偏少',zero_fraction_high:'零值比例偏高'}

export default function BulkQcDetails({summary, setupId, onNavigate, layers:manifestLayers, analysisObject:manifestObject, isBulk=false}:{summary: Record<string, unknown>;setupId?: string;onNavigate:(navigation: AnalysisNavigation)=>void;layers?:Record<string, unknown>;analysisObject?:unknown;isBulk?:boolean}) {
  const {t}=useI18n(), data=summary as BulkQcSummary, metrics=data.qc_metrics, advisories=data.outlier_advisories??[], layers=data.layers??Object.fromEntries(Object.entries(manifestLayers??{}).map(([key,value])=>[key,typeof value==='string'?value:key])), object=(data.analysis_object??manifestObject) as BulkQcSummary['analysis_object']
  const metricRows=[
    ['总计数',metrics?.total_counts],
    ['检测特征数',metrics?.detected_features],
    ['零比例',metrics?.zero_fraction],
  ] as const
  const rows=metricRows.flatMap(([label,value])=>numericEntries(value).map(([sample,number])=>({label,sample,number})))
  return <>
    {rows.length>0&&<section className="analysis-detail" aria-label={t('Bulk 样本 QC 指标')}>
      <h3>{t('Bulk 样本 QC 指标')}</h3>
      <PagedList items={rows} searchText={row=>row.sample+' '+t(row.label)}>{page=>
       <div className="bio-table-scroll bio-result-data"><table aria-label={t('样本 QC 指标')}>
        <thead><tr><th>{t('指标')}</th><th>{t('样本')}</th><th>{t('数值')}</th></tr></thead>
        <tbody>{page.map(({label,sample,number})=><tr key={label+sample}>
         <th>{t(label)}</th><td>{sample}</td><td>{number}</td>
        </tr>)}</tbody>
       </table></div>}
      </PagedList>
      {metrics?.expression_distribution&&<DetailDialog title={t('表达分布')} trigger={t('表达分布')}><BioJson value={metrics.expression_distribution}/></DetailDialog>}
    </section>}
    {Object.keys(layers).length>0&&<section className="analysis-detail" aria-label={t('矩阵层语义')}><h3>{t('矩阵层语义')}</h3><ul>{Object.keys(layers).map(key=><li key={key}><strong>{t(layerNames[key]??'处理后的数据')}</strong></li>)}</ul><p>{t(isBulk?'原始、过滤和标准化计数以及 VST 分别保存，显示用的变换不会覆盖原始计数。':'各处理层保持输入尺度和处理语义；展示变换不覆盖原始层。')}</p></section>}
    {object&&<section className="analysis-detail" aria-label={t('矩阵保存检查')}><h3>{t('矩阵保存检查')}</h3><p>{t(object.round_trip==='verified'||object.round_trip==='verified_by_loader'?'已核对保存后的数据。':'保存检查结果待核对。')}</p></section>}
    {advisories.length>0&&<section className="warning-panel" aria-label={t('疑似异常样本')}><h3>{t('疑似异常样本')}</h3><p>{t('以下仅为检查提示，不会自动排除样本。')}</p><PagedList items={advisories} searchText={item=>item.sample_id}>{page=><ul>{page.map(item=>{const reasons=item.reasons?.length?item.reasons:[item.advisory??item.basis??'review_required'];return <li key={item.sample_id}><strong>{item.sample_id}</strong>：{reasons.map(reason=>t(advisoryLabels[reason]??'该样本需要人工核对')).join('、')}</li>})}</ul>}</PagedList><button type="button" disabled={!setupId} onClick={()=>setupId&&onNavigate({view:'bio-analysis-setup',fileId:'',setupId})}>{t('进入人工排除')}</button><p>{t('请在分析配置页勾选或填写样本后保存新配方；原始结果和原始 counts 不会被修改。')}</p>{!setupId&&<p>{t('当前结果没有可回到的分析配置，请在分析配置页手动建立排除样本的新配方。')}</p>}</section>}
  </>
}
