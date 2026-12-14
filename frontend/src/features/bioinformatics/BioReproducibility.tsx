import type {TabularProcessed,TabularScale,TabularParams} from './tabularContracts'
import {useI18n} from '../../shared/i18n'
import ModuleViews,{ModuleView} from '../../shared/components/ModuleViews'
import DetailDialog from '../../shared/components/DetailDialog'
import PagedList from '../../shared/components/PagedList'
import {BioSource,BioSpatialMembers} from './BioSpatialShared'
import {BioResultSteps} from './BioResultPanels'
import {tabularLabel} from './tabularLabels'

export default function BioReproducibility({projectId,result}:{projectId:string;result:TabularProcessed}){
 const {t}=useI18n()
 const {manifest}=result
 const methods=manifest.methods as {input_scale?:TabularScale;params?:TabularParams;missing?:string;pca?:string;clustering?:string}|undefined
 const scale=(manifest.scale??methods?.input_scale) as TabularScale|undefined
 const params=(manifest.params??methods?.params) as TabularParams|undefined
 const facts:[string,string|number|undefined][]=[
  ['输入数值尺度',scale?.kind],['数值单位',scale?.unit],['零值含义',scale?.zero_meaning],
  ['输入来源/尺度声明',scale?.input_origin],['特征标识命名空间',scale?.namespace],['参考版本',scale?.reference_version],
  ['来源物种 taxonomy ID',scale?.species_taxon_id??undefined],
  ['标准化处理',params?.normalization==='none'?t('保持输入尺度，不归一化'):params?.normalization],
  ['数值变换',params?.transform],['缩放处理',params?.scaling==='none'?t('不缩放'):params?.scaling],
  ['PCA 成分数',params?.pca_components],['随机种子',params?.seed],
 ]
 return <ModuleViews lazy label={t('方法与可复现材料')}>
  <ModuleView id="steps" title={t('处理步骤')}>
   <BioResultSteps steps={result.steps}/>
   <p className="bio-result-note">{t('仅固定算法计算；工程复现不等于生物学确认或用户验收。')}</p>
  </ModuleView>
  <ModuleView id="methods" title={t('原始尺度与处理记录')}>
   <BioSource source={result.source.raw_source}/>
   <dl className="tabular-method-facts">{facts.map(([label,value])=>value!=null&&value!==''&&<div key={label}>
    <dt>{t(label)}</dt><dd>{typeof value==='string'?tabularLabel(value,t):value}</dd>
   </div>)}</dl>
   {scale?.upstream_method&&<p>{scale.upstream_method}</p>}
   {!!scale?.upstream_transforms?.length&&<p>{scale.upstream_transforms.map(v=>tabularLabel(v,t)).join(' → ')}</p>}
   {methods?.missing?.includes('no imputation')&&<p>{t('保留缺失值，不插补。PCA 仅使用完整且非恒定的特征。')}</p>}
   {methods?.pca&&<p>PCA · {t(methods.pca==='centered SVD; optional sample-SD feature scaling; canonical loading signs; no DEG prefilter'?'中心化后进行奇异值分解，统一载荷符号，不按差异基因预筛。':methods.pca)}</p>}
   {methods?.clustering&&<p>{t('样本聚类')} · {t(methods.clustering==='average linkage Euclidean on exact PCA feature matrix'?'使用与 PCA 相同的特征矩阵，按欧氏距离和平均连接法聚类。':methods.clustering)}</p>}
   <div className="bio-result-toolbar">
    {([['排除样本',params?.exclude_samples],['排除特征',params?.exclude_features]] as const).map(([label,items])=>
     items?.length?<DetailDialog key={label} title={t(label)} trigger={t(label)+' · '+items.length}>
      <PagedList items={items} searchText={id=>id}>{page=><ul>{page.map(id=><li key={id}>{id}</li>)}</ul>}</PagedList>
     </DetailDialog>:null)}
   </div>
  </ModuleView>
  <ModuleView id="files" title={t('结果文件')}>
   <BioSpatialMembers projectId={projectId} members={result.members}/>
  </ModuleView>
 </ModuleViews>
}
