import DetailDialog from '../../shared/components/DetailDialog'
import PagedList from '../../shared/components/PagedList'
import SourceRowDetails from './SourceRowDetails'
import {useI18n} from '../../shared/i18n'
import ModelSelectionSummary from './ModelSelectionSummary'
import type {ModelResult} from './modelResult'
import {formatStatistic} from './formatStatistic'
const modelNotices:Record<string,string>={'完整记录排除保留来源审计。':'完整记录排除保留来源审计。',small_residual_df:'残差自由度较小，经典推断可能不稳定。',not_reached:'随访内生存率未降至 0.5，中位生存时间未达到。',boundary_survival_interval_unavailable:'生存率位于 0 或 1 边界，log-log 区间无法计算。',pointwise_intervals:'区间为逐时点区间，不是同时置信带。',no_between_group_test:'仅描述各组生存曲线，未计算组间检验。',zero_time:'存在随访时间为零的观察。',complete_case_selection_bias:'共同完整记录可能产生选择偏差。',association_not_causation:'回归描述关联，不证明因果。',unadjusted_coefficient_inference:'系数推断未作多重比较调整。',influence_screening:'影响诊断发现需人工核查的观察，未自动删除。',sparse_data:'事件相对参数较少，Logistic 估计可能不稳定。',small_sample:'小样本结果可能不稳定。',observational_not_causal:'结果不证明因果关系；统计前提由研究者声明。',auc_not_clinical_utility:'AUC 不等于临床效用，不能证明独立验证。',evaluation_role_not_independent:'表观或未明确独立验证数据仅给经验 AUC，不计算推断区间。',insufficient_class_size:'阳性或阴性样本不足，无法计算 DeLong 区间。',degenerate_delong_variance:'DeLong 方差为零，无法计算可靠区间。',median_not_reached:'随访内生存率未降至 0.5，中位生存时间未达到。',no_events:'未观察到事件，不能估计事件驱动的区间。',survival_zero:'生存率为零，log-log 区间无法计算。',survival_one:'生存率为一，log-log 区间无法计算。',no_causal_inference:'结果不证明因果关系；统计前提由研究者声明。',high_condition_number:'设计矩阵条件数较高，效应估计可能不稳定。',influential_observations:'存在影响较大的观察，保留原数据并建议人工核查。'}
export default function ModelResults({result:r}:{result:ModelResult}){
 const {t,locale}=useI18n();const n=(v:number|null)=>formatStatistic(v,locale)
 const checkNotices:Record<string,string>={'完整记录缺失排除保留来源审计。':'完整记录排除保留来源审计。','非参与组排除；不会作为缺失记录。':'非参与组排除；不会作为缺失记录。','声明单位仅为标签，不转换数值。':'声明单位仅为标签，不转换数值。'}
 const notice=(code:string|null)=>t(code&&(modelNotices[code]??checkNotices[code])||'该指标无法计算，请核对方法前提与有效样本。')
 const warnings=[...new Set([...r.statistics.warnings,...r.check.warnings])]
 const table = <T,>(caption: string, headers: string[], items: T[], format: (item: T, index: number) => (string | number)[]) =>
   <PagedList items={items} pageSize={20}>{(page, start) =>
     <div className="field-table-scroll" role="region" aria-label={t('统计结果，可横向滚动')} tabIndex={0}>
       <table className="field-table statistics-table">
         <caption>{t(caption)}</caption>
         <thead><tr>{headers.map(h => <th scope="col" key={h}>{t(h)}</th>)}</tr></thead>
         <tbody>{page.map((item, i) => <tr key={start+i}>
           {format(item, start+i).map((v, j) => j===0 ? <th scope="row" key={j}>{v}</th> : <td key={j}>{v}</td>)}
         </tr>)}</tbody>
       </table>
     </div>
   }</PagedList>
 return <div>
 <p>{t('纳入 {count} 条完整观察；排除 {excluded} 行。',{count:r.check.valid_count,excluded:r.check.excluded_count})}</p>
 {r.result_type==='regression' && <>
   <p>{t('残差自由度')}{t('：')}{r.statistics.df_residual} · {t('参数数（含截距）')}{t('：')}{r.statistics.p}</p>
   {table('回归效应（普通 95% 区间）',
     ['效应项','系数 β','标准误','检验统计量','P','95% 置信区间',...(r.selection.method==='logistic'?['优势比 OR','OR 95% 区间']:[])],
     r.statistics.coefficients, c=>[
       c.term==='intercept' ? t('截距') : `${r.variables.find(v=>v.column===c.column)?.name??c.column}${c.level?' · '+c.level.value:''}${c.reference?' / '+t('参照水平')+' '+c.reference.value:''}`,
       n(c.beta),n(c.se),n(c.statistic),n(c.p_value),`[${n(c.ci_low)}, ${n(c.ci_high)}]`,
       ...(r.selection.method==='logistic' ? [n(c.or_value),c.or_ci_low===null?notice('or_interval_unavailable'):`[${n(c.or_ci_low)}, ${n(c.or_ci_high)}]`] : []),
     ])}
   <dl className="research-request-summary">{r.selection.method==='ols' ? <>
     <div><dt>R²</dt><dd>{n(r.statistics.r_squared)}</dd></div>
     <div><dt>{t('调整 R²')}</dt><dd>{n(r.statistics.adjusted_r_squared)}</dd></div>
     <div><dt>{t('残差标准差')}</dt><dd>{n(r.statistics.residual_sd)}</dd></div>
   </> : <>
     <div><dt>{t('对数似然')}</dt><dd>{n(r.statistics.log_likelihood)}</dd></div>
     <div><dt>{t('偏差')}</dt><dd>{n(r.statistics.deviance)}</dd></div>
     <div><dt>AIC</dt><dd>{n(r.statistics.aic)}</dd></div>
   </>}</dl>
   <section className="analysis-detail">
     <h3>{t('模型诊断')}</h3>
     <p>{t('秩 / 条件数 / 收敛')}{t('：')}{r.statistics.diagnostics.rank} / {n(r.statistics.diagnostics.condition_number)} / {t(r.statistics.diagnostics.converged?'是':'否')}</p>
     {r.statistics.diagnostics.gradient_max!==null && <p>{t('最大梯度')}{t('：')}{n(r.statistics.diagnostics.gradient_max)}</p>}
     {r.selection.method==='logistic' && <p>{t('Logistic 杠杆值和 Cook 距离未计算；空值不代表无影响观察。')}</p>}
     <DetailDialog title={t('逐行模型诊断')} trigger={t('逐行模型诊断')}>
       {table('逐行模型诊断',['来源行','拟合值','残差','杠杆值','Cook 距离'],r.row_audit.included_rows,(row,i)=>{
         const {fitted,residuals,leverage,cooks_distance}=r.statistics.diagnostics
         return [row,n(fitted[i]??null),n(residuals[i]??null),n(leverage[i]??null),n(cooks_distance[i]??null)]
       })}
     </DetailDialog>
   </section>
   <p className="muted">{t('森林图仅核对本地效应来源和绘图，不独立重算回归推断；OR 为优势比，不是风险比。')}</p>
 </>}
 {r.result_type==='roc' && <>
   <p>AUC = {n(r.statistics.auc)} · {t('阳性')} {r.statistics.positive_n} · {t('阴性')} {r.statistics.negative_n}</p>
   <p>{t('普通 95% 置信区间')}{t('：')}{r.statistics.confidence_interval.low===null ? notice(r.statistics.confidence_interval.reason) : `[${n(r.statistics.confidence_interval.low)}, ${n(r.statistics.confidence_interval.high)}]`}</p>
   <DetailDialog title={t('ROC 阈值与曲线数据')} trigger={t('ROC 阈值与曲线数据')}>
     {table('ROC 曲线数据',['阈值','灵敏度','特异度','假阳性率'],r.statistics.points,p=>[
       p.threshold===null ? t(p.threshold_kind==='above_all'?'高于全部评分（端点）':'低于全部评分（端点）') : n(p.threshold),
       n(p.sensitivity),n(p.specificity),n(p.fpr),
     ])}
   </DetailDialog>
 </>}
 {r.result_type==='survival' && <>
   {table('生存分组摘要',['分组','样本数 n','事件数','删失数','最长随访','中位生存时间'],r.statistics.groups,g=>[
     g.identity===null?t('总体（完整记录）'):g.label,g.n,g.event_n,g.censored_n,n(g.max_time),g.median===null?notice(g.median_reason):n(g.median),
   ])}
   <div className="analysis-actions">{r.statistics.groups.map((g,i)=>{
     const title = (g.identity===null?t('总体（完整记录）'):g.label) + ' · ' + t('风险人数与生存曲线数据')
     return <DetailDialog key={i} title={title} trigger={title}>
       {table('生存曲线数据',['时间','风险人数','事件数','删失数','生存率','95% 置信区间'],g.points,p=>[
         n(p.time),p.n_at_risk,p.n_event,p.n_censored,n(p.survival),p.ci_low===null?notice(p.ci_reason):`[${n(p.ci_low)}, ${n(p.ci_high)}]`,
       ])}
       {table('固定风险人数表',['时间','风险人数','此前事件','此前删失'],g.risk_table,p=>[n(p.time),p.n_at_risk,p.events_before,p.censored_before])}
     </DetailDialog>
   })}</div>
   <p className="muted">{t('右删失 Kaplan–Meier；同一时点先事件再删失。不计算 log-rank、Cox 或风险比。')}</p>
 </>}
 {warnings.length>0&&<ul className="warning-panel">{warnings.map(code=><li key={code}>{notice(code)}</li>)}</ul>}
 <ModelSelectionSummary value={r.selection}/>
 <SourceRowDetails audit={r.row_audit}/>
 <p className="muted">{t('显示保留 6 位有效数字，保存值保留完整精度。')}</p>
 </div>
}
