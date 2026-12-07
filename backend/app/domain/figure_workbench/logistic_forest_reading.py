"""Evidence-bound reading of the plotted terms in a binary logistic model."""
from app.core.exceptions import StorageError
from app.domain.artifact_contracts import section_titles
from app.domain.explanation_content import TOKEN
from app.domain.figure_workbench.explanation_v5 import validate_draft_v5


def _number(value):
    # Keep the side of the null visible if ordinary rounding would change it.
    rounded = f'{value:.3g}' if value < 0.1 else f'{value:.2f}'.rstrip('0').rstrip('.')
    if float(rounded) in (0, 1) and float(rounded) != value:
        rounded = f'{value:.6g}'
        return str(value) if float(rounded) == 1 and value != 1 else rounded
    return rounded


def _comparison(name, raw, effect, event_name, zh):
    """Identify each graphical row even when its label was edited after fitting."""
    level = raw['level']
    default_label = name if level is None else f'{name}: {level["value"]} / reference {raw["reference"]["value"]}'
    custom_label = effect['label'] not in (name, default_label)
    if zh:
        name = f'“{name}”'
    if custom_label:
        name += f'（图中标为“{effect["label"]}”）' if zh else f' (plotted as “{effect["label"]}”)'
    odds = _number(effect['estimate'])
    equal_odds = effect['estimate'] == 1
    multiplier = 'the same as' if equal_odds else f'{odds} times'
    if level is None:
        unit = effect['unit'] or raw['unit'] or ('个记录单位' if zh else 'unit')
        if zh:
            comparison = f'{name}相差 1 {unit}'
            result = (f'{comparison}时，模型估计较高取值与较低取值的“{event_name}”事件优势相同' if equal_odds else
                      f'{comparison}时，模型估计取值较高者的“{event_name}”事件优势为较低者的 {odds} 倍')
        else:
            comparison = f'a difference of 1 {unit} in {name}'
            result = (f'For {comparison}, the estimated event odds for {event_name} at the higher value '
                      f'were {multiplier} those at the lower value')
    else:
        level, reference = level['value'], raw['reference']['value']
        if zh:
            comparison = f'{name}中“{level}”相较于参照水平“{reference}”'
            result = (f'对于{name}，模型估计“{level}”与参照水平“{reference}”的“{event_name}”事件优势相同' if equal_odds else
                      f'对于{name}，模型估计“{level}”的“{event_name}”事件优势为参照水平“{reference}”的 {odds} 倍')
        else:
            comparison = f'{level} versus the reference level {reference} for {name}'
            result = (f'For {name}, the estimated event odds for {event_name} at level {level} '
                      f'were {multiplier} those at the reference level {reference}')
    low, high = effect['ci_low'], effect['ci_high']
    details = ['OR = 1'] if equal_odds else []
    if low is not None and high is not None:
        details.append(f'95% CI {_number(low)}–{_number(high)}')
    if details:
        result += f'（{"，".join(details)}）' if zh else f' ({", ".join(details)})'
    return comparison, result + ('。' if zh else '.')


def _claim(low, high, null, zh):
    """Interpret the interval independently from the sign of its point estimate."""
    if low is None or high is None:
        return ('缺少完整的置信区间，现有结果只能描述点估计，无法判断数据对关联方向及幅度提供了多大支持。' if zh else
                'A complete confidence interval is unavailable, so uncertainty about the direction and magnitude remains unquantified.')
    if low <= null <= high:
        return ('置信区间包含无关联值 1，这些记录仍不足以确定关联方向。' if zh else
                'The confidence interval includes the null value of 1, leaving the direction of the association unresolved.')
    higher = low > null
    if zh:
        claim = ('置信区间完全高于 1，支持事件优势较高这一方向' if higher else
                 '置信区间完全低于 1，支持事件优势较低这一方向')
        if high > 10 * low:
            return claim + '。区间上限超过下限的十倍，因此这批记录更能说明关联方向，具体幅度仍难以精确估计。'
        return claim + '。'
    claim = ('The confidence interval lies entirely above 1 and supports an association with higher event odds' if higher
             else 'The confidence interval lies entirely below 1 and supports an association with lower event odds')
    if high > 10 * low:
        return claim + ', although the upper limit exceeds ten times the lower limit, leaving the magnitude imprecisely estimated.'
    return claim + '.'


def render_logistic_forest(draft, payload, figure):
    draft = validate_draft_v5(draft, payload)
    facts = payload['facts']
    zh = payload['language'] == 'zh-CN'
    contract = payload['required_references']
    outcome = facts['method.outcome_encoding']['raw']
    null = facts['axis.x.reference']['raw']
    variables = {v['column']: v['name'] for v in figure['variables']}
    event_name = variables.get(outcome['column'], outcome['name'])
    valid, total, excluded = (facts['data.' + key]['raw'] for key in ('valid', 'total', 'excluded'))
    complete_cases = facts['modeling.coding']['raw']['missing_policy'] == 'complete_cases'
    paper_keys = set(TOKEN.findall(draft['paper_text']))
    terms = {f'effect:{ref.split(".")[2]}': ref for ref in contract['results']
             if ref.startswith('modeling.coefficients.') and facts[ref]['raw']['column'] is not None}
    rows = figure['statistics']['effects']
    if {r['term'] for r in rows} != terms.keys() or len(rows) != len(terms):
        raise StorageError('task_source_conflict', '森林图所绘项与保存的模型参数不一致。', 409)
    term_refs, results, interpretations, paper, selected = [], [], [], [], []
    for row in rows:
        ref = terms[row['term']]
        raw = facts[ref]['raw']
        point, low, high = row['estimate'], row['ci_low'], row['ci_high']
        if (point, low, high) != (raw['or_value'], raw['or_ci_low'], raw['or_ci_high']):
            raise StorageError('task_source_conflict', '森林图点估计或区间与保存的模型参数不一致。', 409)
        name = variables[raw['column']]
        comparison, result = _comparison(name, raw, row, event_name, zh)
        claim = _claim(low, high, null, zh)
        if zh:
            interpretation = f'{comparison}时，{claim}'
        else:
            interpretation = f'For {comparison}, ' + claim[0].lower() + claim[1:]
        results.append(result)
        interpretations.append(interpretation)
        term_refs.append(ref)
        if ref in paper_keys:
            selected.append(ref)
            paper.append(result + (' ' if not zh else '') + claim)

    multiple = len({facts[r]['raw']['column'] for r in term_refs}) > 1
    predictors = list(dict.fromkeys(variables[facts[r]['raw']['column']] for r in term_refs))
    matched = (figure['plot_config'].get('verification_scope') == 'local_effect_projection'
               and figure['verification'].get('status') == 'matched')
    if zh:
        probability = '要估计事件概率的绝对变化，还需给定相应比较条件下的基线概率。'
        names = '、'.join(f'“{name}”' for name in predictors)
        purpose = (f'这张森林图考察{names}与“{event_name}”事件优势的关联。'
                   '将各非截距项的置信区间与无关联值（OR = 1）对照，可以判断本次数据支持哪种关联方向，以及幅度估计有多精确。')
        counts = (f'整理后的 {total} 条记录均纳入模型。' if total == valid and excluded == 0 else
                  f'整理后的 {total} 条记录中，模型使用 {valid} 条，排除 {excluded} 条。')
        data = (counts +
                '纵轴列出模型中的非截距项，横轴以对数尺度表示比值比。OR = 1 对应两种比较条件下事件优势相同。')
        methods = (f'二元 Logistic 回归将“{event_name}”的事件编码为 {outcome["event"]}，非事件编码为 {outcome["non_event"]}。'
                   '事件优势指事件发生概率与不发生概率之比。'
                   '模型包含截距，图中各项展示回归系数经指数变换得到的比值比及可用的双侧 95% Wald 置信区间。')
        if multiple:
            methods += '每项比较均以其他协变量取值相同为条件。'
        interpretations.append(probability)
        if excluded and complete_cases:
            interpretations.append(f'模型仅纳入 {valid} 条完整记录，排除的 {excluded} 条记录是否具有相同关联尚不清楚。')
        if matched:
            interpretations.append('图中估计与原模型来自同一批记录，关联能否在其他样本中重现仍待验证。')
        interpretations.append('由模型内关联进一步判断因果关系，还需要研究设计依据。')
        population = '完整记录' if complete_cases else '有效记录'
        intro = f'在纳入分析的 {valid} 条{population}中，' + ('控制模型中其他协变量后，' if multiple else '')
        paper_text = intro + ''.join(paper) + probability
    else:
        probability = 'Estimating an absolute change in event probability also requires the baseline probability for the comparison.'
        purpose = (f'The forest plot examines whether variation in {", ".join(predictors)} is associated with event odds for {event_name}. '
                   'The position of each interval relative to OR = 1 indicates which direction the data support, '
                   'and the span shows the uncertainty in the magnitude.')
        counts = (f'The model used all {total} retained records. ' if total == valid and excluded == 0 else
                  f'The analysis used {valid} of the {total} retained records and excluded {excluded}. ')
        data = (counts +
                'The vertical axis lists the non-intercept terms. The horizontal axis shows odds ratios on a log scale, '
                'with OR = 1 indicating equal event odds under the two comparison conditions.')
        methods = (f'The binary logistic model coded {event_name} as {outcome["event"]} for events and {outcome["non_event"]} for non-events. '
                   'Event odds are the probability of an event divided by the probability of a non-event. '
                   'The model included an intercept. The plot shows exponentiated regression coefficients and their available two-sided 95% Wald confidence intervals.')
        if multiple:
            methods += 'Each comparison holds the other covariates in the model constant.'
        interpretations.append(probability)
        if excluded and complete_cases:
            interpretations.append(f'The model used only the {valid} complete records. Whether the association holds in the {excluded} excluded records is unknown.')
        if matched:
            interpretations.append('The plotted estimates come from the same records as the fitted model. Replication in other samples remains to be assessed.')
        interpretations.append('A causal interpretation would require supporting evidence from the study design.')
        population = 'complete' if complete_cases else 'valid'
        intro = (f'The fitted model used {valid} {population} records. ' +
                 ('Each comparison holds the other covariates constant. ' if multiple else ''))
        paper_text = intro + ' '.join(paper) + ' ' + probability

    joiner = '' if zh else ' '
    texts = {'purpose': purpose, 'data': data, 'methods': methods, 'results': joiner.join(results),
             'interpretation': joiner.join(interpretations), 'paper_text': paper_text}
    extra_refs = {'purpose': ['method.outcome_encoding', 'axis.x.reference', *term_refs], 'data': [], 'methods': [],
                  'results': ['method.outcome_encoding', 'axis.x.reference'],
                  'interpretation': [*term_refs, 'axis.x.reference', 'method.outcome_encoding', 'data.valid',
                                     'data.excluded', 'modeling.coding'],
                  'paper_text': [*selected, 'method.summary', 'modeling.coding', 'method.outcome_encoding', 'axis.x.reference']}
    sections = []
    for key, title in section_titles(payload['language']).items():
        refs = dict.fromkeys(contract[key] + extra_refs[key])
        evidence = [{'key': ref, 'label': facts[ref]['label'], 'value': facts[ref]['value']} for ref in refs]
        sections.append({'key': key, 'title': title, 'text': texts[key], 'evidence': evidence})
    return sections
