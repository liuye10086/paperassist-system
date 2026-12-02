"""Resolve the writing target from confirmed school rules and the author's choices."""
from decimal import Decimal
import re
from typing import Literal

from pydantic import Field, model_validator

from app.core.exceptions import StorageError
from .bsu_gs501 import PROFILE as GS501_PROFILE
from .contracts import StrictModel


ThesisType = Literal['empirical', 'review', 'design']
EducationLevel = Literal['本科', '硕士', '博士']
ThesisLanguage = Literal['zh-CN', 'en']

DRAFT_BODY_MAXIMUM = {'zh-CN': 15000, 'en': 7500}

# Editable ranges for a first draft, separate from the school's completed thesis requirements.
# Each entry is (Chinese body characters, English body words).
SUGGESTIONS = {
    '本科': {'empirical': ((10000, 15000), (5000, 7500)), 'review': ((8000, 12000), (4000, 6500)),
           'design': ((6000, 10000), (3000, 5500))},
    '硕士': {'empirical': ((10000, 15000), (5000, 7500)), 'review': ((9000, 14000), (4500, 7000)),
           'design': ((8000, 12000), (4000, 6000))},
    '博士': {'empirical': ((12000, 15000), (6000, 7500)), 'review': ((11000, 15000), (5500, 7500)),
           'design': ((10000, 14000), (5000, 7000))},
}


class LengthOverride(StrictModel):
    minimum: int | None = Field(default=None, gt=0, le=10_000_000)
    maximum: int | None = Field(default=None, gt=0, le=10_000_000)

    @model_validator(mode='after')
    def ordered(self):
        if self.minimum is None and self.maximum is None:
            raise ValueError('请填写至少一个篇幅目标。')
        if self.minimum is not None and self.maximum is not None and self.minimum > self.maximum:
            raise ValueError('最低篇幅不能超过最高篇幅。')
        return self


COUNT = r'(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*[千万]?'
BOUND = r'不得少于|不少于|不低于|至少|不得超过|不超过|至多|最多|at least|at most'
COUNTS = re.compile(
    rf'(?P<before>{BOUND})?\s*(?P<first>{COUNT})\s*(?:字?\s*[-–—～~至到]\s*(?P<second>{COUNT})\s*)?'
    r'(?P<unit>个?单词|英文词|words?\b|字)?(?P<after>以上|以下)?', re.I)
SUBJECT = re.compile(r'(?P<scope>正文|全文|全篇|论文(?:总)?字数|main text|thesis length)', re.I)
GRADE = r'学术型硕士|专业型硕士|博士|硕士|本科'
RULE_ID = re.compile(rf'length\.(body|whole)\.(zh-CN|en)\.(all|{GRADE})\.(all|empirical|review|design)\.(minimum|maximum)')


def rule_label(identity):
    known = RULE_ID.fullmatch(identity)
    if not known:
        return identity
    scope, language, grade, paper_type, bound = known.groups()
    return ' · '.join(filter(None, ('' if grade == 'all' else grade,
                         {'all': '', 'design': '设计说明', 'review': '综述', 'empirical': '实证'}[paper_type],
                         ('正文' if scope == 'body' else '全文') + ('字数' if language == 'zh-CN' else '英文词数'),
                         '下限' if bound == 'minimum' else '上限')))


def _count(text, shared_multiplier=''):
    text = text.strip()
    multiplier = text[-1] if text[-1] in '千万' else shared_multiplier
    value = Decimal(text.rstrip('千万').replace(',', '').strip()) * {'': 1, '千': 1000, '万': 10000}[multiplier]
    return int(value) if value <= 10_000_000 else 10_000_001


def _bounds(count):
    first, second = count['first'].strip(), (count['second'] or '').strip()
    if second:
        lower = _count(first, second[-1] if second[-1] in '千万' else '')
        upper = _count(second)
        if 0 < lower <= upper <= 10_000_000:
            yield 'minimum', lower
            yield 'maximum', upper
    elif count['before'] or count['after']:
        upper_bound = ((count['before'] or '').lower() in ('不得超过', '不超过', '至多', '最多', 'at most')
                       or count['after'] == '以下')
        value = _count(first)
        if 0 < value <= 10_000_000:
            yield ('maximum' if upper_bound else 'minimum'), value


def count_rules(text):
    """Recognize explicit body/whole bounds, retaining the selected source clause."""
    for sentence in re.split(r'[；;。！？\n]', text):
        subject = None
        for part in re.split(r'，|,(?!\d{3}\b)', sentence):
            clause = part.strip()
            match = SUBJECT.search(clause)
            if match:
                subject = match[0].lower()
                subject_clause = clause
                lead = clause[:match.start()]
                scope = 'body' if subject in ('正文', 'main text') else 'whole'
                grade_match = re.search(GRADE, lead)
                grade = grade_match[0] if grade_match else 'all'
                kind = next((key for key, term in (('design', '设计说明'), ('review', '综述'), ('empirical', '实证'))
                             if term in lead), 'all')
                following = clause[match.end():]
            elif subject and re.match(BOUND, clause, re.I):
                following = clause
            else:
                subject = None
                continue
            count = COUNTS.search(following)
            if not count or re.search(r'摘要|附录|致谢|参考文献|博士|硕士|本科', following[:count.start()]):
                continue
            unit = (count['unit'] or '').lower()
            if not unit and '字数' not in subject:
                continue
            language = 'zh-CN' if unit in ('', '字') else 'en'
            quote = clause if match else subject_clause + '，' + clause
            for bound, value in _bounds(count):
                yield f'length.{scope}.{language}.{grade}.{kind}.{bound}', value, quote
                if language == 'zh-CN' and re.match(r'\s*[（(]英文减半[）)]', following[count.end():]):
                    half = (value + int(bound == 'minimum')) // 2
                    yield f'length.{scope}.en.{grade}.{kind}.{bound}', half, quote


def length_policy(confirmation, analysis):
    """Older confirmations keep the original template quotes in their frozen analysis."""
    if any(RULE_ID.fullmatch(rule['id']) for rule in confirmation['rules']):
        return confirmation
    candidates = {}
    for note in analysis.get('notes', []):
        for identity, value, quote in count_rules(note['text']):
            candidates.setdefault(identity, {})[value] = dict(id=identity, value=value,
                source=dict(note['source'], text=quote))
    ambiguous = {key.rsplit('.', 1)[0] for key, options in candidates.items() if len(options) > 1}
    recovered = [next(iter(options.values())) for key, options in candidates.items()
                 if key.rsplit('.', 1)[0] not in ambiguous]
    return dict(confirmation, rules=[*confirmation['rules'], *recovered]) if recovered else confirmation


def _school_targets(education_level, thesis_type, language, confirmation, degree_type):
    targets = {}
    degree_category = '学术型' if '学术' in degree_type else '专业型' if '专业' in degree_type else ''
    rules = confirmation.get('rules', [])
    if (confirmation.get('format_profile') == GS501_PROFILE and language == 'zh-CN'
            and education_level in ('', '硕士') and degree_category != '专业型'):
        # Explicit selection of the academic master's profile also covers older, unfilled profiles.
        education_level, degree_category = '硕士', '学术型'
        rules = [*rules, dict(id='length.body.zh-CN.学术型硕士.all.minimum', value=30000,
            source={'text':'北体 GS501《北京体育大学研究生学位论文撰写规范》印刷页 5，第 11 节：学术型硕士学位论文 3 万字以上。'})]
    for rule in rules:
        known = RULE_ID.fullmatch(rule['id'])
        if not known or not isinstance(rule.get('value'), int):
            continue
        scope, rule_language, grade, paper_type, kind = known.groups()
        if (rule_language != language or paper_type not in ('all', thesis_type)
                or grade not in ('all', education_level, degree_category + education_level)):
            continue
        grade_specificity = 0 if grade == 'all' else 2 if grade in ('学术型硕士', '专业型硕士') else 1
        rank = (grade_specificity, int(paper_type != 'all'))
        targets.setdefault(scope, {}).setdefault(kind, []).append((rank, rule['value'], rule['source']['text']))

    rows = []
    for scope, bounds in targets.items():
        row = dict(scope=scope, language=language, unit=_unit(language), minimum=None, maximum=None, source_kind='school')
        quotes = []
        for kind, options in bounds.items():
            # A clause for a narrower group supersedes the general clause for that bound.
            applicable = [(value, quote) for (grade, paper), value, quote in options if not any(
                (g >= grade and p >= paper and (g, p) != (grade, paper)) for (g, p), _, _ in options)]
            row[kind], quote = (max if kind == 'minimum' else min)(applicable, key=lambda pair: pair[0])
            quotes.append(quote)
        rows.append(row | {'source': ' / '.join(dict.fromkeys(quotes))})
    return sorted(rows, key=lambda row: row['scope'])


def _unit(language):
    return 'words' if language == 'en' else 'characters'


def validate_new_override(language, override, *, previous=None):
    if not override:
        return
    bounds = tuple(override.get(key) for key in ('minimum', 'maximum'))
    if previous and bounds == tuple(previous.get(key) for key in ('minimum', 'maximum')):
        return
    if any(n is not None and n > DRAFT_BODY_MAXIMUM[language] for n in bounds):
        raise StorageError('thesis_draft_length_limit', '自定篇幅超出该语种的正文初稿上限。', 422)


def _draft_target(language, references):
    limit = DRAFT_BODY_MAXIMUM[language]
    return dict(scope='body', language=language, unit=_unit(language), minimum=None, maximum=limit,
                source_kind='draft', source='正文初稿篇幅上限', draft_body_maximum=limit,
                school_minimum=None, school_maximum=None, reference_requirements=references)


def _references(education_level, thesis_type, language, confirmation, degree_type):
    if education_level not in SUGGESTIONS:
        education_level = next((grade for grade in SUGGESTIONS if grade in degree_type), education_level)
    references = _school_targets(education_level, thesis_type, language, confirmation or {}, degree_type)
    if not references and education_level in SUGGESTIONS:
        low, high = SUGGESTIONS[education_level][thesis_type][int(language == 'en')]
        references = [dict(scope='body', language=language, unit=_unit(language), minimum=low, maximum=high,
                           source_kind='product', source='按学位层次、论文类型和正文语种预填的初稿建议')]
    return references


def _within_limit(bound, limit):
    return bound if bound is not None and bound <= limit else None


def _resolve(language, references, override=None):
    target = _draft_target(language, references)
    limit = target['draft_body_maximum']
    school = bool(references) and references[0]['source_kind'] == 'school'
    body = next((row for row in references if row['scope'] == 'body'), {})
    whole = next((row for row in references if row['scope'] == 'whole'), {})
    if school:
        whole_max = whole.get('maximum')
        for row in references:
            low, high = row['minimum'], row['maximum']
            if low is not None and any(n is not None and n < low for n in (high, whole_max)):
                raise StorageError('thesis_school_length_conflict', '学校篇幅条款互相冲突，请核对并重新确认学校规范。', 422)
        if whole:
            whole_low, whole_high = (_within_limit(whole[key], limit) for key in ('minimum', 'maximum'))
            if whole_low is not None or whole_high is not None:
                target['additional_requirements'] = [dict(whole, minimum=whole_low, maximum=whole_high)]
    low = _within_limit(body.get('minimum'), limit)
    applicable_caps = [row['maximum'] for row in references if _within_limit(row['maximum'], limit) is not None]
    high = min(applicable_caps, default=limit)
    if low is not None or applicable_caps:
        source_rows = [row for row in references if row['maximum'] == high or (row is body and low is not None)]
        target.update(source_kind=source_rows[0]['source_kind'], source=' / '.join(row['source'] for row in source_rows))
    if school:
        target.update(school_minimum=low, school_maximum=min(applicable_caps, default=None))
    if override:
        chosen_low, chosen_high = (_within_limit(override.get(key), limit) for key in ('minimum', 'maximum'))
        if chosen_low is not None or chosen_high is not None:
            low = max((n for n in (low if school else None, chosen_low) if n is not None), default=None)
            high = min(high if school else limit, chosen_high or limit)
            if low is not None and low > high:
                raise StorageError('thesis_length_conflict', '自定篇幅与学校规定没有交集，请按学校要求调整。', 422)
            target.update(source_kind='customer', source='客户自定初稿目标')
        elif not school:
            # Legacy projects may have saved both endpoints above today's draft limit.
            low, high = None, limit
            target.update(source_kind='draft', source='正文初稿篇幅上限')
    return dict(target, minimum=low, maximum=high)


def resolve_target(education_level, thesis_type, language, confirmation=None, override=None, *, degree_type=''):
    return _resolve(language, _references(education_level, thesis_type, language, confirmation, degree_type), override)


def initial_preview_length(context, language):
    """Freeze a new preview's target, including previews created on a pre-limit manuscript."""
    old = context.get('length_target') or {}
    if old.get('draft_body_maximum'):
        return old
    profile = context.get('profile') or {}
    references = _references(profile.get('education_level', ''), context.get('thesis_type', 'empirical'), language,
                             context.get('confirmation'), profile.get('degree_type', ''))
    if not old:
        return _resolve(language, references)
    if old.get('source_kind') == 'school' or any(old.get(k) is not None for k in ('school_minimum', 'school_maximum')):
        if not references or references[0]['source_kind'] != 'school':
            # Some older confirmations kept school clause values only in the frozen target.
            primary = dict(scope=old['scope'], language=language, unit=_unit(language), source_kind='school',
                           minimum=old.get('school_minimum'), maximum=old.get('school_maximum'), source=old['source'])
            if old.get('source_kind') == 'school':
                primary.update(minimum=old['minimum'], maximum=old['maximum'])
            references = [primary, *(dict(row, source_kind='school') for row in old.get('additional_requirements', []))]
    if old.get('source_kind') != 'customer':
        target = _resolve(language, references)
        if old.get('source_kind') == 'product':
            old_range = {key: old[key] for key in ('scope', 'language', 'unit', 'minimum', 'maximum', 'source_kind', 'source')}
            if old_range not in references:
                target['reference_requirements'] = [*references, old_range]
        return target
    if old['scope'] == 'body':
        return _resolve(language, references, old)
    # A historical author may have narrowed the whole-document target. Its lower bound is not a body minimum.
    target = _resolve(language, references)
    limit = target['draft_body_maximum']
    low, high = (_within_limit(old.get(key), limit) for key in ('minimum', 'maximum'))
    if low is not None or high is not None:
        target['additional_requirements'] = [dict(scope='whole', language=language, unit=_unit(language),
            minimum=low, maximum=high, source_kind='customer', source='客户自定全文目标')]
        if high is not None and high < target['maximum']:
            target.update(maximum=high, source_kind='customer', source='客户自定全文上限')
    return target


def length_state(profile, language, stored, confirmation=None, *, enforce=False):
    thesis_type = stored.get('thesis_type', 'empirical')
    override = stored.get('length_override')
    references = _references(profile['education_level'], thesis_type, language, confirmation, profile.get('degree_type', ''))
    default, conflict = None, None
    try:
        default = _resolve(language, references)
        target = _resolve(language, references, override) if override else default
    except StorageError as exc:
        if enforce:
            raise
        conflict = exc.code
        default = default or _draft_target(language, references)
        target = default
    return dict(thesis_type=thesis_type, length_override=override, length_target=target,
                length_default=default, length_conflict=bool(conflict), length_conflict_code=conflict)
