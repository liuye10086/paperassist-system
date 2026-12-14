"""Single-run Word summaries. Read saved estimates only, in their original order."""
from itertools import combinations, islice

from app.adapters.bio_reader_narrative import MAX_NARRATIVE_FIELD_CHARS

from .findings import _answer, _coefficient, _group_result, _interval, _supporting_result
from .narrative import clean, localized, method_name, number
from .reader_text import roc_ranking
from .tables import result_sheet_name


# Covers all 20 supported descriptive groups. A larger matrix or a long model
# is excerpted by position, never by magnitude, significance or direction.
MAX_DETAIL_ROWS = 20


def _label(value):
    # Large spreadsheet cells must not dominate the reader text or its validation.
    return clean(value) if value and len(value) <= 160 and len(value.splitlines()) == 1 else ''


def _field_names(result, language):
    """Duplicate and oversized headers are legal. Use the frozen column letters to distinguish them."""
    descriptive = 'overall' in result
    if descriptive:
        selection = result['selection']
        columns = [(selection.get(key + '_column'), result.get(key + '_name')) for key in ('numeric', 'group')]
    else:
        columns = [(v['column'], v['name']) for v in result.get('variables', [])]
    names = [_label(name) for _, name in columns]

    def label(index):
        column, name = columns[index][0], names[index]
        if not name:
            return localized(language, f'{column} 列', f'column {column}') if column else ''
        return f'{name} ({column})' if names.count(name) > 1 else name

    if descriptive:
        return dict(result, numeric_name=label(0), group_name=label(1))
    return dict(result, variables=[dict(v, name=label(i)) for i, v in enumerate(result.get('variables', []))])


def _body(language, sections, intro, rows=(), count=0, names=('', '')):
    sheets = [f'“{result_sheet_name(key, 1, language)}”' for key in sections]
    reference = localized(language,
        '正文数值按需舍入，完整原值见配套 Excel 中的' + '、'.join(sheets) + '。',
        'Values are rounded for readability. The complete saved values are in ' + ' and '.join(sheets) + ' in the accompanying Excel file.')
    # Reserve room for the scope notice. Do not split a label, estimate or interval.
    remaining = MAX_NARRATIVE_FIELD_CHARS - len(intro) - len(reference) - 160
    lines = []
    for row in islice(rows, MAX_DETAIL_ROWS):
        if len(row) + 1 > remaining:
            break
        lines.append(row)
        remaining -= len(row) + 1
    if len(lines) < count:
        notice = localized(language,
            f'共 {count} {names[0]}，按保存顺序列出前 {len(lines)} {names[0]}。',
            f'Only the first {len(lines)} of {count} {names[1]} are shown, in saved order.')
        lines.insert(0, notice)
    return '\n'.join(filter(None, (intro, *lines, reference)))


def _spread(stats, language):
    sd, q1, q3 = (number(stats.get(key), language) for key in ('std', 'q1', 'q3'))
    if stats.get('std') is None and stats['n'] == 1:
        sd = localized(language, '不可估计（仅 1 条记录）', 'unavailable (one record)')
    return localized(language, f'样本标准差 {sd}，第一和第三四分位数分别为 {q1} 和 {q3}。',
                     f'sample SD {sd}, first and third quartiles {q1} and {q3}.')


def _group_line(index, group, language):
    stats = group['statistics']
    label = _label(group['label'])
    # Keep the position unambiguous even when a label is too long or is hidden
    # by the reader's privacy filter. The complete label stays in the source table.
    name = f'“{label}”' if label else localized(language, '（标签见分组结果表）', '(label in the Groups sheet)')
    mean, median = (number(stats[key], language) for key in ('mean', 'median'))
    return localized(language,
        f'第 {index} 组{name}（n={stats["n"]}）的均值为 {mean}，中位数为 {median}，',
        f'Group {index} {name} (n={stats["n"]}) had mean {mean}, median {median}, ') + _spread(stats, language)


def _descriptive(result, language, abstract):
    selection = result['selection']
    groups = result.get('groups') or []
    field = result['numeric_name']
    unit = clean(selection.get('unit'))
    units = localized(language, f'{field} 的计量单位为 {unit}。', f'{field} is measured in {unit}. ') if unit else localized(
        language, f'未声明 {field} 的计量单位。', f'The measurement unit for {field} was not specified. ')
    intro = units + localized(language, '总体', 'Overall ') + _spread(result['overall'], language)
    sections = ['overall']
    if groups:
        by = result['group_name']
        intro += localized(language, f'按 {by} 分组后，各组的 n 为纳入的记录数。',
                           f' Groups are defined by {by}. Each n counts included records.')
        sections.append('groups')
        # A short grouped abstract can answer the question directly. When the
        # labels do not fit, keep all of the named estimates together below.
        labels = [_label(g['label']) for g in groups] if len(groups) <= 4 else []
        if labels and len(set(labels)) == len(groups) and all(0 < len(label) <= 40 for label in labels):
            values = []
            for label, group in zip(labels, groups, strict=True):
                stats = group['statistics']
                n = stats['n']
                mean = number(stats['mean'], language) + (' ' + unit if unit else '')
                values.append(localized(language, f'“{label}”组（{n} 条）的均值为 {mean}',
                                         f'{mean} for “{label}” ({n} {"record" if n == 1 else "records"})'))
            joined = ' and '.join(values) if len(values) == 2 else ', '.join(values)
            abstract += localized(language, f'按 {by} 汇总，' + '，'.join(values) + '。',
                                  f' Mean {field} by {by} was {joined}.')
        else:
            abstract += localized(language, f'按 {by} 分为 {len(groups)} 组，各组结果列在下文。',
                                  f' The {len(groups)} groups defined by {by} are summarized below.')
    rows = (_group_line(index, group, language) for index, group in enumerate(groups, 1))
    return abstract, _body(language, sections, intro, rows, len(groups), ('组', 'groups'))


def _matrix(result, language):
    stats = result['statistics']
    variables = [clean(v['name']) or v['column'] for v in result['variables']]
    pairs = combinations(range(len(variables)), 2)
    count = len(variables) * (len(variables) - 1) // 2
    method = method_name(result, language)
    intro = localized(language, f'每个变量对的{method}系数基于同一批 {stats["n"]} 条完整记录。',
                      f'Each {method} coefficient uses the same {stats["n"]} complete records.')
    rows = (localized(language, f'{variables[i]} 与 {variables[j]} 的相关系数为 {number(stats["matrix"][i][j], language)}。',
                      f'The coefficient for {variables[i]} and {variables[j]} was {number(stats["matrix"][i][j], language)}.')
            for i, j in pairs)
    return _body(language, ['statistics'], intro, rows, count, ('个变量对', 'pairs'))


def _contrast(result, pair, language):
    first, second = (clean(result['groups'][pair[key]]['label']) for key in ('left_index', 'right_index'))
    estimate, ci = pair['estimate'], pair['confidence_interval']
    value = number(estimate['value'], language)
    if estimate['name'] == 'mean_difference':
        unit = clean(result['selection'].get('unit'))
        value += f' {unit}' if unit else ''
        effect = localized(language, f'均值差（{first} 减 {second}）为 {value}',
                           f'The mean difference ({first} minus {second}) was {value}')
    else:
        effect = localized(language, f'{first} 相对 {second} 的秩二列相关为 {value}',
                           f'The rank-biserial correlation for {first} relative to {second} was {value}')
    p = number(pair['adjusted_p_value'], language)
    return effect + _interval(ci['low'], ci['high'], ci['level'], language) + localized(
        language, f'，Holm 校正 P 值为 {p}。', f', Holm-adjusted P = {p}.')


def summary_findings(result, language, context_schema_version):
    """Use the existing method-specific labels, effect direction and evidence bounds."""
    result = _field_names(result, language)
    kind = result.get('result_type', 'descriptive')
    stats = result.get('statistics', {})

    def supporting():
        return _supporting_result(result, language, None, context_schema_version=context_schema_version)

    if kind == 'regression':
        terms = [term for term in stats['coefficients'] if term['column'] is not None]
        if len(terms) <= 3:
            abstract = _answer(result, language, '', None, scoped_reporting=True, document_links=True)
            return abstract, _body(language, ['statistics', 'variables'], supporting())
        variables = {v['column']: v for v in result['variables']}
        rows = (_coefficient(result, term, variables, language) for term in terms)
        return supporting(), _body(language, ['statistics', 'variables'], '', rows, len(terms), ('个非截距项', 'non-intercept terms'))
    if kind == 'group_comparison':
        abstract = _group_result(result, language, None, part='summary')
        pairs = stats.get('pairwise', []) if stats['family']['policy'] == 'all_pairs_holm' else []
        rows = (_contrast(result, pair, language) for pair in pairs)
        return abstract, _body(language, ['groups', 'statistics'], supporting(), rows, len(pairs), ('个组对', 'contrasts'))
    abstract = _answer(result, language, '', None, scoped_reporting=True, document_links=True)
    if kind == 'descriptive':
        return _descriptive(result, language, abstract)
    if kind == 'correlation' and stats['mode'] == 'matrix':
        return abstract, _matrix(result, language)
    if kind == 'roc':
        return abstract, _body(language, ['statistics', 'selection'], roc_ranking(result, language))
    return abstract, _body(language, ['statistics'], supporting())
