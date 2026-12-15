import os
from urllib.parse import unquote

import pytest
from fastapi.testclient import TestClient

from app.domain.journals import catalog
from app.main import app
from tests.api.test_customer_sci_workflow import sci_project, sign_in
from tests.api.test_customer_project_types import create, project_body, project_path


DOAJ_ID = 'a' * 32
OTHER_ID = 'b' * 32


def journal(identity=DOAJ_ID, issn='1932-6203'):
    return {'id': identity, 'bibjson': {'title': 'Same Title', 'eissn': issn,
            'publisher': {'name': 'First Publisher'}, 'language': ['EN'],
            'subject': [{'term': 'Medicine'}], 'ref': {'journal': 'https://journal.example.org',
            'author_instructions': 'https://journal.example.org/guide'}}}


def test_customer_search_save_reopen_and_scope(monkeypatch):
    calls = []

    def source(url):
        calls.append(url)
        if '/search/journals/' in url:
            return {'results': [journal(), journal(OTHER_ID, '0028-0836')]}
        if 'doaj.org/api/journals/' in url:
            return journal()
        assert '/journals/1932-6203/works' in url
        assert any(f'from-pub-date:{year}-01-01' in unquote(url) for year in (2023, 2024))
        assert 'type:journal-article' in unquote(url)
        return {'status': 'ok', 'message': {'total-results': 0}}

    monkeypatch.setattr(catalog, 'read_json', source)
    with TestClient(app) as owner, TestClient(app) as other:
        sign_in(owner, 'journal-owner@example.test', 'customer')
        sign_in(other, 'journal-other@example.test', 'customer')
        base = sci_project(owner) + '/journals/catalog'
        thesis = project_path(create(owner, 'thesis', **project_body('thesis'))) + '/journals/catalog'
        search = owner.get(base + '/search', params={'q': 'Same Title'})
        assert search.status_code == 200, search.text
        assert [i['id'] for i in search.json()['items']] == [DOAJ_ID, OTHER_ID]
        assert other.get(base + '/search', params={'q': 'test'}).status_code in (403, 404)
        assert owner.get(thesis + '/search', params={'q': 'test'}).status_code in (403, 404)
        assert owner.get(base + '/profiles').json() == {'items': []}
        assert len(calls) == 1
        body = {'doaj_id': DOAJ_ID, 'year': 2024}
        headers = {'Idempotency-Key': 'catalog-save'}
        saved = owner.post(base + '/profiles', json=body, headers=headers)
        assert saved.status_code == 201, saved.text
        profile = saved.json()
        assert profile['open_catalog']['statistic']['count'] == 0
        assert profile['open_catalog']['statistic']['year'] == 2024
        assert profile['fields']['disciplines']['value'] == ['Medicine']
        assert profile['open_catalog']['journal']['guide_url'].endswith('/guide')
        assert owner.get(base + '/profiles').json()['items'] == [profile]
        assert owner.post(base + '/profiles', json=body, headers=headers).json() == profile
        assert owner.post(base + '/profiles', json={**body, 'year': 2023}, headers=headers).status_code == 409
        assert other.get(base + '/profiles').status_code in (403, 404)
        assert len(calls) == 3
        assert owner.post(base + '/profiles', json={**body, 'count': 9}, headers=headers).status_code == 422
        newer = owner.post(base + '/profiles', json={**body, 'year': 2023}, headers={'Idempotency-Key':'new-year'})
        # The source is versioned so a later year's statistics do not duplicate the journal candidate.
        assert newer.status_code == 201, newer.text
        assert newer.json()['previous_version_id'] == profile['id']
        assert owner.get(base + '/profiles').json()['items'][-1] == profile


def test_catalog_empty_unavailable_and_literal_query(monkeypatch):
    urls = []
    monkeypatch.setattr(catalog, 'read_json', lambda url: urls.append(url) or {'results': []})
    assert catalog.search('PLOS "OR" medicine') == []
    assert r'\"OR\"' in unquote(urls[0])
    assert catalog.search('19326203') == []
    assert 'issn:1932-6203' in unquote(urls[-1])
    monkeypatch.setattr(catalog, 'read_json', lambda url: {})
    with pytest.raises(catalog.SourceUnavailable):
        catalog.search('medicine')
    assert catalog.annual_count(journal()['bibjson']['eissn'], 2024)['count'] is None


def test_catalog_allows_slow_doaj_reads_without_extending_crossref_or_connect(monkeypatch):
    from contextlib import nullcontext

    timeouts = []

    def respond(method, url, *, timeout, follow_redirects, headers):
        assert method == 'GET' and not follow_redirects
        timeouts.append((timeout.connect, timeout.read))
        request = catalog.httpx.Request(method, url)
        return nullcontext(catalog.httpx.Response(200, json={}, request=request))

    monkeypatch.setattr(catalog.httpx, 'stream', respond)
    for url in (catalog.DOAJ + '/api/search/journals/example', catalog.DOAJ + '/api/journals/' + DOAJ_ID,
                catalog.CROSSREF + '/journals/1932-6203/works'):
        assert catalog.read_json(url) == {}
    assert timeouts == [(12, 30), (12, 30), (12, 12)]


@pytest.mark.skipif(os.getenv('PAPERASSIST_TEST_PUBLIC_JOURNAL_CATALOG') != '1',
                    reason='Explicit opt-in for a live, public DOAJ and Crossref check.')
def test_public_plos_journal_customer_roundtrip():
    with TestClient(app) as customer:
        sign_in(customer, 'public-journal-reader@example.test', 'customer')
        base = sci_project(customer) + '/journals/catalog'
        found = customer.get(base + '/search', params={'q': '1932-6203'})
        assert found.status_code == 200, found.text
        journal = next(item for item in found.json()['items'] if '1932-6203' in item['issns'])
        saved = customer.post(base + '/profiles', json={'doaj_id':journal['id'], 'year':2024},
                              headers={'Idempotency-Key':'plos-2024'})
        assert saved.status_code == 201, saved.text
        source = saved.json()['open_catalog']
        assert source['journal']['guide_url'].startswith('https://journals.plos.org/')
        assert isinstance(source['statistic']['count'], int) and source['statistic']['count'] > 0
        assert customer.get(base + '/profiles').json()['items'] == [saved.json()]
        print(source['journal']['name'], source['retrieved_on'], source['statistic'])
