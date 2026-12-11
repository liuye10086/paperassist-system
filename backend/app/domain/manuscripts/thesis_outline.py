"""The built-in outline for a thesis without a usable school confirmation."""

GENERAL_OUTLINE = 'general-thesis-v1'

_HEADINGS = (
    ('abstract', '摘要', 'Abstract'),
    ('introduction', '绪论', 'Introduction'),
    ('materials_and_methods', '研究方法', 'Methods'),
    ('results', '结果', 'Results'),
    ('discussion', '讨论', 'Discussion'),
    ('conclusion', '结论', 'Conclusion'),
    ('references', '参考文献', 'References'),
)


def general_confirmation(language):
    return dict(chapters=[dict(id=identity, title=en if language == 'en' else zh, level=1)
                          for identity, zh, en in _HEADINGS])


def work_draft_notice(work, language):
    en = language == 'en'
    lines = ['Working draft. Complete the outstanding items before formal submission.' if en
             else '工作稿。请补齐待办项后再正式提交。']
    if work['outline'] == 'general':
        lines.append('This draft uses the general outline. No school template is attached.' if en
                     else '当前使用通用提纲，尚未绑定学校模板。')
    if 'study_results' in work['missing']:
        lines.append('Chapters that depend on study results are marked as pending.' if en
                     else '依赖实际结果的章节已标记待补。')
    if 'review_evidence' in work['missing']:
        lines.append('Chapters that depend on verified literature are marked as pending.' if en
                     else '依赖已核验文献的章节已标记待补。')
    if 'references' in work['missing']:
        lines.append('No verified references are selected. You can add them later.' if en
                     else '尚未选用已核验的参考文献，可在后续补充。')
    if 'length_requirement' in work['missing']:
        lines.append('The school length requirements still need to be reconciled.' if en
                     else '学校篇幅要求待核对。')
    return ' '.join(lines)
