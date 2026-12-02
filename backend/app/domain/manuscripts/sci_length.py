"""Freeze the requested length and measure the same prose the customer reads."""

OUTSIDE_BODY = {'title', 'abstract', 'references', 'acknowledgements'}


def section_length_plan(target, kind, structure):
    """Allocate a drafting target across the actual template, including customer theme headings."""
    body = [s for s in structure if s['id'] not in OUTSIDE_BODY]
    if not body:
        return {}
    low, high = target.get('min'), target.get('max')
    total = (low + high) // 2 if low and high else high or round(low * 1.1)
    if kind == 'narrative_review':
        weights = dict(introduction=15, literature_scope=4, themes=49, discussion=26, conclusion=6)
    else:
        weights = dict(introduction=16, materials_and_methods=23, results=26, discussion=30, conclusion=5)
    children = [s['id'] for s in body if s.get('parent_id') == 'themes']
    if children:
        weights.update(dict.fromkeys(children, weights['themes'] * .9 / len(children)))
        weights['themes'] *= .1
    weight_sum = sum(weights.get(s['id'], 5) for s in body)
    allocations = {}
    cumulative_weight = allocated = 0
    for section in body:
        cumulative_weight += weights.get(section['id'], 5)
        subtotal = round(total * cumulative_weight / weight_sum)
        allocations[section['id']] = subtotal - allocated
        allocated = subtotal
    return allocations


def length_requirement(db, project_id, settings):
    if target := settings.get('body_length'):
        return dict(scope='body', **target)
    # Earlier intake forms stored free text, including journal-specific counting rules.
    row = db.execute("""SELECT content_json->'sci_request'->'length' AS length
                        FROM research_requirement_versions WHERE project_id=%s AND operation='confirm'
                        ORDER BY version DESC LIMIT 1""", (project_id,)).fetchone()
    declared = row and row['length']
    if declared and declared['state'] == 'known':
        return dict(text=declared['value'])
    return None


def length_summary(target, sections, language):
    from app.domain.journals.format_rules import count_text

    unit = target.get('unit', 'words' if language == 'en' else 'hanzi')
    metric = 'whitespace_words' if unit == 'words' else 'hanzi'
    counts = []
    body = abstract = 0
    for section in sections:
        if section['id'] in ('title', 'references', 'acknowledgements'):
            continue
        prose = '\n'.join(''.join(part['text'] for part in paragraph['parts']) for paragraph in section['paragraphs'])
        count = count_text(prose, language)[metric]
        counts.append(dict(id=section['id'], heading=section['heading'], count=count))
        if section['id'] == 'abstract':
            abstract = count
        else:
            body += count
    status = None
    if target.get('scope') == 'body':
        status = 'within'
        if 'min' in target and body < target['min']:
            status = 'below'
        elif 'max' in target and body > target['max']:
            status = 'above'
    return dict(target=target, unit=unit, body=body, abstract=abstract, sections=counts, status=status)
