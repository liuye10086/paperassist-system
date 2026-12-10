"""Record identifiers from the selected thesis result tables."""
import re


EMPIRICAL_CHAPTER_PLAN_VERSION = 10
RECORD_CODE = re.compile(r'(?<![A-Za-z0-9_])[A-Za-z][A-Za-z0-9]*(?:[-_][A-Za-z0-9]+)*')
RECORD_COLUMN = re.compile(
    r'(?:编号|序号|(?:样本|标本|复制体|受试者|病例|记录)(?:编号|号|\s*ID)?|'
    r'(?:replica|specimen|sample|subject|participant|patient|record|case)(?:[ _-]+(?:id|no\.?|code|number))?|'
    r'id|record[ _-]+identifier)', re.IGNORECASE,
)


def record_identifiers(payload, source_aliases):
    if payload.get('chapter_guidance_revision', 0) < EMPIRICAL_CHAPTER_PLAN_VERSION:
        return set()
    labels = set()
    for source in payload['sources']:
        if source['alias'] not in source_aliases:
            continue
        for table in source.get('result_tables', ()):
            for column, header in enumerate(table['columns']):
                if not RECORD_COLUMN.fullmatch(header.strip()):
                    continue
                labels.update(cell for row in table['rows']
                              if RECORD_CODE.fullmatch(cell := row[column].strip())
                              and any(character.isdigit() for character in cell))
    return labels


def without_record_identifiers(text, identifiers):
    if not identifiers:
        return text
    return RECORD_CODE.sub(lambda match: ' ' if match[0] in identifiers else match[0], text)


def paragraph_record_identifiers(manifest, sections):
    by_chapter = {chapter['chapter_id']: chapter['record_identifiers']
                  for chapter in manifest.get('school', {}).get('chapters', {}).values()
                  if chapter.get('record_identifiers')}
    return {paragraph['id']: by_chapter[section['id']]
            for section in sections if section['id'] in by_chapter
            for paragraph in section['paragraphs']}
