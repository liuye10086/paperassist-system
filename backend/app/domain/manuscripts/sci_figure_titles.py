"""Project academic figure headings from frozen SCI material without renaming source files."""


def placement_title(placement, source):
    title = (placement.get('title') or '').strip()
    if source['source_kind'] == 'original':
        return title if title != source['title'] else ''
    return title or source['title']


def project_figure_titles(snapshot):
    """Return a presentation copy. A missing title and a supplied caption remain distinct."""
    sources = {s['id']: s for s in snapshot['sources']}
    plan = snapshot.get('paper_plan') or {}
    placements = {p['figure_id']: p for p in plan.get('sci_figures', ())}
    descriptions = plan.get('file_descriptions', {})
    groups = []
    for group in snapshot['results_groups']:
        figures = []
        for figure in group['figures']:
            source = next((sources[sid] for sid in figure['source_ids'] if sid in sources), {})
            placed = placements.get(figure['id'], {})
            registered = source.get('content', {}) if source.get('kind') in ('figure', 'figure_language_version') else {}
            title = placed.get('title') or registered.get('title') or figure['title']
            if source.get('kind') in ('original', 'document_version'):
                filename = source.get('content', {}).get('source', {}).get('filename') or source.get('label')
                if (title == filename or title == f"{filename} — {figure.get('image_id')}"
                        or not placed.get('title') and title in ('Research image', '研究图', 'Review illustration', '综述配图')):
                    title = ''
            caption = figure['caption'] if figure.get('caption_status') not in ('missing', 'candidate') else ''
            if figure.get('caption_status') == 'source' and registered.get('caption'):
                caption = registered['caption']
            if not caption:
                caption = placed.get('caption') or descriptions.get(source.get('file_id'), '')
            figures.append(dict(figure, title=title, caption=caption if caption != title else '',
                                sci_figure_title_version=1))
        groups.append(dict(group, figures=figures))
    return dict(snapshot, results_groups=groups)
