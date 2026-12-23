"""Rehearse the conversion of pre-0103 fixed Stripe instructions without external I/O."""
import base64

from alembic import command
import cv2
import numpy as np
import pytest

from app.db.database import alembic_config, database_connection, migration_connection


def _decode(data):
    assert data.startswith('data:image/png;base64,')
    image = cv2.imdecode(np.frombuffer(base64.b64decode(data.split(',')[1]), np.uint8), cv2.IMREAD_GRAYSCALE)
    return cv2.QRCodeDetector().detectAndDecode(image)[0]


def _migrate(config, *, down=False):
    with migration_connection(config=config) as db:
        settings = alembic_config()
        settings.attributes.update(connection=db.raw_connection, database_config=config)
        if down:
            command.downgrade(settings, '0102_email_auth')
        else:
            command.upgrade(settings, '0103_stripe_qr')


@pytest.mark.initial_revision('0102_email_auth')
def test_manual_stripe_cutover_keeps_product_order_and_automatic_destinations(postgres_migration_config):
    config = postgres_migration_config
    current = 'https://buy.stripe.com/test_CurrentPlan'
    previous = 'https://buy.stripe.com/test_EarlierPlan?client_reference_id=OLDER'
    checkout = 'https://checkout.stripe.com/c/pay/example'
    with database_connection(write=True) as db:
        db.execute("UPDATE billing_products SET payment_link=%s WHERE code='basic'", (current,))
        db.execute("""INSERT INTO billing_orders
            (id,user_id,request_key,draft_id,project_name,project_type,product,channel,mode,
             environment,currency,amount_minor,grant_micro_usd,payment_url) VALUES
            ('OLDER','owner','one','d1','Study','research','basic','stripe','manual','test','USD',1800,7000000,%s),
            ('AUTO','owner','two','d2','Study','research','basic','stripe','automatic','test','USD',1900,8000000,%s),
            ('EMPTY','owner','three','d3','Study','research','basic','stripe','manual','placeholder','USD',1900,8000000,NULL)""",
            (previous, checkout))
    _migrate(config)
    with database_connection() as db:
        product = db.execute("SELECT * FROM billing_products WHERE code='basic'").fetchone()
        assert 'payment_link' not in product and _decode(product['stripe_qr_image']) == current
        orders = {r['id']: r for r in db.execute('SELECT * FROM billing_orders')}
        old = orders['OLDER']
        assert _decode(old['qr_image']) == previous and old['payment_url'] is None
        assert (old['amount_minor'], old['grant_micro_usd'], old['payment_status']) == (1800, 7000000, 'unpaid')
        assert orders['AUTO']['payment_url'] == checkout and orders['AUTO']['qr_image'] is None
        assert orders['EMPTY']['qr_image'] is orders['EMPTY']['payment_url'] is None
    with pytest.raises(RuntimeError, match='Stripe QR images exist'):
        _migrate(config, down=True)


@pytest.mark.initial_revision('0102_email_auth')
def test_empty_stripe_settings_can_downgrade_and_upgrade(postgres_migration_config):
    _migrate(postgres_migration_config)
    _migrate(postgres_migration_config, down=True)
    with database_connection() as db:
        assert db.execute("SELECT count(*) n FROM billing_products WHERE payment_link IS NULL").fetchone()['n'] == 3
    _migrate(postgres_migration_config)
