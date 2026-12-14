import SourceRowDetails from './SourceRowDetails'
import { useI18n } from '../../shared/i18n'
import type { CorrelationResult } from './correlationResult'
import {formatStatistic} from './formatStatistic'
const correlationReasonLabels:Record<string,string>={exploratory_matrix:'探索矩阵不计算 P 值或区间',insufficient_for_fisher_interval:'有效 n 不足以计算 Fisher 区间',degenerate_correlation:'完美相关的 Fisher 区间退化',spearman_interval_not_implemented:'本批未实现 Spearman 区间'}
const pLabels:Record<string,string>={pearson_beta_two_sided:'Pearson 双侧 beta 分布',spearman_pairings_exact:'相关配对排列：完整枚举',spearman_pairings_monte_carlo:'相关配对排列：固定种子抽样',spearman_asymptotic:'Spearman 大样本近似'}
export default function CorrelationResults({result}:{result:CorrelationResult}) {
 const {t,locale}=useI18n();const s=result.statistics;const format=(v:number|null)=>formatStatistic(v,locale)
 return <><h4>{s.method==='pearson'?'Pearson':'Spearman'} · {t(s.mode==='pair'?'单对相关 / 散点图':'探索矩阵 / 热力图')}</h4><p>{result.variables.map(v=>`${v.column} · ${v.name} (${v.unit||t('无单位')})`).join('；')}</p><p>{t(result.source.schema_version >= 2 ? '当前整理保留 {total} 行；共同完整记录 n = {n}；本分析排除 {excluded} 行。' : '共同完整记录 n = {n}；排除 {excluded} 行；原整理区域 {total} 行。',{n:s.n,excluded:result.check.excluded_count,total:result.check.row_count})}</p>
 {s.mode==='pair'?<dl className="research-request-summary"><dt>{t('相关系数')}</dt><dd title={String(s.coefficient)}>{format(s.coefficient)}</dd><dt>{t('双侧 P 值')}</dt><dd title={String(s.p_value.value)}>{format(s.p_value.value)} · {t(pLabels[s.p_value.method??'']??'未计算')}</dd><dt>{t(s.method==='pearson'?'95% Fisher 区间':'95% 区间')}</dt><dd>{s.confidence_interval.reason?t(correlationReasonLabels[s.confidence_interval.reason]??'未计算'):`[${format(s.confidence_interval.low)}, ${format(s.confidence_interval.high)}]`}</dd></dl>:<><div className="field-table-scroll" role="region" aria-label={t('相关系数矩阵，可横向滚动')} tabIndex={0}><table className="field-table"><caption>{t('相关系数矩阵')}</caption><thead><tr><th scope="col">{t('字段')}</th>{result.variables.map(v=><th scope="col" key={v.column}>{v.name}</th>)}</tr></thead><tbody>{s.matrix!.map((row,i)=><tr key={i}><th scope="row">{result.variables[i].name}</th>{row.map((v,j)=><td key={j} title={String(v)}>{format(v)}</td>)}</tr>)}</tbody></table></div><p>{t('探索矩阵不计算 P 值或区间')}</p></>}
 {s.method==='spearman'&&<p>{t('并列值采用平均秩。')}{s.inference.n_resamples!==null&&t('排列次数 {count}；随机种子 {seed}。',{count:s.inference.n_resamples,seed:s.inference.seed??t('完整枚举')})}</p>}
 {s.warnings.length>0&&<ul className="warning-panel">{s.warnings.map(code=><li key={code}>{t(({small_sample:'样本量较小，结果可能不稳定。',monte_carlo_p_value:'P 值采用固定种子的 Monte Carlo 排列，存在抽样误差。',asymptotic_p_value:'P 值为大样本近似，不是精确排列检验。',correlation_not_causation:'相关不代表因果；前提由用户声明，不是程序证明。',exploratory_matrix:'探索矩阵不做多重假设检验，不提供P值或星号。'} as Record<string,string>)[code]??'相关结果存在限制，请核对已保存的方法记录。')}</li>)}</ul>}
 {result.check.warnings.length>0&&<ul className="warning-panel">{[...new Set(result.check.warnings)].map(note=><li key={note}>{t(note)}</li>)}</ul>}
 <p className="muted">{t('相关不等于因果。独立观察和方法前提来自已确认研究声明，程序不证明这些前提。')}</p><p className="muted">{t('使用全部所选字段的共同完整记录；不插补、不去重、不自动删除异常值。矩阵只计算探索系数，不计算 P 值或区间。')}</p><p className="muted">{t('显示保留 6 位有效数字，保存值保留完整精度。')}</p>
 <SourceRowDetails audit={result.row_audit}/>
 </>
}
