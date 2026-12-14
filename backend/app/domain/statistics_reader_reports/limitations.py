"""Scientific limitations for the selected analyses, linked to their report order."""

from .narrative import localized, method_name


SCOPE = {
    'descriptive': (
        '均值、分位数和散布只概括纳入记录的分布。这一步未估计组间效应，也未计算置信区间。',
        'Means, quantiles and spread describe the included observations. This step estimated no between-group effect or confidence interval.'),
    'group_comparison': (
        '比较仅涵盖符合纳入条件的观测单位。如果组间构成不同，仅凭这项检验无法区分组别与其他因素各自的作用。',
        'The comparison covers eligible observations. If the groups differ in composition, the test alone cannot separate the effect of group membership from that of other factors.'),
    'correlation': (
        '相关系数概括所选变量的共同变化。即使关联明确，也无法据此判定作用方向或排除共同因素。',
        'Correlation describes how the selected variables vary together. An association alone cannot establish a causal direction or rule out a common cause.'),
    'regression': (
        '回归系数的含义取决于模型纳入的变量及其编码。估计的关联仍可能受未纳入因素影响。',
        'The coefficients depend on the included variables and their coding. Unmeasured factors may still influence the estimated associations.'),
    'roc': (
        '曲线下面积衡量既定评分对阳性和阴性记录的排序能力。由此不能判定某个阈值是否适合实际使用，也不能判定预测概率是否准确。',
        'The area under the curve measures how well the fixed scores rank positive and negative observations. It does not establish the suitability of a specific threshold or the accuracy of predicted probabilities.'),
    'survival': (
        '生存概率估计依赖非信息删失假设。如果退出随访与后续事件风险有关，曲线可能偏离真实生存情况。',
        'The survival estimates assume noninformative censoring. If loss to follow-up is related to subsequent event risk, the curve may misrepresent survival.'),
}

REGRESSION_WARNINGS = {
    'sparse_data': ('相对于模型项数，较少一类结局的记录有限，比值比可能不稳定。',
                    'Few observations in the smaller outcome class relative to the number of model terms may make the odds ratios unstable.'),
    'small_residual_df': ('残差自由度较少，系数精度可能受限。',
                          'Few residual degrees of freedom may limit the precision of the coefficients.'),
    'influence_screening': ('影响诊断提示部分观测值得复查，判断关联强度时应考虑这些观测对拟合的影响。',
                            'The influence diagnostics flagged observations for review. They may have disproportionate effects on the estimated associations.'),
    'unadjusted_coefficient_inference': ('各项系数单独推断，同时考察多项时应考虑多重比较。',
                                         'Inference is term-specific. Interpreting many coefficients together calls for consideration of multiple comparisons.'),
}

ROC_EVALUATION = {
    'apparent_exploratory': ('本次为表观探索性评估，独立样本上的区分能力仍待验证。',
                            'The recorded evaluation is exploratory. Performance on independent samples still requires external validation.'),
    'held_out_validation': ('本次为留出集评估，在其他来源样本上的表现仍需核查。',
                            'Evaluation used a designated holdout set. Performance in samples from other sources remains to be established.'),
    'external_validation': ('本次按外部验证集评估，推广范围取决于该样本所代表的人群。',
                            'The sample was designated for external validation. Generalizability depends on the population it represents.'),
    'unknown': ('未记录评估样本与建模样本的关系，尚不能判断是否获得独立验证。',
                'The relationship to the development sample was unspecified, so independent validation cannot be established.'),
}


def _within_analysis(result, language):
    kind = result.get('result_type') or 'descriptive'
    notes = [localized(language, *SCOPE[kind])]
    stats = result.get('statistics', {})
    interval_reason = stats.get('confidence_interval', {}).get('reason')
    settings = result['selection']
    if kind == 'correlation' and stats.get('mode') == 'matrix':
        notes.append(localized(language, '探索性矩阵没有提供逐项检验或置信区间。',
                               'The exploratory matrix supplies no pairwise tests or confidence intervals.'))
    elif kind == 'correlation' and interval_reason:
        from app.domain.correlation_facts import reason_text
        notes.append(reason_text(interval_reason, language) + localized(language, '。', '.'))
    if kind == 'regression':
        notes.extend(localized(language, *REGRESSION_WARNINGS[code]) for code in stats.get('warnings', [])
                     if code in REGRESSION_WARNINGS)
    if kind == 'roc':
        role = stats.get('evaluation_role', settings.get('evaluation_role', 'unknown'))
        notes.append(localized(language, *ROC_EVALUATION[role]))
        if interval_reason in ('insufficient_class_size', 'degenerate_delong_variance'):
            notes.append(localized(language, '现有数据未给出可用的 DeLong 区间，AUC 的精度仍不确定。',
                                   'No usable DeLong interval was obtained, so the precision of the AUC remains uncertain.'))
    if kind == 'survival' and len(stats.get('groups', [])) > 1 and 'no_between_group_test' in stats.get('warnings', []):
        notes.append(localized(language, '本项未做组间生存检验，图上曲线的分离不足以确立组间差异。',
                               'No between-group survival test was performed. Separation of the curves alone does not establish a difference.'))
    if kind == 'group_comparison':
        if settings.get('design') == 'paired':
            notes[0] = localized(language, '差值仅由两次测量均完整的配对估计。若缺测与变化幅度有关，完整配对的结果可能难以推广到缺测对象。',
                                 'Differences are estimated only from pairs with both measurements. If missingness depends on the amount of change, the complete pairs may not represent units with missing measurements.')
        assumptions = settings.get('assumptions', {})
        if assumptions.get('independent_units') and assumptions.get('distribution') == 'normal':
            assumptions_text = (
                ('本次推断采用了不同配对相互独立、配对差值近似正态的假设。',
                 'Inference assumes independent pairs and approximately normal within-pair differences.')
                if settings.get('design') == 'paired' else
                ('本次推断采用了观察单位相互独立、各组内结局近似正态的假设。',
                 'Inference assumes independent observations and approximately normal outcomes within groups.'))
            notes.append(localized(language, *assumptions_text))
        if stats.get('family', {}).get('policy') == 'all_pairs_holm':
            notes.append(localized(language, 'Holm 校正仅适用于整组预定比较的 P 值。',
                                   'Holm adjustment applies only to P values across the prespecified family.'))
            if any(pair['confidence_interval']['low'] is not None for pair in stats.get('pairwise', [])):
                notes.append(localized(language, '逐项置信区间未作同时校正。',
                                       'The individual intervals have no simultaneous adjustment.'))
        if interval_reason == 'rank_interval_not_implemented':
            notes.append(localized(language, '本次秩效应估计没有配套置信区间，其精度无法从区间判断。',
                                   'The rank-effect estimate has no accompanying confidence interval for assessing its precision.'))
    return localized(language, '', ' ').join(notes)


def report_limitations(results, language, *, note_declaration=False):
    """Keep analytical scope separate from the availability of a study design declaration."""
    by_scope = {}
    missing = []
    complete_cases = []
    for index, result in enumerate(results, 1):
        key = method_name(result, language), _within_analysis(result, language)
        by_scope.setdefault(key, []).append(str(index))
        request = result.get('analysis_context', {}).get('plan', {}).get('research_request', {})
        if not request.get('study_design', '').strip():
            missing.append(str(index))
        if (result.get('result_type') in ('correlation', 'regression', 'roc', 'survival')
                and result['selection'].get('missing_policy') == 'complete_cases'
                and result.get('check', {}).get('excluded_count', 0) > 0):
            complete_cases.append(str(index))
    def labels(indices):
        en = 'Analysis' if len(indices) == 1 else 'Analyses'
        return localized(language, '分析 ' + '、'.join(indices), en + ' ' + ', '.join(indices))

    paragraphs = [localized(language, f'{labels(indices)}（{name}）。{note}', f'{labels(indices)} ({name}). {note}')
                  for (name, note), indices in by_scope.items()]
    if complete_cases:
        scope = labels(complete_cases)
        paragraphs.append(localized(language,
            f'{scope} 仅根据符合条件的完整记录估计。如果被排除记录的特征或结局系统性地不同，估计向这些记录推广时可能产生偏倚。',
            f'{scope} used eligible complete cases. If the excluded records differ systematically in their characteristics or outcomes, the estimates may not generalize to those records.'))
    if missing:
        design = localized(language, f'{labels(missing)} 的结果未附研究设计说明。',
                           f'For {labels(missing)}, the study design was not reported. ')
    else:
        design = localized(language, '研究设计已有声明。', 'The study design was reported. ')
    if note_declaration and len(missing) < len(results):
        notice = localized(language, '已填写的研究设计信息由用户声明，未独立核实。',
                           'Study design details were reported by the user and were not independently verified. ')
        design = design + notice if missing else notice
    paragraphs.append(design + localized(language,
        '结论能否推广到其他对象，取决于样本的取得方式以及纳入对象能否代表目标总体。',
        'Generalizability depends on how the observations were sampled and whether the included units represent the target population.'))
    return paragraphs
