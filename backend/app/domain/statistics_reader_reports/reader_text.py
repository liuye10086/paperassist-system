"""Human-readable projections of verified modeling inputs for context schema 7."""
from app.domain.figure_workbench.explanation_facts import _MODEL_VALUES
from app.domain.figure_workbench.roc_reading import _number as ranking_number
from app.domain.modeling_facts import method_summary

from .findings import _interval, _model_result, _survival_result
from .narrative import localized, number
from .tables import LABELS


def summary_method(result, language):
    kind = result.get('result_type')
    if kind in ('roc', 'survival', 'regression'):
        return modeling_method(result, language)
    if kind == 'correlation':
        from app.domain.correlation_facts import method_summary as describe
    elif kind == 'group_comparison':
        from app.domain.comparison_facts import method_summary as describe
    else:
        return localized(language,
            '按所选变量的完整记录汇总计数、均值、中位数及四分位数。样本标准差以 n−1 为分母，分位数采用线性插值。',
            'Counts, means, medians and quartiles summarize records complete for the selected variables. Sample standard deviations use n−1 and quantiles use linear interpolation.')
    return describe(result, language)


def _variable(result, role, fallback):
    column = result['selection'].get(role + '_column')
    return next((v['name'] for v in result.get('variables', ()) if v['column'] == column and v['name']), fallback)


def _categories(selection, keys, language):
    """Use source values literally, including 0. Distinguish equal-looking typed categories."""
    values = [selection.get(key) or {} for key in keys]
    labels = [item.get('value', localized(language, '未记录', 'unrecorded')) for item in values]
    if labels[0] == labels[1] and values[0].get('kind') != values[1].get('kind'):
        kinds = {'number': ('数值', 'number'), 'text': ('文本', 'text'), 'boolean': ('布尔值', 'boolean')}
        labels = [f'{label} ({localized(language, *kinds[item["kind"]])})' for item, label in zip(values, labels)]
    return labels


def roc_summary(result, language):
    stats = result['statistics']
    positive, negative = _categories(result['selection'], ('positive', 'negative'), language)
    score = _variable(result, 'score', localized(language, '评分', 'the score'))
    outcome = _variable(result, 'outcome', localized(language, '结局', 'outcome'))
    high = stats['direction'] == 'higher_is_positive'
    n, pn, nn = stats['n'], stats['positive_n'], stats['negative_n']
    auc = number(stats['auc'], language)
    ci = stats['confidence_interval']
    interval = _interval(ci['low'], ci['high'], ci['level'], language)
    return localized(language,
        f'在 {n} 条记录中，{outcome} 为“{positive}”的 {pn} 条记为阳性，为“{negative}”的 {nn} 条记为阴性。'
        f'按 {score} 越{"高" if high else "低"}越倾向于阳性的方向，ROC 曲线下面积（AUC）为 {auc}{interval}。',
        f'Of {n} records, {pn} were positive ({outcome} = {positive}) and {nn} negative ({outcome} = {negative}). '
        f'With {"higher" if high else "lower"} {score} values indicating the positive class, the area under the ROC curve (AUC) was {auc}{interval}.')


def roc_ranking(result, language):
    stats = result['statistics']
    score = _variable(result, 'score', localized(language, '评分', 'score'))
    higher = stats['direction'] == 'higher_is_positive'
    pct = ranking_number(stats['auc'] * 100)
    return localized(language,
        f'将每条阳性记录与每条阴性记录配对比较，以阳性记录的 {score} 更{"高" if higher else "低"}为排序正确，'
        f'相同值计半次。本次样本中的正确排序比例为 {pct}%。',
        f'Across all positive–negative pairs, the positive record ranked {"higher" if higher else "lower"} on {score} '
        f'in {pct}% of comparisons, counting ties as half.')


def modeling_method(result, language):
    stats, selection = result['statistics'], result['selection']
    kind = result['result_type']
    if kind == 'roc':
        ci = stats['confidence_interval']
        method = localized(language,
            '使用已有评分绘制 ROC 曲线。分数相同的记录同时跨过阈值，用梯形法计算 AUC。未在本次分析中训练模型或优化阈值。',
            'The ROC curve used the existing scores. Tied scores crossed thresholds together. AUC was calculated by the '
            'trapezoidal rule. This analysis involved no model training or threshold optimization.')
        if ci['low'] is not None:
            precision = localized(language, '用 DeLong 正态近似计算置信区间，将上下限限制在 0 至 1 之间。',
                                   'DeLong normal confidence limits were clipped to the range from 0 to 1.')
        else:
            reason = ci.get('reason')
            explanation = localized(language, *LABELS.get(reason, ('未记录具体原因', 'The specific reason was not recorded')))
            precision = localized(language, f'本次未给出 AUC 置信区间，原因是{explanation}。',
                                   f'No AUC confidence interval was reported. {explanation}.')
        return localized(language, '', ' ').join((method, precision))
    method = method_summary(result, language)
    if kind == 'survival':
        time = _variable(result, 'time', localized(language, '随访时间', 'follow-up time'))
        status = _variable(result, 'status', localized(language, '结局', 'status'))
        event, censored = _categories(selection, ('event', 'censored'), language)
        roles = localized(language, f'随访时间取自 {time}。{status} 为“{event}”记为事件，为“{censored}”记为删失。',
                          f'Follow-up used {time}, with {status} = {event} for events and {status} = {censored} for censoring.')
    else:
        outcome = _variable(result, 'outcome', localized(language, '原结局', 'the saved outcome'))
        roles = localized(language, f'结局变量为 {outcome}。', f'The outcome variable was {outcome}.')
        if selection['method'] == 'logistic':
            positive, negative = _categories(selection, ('positive', 'negative'), language)
            roles = localized(language, f'{outcome} 为“{positive}”时编码为 1，为“{negative}”时编码为 0。',
                              f'{outcome} was coded 1 for {positive} and 0 for {negative}.')
    return roles + ' ' + method


def modeling_caption(result, language, kind):
    """No generated free text is parsed. The complete original is in the reproduction package."""
    stats = result['statistics']
    if kind == 'roc_curve':
        score = _variable(result, 'score', localized(language, '分数', 'the score'))
        n, pn, nn, auc = stats['n'], stats['positive_n'], stats['negative_n'], number(stats['auc'], language)
        observed = localized(language, f'{score} 在 {n} 条记录中的 AUC 为 {auc}，其中阳性 {pn} 条、阴性 {nn} 条。',
                             f'The AUC for {score} was {auc} in {n} records ({pn} positive and {nn} negative).')
        direction = localized(language, *_MODEL_VALUES[stats['direction']])
        interpretation = localized(language, f'本图按“{direction}”的方向读取。改变分类阈值会改变漏判和误判的比例。',
                                   f'{direction}. Changing the cutoff changes the rates of false negatives and false positives.')
        limits = localized(language, '图中未选定最佳阈值。AUC 不能说明概率校准或实际应用价值。',
                           'No optimal cutoff was selected. AUC cannot establish calibration or practical utility.')
    elif kind == 'kaplan_meier':
        observed = _survival_result(result, language)
        interpretation = localized(language, '曲线下降对应观察到的事件。删失后，该记录不再计入后续风险集。',
                                   'Steps down represent observed events. Censored records leave subsequent risk sets.')
        limits = localized(language, '随访后期在险人数可能较少。未进行组间生存检验。',
                           'Few records may remain at risk late in follow-up. No between-group survival test was performed.')
    else:
        observed = _model_result(result, language, '', None, document_links=True)
        null = 1 if result['selection']['method'] == 'logistic' else 0
        interpretation = localized(language, f'请结合各项的估计值、区间及无效值 {null} 判断关联的方向和不确定性。',
                                   f'Interpret each estimate and its interval relative to the null value of {null}.')
        limits = localized(language, '这些关联取决于所选协变量和参照水平，不能据此推断因果关系。',
                           'Associations depend on the selected covariates and reference levels and cannot establish causality.')
    return observed, interpretation, limits
