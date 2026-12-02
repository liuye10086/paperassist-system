from app.domain.manuscripts.sci_length import length_summary, section_length_plan


def test_chinese_body_excludes_captions_and_counts_the_abstract_separately():
    def section(sid, text):
        return dict(id=sid, heading='章标题', groups=[dict(figures=[dict(caption='图注')])],
                    paragraphs=[dict(parts=[dict(text=text, citations=[])])])

    sections = [section('title', '标题'), section('abstract', '摘要。'),
                section('results', '研究显示 ABC 增长。'), section('references', '参考文献')]
    target = dict(scope='body', unit='hanzi', max=5)
    result = length_summary(target, sections, 'zh-CN')
    assert (result['body'], result['abstract'], result['status']) == (6, 2, 'above')
    assert length_summary({'text': '全文限五千字，另附摘要'}, sections, 'zh-CN')['status'] is None


def test_review_allocates_most_of_the_theme_space_to_the_customer_subsections():
    structure = [dict(id='introduction'), dict(id='literature_scope'), dict(id='themes'),
                 dict(id='weight', parent_id='themes'), dict(id='visceral-fat', parent_id='themes'),
                 dict(id='discussion'), dict(id='conclusion'), dict(id='references')]
    plan = section_length_plan(dict(min=1300, max=1550), 'narrative_review', structure)
    assert sum(plan.values()) == 1425 and 'references' not in plan
    assert plan['weight'] > plan['themes'] and abs(plan['weight'] - plan['visceral-fat']) <= 1
    assert plan['literature_scope'] < plan['discussion']
