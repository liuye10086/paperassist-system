"""Public DOAJ journal identity and Crossref journal-article counts."""
from datetime import date
import json
import re
from urllib.parse import quote, urlencode, urlsplit

import httpx
from pydantic import Field, field_validator

from .contracts import ProfileRequest, Strict


DOAJ = 'https://doaj.org'
CROSSREF = 'https://api.crossref.org'
ISSN = re.compile(r'([0-9]{4})-?([0-9]{3}[0-9X])', re.I)
DOAJ_ID = r'^[a-f0-9]{32}$'
COUNT_METHOD = 'Crossref DOI records of type journal-article for the selected ISSN, filtered by publication date.'


class SourceUnavailable(Exception):
    pass


class Selection(Strict):
    doaj_id: str = Field(pattern=DOAJ_ID)
    year: int = Field(ge=1600, strict=True)

    @field_validator('year')
    @classmethod
    def published_year(cls, value):
        if value > date.today().year:
            raise ValueError('Choose the current year or an earlier publication year.')
        return value


def read_json(url):
    # Callers construct every URL from the two provider origins; no publisher URLs are fetched.
    # DOAJ search and record lookups can take 20s before the first byte.
    # Keep the original connect deadline and the shorter optional Crossref lookup.
    timeout = httpx.Timeout(12, read=30 if url.startswith(DOAJ + '/api/') else 12)
    try:
        with httpx.stream('GET', url, timeout=timeout, follow_redirects=False,
                          headers={'Accept': 'application/json', 'User-Agent': 'PaperAssist-Journal-Catalog/1.0'}) as response:
            response.raise_for_status()
            payload = bytearray()
            for chunk in response.iter_bytes(chunk_size=65536):
                payload.extend(chunk)
                if len(payload) > 1024 * 1024:
                    raise SourceUnavailable()
        data = json.loads(payload)
    except (httpx.HTTPError, ValueError, UnicodeError) as exc:
        raise SourceUnavailable() from exc
    if not isinstance(data, dict):
        raise SourceUnavailable()
    return data


def public_url(value):
    if isinstance(value, str) and len(value) <= 2000:
        try:
            parts = urlsplit(value)
            if parts.scheme in ('http', 'https') and parts.hostname and not parts.username and not parts.password:
                return value
        except ValueError:
            pass
    return ''


def tags(values):
    if not isinstance(values, list):
        return []
    return list(dict.fromkeys(v.strip() for v in values if isinstance(v, str) and v.strip()))[:30]


def journal_record(row):
    if not isinstance(row, dict):
        return None
    bib = row.get('bibjson')
    identity = row.get('id')
    if not isinstance(bib, dict) or not isinstance(identity, str) or not re.fullmatch(DOAJ_ID, identity):
        return None
    name = bib.get('title')
    if not isinstance(name, str) or not name.strip() or len(name) > 300:
        return None
    issns = []
    for key in ('eissn', 'pissn'):
        value = bib.get(key)
        match = ISSN.fullmatch(value.strip()) if isinstance(value, str) else None
        if match:
            formatted = '-'.join(match.groups()).upper()
            if formatted not in issns:
                issns.append(formatted)
    ref = bib.get('ref') or {}
    publisher = bib.get('publisher') or {}
    subjects = bib.get('subject') or []
    return dict(id=identity, name=name.strip(), issns=issns,
                publisher=publisher.get('name', '') if isinstance(publisher, dict) and isinstance(publisher.get('name'), str) else '',
                disciplines=tags([s.get('term') for s in subjects if isinstance(s, dict)]),
                topics=tags(bib.get('keywords')), languages=tags(bib.get('language')),
                homepage=public_url(ref.get('journal')) if isinstance(ref, dict) else '',
                guide_url=public_url(ref.get('author_instructions')) if isinstance(ref, dict) else '',
                source_url=f'{DOAJ}/api/journals/{identity}')


def search(query):
    match = ISSN.fullmatch(query.strip())
    if match:
        expression = 'issn:' + '-'.join(match.groups()).upper()
    else:
        literal = query.strip().replace('\\', '\\\\').replace('"', '\\"')
        expression = f'bibjson.title:"{literal}"'
    data = read_json(f'{DOAJ}/api/search/journals/{quote(expression, safe="")}?pageSize=5')
    if not isinstance(data.get('results'), list):
        raise SourceUnavailable()
    items = [journal_record(row) for row in data['results'][:5]]
    if any(item is None for item in items):
        raise SourceUnavailable()
    return items


def annual_count(issn, year):
    result = dict(year=year, issn=issn, count=None, method=COUNT_METHOD, source_url='')
    if not issn:
        return result
    filters = f'from-pub-date:{year}-01-01,until-pub-date:{year}-12-31,type:journal-article'
    result['source_url'] = f'{CROSSREF}/journals/{issn}/works?' + urlencode({'rows': 0, 'filter': filters})
    try:
        data = read_json(result['source_url'])
    except SourceUnavailable:
        return result
    message = data.get('message')
    count = message.get('total-results') if isinstance(message, dict) else None
    if data.get('status') == 'ok' and type(count) is int and count >= 0:
        result['count'] = count
    return result


def selected_profile(selection):
    record = journal_record(read_json(f'{DOAJ}/api/journals/{selection.doaj_id}'))
    if not record or record['id'] != selection.doaj_id:
        raise SourceUnavailable()
    stats = annual_count(next(iter(record['issns']), None), selection.year)
    today = date.today()
    source = dict(journal=record, statistic=stats, retrieved_on=today.isoformat())
    fields = {}
    entries = {'oa': ('DOAJ', True), 'topics': ('bibjson.keywords', record['topics']),
               'languages': ('bibjson.language', record['languages']),
               'disciplines': ('bibjson.subject[].term', record['disciplines'])}
    quantity = str(stats['count']) if stats['count'] is not None else 'unavailable'
    quotations = [record['name'], ', '.join(record['issns']), f"Crossref {stats['year']}: {quantity}",
                  COUNT_METHOD, stats['source_url']]
    for field, (location, value) in entries.items():
        if value:
            excerpt = f'{location}: ' + json.dumps(value, ensure_ascii=False)
            quotations.append(excerpt)
            fields[field] = dict(value=value, status='verified', location=location, quote=excerpt)
    request = ProfileRequest(name=record['name'], source_type='open_local', source_text='\n'.join(quotations),
                             source_url=record['source_url'], official_url=record['homepage'], verified_on=today,
                             conditions='DOAJ journal metadata; Crossref counts reflect indexed DOI records at retrieval.',
                             permission='DOAJ CC0 journal metadata (https://doaj.org/terms/); public Crossref record count.',
                             fields=fields)
    return request, source
