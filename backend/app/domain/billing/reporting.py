"""Confirmed sales use verification time. Provider costs use call time, both in UTC."""

from datetime import datetime, timedelta, timezone

from app.core.exceptions import StorageError

from app.domain.model_usage.billing import usage_totals


def midnight(day):
    return datetime.combine(day, datetime.min.time(), tzinfo=timezone.utc) if day else None


def exclusive_end(day, *, month=False):
    if day is None:
        return None
    try:
        tomorrow = day + timedelta(days=32 if month else 1)
    except OverflowError:
        raise StorageError('admin_query_invalid', '查询日期超出有效范围。', 422) from None
    return midnight(tomorrow.replace(day=1) if month else tomorrow)


def statistics(db, period, day=None, project_id=None):
    project_id = (project_id or '').strip() or None
    start = end = None
    if period != 'all':
        day = day or datetime.now(timezone.utc).date()
        if period == 'month':
            day = day.replace(day=1)
        end = exclusive_end(day, month=period == 'month')
        start = midnight(day)
    clauses = ["environment='live'", "payment_status IN ('pending','review','verified')"]
    values = []
    if project_id:
        clauses.append('project_id=%s')
        values.append(project_id)
    if start:
        clauses.append("coalesce(verified_at,declared_at)>=%s AND coalesce(verified_at,declared_at)<%s")
        values.extend((start, end))
    rows = db.execute(
        f"""SELECT currency, channel,
        coalesce(sum(amount_minor) FILTER(WHERE payment_status='verified'),0) AS verified_minor,
        coalesce(sum(amount_minor) FILTER(WHERE payment_status='pending'),0) AS pending_minor,
        coalesce(sum(amount_minor) FILTER(WHERE payment_status='review'),0) AS review_minor,
        count(*) FILTER(WHERE payment_status='verified' AND product='basic') AS basic_count,
        count(*) FILTER(WHERE payment_status='verified' AND product='pro') AS pro_count,
        count(*) FILTER(WHERE payment_status='verified' AND product='topup') AS topup_count,
        coalesce(sum(amount_minor) FILTER(WHERE payment_status='verified' AND product='topup'),0) AS topup_minor
        FROM billing_orders WHERE {' AND '.join(clauses)} GROUP BY currency,channel""",
        tuple(values),
    )
    sales = {row['currency']: dict(row) for row in rows}
    for channel, currency in [('stripe', 'USD'), ('alipay', 'CNY')]:
        sales.setdefault(
            currency,
            dict(
                currency=currency,
                channel=channel,
                verified_minor=0,
                pending_minor=0,
                review_minor=0,
                basic_count=0,
                pro_count=0,
                topup_count=0,
                topup_minor=0,
            ),
        )
    usage = usage_totals(db, start=start, end=end, project_id=project_id, live_only=True)
    gross = (
        None
        if sales['CNY']['verified_minor']
        else sales['USD']['verified_minor'] * 10_000 - usage['cost_micro_usd']
    )
    return dict(
        period=period,
        start=start,
        end=end,
        sales=[sales['USD'], sales['CNY']],
        usage=usage,
        gross_micro_usd=gross,
    )
