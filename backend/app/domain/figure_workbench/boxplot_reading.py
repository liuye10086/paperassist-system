"""Bilingual fact references for new descriptive box plot approvals."""
import json

from app.domain.explanation_content import METRICS
from app.domain.figure_workbench.explanation_v5 import MANUSCRIPT_INSTRUCTIONS_V5, _SCALAR_METRICS_V5

RENDERER = 'descriptive_boxplot_v1'
MARKER = 'Validated descriptive box plot sentence frames:\n'


def supports(payload):
    return (payload.get('paper_text_format') == 'manuscript_v1'
            and payload['facts']['purpose.kind']['raw'] == 'boxplot')


def span(ref, payload):
    """Format only the referenced, already verified fact. User values remain literal."""
    facts = payload['facts']
    fact = facts[ref]
    value = fact['value']
    zh = payload['language'] == 'zh-CN'
    if ref in ('scope.variables', 'purpose.kind', 'method.summary') or ref.startswith(('axis.', 'design.', 'limitation.')):
        return value
    if ref.startswith(('overall.', 'groups.')):
        scope, _, metric = ref.rpartition('.')
        if metric == 'label':
            return ('组别 ' if zh else 'group ') + value
        if metric in METRICS:
            if scope == 'overall':
                name = '总体' if zh else 'overall '
            else:
                label = facts[scope+'.label']['value']
                name = label+' 组' if zh else 'group '+label+' '
            if zh:
                return name + ('记录数' if metric == 'n' else METRICS[metric]) + '为 ' + value
            return name + ('record count' if metric == 'n' else _SCALAR_METRICS_V5[metric][0]) + ' of ' + value
    return fact['label'] + ('为 ' if zh else ' of ') + value


def instructions(payload):
    refs = payload['required_references']
    zh = payload['language'] == 'zh-CN'
    separator = '、' if zh else ', '
    end = '。' if zh else '. '

    def join(keys):
        return separator.join('{{' + key + '}}' for key in keys)

    def sentences(keys, lead, size):
        return ''.join(lead + join(keys[i:i + size]) + end for i in range(0, len(keys), size)).strip()

    # Keep group and series references in their original order. Their labels
    # come from the local renderer, never from a guessed group index.
    overall = [key for key in refs['results'] if key.startswith('overall.')]
    groups = [key for key in refs['results'] if key.startswith('groups.')]
    series = [key for key in refs['results'] if not key.startswith(('overall.', 'groups.'))]
    findings = [
        sentences(overall, '分析结果显示' if zh else 'The overall distribution is described by ', 5),
        sentences(groups, '分组结果显示' if zh else 'The group summary includes ', 3),
        sentences(series, '图中记录的分布信息为' if zh else 'The plot also reports ', 4),
    ]
    results = ('' if zh else ' ').join(part for part in findings if part)
    main = ['overall.median', 'overall.q1', 'overall.q3']
    if groups:
        main.extend(key for key in groups if key.endswith('.median'))
    limits = sentences(refs['interpretation'], '解读时需要考虑' if zh else 'Interpretation requires considering ', 2)
    if zh:
        frames = dict(
            purpose='本图采用{{purpose.kind}}描述{{scope.variables}}的分布。',
            data='数据核查显示{{data.total}}、{{data.valid}}和{{data.excluded}}。'
                 '图中横轴为{{axis.x.label}}，纵轴为{{axis.y.label}}。横轴和纵轴的单位信息分别为{{axis.x.unit}}和{{axis.y.unit}}。',
            methods='图表的计算方法为{{method.summary}}。研究设计资料的核查状态为{{design.status}}。观测结构声明为{{design.structure}}。',
            results=results, interpretation=limits,
            paper_text='采用{{purpose.kind}}描述{{scope.variables}}的分布，分析纳入{{data.valid}}。'
                       '结果显示' + join(main) + '。{{limitation.0}}。',
        )
    else:
        frames = dict(
            purpose='The figure uses {{purpose.kind}} to describe the distribution of {{scope.variables}}.',
            data='The analysis includes {{data.total}}, {{data.valid}}, and {{data.excluded}}. '
                 'The horizontal axis displays {{axis.x.label}} and uses {{axis.x.unit}}. '
                 'The vertical axis displays {{axis.y.label}} and uses {{axis.y.unit}}.',
            methods='The analysis follows {{method.summary}}. The design material is described by {{design.status}}. '
                    'The declared observation structure is {{design.structure}}.',
            results=results, interpretation=limits,
            paper_text='The analysis uses {{purpose.kind}} to describe {{scope.variables}} across {{data.valid}}. '
                       'The results include ' + join(main) + '. {{limitation.0}}.',
        )
    guide = (
        'The following frames apply to this descriptive box plot. Preserve all placeholders and their sections. '
        'Use the supplied data, methods, results and interpretation verbatim. For the purpose and manuscript, '
        'revise only neutral connecting prose if useful. The renderer supplies the group, metric label and value. '
        'Do not insert quantity words such as 两组, 一个, two or both, metric names such as 中位数 or median, '
        'or comparisons of position, overlap or spread outside bound references. '
        'Keep every limitation. Do not translate the keys or turn the placeholders into literal text.\n'
    )
    return MANUSCRIPT_INSTRUCTIONS_V5 + '\n\n' + guide + MARKER + json.dumps(frames, ensure_ascii=False, indent=2)
