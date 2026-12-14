import {useI18n} from '../../shared/i18n'
import DetailDialog from '../../shared/components/DetailDialog'
import {BioJson,BioSource} from './BioSpatialShared'
import type {BioProcessed} from './spatialContracts'
import SingleCellQcResult from './SingleCellQcResult'
import SingleCellIntegrationResult from './SingleCellIntegrationResult'

function Metrics({values}:{values:Record<string,unknown>}){
 const {t,locale}=useI18n()
 const rows=Object.entries(values).filter((entry):entry is [string,number]=>typeof entry[1]==='number')
 if(!rows.length)return null
 return <dl className="bio-metrics">{rows.map(([label,value])=><div key={label}>
  <dt>{t(label)}</dt><dd>{Number.isSafeInteger(value)?value.toLocaleString(locale):value}</dd>
 </div>)}</dl>
}

type Fields=Record<string,unknown>
const fields=(value:unknown):Fields=>value&&typeof value==='object'?value as Fields:{}

export default function BioAdvancedRecords({result}:{result:BioProcessed}){
 const {t}=useI18n()
 const singleCell=result.manifest.assay==='single_cell'
 const summary=result.shape,params=fields(result.manifest.params)
 const stages=fields(summary.filter_stages),hints=fields(summary.quality_hints)
 const subset=fields(summary.subset),aggregation=fields(summary.cell_sample_donor_aggregation)
 const selected=subset.selected_cell_ids
 return <section className="bio-result-block bio-advanced">
  <h3>{t('查看高级数据结构')}</h3>
  <BioSource source={result.source.raw_source}/>
  <Metrics values={{
   [singleCell?'保留细胞数':'保留空间位点数']:summary.retained_observations??summary.observations,
   '保留基因数':summary.retained_features??summary.features,'非零表达值数':summary.nnz,
   '高变基因数':summary.hvg,'主成分数':summary.pca_components,'聚类数':summary.clusters,
  }}/>
  {subset.qc==='inherited_parent'&&<p className="bio-result-note">{t('本次亚群分析沿用原分析的质控、基因筛选与原始计数。')}</p>}
  <div className="bio-detail-actions">
   {summary.filter_stages!=null&&<DetailDialog title={t('过滤与样本统计')} trigger={t('过滤与样本统计')}>
    <Metrics values={{
     [singleCell?'原始细胞数':'原始空间位点数']:summary.raw_observations,'原始特征数':summary.raw_features,
     '表达矩阵特征数':stages.expression_features,
     [subset.qc==='inherited_parent'?'原分析保留细胞数':'通过初筛的观测数']:stages.spot_threshold_kept,
     '通过筛选的基因数':stages.gene_threshold_kept,
     [singleCell?'最终保留细胞数':'最终保留空间位点数']:summary.retained_observations,
     '已关联样本数':aggregation.samples,'已关联供者数':aggregation.donors,
     '需核对的极端观测数':hints.candidate_observations,
    }}/>
    {hints.automatically_excluded===false&&<p>{t('极端值仅供核对，未据此自动排除。')}</p>}
    {aggregation.status==='blocked'&&<p className="warning-panel">{t('供者汇总条件不足，具体原因见处理步骤。')}</p>}
   </DetailDialog>}
   {result.manifest.params!=null&&<DetailDialog title={t('分析参数')} trigger={t('分析参数')}>
    {subset.qc==='inherited_parent'?<p>{t('本次亚群分析沿用原分析的质控、基因筛选与原始计数。')}</p>:<>
     <h3>{t('质控阈值')}</h3>
     <Metrics values={{'最低总计数':params.min_counts,'最高总计数':params.max_counts,'最低检出基因数':params.min_genes,
      '线粒体比例上限':params.max_mt_fraction,'基因检出所需的最少观测数':params.min_spots}}/>
     {Array.isArray(params.library_qc_overrides)&&params.library_qc_overrides.length>0&&<p>{t('部分文库使用独立阈值，详见分文库质控统计。')}</p>}
    </>}
    <h3>{t('标准化与聚类设置')}</h3>
    <Metrics values={{'标准化目标计数':params.target_sum,'高变基因数上限':params.hvg_count,'主成分数上限':params.pca_components,
     '近邻数':params.neighbors,'聚类分辨率':params.resolution,'随机种子':params.seed,'各聚类主要标记基因数':params.marker_top_n}}/>
   </DetailDialog>}
   {Array.isArray(selected)&&selected.length>0&&<DetailDialog title={t('亚群细胞条码')} trigger={t('亚群细胞条码')}>
    <BioJson value={selected}/>
   </DetailDialog>}
   {singleCell&&summary.single_cell_algorithms!=null&&<DetailDialog title={t('质控模型')} trigger={t('质控模型')}>
    <SingleCellQcResult summary={summary}/>
   </DetailDialog>}
   {singleCell&&summary.single_cell_integration!=null&&<DetailDialog title={t('批次整合')} trigger={t('批次整合')}>
    <SingleCellIntegrationResult summary={summary}/>
   </DetailDialog>}
  </div>
 </section>
}
