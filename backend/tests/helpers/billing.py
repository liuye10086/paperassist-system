"""Synthetic buyers and common HTTP operations for project billing tests."""
from uuid import uuid4

from fastapi.testclient import TestClient

from app.auth.service import create_user
from app.main import app
from tests.auth.test_account_roles import PASSWORD, login, write_headers

B = '/api/v1/billing'
A = '/api/v1/admin/billing'
P = '/api/v1/projects'
ANALYSIS = dict(name='Study', research_topic='Analysis', project_type='research', delivery_kinds=['analysis'])


def signed_in(role, label='buyer'):
    account = create_user(f'{label}-{role}@billing.test', PASSWORD, role=role)
    client = TestClient(app)
    response = login(client, account['email'])
    assert response.status_code == 200
    client.headers.update(write_headers(response))
    client.uid = account['id']
    return client


def ok(response, status=200):
    assert response.status_code == status, response.text[:650]
    return response.json()


def draft(customer, body=ANALYSIS, key=None):
    return ok(customer.post(P, json=body, headers={'Idempotency-Key': key or uuid4().hex}), 202)['draft_id']


def order(customer, target, product='basic', channel='alipay', key=None):
    data = {
        'product': product,
        'channel': channel,
        'project_id' if product == 'topup' else 'draft_id': target,
    }
    return customer.post(B + '/orders', json=data, headers={'Idempotency-Key': key or uuid4().hex})


def act(client, item, action, admin=False, **body):
    if admin and action not in ('query', 'retry'):
        current = ok(client.get(A + '/orders', params={'q': item['id']}))['items'][0]
        assert current['id'] == item['id']
        body.update(expected_payment_status=current['payment_status'], expected_transaction_id=current['transaction_id'])
    return client.post(f"{A if admin else B}/orders/{item['id']}/{action}", json=body)
