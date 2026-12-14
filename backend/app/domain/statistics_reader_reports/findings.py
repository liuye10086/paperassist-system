"""Answers for new statistical reports, derived only from the selected frozen runs."""
import re

from app.adapters.bio_reader_narrative import MAX_NARRATIVE_FIELD_CHARS
from app.domain.comparison.measurements import long_pair

from .narrative import LOCAL_DESIGN_SCHEMA, clean, localized, method_name, number, study_declaration
from .tables import result_sheet_name


# A method named in the question identifies the type of answer requested, never
# the value or the direction of that answer. A matched outcome disambiguates runs.
QUESTION_TYPES = {
    'group_comparison': r'两组|两组间|组间|组别差异|相差|均值差|配对差|组.{0,16}组.{0,16}(?:差|高|低)|\bdiffer\w*|\bcompar(?:e|ing|ison)\b.{0,24}\bgroups?\b|\bpaired change\b',
    'correlation': r'相关|\bcorrelat\w*|\bpearson\b|\bspearman\b',
    'regression': r'回归|优势比|比值比|\bregress\w*|\bodds\b',
    'roc': r'区分能力|曲线下面积|灵敏度|特异度|\b(?:auc|roc|discrimination)\b',
    'survival': r'生存|随访事件|\bsurviv\w*|\bkaplan',
    'descriptive': r'描述统计|分布概况|中位数|\bdescript\w*|\bdistribution\b|\bmedian\b',
}


def _mentions(text, label):
    label = str(label or '').strip()
    if not label or label.isdecimal():
        return False
    if label.isascii():
        # "A" as a group label is not the English indefinite article.
        if label.casefold() == 'a':
            return bool(re.search(r'\bgroup\s+' + re.escape(label) + r'\b|' + re.escape(label) + r'\s*组', text, re.I))
        return bool(re.search(r'(?<![a-z0-9])' + re.escape(label) + r'(?![a-z0-9])', text, re.I))
    return label.casefold() in text.casefold()


def _kind(result):
    return result.get('result_type', 'descriptive')


def _main_question(question):
    """Exclude clauses the author explicitly designates as supplementary."""
    clauses = re.split(r'(?<=[,，。；;!?！？])', question)
    supplement = r'仅作补充|作为补充|仅供参考|次要分析|补充分析|\b(?:supplementary|secondary|as background)\b'
    return ''.join(clause for clause in clauses if not re.search(supplement, clause, re.I)).strip()


def _contrast(text):
    # Only identify explicit named pairs. Do not infer a contrast from two arbitrary nouns.
    for pattern in (r'\bgroup\s+([\w-]+)\s+(?:and|vs\.?|versus|with)\s+(?:group\s+)?([\w-]+)',
                    r'([A-Za-z0-9_-]+)\s*组\s*[与和对]\s*([A-Za-z0-9_-]+)\s*组',
                    r'(?:比较|请问|^|[，,：:\s])([\u4e00-\u9fffA-Za-z0-9_-]{1,40}?)组\s*[与和]\s*([\u4e00-\u9fffA-Za-z0-9_-]{1,40}?)组',
                    r'([\w-]+)\s+(?:vs\.?|versus)\s+([\w-]+)'):
        match = re.search(pattern, text, re.I)
        if match:
            return {label.casefold().removesuffix('组') for label in match.groups()}
    return set()


def _group_pair(result, pair):
    names = [clean(group['label']).casefold().removesuffix('组') for group in result['groups']]
    return next((row for row in result['statistics'].get('pairwise', [])
                 if {names[row['left_index']], names[row['right_index']]} == pair), None)


def _ranking(result, question, comparisons, requested, pair):
    declaration = result.get('analysis_context', {}).get('plan', {}).get('research_request', {})
    saved_question = clean(declaration.get('question')).strip(' ?？。.')
    exact = bool(saved_question and saved_question.casefold() == question.strip(' ?？。.').casefold())
    kind = _kind(result)
    if requested and kind not in requested:
        return (0, 0, 0, 0)
    variables = [var['name'] for var in result.get('variables', [])]
    if result.get('numeric_name'):
        variables.append(result['numeric_name'])
    groups = [group['label'] for group in result.get('groups', [])]
    if kind == 'survival':
        groups = [group['label'] for group in result['statistics']['groups']]
    if pair and kind in ('group_comparison', 'survival'):
        labels = {str(name).casefold().removesuffix('组') for name in groups}
        if kind == 'survival' and not pair.issubset(labels):
            return (0, 0, 0, 0)
        if kind == 'group_comparison' and labels != pair and _group_pair(result, pair) is None:
            return (0, 0, 0, 0)
    if pair and kind == 'regression':
        terms = result['statistics']['coefficients']
        if not any(_term_contrast(term) == pair for term in terms if term.get('level')):
            return (0, 0, 0, 0)
    labels = set(variables + groups)
    return (int(exact), int(kind in requested), sum(_mentions(question, v) for v in labels),
            sum(_mentions(comparisons, v) for v in labels))


def _interval(low, high, level, language):
    if low is None or high is None:
        return ''
    limits = (number(low, language), number(high, language))
    return localized(language, f'，{level:.0%} 置信区间为 {limits[0]} 至 {limits[1]}',
                     f' ({level:.0%} CI {limits[0]} to {limits[1]})')


def _group_result(result, language, pair, *, part='full'):
    stats = result['statistics']
    groups = result['groups']
    pairwise = _group_pair(result, pair) if pair else None
    if pairwise:
        groups = [groups[pairwise['left_index']], groups[pairwise['right_index']]]
        stats = pairwise
    unit = clean(result['selection'].get('unit'))
    suffix = ' ' + unit if unit else ''
    estimate = stats['estimate']
    paired = result['selection'].get('design') == 'paired'
    names = [clean(g['label']) for g in groups]
    if long_pair(result['selection']):
        # A numeric visit code is a label, not a measured value.
        prefix = localized(language, '时点 ', 'visit ')
        names = [prefix + name if re.fullmatch(r'[+-]?\d+(?:\.\d+)?', name) else name for name in names]
    median = estimate.get('name') == 'rank_biserial' or stats.get('method') == 'kruskal_wallis'
    field = 'median' if median else 'mean'
    statistic = localized(language, '中位数' if median else '均值', 'median' if median else 'mean')
    outcome = clean(result['variables'][0]['name']) if result.get('variables') and not paired else ''
    zh_labels = [name if paired or name.endswith('组') else name + ' 组' for name in names]
    values = []
    for i, (name, group) in enumerate(zip(names, groups, strict=True)):
        value = number(group['statistics'][field], language) + suffix
        n = group['statistics']['n']
        subject = zh_labels[i]
        if i == 0:
            measure = f' {outcome} ' if outcome and outcome.isascii() else outcome
            subject += f'的{measure}{statistic}'
        values.append(localized(language, f'{subject}为 {value}（n={n}）', f'{value} in {name} (n={n})'))
    if language == 'en':
        subject = f'{statistic.capitalize()} {outcome}' if outcome else 'The ' + statistic
        joined = ' and '.join(values) if len(values) == 2 else ', '.join(values[:-1]) + ', and ' + values[-1]
        start = f'{subject} was {joined}.'
    else:
        start = '，'.join(values) + '。'
    if paired:
        pairs = stats['sample_sizes'][0]
        start = localized(language, f'纳入 {pairs} 对完整观测。', f'The analysis included {pairs} complete pairs. ') + start
    if part == 'summary':
        included = sum(group['statistics']['n'] for group in groups)
        if paired:
            start = localized(language, f'在 {pairs} 对完整观测中，', f'In {pairs} complete pairs, ')
        else:
            measure = f' {outcome} ' if outcome else ''
            start = localized(language, f'在用于比较{measure}的 {included} 条记录中，',
                              f'Among {included} observations' + (f' of {outcome}' if outcome else '') + ', ')
    if estimate['value'] is not None and part != 'evidence':
        value = number(estimate['value'], language)
        ci = stats['confidence_interval']
        limits = _interval(ci.get('low'), ci.get('high'), ci.get('level', .95), language)
        left, right = names
        if estimate['name'] == 'mean_difference':
            delta = estimate['value']
            if delta:
                direction = localized(language, '低' if delta < 0 else '高', 'lower' if delta < 0 else 'higher')
                effect = localized(language, f'{zh_labels[0]}的样本均值较{direction}，均值差（{left} 减 {right}）为 {value}{suffix}',
                                   f' The sample mean was {direction} in {left}, with a mean difference ({left} minus {right}) of {value}{suffix}')
            else:
                effect = localized(language, f'样本均值差（{left} 减 {right}）为 {value}{suffix}',
                                   f' The sample mean difference ({left} minus {right}) was {value}{suffix}')
        else:
            effect = localized(language, f'按 {left} 对 {right} 的顺序，秩二列相关为 {value}',
                               f' The rank-biserial correlation for {left} relative to {right} was {value}')
        if part == 'summary' and language == 'en':
            effect = effect.strip()
            effect = effect[:1].lower() + effect[1:] if start else effect
        start += effect + limits + localized(language, '。', '.')
        if limits and pairwise:
            start += localized(language, '该区间逐对计算，未作多重比较校正。', ' This pairwise interval is unadjusted for multiple comparisons.')
        if limits and ci['low'] <= 0 <= ci['high']:
            start += localized(language, '区间包含零，现有结果不足以判定总体差异的方向。',
                               ' The interval includes zero, so the direction of the population difference is unresolved.')
        elif part == 'summary' and limits and not pairwise and estimate['name'] == 'mean_difference':
            start += localized(language, '区间位于零的同一侧，支持这一均值差的方向。',
                               ' Both limits are on the same side of zero, supporting this direction of difference.')
        if part == 'summary' and limits and not pairwise:
            return start
    elif estimate['value'] is None and part != 'evidence':
        if part == 'summary':
            start += localized(language, f'总体检验考察 {len(groups)} 个组的整体差异，具体组别之间的差异需由两两比较判断。',
                               f'the omnibus test compares all {len(groups)} groups. Identifying individual group differences requires pairwise comparisons.')
        else:
            start += localized(language, '总体检验考察各组的整体差异。', ' The omnibus test assesses differences across the groups.')
    if pairwise:
        p = number(pairwise['adjusted_p_value'], language)
        if part == 'evidence':
            direct = sum(group['statistics']['n'] for group in groups)
            total = sum(group['statistics']['n'] for group in result['groups'])
            start += localized(language, f'所问两组共 {direct} 条记录，直接用于估计这两组的差异。全部 {total} 条记录按所属组进入各项两两比较，Holm 校正覆盖这组检验。',
                               f' The {direct} observations in the two groups directly estimate this contrast. The {total} observations across all groups enter their respective pairwise tests, which form the family for Holm adjustment.')
        return start + localized(language, f'Holm 校正 P 值为 {p}。', f' Holm-adjusted P = {p}.')
    p = stats.get('p_value', {}).get('value')
    if p is not None:
        omnibus = stats.get('inference', {}).get('alternative') == 'omnibus' or stats.get('method') in ('welch_anova', 'kruskal_wallis')
        label = localized(language, '总体', 'omnibus') if omnibus else localized(language, '双侧', 'two-sided')
        test = method_name(result, language)
        start += localized(language, f'{test}的{label} P 值为 {number(p, language)}。',
                           f' The {label} P value from the {test} was {number(p, language)}.')
    return start


def _coefficient(result, term, variables, language):
    selection = result['selection']
    variable = variables.get(term['column'], {})
    factor = clean(variable.get('name') or term['term'])
    outcome = clean(variables.get(selection.get('outcome_column'), {}).get('name'))
    if term.get('level') is not None:
        value, reference = clean(term['level']['value']), clean(term['reference']['value'])
        comparison = localized(language, f'{factor} 的 {value} 相对 {reference}', f'{factor} ({value} vs {reference})')
    else:
        unit = clean(variable.get('unit'))
        comparison = localized(language, f'{factor} 每增加 1 {unit or "单位"}',
                               f'a one-{unit or "unit"} increase in {factor}')
    if selection['method'] == 'logistic':
        value = number(term['or_value'], language)
        effect = localized(language, f'{comparison}对应的{outcome}事件（模型编码为 1）的比值比为 {value}',
                           f'For {comparison}, the odds ratio for {outcome or "the outcome"} (event coded as 1) was {value}')
        low, high = term.get('or_ci_low'), term.get('or_ci_high')
    else:
        unit = clean(selection.get('outcome_unit'))
        value = number(term['beta'], language) + (' ' + unit if unit else '')
        effect = localized(language, f'{comparison}对应的{outcome}回归系数为 {value}',
                           f'The coefficient for {comparison} on {outcome or "the outcome"} was {value}')
        low, high = term.get('ci_low'), term.get('ci_high')
    answer = effect + _interval(low, high, .95, language) + localized(language, '。', '.')
    if low is not None and high is not None:
        if selection['method'] == 'logistic':
            if low <= 1 <= high:
                answer += localized(language, '区间包含 1，数据与无关联也相容。', ' The interval includes one and is compatible with no association.')
            else:
                direction = localized(language, '高于' if low > 1 else '低于', 'above' if low > 1 else 'below')
                answer += localized(language, f'区间两端均{direction} 1，关联强度仍可在上述范围内变化。',
                                    f'Both limits are {direction} one. The strength of the association can vary within this range.')
        elif low <= 0 <= high:
            answer += localized(language, '区间包含零，数据与零系数也相容。', ' The interval includes zero.')
    return answer


def _term_contrast(term):
    return {term['level']['value'].casefold(), term['reference']['value'].casefold()}


def _adjustment_names(question):
    # Keep the clause boundary: “after adjusting for Age, do the groups differ?”
    # names Age alone, while “adjusting for Age and Sex” requires both.
    match = re.search(r'(?:调整|校正|控制)([^，。；？]+?)(?:之后|以后|后|的影响)', question)
    if not match:
        match = re.search(r'\b(?:adjust(?:ed|ing)?|controll(?:ed|ing))\s+for\s+(.+?)(?=,\s*(?:do|does|did|is|are|how|what|the)\b|[.;?!]|$)',
                          question, re.I)
    if not match:
        return []
    return [part.strip() for part in re.split(r'\s+and\s+|[与和及、,，]', match.group(1), flags=re.I) if part.strip()]


def _adjusted_group_terms(model, required, comparisons, focus, pair):
    if _kind(model) != 'regression':
        return []
    names = {v['column']: clean(v['name']) for v in model['variables']}
    covariates = {c['column']: names[c['column']].casefold() for c in model['selection']['covariates']}
    adjusters = {name.casefold() for name in required}
    if not adjusters.issubset(covariates.values()):
        return []
    # A column letter identifies the same group only on the same source sheet.
    selection = model['selection']
    group_columns = {r['selection'].get('group_column') for r in comparisons
                     if model.get('file_id') and r.get('file_id') == model['file_id']
                     and r['selection'].get('sheet_name') == selection.get('sheet_name')
                     and r['selection'].get('numeric_column') == selection.get('outcome_column')}
    terms = [t for t in model['statistics']['coefficients']
             if t.get('level') and t['column'] in covariates and covariates[t['column']] not in adjusters]
    if pair:
        terms = [t for t in terms if _term_contrast(t) == pair]
    else:
        terms = [t for t in terms if t['column'] in group_columns or _mentions(focus, names[t['column']])]
    return terms if len(terms) == 1 else []


def _model_result(result, language, focus, pair, *, document_links=False):
    stats = result['statistics']
    variables = {v['column']: v for v in result.get('variables', [])}
    terms = [term for term in stats['coefficients'] if term['column'] is not None]
    named = [term for term in terms if _mentions(focus, variables.get(term['column'], {}).get('name'))]
    terms = named or terms
    levels = [term for term in terms if term.get('level')]
    lead = localized(language, f'模型纳入 {stats["n"]} 条观测。', f'The model included {stats["n"]} observations. ')
    if pair and levels:
        matched = [term for term in levels if _term_contrast(term) == pair]
        if not matched:
            lead += localized(language, '该模型没有直接估计所问的对比。已估计的对比如下。', 'The model did not estimate the requested contrast directly. Its recorded contrasts follow. ')
        terms = matched or levels
    elif levels:
        chosen = [term for term in levels if _mentions(focus, term['level']['value'])]
        terms = chosen or terms
    if len(terms) > 3:
        if document_links:
            return lead + localized(language, f'模型共估计 {len(terms)} 项相关效应。各项估计与区间收录在配套的 Excel 结果文件中。',
                                    f'The accompanying Excel file lists estimates and intervals for the {len(terms)} terms.')
        return lead + localized(language, f'各变量的 {len(terms)} 项效应及其区间见系数表。',
                                f'The worksheet presents the {len(terms)} term estimates and their intervals.')
    return lead + ' '.join(_coefficient(result, term, variables, language) for term in terms)


def _correlation_result(result, language, focus):
    stats = result['statistics']
    variables = [clean(v['name']) for v in result['variables']]
    if stats['mode'] == 'matrix':
        matched = [i for i, v in enumerate(variables) if _mentions(focus, v)]
        if len(matched) != 2:
            return localized(language, f"{stats['n']} 条完整记录形成 {len(variables)} 个变量的探索性相关矩阵。",
                             f"The exploratory correlation matrix covers {len(variables)} variables in {stats['n']} complete records.")
        left, right = matched
        coefficient = stats['matrix'][left][right]
        variables = [variables[left], variables[right]]
        interval = ''
    else:
        coefficient = stats['coefficient']
        ci = stats['confidence_interval']
        interval = _interval(ci.get('low'), ci.get('high'), ci['level'], language)
    value = number(coefficient, language)
    name = method_name(result, language)
    answer = localized(language, f"{stats['n']} 条完整记录中，{'与'.join(variables)}的{name}系数为 {value}",
                       f"In {stats['n']} complete records, the {name} coefficient for {' and '.join(variables)} was {value}")
    return answer + interval + localized(language, '。', '.')


def _survival_result(result, language):
    stats = result['statistics']
    unit = clean(result['selection'].get('time_unit'))
    sentences = [localized(language, f"生存分析共纳入 {stats['n']} 条记录。", f"The survival analysis included {stats['n']} records.")]
    for group in stats['groups']:
        label, events, censored = clean(group['label']), group['event_n'], group['censored_n']
        if label == 'Overall' and not result['selection'].get('group_column'):
            label = localized(language, '全组', 'Overall')
        median = number(group['median'], language) + ' ' + unit if group['median'] is not None else localized(language, '随访期内尚未达到', 'not reached')
        sentences.append(localized(language, f"{label}（n={group['n']}）发生 {events} 个事件，删失 {censored} 条，中位生存时间为{median}。",
                                   f"{label} (n={group['n']}) had {events} events and {censored} censored records. Median survival was {median}."))
    return ' '.join(sentences)


def _roc_result(result, language):
    stats, selection = result['statistics'], result['selection']
    score = next((clean(v['name']) for v in result.get('variables', []) if v['column'] == selection.get('score_column')), '')
    auc = number(stats['auc'], language)
    ci = stats['confidence_interval']
    text = localized(language,
        f"{stats['n']} 条评估记录中有 {stats['positive_n']} 条阳性、{stats['negative_n']} 条阴性。{score} 的曲线下面积为 {auc}",
        f"Among {stats['n']} evaluation records, {stats['positive_n']} were positive and {stats['negative_n']} negative. The AUC for {score or 'the score'} was {auc}")
    text += _interval(ci['low'], ci['high'], ci['level'], language) + localized(language, '。', '.')
    if stats['direction'] == 'higher_is_positive':
        return text + localized(language, '较高分数对应阳性。', ' Higher scores indicate the positive class.')
    return text + localized(language, '较低分数对应阳性。', ' Lower scores indicate the positive class.')


def _answer(result, language, focus, pair, *, scoped_reporting=False, document_links=False):
    kind = _kind(result)
    if kind == 'group_comparison':
        return _group_result(result, language, pair)
    if kind == 'regression':
        return _model_result(result, language, focus, pair, document_links=document_links)
    if kind == 'descriptive':
        name = clean(result.get('numeric_name'))
        overall = result['overall']
        unit = clean(result['selection'].get('unit'))
        suffix = ' ' + unit if unit else ''
        median = number(overall['median'], language) + suffix
        mean = number(overall['mean'], language) + suffix
        check = result.get('check', {})
        if check.get('excluded_count'):
            lead = localized(language, f"{check['row_count']} 条来源记录中排除 {check['excluded_count']} 条，以下统计基于纳入的 {overall['n']} 条观测。",
                             f"Of {check['row_count']} source records, {check['excluded_count']} were excluded. In the {overall['n']} included observations, ")
            if scoped_reporting and language == 'en':
                lead = f"Of {check['row_count']} source records, {check['excluded_count']} " + ('was' if check['excluded_count'] == 1 else 'were') + f" excluded. In the {overall['n']} included observations, "
        else:
            lead = localized(language, f"在纳入的 {overall['n']} 条观测中，", f"In the {overall['n']} included observations, ")
        reading = localized(language, f"{name} 的中位数为 {median}，均值为 {mean}。",
                            f"the median {name} was {median} and the mean was {mean}.")
        return lead + reading
    if kind == 'correlation':
        return _correlation_result(result, language, focus)
    if kind == 'roc':
        if document_links:
            from .reader_text import roc_summary
            return roc_summary(result, language)
        return _roc_result(result, language)
    return _survival_result(result, language)


def _reference(result, position, figures, language, *, context_schema_version):
    keys = ['statistics'] if 'statistics' in result else ['overall']
    kind = _kind(result)
    if kind == 'group_comparison':
        keys.insert(0, 'groups')
    elif kind == 'descriptive' and result.get('check', {}).get('excluded_count'):
        keys.append('check')
    if context_schema_version >= 9:
        if kind == 'regression':
            keys.append('variables')
        elif kind == 'roc':
            keys.append('selection')
        elif kind == 'descriptive' and figures and result.get('groups'):
            keys.append('groups')
        keys = [key for key in keys if result.get(key) is not None]
    sheets = [f'“{result_sheet_name(key, position, language)}”' for key in keys]
    if context_schema_version >= 7:
        label = localized(language, '详见配套 Excel 文件中的' + '、'.join(sheets) + '。',
                          'See ' + ' and '.join(sheets) + ' in the accompanying Excel file.')
        if figures:
            label = localized(language, '见图 ' + '、'.join(figures) + '。', 'See ' +
                              ('Figure ' if len(figures) == 1 else 'Figures ') + ', '.join(figures) + '. ') + label
        return label
    reference = localized(language, '见工作表' + '、'.join(sheets),
                          ('See worksheet ' if len(sheets) == 1 else 'See worksheets ') + ' and '.join(sheets))
    if figures:
        reference += localized(language, '及图 ' + '、'.join(figures),
                               ' and ' + ('Figure ' if len(figures) == 1 else 'Figures ') + ', '.join(figures))
    return reference + localized(language, '。', '.')


def _supporting_result(result, language, pair, *, context_schema_version):
    """Give the body a complementary role when the abstract already interprets this estimate."""
    kind = _kind(result)
    if kind == 'group_comparison':
        return _group_result(result, language, pair, part='evidence')
    if kind == 'descriptive':
        overall = result['overall']
        if overall.get('q1') is not None and overall.get('q3') is not None:
            low, high = (number(overall[k], language) for k in ('q1', 'q3'))
            unit = clean(result['selection'].get('unit'))
            unit = ' ' + unit if unit else ''
            return localized(language, f'第 25 和第 75 百分位数分别为 {low}{unit} 和 {high}{unit}，给出了观测值中部的分布范围。',
                             f'The 25th and 75th percentiles were {low}{unit} and {high}{unit}, defining the central part of the observed distribution.')
        return localized(language, '均值和中位数概括了纳入观测的中心位置。仅凭这两个数值无法判断观测值的离散程度。',
                         'The mean and median locate the center of the included measurements. Dispersion cannot be determined from these two values alone.')
    stats = result['statistics']
    n = stats['n']
    if kind == 'regression':
        variables = {v['column']: clean(v['name']) for v in result['variables']}
        selected = result['selection'].get('covariates', [])
        covariates = [variables[c['column']] for c in selected if c['column'] in variables]
        if context_schema_version >= 10 and len(covariates) == len(selected) and covariates:
            # Count predictor columns, not the intercept or dummy-coded coefficients.
            if len(covariates) == 1:
                return localized(language,
                    f'回归纳入 {n} 条记录。{covariates[0]} 是唯一预测变量，没有调整其他变量。',
                    f'The regression used {n} records. {covariates[0]} was the only predictor. No other variables were adjusted for.')
            return localized(language,
                f'回归纳入 {n} 条记录，模型包含{"、".join(covariates)}共 {len(covariates)} 个预测变量。各项系数在模型中其余预测变量固定时解释。',
                f'The regression used {n} records and {len(covariates)} predictors ({", ".join(covariates)}). Each coefficient holds the remaining predictors fixed.')
        if covariates:
            return localized(language, f'回归基于 {n} 条记录拟合，模型包含{"、".join(covariates)}。每项系数均按该模型中的协变量解释。',
                             f'The model was fitted to {n} records using {", ".join(covariates)}. Each coefficient is interpreted within this covariate specification.')
        return localized(language, f'回归效应由纳入模型的 {n} 条记录估计，其适用范围取决于这些记录所覆盖的变量取值。',
                         f'The fitted effects are based on {n} records and apply within the range of predictor values represented there.')
    if kind == 'roc':
        return localized(language, f'曲线由 {stats["positive_n"]} 条阳性和 {stats["negative_n"]} 条阴性记录构成。若要据此选定分类阈值，还需结合漏判和误判各自的代价。',
                         f'The curve uses {stats["positive_n"]} positive and {stats["negative_n"]} negative records. Selecting a threshold requires weighing the consequences of missed positives and false positives.')
    if kind == 'correlation':
        return localized(language, f'相关分析使用 {n} 条所选变量均有测量值的记录。同一条记录内的测量对应关系决定了相关估计，单独查看各变量分布会丢失这层信息。',
                         f'The correlation analysis uses {n} records with all selected measurements. The estimate depends on their pairing within each record, information absent from separate marginal distributions.')
    return localized(language, '每个观察时点的生存估计取决于当时仍在险的人数和实际发生的事件。删失观测贡献其已知随访时段，删失时刻以后的结局仍未知。',
                     'Each survival estimate depends on the number at risk and the events observed at that time. Censored records contribute their observed follow-up, with outcomes beyond censoring unknown.')


def _group_exclusions(result, extra, position, language):
    """An unselected-group row can also lack its outcome. Reconcile the counts first."""
    rows = result.get('row_audit', {}).get('excluded_rows', [])
    group_column = result['selection'].get('group_column')
    other = sum(row['reason'] == 'group_not_selected' for row in rows)
    unlabeled = sum(row['reason'] == 'selected_missing' and row['coordinates'] == [f'{group_column}{row["row"]}']
                    for row in rows)
    if other + unlabeled != extra:
        return ''
    reasons = []
    if other:
        reasons.append(localized(language, f'{other} 条属于未选组别', f'{other} belonged to other groups'))
    if unlabeled:
        reasons.append(localized(language, f'{unlabeled} 条有读数但缺少组别', f'{unlabeled} had no group label'))
    return localized(language, '这几条记录中，' + '，'.join(reasons) + f'（见“分析{position:02d} 纳入排除明细”）。',
                     'Of these, ' + ' and '.join(reasons) + f' (see “Run {position:02d} Record audit”).')


def _sample_scope(result, descriptions, language, position):
    """Relate denominators only for the same measured column on the same frozen sheet."""
    kind = _kind(result)
    if kind == 'descriptive':
        return ''
    selection = result['selection']
    columns = {
        'group_comparison': [selection.get(k) for k in ('numeric_column', 'before_column', 'after_column')],
        'regression': [selection.get('outcome_column')],
        'correlation': selection.get('columns', []),
        'roc': [selection.get('score_column')],
        'survival': [selection.get('time_column')],
    }[kind]
    matches = [d for d in descriptions
               if d['selection'].get('numeric_column') and d['selection']['numeric_column'] in columns
               and not d['selection'].get('group_column')
               and d['selection'].get('missing_policy') == 'exclude_selected_missing'
               and d['selection'].get('sheet_name') and d['selection']['sheet_name'] == selection.get('sheet_name')
               and d.get('file_id') and d['file_id'] == result.get('file_id')
               and d.get('source_sha256') and d['source_sha256'] == result.get('source_sha256')
               and d.get('source') == result.get('source')]
    if not matches:
        return ''
    description = max(matches, key=lambda d: d['overall']['n'])
    name = clean(description.get('numeric_name'))
    total = description['overall']['n']
    if kind == 'group_comparison':
        if selection.get('design') == 'paired':
            pairs = result['statistics']['sample_sizes'][0]
            return localized(language, f'{name} 的分布基于 {total} 条有效测量。配对差异仅由 {pairs} 对完整观测估计，每对为差值贡献一次观测。',
                             f'The distribution of {name} uses {total} valid measurements. Only the {pairs} complete pairs inform the paired difference, with one difference per pair.')
        fitted = sum(g['statistics']['n'] for g in result['groups'])
    else:
        fitted = result['statistics']['n']
    if total <= fitted:
        return ''
    if kind == 'correlation' and result['statistics']['mode'] == 'matrix':
        return localized(language,
            f'{name} 的分布由 {total} 条有效记录描述，其中 {fitted} 条用于估计相关矩阵。其余 {total-fitted} 条虽有该变量的读数，但缺少计算矩阵所需的完整测量。',
            f'The distribution of {name} uses {total} observations. The correlation matrix uses the {fitted} with complete measurements across the selected variables. The other {total-fitted} inform the marginal distribution only.')
    estimand = localized(language, *{
        'group_comparison': ('组间比较', 'group comparison'), 'regression': ('回归系数', 'regression coefficients'),
        'correlation': ('相关系数','correlation coefficients'), 'roc': ('区分能力','discrimination'),
        'survival': ('生存概率','survival probabilities'),
    }[kind])
    text = localized(language,
        f'{name} 的分布由 {total} 条有效记录描述，其中 {fitted} 条进入本次推断。其余 {total-fitted} 条记录补充了分布信息，无法提高{estimand}的估计精度。',
        f'The distribution of {name} is based on {total} observations, of which {fitted} contributed to the {method_name(result, language)}. The other {total-fitted} observations help describe the distribution but do not improve the precision of the {estimand}.')
    if kind == 'group_comparison':
        detail = _group_exclusions(result, total-fitted, position, language)
        if detail:
            text += ' ' + detail
    return text


def report_findings(results, items, language, report_question, *, context_schema_version=3):
    """Keep the run/figure numbering of the actual workbook, independent of summary order."""
    scoped_reporting = context_schema_version >= 6
    document_links = context_schema_version >= 7
    question = _main_question(clean((report_question or {}).get('question')))
    comparisons = clean((report_question or {}).get('comparisons'))
    focus = question + ' ' + comparisons
    requested = {key for key, pattern in QUESTION_TYPES.items() if re.search(pattern, question, re.I)}
    pair = _contrast(comparisons) or _contrast(question)
    if pair and not requested:
        requested = {'group_comparison', 'regression', 'survival'}
    adjustments = _adjustment_names(question) if 'group_comparison' in requested or pair else []
    adjusted = {}
    if adjustments:
        requested = {'regression'}
        crude = [r for r in results if _kind(r) == 'group_comparison']
        for r in results:
            terms = _adjusted_group_terms(r, adjustments, crude, focus, pair)
            if terms:
                adjusted[r['id']] = terms[0]
    scores = [_ranking(r, question, comparisons, requested, pair) for r in results]
    if adjustments:
        scores = [score if r['id'] in adjusted else (0, 0, 0, 0) for r, score in zip(results, scores, strict=True)]
    best = max(scores)
    primary = [i for i, score in enumerate(scores) if score == best and any(score)]
    positions = {}
    for i, item in enumerate((x for x in items if x.get('figure')), 1):
        positions.setdefault(item['result']['id'], []).append(str(i))
    lines, brief, summaries, references = [], [], [], []
    descriptions = [r for r in results if _kind(r) == 'descriptive'] if scoped_reporting else []
    for i, result in enumerate(results, 1):
        reference = _reference(result, i, positions.get(result['id'], []), language,
                               context_schema_version=context_schema_version)
        if result['id'] in adjusted:
            names = localized(language, '、'.join(adjustments), ' and '.join(adjustments))
            n = result['statistics']['n']
            line = localized(language, f'模型纳入 {n} 条观测，并对{names}作了调整。', f'The model included {n} observations and adjusted for {names}. ')
            variables = {v['column']: v for v in result['variables']}
            line += _coefficient(result, adjusted[result['id']], variables, language)
        else:
            line = _answer(result, language, focus, pair, scoped_reporting=scoped_reporting, document_links=document_links)
        unit = clean(study_declaration(result).get('observation_unit'))
        if unit and len(unit) <= 160:
            if context_schema_version >= LOCAL_DESIGN_SCHEMA and report_question is not None:
                line += localized(language, f'观测单位为“{unit}”', f' The recorded observation unit was “{unit}”')
                if not unit.endswith(('。', '.', '？', '?', '！', '!', '…')):
                    line += localized(language, '。', '.')
            else:
                line += localized(language, f' 观测单位为“{unit}”。', f' The recorded observation unit was “{unit}”.')
        lines.append(line + ' ' + reference)
        summary = (_group_result(result, language, pair, part='summary')
                   if scoped_reporting and _kind(result) == 'group_comparison' else line)
        summaries.append(summary + ' ' + reference)
        references.append(reference)
        brief.append(method_name(result, language) + ' · ' + reference)

    lead_indices = primary or list(range(len(results)))
    lead = []
    for i in lead_indices[:3]:
        if sum(map(len, lead)) + len(summaries[i]) > MAX_NARRATIVE_FIELD_CHARS - 200:
            break
        lead.append(summaries[i])
    abstract = ' '.join(lead)
    if adjustments and not primary:
        names = localized(language, '、'.join(adjustments), ' and '.join(adjustments))
        abstract = localized(language, f'所选结果没有给出同时纳入所问分组和{names}的对比估计，无法据此报告调整后的组间差异。各项已有估计见下文“主要结果”。',
                             f'The selected results do not provide the requested group contrast with {names} included as a covariate. An adjusted group difference cannot be reported from these results. The available estimates appear in Key findings.')
    elif not primary and (requested or pair):
        scope = (localized(language, '现有分析未直接估计所问的组间对比。', 'The saved analyses do not directly estimate the requested comparison. ')
                 if pair or 'group_comparison' in requested else
                 localized(language, '现有结果可以说明以下观察。', 'The available results support the following observations. '))
        abstract = scope + abstract
    if len(lead_indices) > len(lead) and not (adjustments and not primary):
        abstract += localized(language, '其余结果详见下文“主要结果”。', ' Additional findings follow in Key findings.')
    if scoped_reporting:
        summarized = set(lead_indices[:len(lead)]) if not (adjustments and not primary) else set()
        for i, result in enumerate(results):
            scope = _sample_scope(result, descriptions, language, i+1)
            if i not in summarized and not scope:
                continue
            evidence = (_supporting_result(result, language, pair, context_schema_version=context_schema_version) if i in summarized
                        else lines[i].removesuffix(' ' + references[i]))
            if document_links and i in summarized and _kind(result) == 'roc':
                from .reader_text import roc_ranking
                evidence = roc_ranking(result, language)
            ref = references[i]
            if document_links and i in summarized and positions.get(result['id']):
                # The compact Word table omits quartiles, per-group estimates and model terms.
                if context_schema_version >= 9:
                    ref = _reference(result, i+1, [], language, context_schema_version=context_schema_version)
                else:
                    ref = localized(language, f'原值见“原值核对表”中的分析 {i+1}。', f'See Analysis {i+1} in Source values.')
            lines[i] = ' '.join(text for text in (evidence, scope, ref) if text)
    # Give focal estimates the available space before shortening ancillary entries.
    length = len('\n\n'.join(lines))
    if length > MAX_NARRATIVE_FIELD_CHARS:
        secondary = sorted(range(len(lines)), key=lambda i: (i in primary, -len(lines[i])))
        for i in secondary:
            length -= len(lines[i]) - len(brief[i])
            lines[i] = brief[i]
            if length <= MAX_NARRATIVE_FIELD_CHARS:
                break
    order = sorted(range(len(lines)), key=lambda i: i not in primary) if scoped_reporting else range(len(lines))
    return abstract, '\n\n'.join(lines[i] for i in order)
