"""Validated reference sentences for new Skills-assisted Pearson scatter previews."""
import json

from app.domain.figure_workbench.explanation_v5 import MANUSCRIPT_INSTRUCTIONS_V5, sentence_draft_v5


def instructions(payload):
    frames = sentence_draft_v5(payload)
    if payload['language'] == 'zh-CN':
        frames.update(
            purpose='本图采用{{purpose.kind}}呈现{{scope.variables}}的配对测量值。',
            data='本分析的纳入情况为{{data.total}}、{{data.valid}}及{{data.excluded}}。'
                 '图中横轴为{{axis.x.label}}，单位为{{axis.x.unit}}。图中纵轴为{{axis.y.label}}，单位为{{axis.y.unit}}。',
            methods='本图采用的已保存统计方法为{{method.summary}}。研究材料状态为{{design.status}}。观测结构声明为{{design.structure}}。',
            results='保存的结果涉及{{variables.0.name}}（{{variables.0.unit}}）及{{variables.1.name}}（{{variables.1.unit}}）。'
                    '分析采用{{correlation.method}}。统计结果包含{{correlation.n}}。'
                    '结果包括{{correlation.coefficient}}与{{correlation.confidence_interval}}。保存的检验信息为{{correlation.p_value}}。',
            paper_text='本图采用{{purpose.kind}}展示{{scope.variables}}的配对测量值，分析纳入{{data.valid}}。'
                       '分析采用{{correlation.method}}，报告{{correlation.coefficient}}、{{correlation.confidence_interval}}及{{correlation.p_value}}。'
                       '{{limitation.0}}。',
        )
    else:
        frames.update(
            purpose='The figure uses {{purpose.kind}} to depict paired measurements of {{scope.variables}}.',
            data='The saved record accounting is {{data.total}}, {{data.valid}}, and {{data.excluded}}. '
                 'The horizontal axis displays {{axis.x.label}} and uses {{axis.x.unit}}. '
                 'The vertical axis displays {{axis.y.label}} and uses {{axis.y.unit}}.',
            methods='The analysis follows {{method.summary}}. The design material is described by {{design.status}}. '
                    'The declared observation structure is {{design.structure}}.',
            results='The recorded variables are {{variables.0.name}} ({{variables.0.unit}}) and {{variables.1.name}} ({{variables.1.unit}}). '
                    'The analysis uses {{correlation.method}}. The saved analysis includes {{correlation.n}}. '
                    'The observed association is summarized by {{correlation.coefficient}} and {{correlation.confidence_interval}}. '
                    'The saved test information is {{correlation.p_value}}.',
            paper_text='The analysis uses {{data.valid}} to describe paired measurements of {{scope.variables}}, shown as {{purpose.kind}}. '
                       'The analysis uses {{correlation.method}} and reports {{correlation.coefficient}}, {{correlation.confidence_interval}}, '
                       'and {{correlation.p_value}}. {{limitation.0}}.',
        )
    guide = (
        'For this fixed Pearson scatter, the frames below implement the general statistical reading guidance. '
        'Use the supplied purpose, data, methods, results and interpretation exactly. '
        'The supplied manuscript paragraph is also valid verbatim. When revising it, change only neutral connecting prose '
        'and preserve its references. Keep numbers and count words inside the supplied facts, '
        'including phrases such as “two variables”, “one point”, “两个变量” and “一个点”. '
        'Keep variable labels, units, design claims, uncertainty and limitations inside their references. '
        'Avoid adding strength classifications, population labels or significance claims. '
        'Use complete sentences. Only a limitation reference can stand alone in the manuscript paragraph.\n'
        'Validated Pearson scatter sentence frames:\n'
    )
    return MANUSCRIPT_INSTRUCTIONS_V5 + '\n\n' + guide + json.dumps(frames, ensure_ascii=False, indent=2)
