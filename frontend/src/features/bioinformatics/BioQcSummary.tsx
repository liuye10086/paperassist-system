import {useI18n} from '../../shared/i18n'
import './bioQuality.css'
const exclusionReasons:Record<string,string>={
 min_counts:'总计数低于下限',max_counts:'总计数超过上限',min_genes:'检出基因数低于下限',
 max_mt_fraction:'线粒体比例超过上限',not_in_tissue:'位于组织外',explicit_exclusion:'手动排除',
 zero_after_gene_filter:'基因过滤后总计数为零',predicted_doublet:'按模型预测排除双细胞',
 outside_parent_selection:'未纳入本次亚群选择',
}
const unitNames:Record<string,string>={cell:'细胞',spot:'空间位点'}
export default function BioQcSummary({summary,observationLabel='spot',featureLabel='基因'}:{summary:Record<string,unknown>;observationLabel?:string;featureLabel?:string}){
 const {t,locale}=useI18n(),value=(key:string)=>typeof summary[key]==='number'?Number(summary[key]).toLocaleString(locale):'NA'
 const reasons=summary.exclusion_reason_counts&&typeof summary.exclusion_reason_counts==='object'?Object.entries(summary.exclusion_reason_counts):[]
 return <section className="bio-workspace">
  <div className="bio-table-scroll bio-count-review"><table><caption>{t('原始、保留与排除数量对账')}</caption>
   <thead><tr>{['维度','原始','保留','排除'].map(label=><th key={label} scope="col">{t(label)}</th>)}</tr></thead>
   <tbody><tr><th scope="row">{t(unitNames[observationLabel]??observationLabel)}</th><td>{value('raw_observations')}</td><td>{value('retained_observations')}</td><td>{value('excluded_observations')}</td></tr>
    <tr><th scope="row">{t(featureLabel)}</th><td>{value('raw_features')}</td><td>{value('retained_features')}</td><td>{value('excluded_features')}</td></tr></tbody>
  </table></div>
  {reasons.length>0&&<div className="bio-exclusions">
   <h4>{t('排除原因')}</h4>
   <dl>{reasons.map(([reason,count])=><div key={reason}><dt>{t(exclusionReasons[reason]??'其他排除原因')}</dt><dd>{typeof count==='number'?count.toLocaleString(locale):'—'}</dd></div>)}</dl>
   {reasons.length>1&&<p>{t('同一条记录可能有多个排除原因，去重后共排除 {count} 条。',{count:value('exclusion_union_count')})}</p>}
  </div>}
  {typeof summary.mitochondrial_reason==='string'&&<p className="bio-result-note">{t(summary.mitochondrial_reason==='mitochondrial_rule_unconfirmed'
   ?'线粒体基因识别规则尚未确认，未按线粒体比例过滤。':'请核对线粒体基因识别规则。')}</p>}
 </section>
}
