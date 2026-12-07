"""Ground ROC prose in the declared scoring direction, observed operating points and stored uncertainty."""

import re
from app.core.exceptions import PlotError
from app.domain.artifact_contracts import section_titles
from app.domain.explanation_content import TOKEN, unsafe_prose
from app.domain.explanation_guards import LARGE_NUMBER_WORDS, NUMBER_WORDS, QUANTITY_PLURALS


def _number(value, *, threshold=False):
    shown = format(value, '.6g')
    rounded = float(shown)
    if rounded != value and (threshold or rounded in (0, 0.5, 1, 50, 100)):
        return str(value)
    return shown


def _operating_points(rows, question):
    observed = [row for row in rows if row['threshold'] is not None]
    if not observed:
        return [], []
    # Keep exact observed values named in the request. Additional examples span the
    # ordered scores without choosing a cutoff on the strength of its performance.
    requested = set(re.findall(r'(?<![\w.])-?(?:\d+(?:\.\d+)?|\.\d+)(?![\w.]\d)', question))
    mentioned = {float(value) for value in requested}
    indices = [i for i, row in enumerate(observed) if row['threshold'] in mentioned][:4]
    samples = [round((len(observed) - 1) * fraction) for fraction in (0.25, 0.75)]
    return [observed[i] for i in dict.fromkeys(indices + samples)], indices


def material(payload, bundle):
    result = bundle['result']
    stats = result['statistics']
    selection = result['selection']
    variables = {item['column']: item['name'] for item in result['variables']}
    score, outcome = (variables[selection[key]] for key in ('score_column', 'outcome_column'))
    positive, negative = (selection[key]['value'] for key in ('positive', 'negative'))
    zh = payload['language'] == 'zh-CN'
    facts = dict(payload['facts'])

    def add(key, label, raw, text):
        facts['roc.' + key] = dict(label=label, raw=raw, value=text)

    total, valid = facts['data.total']['raw'], stats['n']
    pn, nn = stats['positive_n'], stats['negative_n']
    add(
        'groups',
        '纳入记录及结局' if zh else 'Evaluated records',
        [score, outcome, positive, negative, total, valid, pn, nn],
        (
            f'在 {total} 条记录中，{valid} 条有可用的“{score}”及“{outcome}”结局，其中阳性（{positive}）{pn} 条、阴性（{negative}）{nn} 条'
            if zh
            else f'{valid} of {total} records had usable {score} and {outcome} values, including {pn} positives ({outcome} = {positive}) and {nn} negatives ({outcome} = {negative})'
        ),
    )
    higher = stats['direction'] == 'higher_is_positive'
    add(
        'direction',
        '阳性方向' if zh else 'Scoring direction',
        stats['direction'],
        (
            f'“{score}”越{"高" if higher else "低"}，越倾向判为“{outcome}”阳性（{positive}）'
            if zh
            else f'{"higher" if higher else "lower"} {score} values rank records toward the positive {outcome} category ({positive})'
        ),
    )
    auc = stats['auc']
    ranking = (
        ('优于', 'better than')
        if auc > 0.5
        else ('弱于', 'worse than') if auc < 0.5 else ('相当于', 'equivalent to')
    )
    add(
        'ranking',
        '成对区分能力' if zh else 'Pairwise ranking',
        auc,
        (
            f'按预设方向比较一个阳性记录和一个阴性记录，得分相同按半次计，正确排序比例为 {_number(auc*100)}%，本次排序{ranking[0]}随机排序'
            if zh
            else f'in positive–negative pairs the declared score direction ranked the positive record ahead in {_number(auc*100)}% of comparisons with ties counted as half, {ranking[1]} chance in this sample'
        ),
    )
    ci = stats['confidence_interval']
    lo, hi = ci.get('low'), ci.get('high')
    if lo is None or hi is None:
        precision = facts['modeling.confidence_interval']['value']
    else:
        side = (
            ('区间完全高于随机排序基准', 'above chance throughout')
            if lo > 0.5
            else (
                ('区间完全低于随机排序基准', 'below chance throughout')
                if hi < 0.5
                else ('区间涵盖随机排序基准，优于随机的区分能力尚未确立', 'compatible with chance ranking')
            )
        )
        precision = (
            f'{_number(ci["level"]*100)}% 区间为 {_number(lo)} 至 {_number(hi)}，{side[0]}'
            if zh
            else f'the {_number(ci["level"]*100)}% interval was {_number(lo)} to {_number(hi)}, {side[1]}'
        )
    add('precision', '排序的不确定性' if zh else 'Uncertainty in ranking', ci, precision)
    plan = (result.get('analysis_context') or {}).get('plan') or {}
    question = (plan.get('research_request') or {}).get('question') or ''
    points, mentioned = _operating_points(stats.get('points', []), question)
    point_keys = []
    for i, row in enumerate(points):
        key = f'point.{i}'
        point_keys.append('roc.' + key)
        expression = f'{score} {"≥" if higher else "≤"} {_number(row["threshold"], threshold=True)}'
        add(
            key,
            '实测阈值' if zh else 'Observed operating point',
            row,
            (
                f'{expression} 时，本样本中检出 {_number(row["tpr"]*100)}% 的阳性记录，同时将 {_number(row["fpr"]*100)}% 的阴性记录标为阳性'
                if zh
                else f'at {expression}, the rule flagged {_number(row["tpr"]*100)}% of positive records and {_number(row["fpr"]*100)}% of negative records in this sample'
            ),
        )
    add(
        'decision',
        '阈值取舍' if zh else 'Operating decision',
        'no_threshold_optimization',
        (
            '实际阈值还取决于允许漏检多少阳性、能够复核多少误报，并需在目标使用条件下验证'
            if zh
            else 'an operating cutoff depends on the acceptable cost of missed positives and the capacity to review false alarms, and its performance needs checking in the intended setting'
        ),
    )
    references = dict(
        purpose=['scope.variables', 'purpose.kind'],
        data=['roc.groups'],
        methods=['roc.direction', 'method.summary'],
        results=['modeling.auc', 'roc.precision', *point_keys[: max(1, len(mentioned))]],
        interpretation=['roc.ranking', 'roc.decision'],
        paper_text=['roc.groups', 'roc.ranking', 'roc.precision', 'roc.decision'],
    )
    return {
        **payload,
        'facts': facts,
        'required_references': references,
        'paper_text_format': 'roc_manuscript_v1',
    }


INSTRUCTIONS = """Write six editable sections in the requested language, with the exact placeholder keys in required_references.
Use your own scientific prose to connect the frozen evidence to the question. Use the supplied rankings and interval in the
declared direction. Choose observed operating points to explain the practical trade-off. An observed threshold is not a selected
or validated operating rule. Keep all amounts and numerical claims in placeholders. The roc.* facts expand into clauses;
capitalize their first letter at a sentence boundary. Use each clause once in its section without restating its numerical result.
For paper_text connect the finding to what decisions it supports. Avoid adding claims about calibration or external validation.
The figure type and variable scope expand into short phrases. Return the six full text fields in the required JSON schema."""


def sections(draft, payload):
    titles = section_titles(payload['language'])
    facts = payload['facts']
    if not isinstance(draft, dict) or set(draft) != set(titles):
        raise PlotError('explanation_invalid', 'ROC 解读缺少必要段落。')
    output = []
    for key, title in titles.items():
        text = draft[key]
        if not isinstance(text, str) or not text.strip() or len(text) > 4000:
            raise PlotError('explanation_invalid', 'ROC 解读段落无效。')
        refs = list(dict.fromkeys(TOKEN.findall(text)))
        if not set(refs) <= facts.keys() or not set(payload['required_references'][key]) <= set(refs):
            raise PlotError('explanation_invalid', 'ROC 结果引用与已保存证据不符。')
        prose = TOKEN.sub('', text)
        # In a ranking report “score” names the predictor. It remains a quantity
        # in “a score of observations” and in quantities such as “three score”.
        quantity_words = re.sub(
            r'\bscores?\b(?!\s+of\s+(?:records?|observations?|patients?|cases?|samples?)\b)',
            'predictor',
            prose,
            flags=re.I,
        )
        if (
            unsafe_prose(prose)
            or NUMBER_WORDS.search(prose)
            or LARGE_NUMBER_WORDS.search(quantity_words)
            or QUANTITY_PLURALS.search(prose)
        ):
            raise PlotError('explanation_invalid', 'ROC 数值必须引用已保存的证据。')
        claims = re.finditer(
            r'\b(?:is|was|has been)\s+(?:clinically |externally |independently )?'
            r'(?:validated for deployment|calibrated|proven optimal)\b|'
            r'\b(?:is|was)\s+(?:the |an? )?(?:optimal|validated)\s+(?:clinical |deployment )?(?:cutoff|threshold)\b|'
            r'\b(?:is|was|has been)\s+(?:clinically|externally|independently) validated\b|'
            r'可直接部署|证实(?:该|此)?阈值最优|已经?通过外部验证',
            prose,
            re.I,
        )
        for claim in claims:
            # Keep a reported proposition within its own negation, without
            # transferring a caveat across a following conjunction or sentence.
            denied = re.search(
                r'\b(?:(?:do|does|did|can) not|cannot) (?:show|conclude|establish|confirm|demonstrate) that '
                r'(?:(?:this|the|a) )?(?:frozen |observed )?(?:score|model|cutoff|threshold|it)\s*$|'
                r'\bno evidence that (?:this |the )?(?:score|model|cutoff|threshold|it)\s*$|'
                r'(?:未能|不能|无法|不足以)(?:说明|认定|断定|证明|确认)(?:该模型|该分数|该阈值)?$',
                prose[:claim.start()], re.I,
            )
            if not denied:
                raise PlotError('explanation_invalid', 'ROC 证据未确认部署阈值、校准或外部验证。')

        def insert(match):
            value = facts[match[1]]['value'].strip().rstrip('.。')
            if payload['language'] == 'en' and (
                not text[: match.start()].strip() or text[: match.start()].rstrip().endswith(('.', '?', '!'))
            ):
                return value[:1].upper() + value[1:]
            return value

        output.append(
            dict(
                key=key,
                title=title,
                text=TOKEN.sub(insert, text).strip(),
                evidence=[
                    dict(key=ref, label=facts[ref]['label'], value=facts[ref]['value']) for ref in refs
                ],
            )
        )
    return output
