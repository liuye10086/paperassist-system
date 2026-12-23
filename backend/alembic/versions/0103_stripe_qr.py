"""Store a fixed Stripe QR per product and preserve existing manual checkouts."""

from alembic import op

revision = '0103_stripe_qr'
down_revision = '0102_email_auth'
branch_labels = depends_on = None


def _encode(url, environment):
    # Never fetch merchant URLs. Fail the transaction rather than lose a checkout
    # or accidentally enable placeholder orders by clearing a configured product.
    import base64

    import cv2
    import numpy as np

    from app.adapters.payment_gateways import qr_data_url, stripe_qr_destination

    stripe_qr_destination(url, environment)
    image = qr_data_url(url)
    # Only converted legacy links need a round-trip check. Uploaded images are opaque.
    raw = base64.b64decode(image.split(',', 1)[1])
    pixels = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_GRAYSCALE)
    decoded = cv2.QRCodeDetector().detectAndDecode(pixels)[0]
    if not decoded:
        decoded = cv2.QRCodeDetectorAruco().detectAndDecode(pixels)[0]
    if decoded != url:
        raise RuntimeError('Cannot preserve the original Stripe QR destination.')
    return image


def upgrade():
    db = op.get_bind()
    op.alter_column('billing_products', 'payment_link', new_column_name='stripe_qr_image')
    env = 'test' if db.exec_driver_sql("SELECT test FROM billing_channels WHERE code='stripe'").scalar_one() else 'live'
    for code, url in db.exec_driver_sql(
        'SELECT code, stripe_qr_image FROM billing_products WHERE stripe_qr_image IS NOT NULL'
    ):
        db.exec_driver_sql('UPDATE billing_products SET stripe_qr_image=%s WHERE code=%s',
                           (_encode(url, env), code))

    # Existing orders have their own destination, including their original order reference.
    # Automatic Stripe Checkout URLs and already-cleared receipts must remain unchanged.
    for oid, url, environment in db.exec_driver_sql(
        """SELECT id, payment_url, environment FROM billing_orders
           WHERE mode='manual' AND channel='stripe' AND payment_url IS NOT NULL FOR UPDATE"""
    ):
        db.exec_driver_sql('UPDATE billing_orders SET qr_image=%s, payment_url=NULL WHERE id=%s',
                           (_encode(url, environment), oid))


def downgrade():
    if op.get_bind().exec_driver_sql(
        """SELECT EXISTS(SELECT FROM billing_products WHERE stripe_qr_image IS NOT NULL)
           OR EXISTS(SELECT FROM billing_orders WHERE mode='manual' AND channel='stripe' AND qr_image IS NOT NULL)"""
    ).scalar_one():
        raise RuntimeError('Manual Stripe QR images exist. Preserve the database and use a compatible application.')
    op.alter_column('billing_products', 'stripe_qr_image', new_column_name='payment_link')
