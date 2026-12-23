import SourceRowDetails from './SourceRowDetails'
import {workflowNotice} from '../../shared/i18n/workflowMessages'
import {useI18n} from '../../shared/i18n'
import ComparisonSelectionSummary from './ComparisonSelectionSummary'
import type {ComparisonResult,ComparisonStatistics,ComparisonPairwise} from './comparisonResult'
import {formatStatistic} from './formatStatistic'
export default function ComparisonResults({result}:{result:ComparisonResult}){
 const {t,locale}=useI18n(),stats=result.statistics,paired=result.selection.design==='paired'
 const number=(v:number|null)=>formatStatistic(v,locale)
 const reason=(r:string|null)=>t(r==='omnibus_no_single_effect'?'总体检验没有单一效应量。':r==='omnibus_no_interval'?'总体检验没有单一区间。':'本批未实现秩效应的置信区间。')
 const interval=(s:ComparisonStatistics|ComparisonPairwise)=>s.confidence_interval.low===null?reason(s.confidence_interval.reason):`[${number(s.confidence_interval.low)}, ${number(s.confidence_interval.high)}]`
 const warningLabels:Record<string,string>={small_sample:'小样本结果可能不稳定。',asymptotic_p_value:'P 值使用渐近近似。',rank_interval_unavailable:'本批未实现秩效应的置信区间。',pairwise_intervals_unadjusted:'组对区间是普通区间，未经多重比较调整，不是同时置信区间。',observational_not_causal:'结果不证明因果关系；统计前提由研究者声明。',zero_differences_excluded:'零差值只从符号秩中排除。'}
 const algorithmLabels:Record<string,string>={welch_t_two_sided:'Welch t 双侧解析检验',paired_t_two_sided:'配对 t 双侧解析检验',mann_whitney_exact_two_sided:'Mann–Whitney U 双侧精确检验',mann_whitney_asymptotic_two_sided:'Mann–Whitney U 双侧渐近检验',wilcoxon_sign_exact_two_sided:'Wilcoxon 双侧符号精确枚举',wilcoxon_asymptotic_two_sided:'Wilcoxon 双侧渐近检验',welch_anova_f:'Welch F 总体检验',kruskal_chi_square:'Kruskal–Wallis 卡方近似'}
 return <div><h4>{t('比较结果')}</h4><ComparisonSelectionSummary value={result.selection} fields={result.variables} groups={result.groups}/>
 <p>{t(paired?'纳入 {count} 个完整对；排除 {excluded} 行。':'纳入 {count} 条独立观察；排除 {excluded} 行。',{count:paired?stats.sample_sizes[0]:result.check.valid_count,excluded:result.check.excluded_count})}</p>
 <dl className="research-request-summary"><div><dt>{t('检验统计量')}</dt><dd>{stats.statistic.name} = <span title={String(stats.statistic.value)}>{number(stats.statistic.value)}</span></dd></div>
 {(stats.statistic.df_numerator!==null||stats.statistic.df_denominator!==null)&&<div><dt>{t('自由度')}</dt><dd>{[stats.statistic.df_numerator,stats.statistic.df_denominator].filter(v=>v!==null).map(number).join(', ')}</dd></div>}
 <div><dt>P</dt><dd title={String(stats.p_value.value)}>{number(stats.p_value.value)}</dd></div><div><dt>{t(stats.estimate.name==='mean_difference'?'均值差':stats.estimate.name==='rank_biserial'?'秩二列相关':'效应')}</dt><dd title={stats.estimate.value===null?undefined:String(stats.estimate.value)}>{stats.estimate.value===null?reason(stats.estimate.reason):`${number(stats.estimate.value)}${stats.estimate.unit==='outcome'&&result.selection.unit?' '+result.selection.unit:''}`}</dd></div>
 <div><dt>{t('普通 95% 置信区间')}</dt><dd>{interval(stats)}</dd></div></dl>
 <p>{t(algorithmLabels[stats.p_value.method])} · {t(stats.inference.alternative==='omnibus'?'总体上尾':'双侧')} · α = 0.05</p>
 {stats.inference.rank_method&&<p>{t('并列值采用平均秩；连续性校正：{value}。',{value:t(stats.inference.continuity_correction?'是':'否')})}</p>}
 {paired&&result.selection.method==='wilcoxon'&&<p>{t('零差值 {count} 对；仅在符号秩计算时排除，仍计入完整对。',{count:stats.inference.zero_count})}</p>}
 <div className="field-table-scroll" role="region" aria-label={t('统计结果，可横向滚动')} tabIndex={0}><table className="field-table statistics-table"><caption>{t('分组描述统计')}</caption><thead><tr>{['范围 / 分组','样本数 n','均值','样本标准差','最小值','Q1','中位数','Q3','最大值'].map(l=><th key={l} scope="col">{t(l)}</th>)}</tr></thead><tbody>{result.groups.map((g,i)=><tr key={i}><th scope="row">{g.label}</th><td>{g.statistics.n}</td>{(['mean','std','min','q1','median','q3','max'] as const).map(k=><td key={k} title={g.statistics[k]===null?t("无法计算，详见下方提示"):String(g.statistics[k])}>{number(g.statistics[k])}</td>)}</tr>)}</tbody></table></div>
 {stats.family.policy==='all_pairs_holm'&&<><p>{t('比较族包含 {count} 个预先声明的组对；α = 0.05。',{count:stats.family.size})}</p><p>{t('组对区间是普通区间，未经多重比较调整，不是同时置信区间。')}</p><div className="field-table-scroll"><table className="field-table statistics-table"><caption>{t('全部组对结果（Holm）')}</caption><thead><tr>{['组对','检验统计量','效应','原始 P','Holm 校正 P','普通 95% 置信区间'].map(k=><th scope="col" key={k}>{t(k)}</th>)}</tr></thead><tbody>{stats.pairwise.map((p,i)=><tr key={i}><th scope="row">{result.groups[p.left_index].label} − {result.groups[p.right_index].label}</th><td>{p.statistic.name} = {number(p.statistic.value)}</td><td>{number(p.estimate.value)}</td><td title={String(p.p_value.value)}>{number(p.p_value.value)}</td><td title={String(p.adjusted_p_value)}>{number(p.adjusted_p_value)}</td><td>{interval(p)}</td></tr>)}</tbody></table></div></>}
 {result.check.warnings.length>0&&<ul className="warning-panel">{[...new Set(result.check.warnings.map(w=>workflowNotice(w,t)))].map(message=><li key={message}>{message}</li>)}</ul>}
 {result.groups.some(g=>g.statistics.warnings.length>0||g.statistics.std===null)&&<ul className="warning-panel">{result.groups.flatMap((g,i)=>[...(g.statistics.std===null?[<li key={`${i}:std`}>{g.label}{t('：')}{t(g.statistics.n<2?'有效样本不足2条，标准差无法计算。':'标准差超出数值范围，无法计算。')}</li>]:[]),...g.statistics.warnings.map((w,j)=><li key={`${i}:w:${j}`}>{g.label}{t('：')}{workflowNotice(w,t)}</li>)])}</ul>}
 {stats.warnings.length>0&&<ul className="warning-panel">{stats.warnings.map(w=><li key={w}>{t(warningLabels[w])}</li>)}</ul>}
 <p className="muted">{t('显示保留 6 位有效数字，保存值保留完整精度。')}</p><SourceRowDetails audit={result.row_audit} comparison/>
 </div>
}
