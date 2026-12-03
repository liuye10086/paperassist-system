"""Reader-facing image members of a frozen research report."""
from hashlib import sha256
from io import BytesIO
import re
from zipfile import BadZipFile, ZipFile

from app.adapters.research_results_store import invalid
from .reader_files import safe_filename

REPORT_IMAGE_FORMATS = ('png', 'tiff', 'jpg', 'jpeg', 'svg')


def report_figure_candidates(content):
    captions = {item['number']: item['title'] for item in (content.get('reader_report') or {}).get('figures', [])}
    label = 'Figure' if content.get('language') == 'en' else '图'
    candidates = []
    for number, figure in enumerate(content.get('figures', []), 1):
        image = figure.get('document_image') or {}
        fmt = image.get('format')
        if fmt not in REPORT_IMAGE_FORMATS:
            continue
        key = image['key']
        if not re.fullmatch(r'[A-Za-z0-9_-][A-Za-z0-9_.-]*', key):
            raise invalid('research_source_conflict')
        identifier = f'figure_{number:02d}'
        title = captions.get(number) or figure.get('config', {}).get('title') or ''
        stem = f'{label} {number}'
        if title:
            stem += ' - ' + re.sub(r'[/\\]', '／', title)
        name = safe_filename(f'{stem}.{fmt}', f'{label} {number}.{fmt}')
        candidates.append(dict(id=identifier, figure_number=number, title=title, name=name, format=fmt,
                               sha256=image['sha256'], archive_path=f'figures/{identifier}/{key}.{fmt}'))
    return candidates


def read_report_figures(archive_raw, figures):
    """Read only the chosen, server-resolved descriptors from the verified report archive."""
    originals = {}
    try:
        with ZipFile(BytesIO(archive_raw)) as archive:
            for figure in figures:
                data = archive.read(figure['archive_path'])
                if sha256(data).hexdigest() != figure['sha256']:
                    raise invalid('research_source_conflict')
                originals[figure['id']] = data
    except (BadZipFile, KeyError) as exc:
        raise invalid('research_source_conflict') from exc
    return originals
