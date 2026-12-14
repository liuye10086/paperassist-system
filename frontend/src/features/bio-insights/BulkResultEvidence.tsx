import {useI18n} from '../../shared/i18n'
import DetailDialog from '../../shared/components/DetailDialog'
import PagedList from '../../shared/components/PagedList'
import {bulkComparisonLabel} from './bulk'
import type {BulkModelPreview, Result, Source} from './contracts'
import {sourceName} from './sourceNames'
import type {SampleContrast} from './quantitative'
import type {AnalysisNavigation} from '../projects/analysisViews'
import {tabularLabel} from '../bioinformatics/tabularLabels'
import {resultCellText} from '../bioinformatics/resultColumns'

type Unit = BulkModelPreview['contrasts'][number] & {
 n_numerator?:number; n_denominator?:number; biological_n?:number; complete_pairs?:number
}
type Family = {family_size:number;valid_p_values:number;na_p_values:number}
type Model = Partial<Pick<BulkModelPreview,'terms'|'condition_reference'|'filter'>> & {
 rank?:number; residual_degrees_freedom?:number; tested_features?:number
 fit_type_effective?:string; warnings?:string[]
}
type Config = {
 design?:string; size_factor_method?:string; contrasts?:SampleContrast[]
 design_basis?:string; independence_basis?:string; minimum_total_counts?:number; minimum_sample_counts?:number
}
type Binding = Source & {metadata?:{species_taxon_id?:number;namespace?:string;reference_version?:string;source_file_ids?:string[]}}

function ComparisonUnits({units,byContrast}:{units:Unit[];byContrast?:Record<string,Family>}) {
 const {t}=useI18n()
 if(!units.length)return null
 const columns=byContrast?['比较方向','检验族大小','有效 P 值','缺失 P 值']:['比较方向','分子组样本数','分母组样本数','生物学单位数','完整样本对']
 return <PagedList items={units} pageSize={5}>{rows=>
  <div className="field-table-scroll"><table className="field-table" aria-label={t(byContrast?'分比较校正范围':'实际统计单位与重复数')}>
   <thead><tr>{columns.map(label=><th key={label}>{t(label)}</th>)}</tr></thead>
   <tbody>{rows.map(unit=>{
    const counts=byContrast?.[unit.contrast_id]
    const values=byContrast?[counts?.family_size,counts?.valid_p_values,counts?.na_p_values]
      :[unit.n_numerator,unit.n_denominator,unit.biological_n,unit.complete_pairs]
    return <tr key={unit.contrast_id}>
     <th scope="row">{bulkComparisonLabel(unit,units)}</th>{values.map((value,i)=><td key={i}>{value??'—'}</td>)}
    </tr>
   })}</tbody>
  </table></div>
 }</PagedList>
}

function ModelSettings({model,config}:{model:Model;config:Config}) {
 const {t}=useI18n()
 const terms=model.terms??[]
 return <DetailDialog title={t('模型与过滤设置')} trigger={t('模型与过滤设置')}>
  <p>{t('所有指定比较共享一次拟合。')} {t('使用已保留样本的原始整数计数，不插补缺失值。')}</p>
  {model.condition_reference&&<p>{t('模型参考组')} · {model.condition_reference}</p>}
  {terms.length>0&&<PagedList items={terms} pageSize={8}>{rows=><ul>{rows.map(term=>{
   const name=term.term==='condition'?t('条件'):term.term==='batch'?t('批次'):term.term==='donor'?t('配对单位'):term.name||term.field
   return <li key={term.term}>{name} · {t(term.kind==='continuous'?'连续':'分类')}
    {term.reference_level&&<> · {t('参考水平')} {term.reference_level}</>}
   </li>
  })}</ul>}</PagedList>}
  {config.size_factor_method&&<p>{t('DESeq2 size factor 方法')} · {config.size_factor_method}</p>}
  {model.fit_type_effective&&<p>{t('离散度拟合')} · {t(model.fit_type_effective==='mean'?'均值拟合':'参数拟合')}</p>}
  <p>{t('设计秩')} · {model.rank??'—'}　{t('残差自由度')} · {model.residual_degrees_freedom??'—'}</p>
  {model.filter?<p>{t('总 counts 至少 {total}，且至少 {samples} 个样本的 counts 达到 {perSample}。候选特征 {features} 个。',{
   total:model.filter.minimum_total_counts,samples:model.filter.minimum_expressing_samples,
   perSample:model.filter.minimum_sample_counts,features:model.filter.eligible_feature_count,
  })}</p>:config.minimum_total_counts!=null&&<p>{t('最低总计数')} · {config.minimum_total_counts}</p>}
  {config.design_basis&&<p>{t('设计依据')} · {config.design_basis}</p>}
  {config.independence_basis&&<p>{t('独立性确认依据')} · {config.independence_basis}</p>}
  {!!model.warnings?.length&&<PagedList items={model.warnings} pageSize={4}>{rows=><ul>{rows.map((note,i)=>
   <li key={i}>{resultCellText('note',note,t)}</li>)}</ul>}</PagedList>}
 </DetailDialog>
}

function SampleGroups({contrasts}:{contrasts:SampleContrast[]}) {
 const {t}=useI18n()
 return <DetailDialog title={t('方案分组与样本')} trigger={t('方案分组与样本')}>
  <p>{t('以下为方案指定的样本，实际纳入情况请核对模型样本信息表。')}</p>
  <PagedList items={contrasts} pageSize={1}>{rows=>rows.map(c=><section key={c.contrast_id}>
   {c.groups.map(group=><section key={group.label}>
    <h3>{group.label} · {group.sample_keys.length}</h3>
    <PagedList items={group.sample_keys} searchText={sample=>sample.sample_id}>{samples=>
     <p>{samples.map(sample=>sample.sample_id).join(' · ')}</p>}
    </PagedList>
   </section>)}
  </section>)}</PagedList>
 </DetailDialog>
}

/** Use only reader-facing fields. The manifest also contains a copy of every matrix axis and method. */
export default function BulkResultEvidence({data,part,onNavigate}:{data:Result;part:'methods'|'summary'|'manifest';onNavigate?:(navigation:AnalysisNavigation)=>void}) {
 const {t,locale}=useI18n()
 const {methods,summary,manifest}=data
 const config=methods.config as Config
 const model=(methods.model_diagnostics as Model[]|undefined)?.[0]??{}
 const units=(summary.actual_units as Unit[]|undefined)??[]
 if(part==='manifest'){
  const sources=(manifest.source_bindings as Binding[]|undefined)??[]
  return <section className="analysis-detail">
   {data.task.created_at&&<p>{t('记录时间')} · {new Date(data.task.created_at).toLocaleString(locale)}</p>}
   <p>{t('当前结果关联 {count} 个固定来源。',{count:sources.length})}</p>
   <PagedList items={sources} pageSize={6}>{(rows,start)=><ul>{rows.map((source,i)=>{
    const info=source.metadata
    return <li key={source.source_id}><strong>{sourceName(source,start+i,t)}</strong>
     {info?.source_file_ids&&<> · {t('{count} 个来源文件',{count:info.source_file_ids.length})}</>}
     {info?.species_taxon_id&&<> · {t('物种分类号')} {info.species_taxon_id}</>}
     {info?.namespace&&<> · {t('标识体系')} {tabularLabel(info.namespace,t)}</>}
     {info?.reference_version&&<> · {t('参考版本')} {tabularLabel(info.reference_version,t)}</>}
     {source.source_kind==='bio_processed_dataset_version'&&onNavigate&&<button type="button" className="button-ghost"
      onClick={()=>onNavigate({view:'bio-result',fileId:'',processedId:source.source_id,tab:'qc'})}>{t('查看该来源的质控结果')}</button>}
    </li>
   })}</ul>}</PagedList>
   <p>{t('样本标识和软件一致性检查不能证明生物学独立性或功效。')}</p>
   {methods.data_driven_grouping===true&&<p className="warning-panel">{t('分组依据包含当前数据，请按探索性结果解读。')}</p>}
  </section>
 }
 if(part==='summary'){
  const family=summary.family as {global?:Family;by_contrast?:Record<string,Family>}|undefined
  const stats=[['特征数',summary.feature_count],['参与检验的特征数',model.tested_features],['总行数',summary.row_count],
   ['检验族大小',family?.global?.family_size],['有效 P 值',family?.global?.valid_p_values],['缺失 P 值',family?.global?.na_p_values],
   ['排除样本数',summary.sample_exclusions],['排除特征数',summary.feature_exclusions]] as const
  return <section className="analysis-detail">
   <dl className="bulk-workflow-metrics">{stats.map(([label,value])=>typeof value==='number'&&<div key={label}><dt>{t(label)}</dt><dd>{value}</dd></div>)}</dl>
   {family?.by_contrast&&<ComparisonUnits units={units} byContrast={family.by_contrast}/>}
   {methods.correction==='BH_predeclared_tests_NA_internal_one'&&<p>{t('已纳入检验但缺失的 P 值仅在 BH 校正时按 1 处理，结果仍为 NA。未纳入检验的行不进入校正。')}</p>}
  </section>
 }
 return <section className="analysis-detail">
  <div className="bulk-result-summary">
   <strong>{t('PyDESeq2 共享模型 · Wald 检验')}</strong>
   {config.design&&<span>{t(config.design==='paired'?'配对设计':'独立样本设计')}</span>}
   {methods.correction==='BH_predeclared_tests_NA_internal_one'&&<span>{t('按比较和整体检验族分别进行 BH 校正')}</span>}
  </div>
  <p>{t('正 log2FC 表示分子组表达较高。')}</p>
  <ComparisonUnits units={units}/>
  {!!model.warnings?.length&&<p className="warning-panel">{t('拟合中有 {count} 条提示，可查看模型与过滤设置。',{count:model.warnings.length})}</p>}
  <div className="intake-actions"><ModelSettings model={model} config={config}/>
   {!!config.contrasts?.length&&<SampleGroups contrasts={config.contrasts}/>}
  </div>
 </section>
}
