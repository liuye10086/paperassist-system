"""Exercise production collection policy only inside a disposable test schema."""
from contextlib import contextmanager
from types import SimpleNamespace

import pytest
from alembic import command

from app.adapters.payment_gateways import qr_data_url
from app.api import billing
from app.db.database import alembic_config, database_connection, migration_connection
from app.domain.billing import payments
from tests.helpers.billing import A, B, P, act, draft, ok, order, signed_in


@pytest.fixture
def manual_launch(monkeypatch):
    buyer, admin = signed_in('customer'), signed_in('admin')
    with database_connection(write=True) as db:
        assert db.config.environment == 'test'
        db.execute('UPDATE billing_channels SET test=false')

    @contextmanager
    def launch_connection(**kwargs):
        with database_connection(**kwargs) as db:
            # Change only the payment decision after opening the isolated test transaction.
            assert db.config.environment == 'test'
            db.config = SimpleNamespace(**(vars(db.config) | {'environment': 'production'}))
            yield db

    monkeypatch.setattr(billing, 'database_connection', launch_connection)
    monkeypatch.setattr(payments, 'database_connection', launch_connection)
    return buyer, admin


@pytest.mark.parametrize('channel,plan,grant', [('alipay', 'basic', 8_000_000), ('stripe', 'pro', 15_000_000)])
def test_placeholder_grants_and_manual_verification_do_not_recognize_revenue(manual_launch, channel, plan, grant):
    buyer, admin = manual_launch
    cat = ok(buyer.get(B + '/catalog'))
    for ch in cat['channels']:
        assert not ch['test']
        assert set(ch['available']) == set(ch['placeholder_products']) == {'basic', 'pro', 'topup'}
    target = draft(buyer)
    first = ok(order(buyer, target, plan, channel, 'purchase'))
    assert first['placeholder'] and not first['test'] and first['can_pay']
    assert not first['payment_url'] and not first['qr_image']
    assert ok(order(buyer, target, plan, channel, 'purchase'))['id'] == first['id']
    assert ok(buyer.get(f"{B}/orders/{first['id']}?summary=true"))['placeholder']
    opened = ok(act(buyer, first, 'declare'))
    assert (opened['payment_status'], opened['grant_status']) == ('pending', 'granted')
    pid = opened['project_id']
    assert ok(act(buyer, first, 'declare'))['project_id'] == pid
    assert len(ok(buyer.get(P))) == 1
    second = ok(order(buyer, pid, 'topup', 'stripe' if channel == 'alipay' else 'alipay'))
    assert second['placeholder'] and ok(act(buyer, second, 'declare'))['project_id'] == pid
    assert ok(buyer.get(B + '/catalog'))['pending_count'] == 2
    assert order(buyer, pid, 'topup').json()['detail']['code'] == 'billing_manual_limit'
    for view in (buyer.get(B + '/orders'), admin.get(A + '/orders')):
        assert all(o['placeholder'] for o in ok(view)['items'])
    assert act(admin, first, 'verify', True).status_code == 422
    for _ in range(2):
        checked = ok(act(admin, first, 'verify', True, transaction_id='demo-001'))
        assert checked['environment'] == 'placeholder' and checked['payment_status'] == 'verified'
    assert ok(buyer.get(B + '/catalog'))['pending_count'] == 1
    assert act(admin, second, 'verify', True, transaction_id='demo-002').status_code == 200
    assert ok(buyer.get(B + '/catalog'))['pending_count'] == 0
    for path in (A + '/audit', f"{A}/orders/{first['id']}/audit"):
        assert any(i['action'] == 'verified' and i['placeholder'] for i in ok(admin.get(path))['items'])
    for sale in ok(admin.get(A + '/stats'))['sales']:
        assert sale['verified_minor'] == sale['pending_minor'] == sale['review_minor'] == 0
    ledger = ok(admin.get(f'{A}/projects/{pid}/ledger'))['items']
    assert sorted(x['delta_micro_usd'] for x in ledger) == [5_000_000, grant]
    with database_connection() as db:
        assert db.execute('SELECT balance_micro_usd FROM billing_projects WHERE project_id=%s', (pid,)).fetchone()[
            'balance_micro_usd'
        ] == grant + 5_000_000


def test_switch_to_real_payment_protects_new_orders_and_keeps_grants(manual_launch):
    buyer, admin = manual_launch
    old = ok(order(buyer, draft(buyer), 'basic', 'stripe'))
    pending = ok(act(buyer, old, 'declare'))
    target = draft(buyer)
    unpaid = ok(order(buyer, target, 'basic', 'stripe'))
    config = ok(admin.get(A + '/settings'))
    assert all('basic' in ch['placeholder_products'] for ch in config['channels'])
    basic = next(p for p in config['products'] if p['code'] == 'basic')
    basic['stripe_qr_image'] = 'data:image/png;base64,bm90LWEtcG5n'
    assert admin.put(A + '/settings', json=config).status_code == 422
    assert ok(buyer.get(f"{B}/orders/{unpaid['id']}"))['can_pay']
    basic['stripe_qr_image'] = qr_data_url('https://buy.stripe.com/test_OfflineOnly')
    ok(admin.put(A + '/settings', json=config))
    cat = ok(buyer.get(B + '/catalog'))
    assert all('basic' not in c['placeholder_products'] for c in cat['channels'])
    assert all(set(c['placeholder_products']) == {'pro', 'topup'} for c in cat['channels'])
    assert ok(buyer.get(f"{B}/orders/{unpaid['id']}"))['payment_status'] == 'expired'
    assert act(buyer, unpaid, 'declare').status_code == 409
    assert act(admin, unpaid, 'verify', True, transaction_id='expired').status_code == 409
    history = ok(admin.get(f"{A}/orders/{unpaid['id']}/audit"))['items']
    assert any(r['reason'] == 'placeholder_closed' and r['placeholder'] for r in history)
    assert order(buyer, target, 'basic', 'alipay').status_code == 409
    assert buyer.post(B + '/orders', json=dict(draft_id=target, product='basic', channel='stripe',
                                               placeholder=True), headers={'Idempotency-Key': 'forged'}).status_code == 422
    live = ok(order(buyer, target, 'basic', 'stripe'))
    assert not live['test'] and not live['placeholder'] and live['mode'] == 'manual'
    assert live['payment_url'] is None and live['qr_image'] == basic['stripe_qr_image']
    declared = ok(act(buyer, live, 'declare'))
    assert declared['payment_status'] == 'pending' and declared['qr_image'] is None
    assert ok(act(admin, old, 'verify', True, transaction_id='offline-id'))['project_id'] == pending['project_id']
    ok(act(admin, live, 'verify', True, transaction_id='offline-id'))
    assert ok(buyer.get(f"{B}/orders/{live['id']}"))['transaction_id'] == 'offline-id'
    sales = {s['currency']: s for s in ok(admin.get(A + '/stats'))['sales']}
    assert sales['CNY']['verified_minor'] == 0 and sales['USD']['verified_minor'] == 1900


def test_unclaimed_placeholders_have_no_late_receipts_or_customer_supplied_references(manual_launch):
    buyer, admin = manual_launch
    target = draft(buyer)
    first = ok(order(buyer, target))
    for state in ('unpaid', 'cancelled'):
        if state == 'cancelled':
            ok(act(buyer, first, 'cancel'))
        for action in ('verify', 'reference'):
            assert act(admin, first, action, True, transaction_id='wrong').status_code == 409
        assert act(buyer, first, 'declare', transaction_id='not-paid').status_code == 409
    assert act(buyer, first, 'declare').status_code == 409
    assert ok(buyer.get(P)) == []
    new = ok(order(buyer, target))
    opened = ok(act(buyer, new, 'declare'))
    assert act(buyer, new, 'reference', transaction_id='customer').status_code == 409
    assert act(admin, new, 'verify', True).status_code == 422
    ok(act(admin, new, 'reference', True, transaction_id='operator'))
    checked = ok(act(admin, new, 'verify', True))
    assert checked['transaction_id'] == 'operator' and checked['project_id'] == opened['project_id']
    for suffix in ('', '?summary=true'):
        assert ok(buyer.get(f"{B}/orders/{new['id']}" + suffix))['transaction_id'] is None
    assert all(row['transaction_id'] is None for row in ok(buyer.get(B + '/orders'))['items'])
    assert ok(act(buyer, new, 'declare'))['transaction_id'] is None


def test_placeholder_project_meters_usage_and_preserves_spend_across_topup_and_freeze(manual_launch, postgres_schema):
    from app.adapters.task_store import TaskStore
    from app.domain.model_usage.service import ModelUsageService
    from tests.integration.test_billing_usage import _balance, _call, _finish, _new_task, _usage

    buyer, admin = manual_launch
    purchase = ok(order(buyer, draft(buyer)))
    pid = ok(act(buyer, purchase, 'declare'))['project_id']
    task = _new_task(buyer.uid, pid)
    with database_connection(write=True) as db:
        task.update(status='running', current_attempt=1, revision=2)
        TaskStore.update_task(db, task, 1)
    context = (ModelUsageService(buyer.uid, postgres_schema), buyer.uid, pid, task['id'])
    _call(context, cost=800_000)  # Synthetic usage receipt. No provider request.
    _finish(context)
    assert _balance(pid) == 7_200_000 and _usage(pid)[0]['charged_micro_usd'] == 800_000
    assert ok(buyer.get(f'{B}/projects/{pid}'))['remaining_percent'] == 90
    extra = ok(order(buyer, pid, 'topup', 'stripe'))
    ok(act(buyer, extra, 'declare'))
    assert _balance(pid) == 12_200_000
    assert ok(buyer.get(f'{B}/projects/{pid}'))['remaining_percent'] == 93
    ok(act(admin, extra, 'reject', True, reason='check freeze'))
    assert ok(buyer.get(f'{B}/projects/{pid}'))['frozen']
    assert order(buyer, pid, 'topup').json()['detail']['code'] == 'billing_frozen'
    ok(act(admin, extra, 'restore', True, reason='correction'))
    ok(act(admin, extra, 'verify', True, transaction_id='topup-1'))
    assert not ok(buyer.get(f'{B}/projects/{pid}'))['frozen'] and _balance(pid) == 12_200_000
    assert all(s['verified_minor'] == 0 for s in ok(admin.get(A + '/stats'))['sales'])


def test_disabled_automatic_and_other_environments_never_gain_placeholder_access(manual_launch):
    buyer, admin = manual_launch
    config = ok(admin.get(A + '/settings'))
    for channel in config['channels']:
        channel['enabled'] = channel['code'] == 'stripe'
    config = ok(admin.put(A + '/settings', json=config))
    target = draft(buyer)
    assert order(buyer, target, 'pro', 'alipay').status_code == 409
    first = ok(order(buyer, target, 'pro', 'stripe'))
    assert first['placeholder']
    next(c for c in config['channels'] if c['code'] == 'stripe')['mode'] = 'automatic'
    ok(admin.put(A + '/settings', json=config))
    assert act(buyer, first, 'declare').status_code == 409
    assert all(not c['available'] and not c['placeholder_products'] for c in ok(buyer.get(B + '/catalog'))['channels'])
    assert order(buyer, target, 'pro', 'stripe').status_code == 409
    with database_connection(write=True) as db:
        db.execute("UPDATE billing_channels SET test=true, mode='manual', enabled=true")
    assert all(not c['available'] for c in ok(buyer.get(B + '/catalog'))['channels'])


def test_placeholder_downgrade_guard(manual_launch, postgres_migration_config):
    buyer, _ = manual_launch
    opened = ok(order(buyer, draft(buyer)))
    with migration_connection(config=postgres_migration_config) as db:
        settings = alembic_config()
        settings.attributes.update(connection=db.raw_connection, database_config=postgres_migration_config)
        with pytest.raises(RuntimeError, match='[Pp]laceholder'), db.raw_connection.begin_nested():
            command.downgrade(settings, '0100_billing_usage')
    assert ok(buyer.get(f"{B}/orders/{opened['id']}"))['placeholder']
