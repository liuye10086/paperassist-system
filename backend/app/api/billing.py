"""Authenticated buyer and administrator contracts plus two signed payment callbacks."""

from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, Query, Request
from pydantic import BaseModel, ConfigDict, Field, model_validator
from starlette.concurrency import run_in_threadpool
from starlette.responses import PlainTextResponse

from app.api.admin import Admin
from app.auth.permissions import require_customer_role
from app.core.exceptions import StorageError
from app.db.database import database_connection
from app.domain.billing import catalog, fulfillment, orders, payments, reporting
from app.domain.model_usage import billing as costs
from app.domain.model_usage.reconciliation import ModelReconciliationService

router = APIRouter(prefix='/api/v1/billing', tags=['项目购买'], dependencies=[Depends(require_customer_role)])
admin = APIRouter(prefix='/api/v1/admin/billing', tags=['付费管理'])
hooks = APIRouter(prefix='/api/v1/billing/webhooks', tags=['渠道通知'])
Page = Annotated[int, Query(ge=1, le=1_000_000)]
Size = Annotated[int, Query(ge=1, le=100)]
Product = Literal['basic', 'pro', 'topup']
Channel = Literal['alipay', 'stripe']
Reason = Annotated[str, Field(min_length=1, max_length=500)]
Amount = Annotated[int, Field(gt=0, le=99_999_999)]


class Input(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True, str_strip_whitespace=True)


class Purchase(Input):
    draft_id: str | None = Field(default=None, min_length=1)
    project_id: str | None = Field(default=None, min_length=1)
    product: Product
    channel: Channel

    @model_validator(mode='after')
    def target(self):
        topup = self.product == 'topup'
        if (self.project_id is not None) != topup or (self.draft_id is not None) == topup:
            raise ValueError('Choose a draft for a purchase or a project for a top-up.')
        return self


class Operation(Input):
    transaction_id: str | None = Field(default=None, min_length=1, max_length=128, pattern=r'^[!-~]+$')
    reason: Reason | None = None


class ReviewOperation(Operation):
    expected_transaction_id: str | None = Field(default=None, min_length=1, max_length=128)
    expected_payment_status: str | None = Field(default=None, min_length=1, max_length=20)


class Price(Input):
    code: Product
    usd_cents: Amount
    cny_fen: Amount
    grant_micro_usd: int = Field(gt=0, le=1_000_000_000_000)
    qr_image: str | None = Field(default=None, max_length=700_000)
    stripe_qr_image: str | None = Field(default=None, max_length=700_000)


class ChannelSettings(Input):
    code: Channel
    mode: Literal['manual', 'automatic']
    enabled: bool
    test: bool
    live_configured: bool | None = None
    test_configured: bool | None = None
    placeholder_products: list[Product] | None = None


class Settings(Input):
    revision: int = Field(ge=0)
    products: list[Price] = Field(min_length=3, max_length=3)
    channels: list[ChannelSettings] = Field(min_length=2, max_length=2)


class Search(Input):
    q: str = Field(min_length=1, max_length=500)


class Exemption(Input):
    exempt: bool
    expected_exempt: bool | None = None
    reason: Reason


class Adjustment(Input):
    reason: Reason
    expected_frozen: bool | None = None
    delta_micro_usd: int | None = Field(default=None, ge=-1_000_000_000_000, le=1_000_000_000_000)


def mobile(request):
    ua = request.headers.get('user-agent', '').lower()
    return any(tag in ua for tag in ('mobile', 'android', 'iphone'))


@router.get('/catalog')
def buyer_catalog(request: Request):
    with database_connection() as db:
        return catalog.catalog(db, request.state.user['id'])


@router.get('/drafts')
def drafts(request: Request, page: Page = 1, page_size: Size = 50):
    with database_connection() as db:
        return orders.drafts(db, request.state.user['id'], page, page_size)


@router.get('/drafts/{identifier}')
def draft(request: Request, identifier: str):
    with database_connection() as db:
        return orders.read_draft(db, request.state.user['id'], identifier)


@router.get('/projects')
def project_balances(request: Request, ids: Annotated[str, Query(max_length=5000)]):
    with database_connection() as db:
        return {'items': orders.balances(db, request.state.user['id'], ids.split(','))}


@router.get('/projects/{project_id}')
def project_balance(request: Request, project_id: str):
    with database_connection() as db:
        rows = orders.balances(db, request.state.user['id'], [project_id])
        if not rows:
            raise catalog.missing()
        return rows[0]


@router.get('/orders')
def buyer_orders(request: Request, page: Page = 1, page_size: Size = 50, project_id: str | None = None):
    with database_connection() as db:
        return orders.list_orders(db, request.state.user['id'], page, page_size, project_id=project_id)


@router.post('/orders')
def purchase(request: Request, body: Purchase, key: Annotated[str, Header(alias='Idempotency-Key')]):
    return payments.create_order(request.state.user['id'], body, key, mobile(request))


@router.get('/orders/{identifier}')
def order(request: Request, identifier: str, summary: bool = False):
    with database_connection() as db:
        return orders.get_order(db, identifier, request.state.user['id'], summary=summary)


@router.post('/orders/{identifier}/{action}')
def billing_action(
    request: Request,
    identifier: str,
    action: Literal['declare', 'reference', 'cancel', 'retry', 'query'],
    body: Operation,
):
    return payments.action_for(identifier, request.state.user['id'], action, body, mobile=mobile(request))


@hooks.post('/{channel}/{environment}', response_class=PlainTextResponse)
async def webhook(request: Request, channel: Channel, environment: Literal['test', 'live']):
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > 1_048_576:
            return PlainTextResponse('failure', 413)
        body.extend(chunk)
    accepted = await run_in_threadpool(
        payments.callback, channel, environment, bytes(body), request.headers.get('stripe-signature', '')
    )
    return PlainTextResponse('success' if accepted else 'failure', 200 if accepted else 400)


@admin.get('/settings')
def settings(service: Admin):
    with database_connection() as db:
        return catalog.catalog(db)


@admin.put('/settings')
def save_settings(service: Admin, body: Settings):
    with database_connection(write=True) as db:
        return catalog.update_settings(db, service.user_id, body)


# Search text can contain receipts or account identifiers. The UI sends it
# in the POST body so it stays out of URLs and reverse-proxy access logs.
@admin.post('/orders/search')
@admin.get('/orders')
def admin_orders(
    service: Admin,
    page: Page = 1,
    page_size: Size = 50,
    q: str | None = None,
    search: Search | None = None,
    amount_minor: int | None = None,
    start: date | None = None,
    end: date | None = None,
    payment_status: str | None = None,
    channel: Channel | None = None,
    user_id: str | None = None,
    project_id: str | None = None,
):
    with database_connection() as db:
        return orders.list_orders(
            db,
            None,
            page,
            page_size,
            q=search.q if search else q,
            amount_minor=amount_minor,
            user_id=user_id,
            project_id=project_id,
            start=reporting.midnight(start),
            end=reporting.exclusive_end(end),
            payment_status=payment_status,
            channel=channel,
        )


@admin.get('/orders/{identifier}/audit')
def history(service: Admin, identifier: str):
    with database_connection() as db:
        order = orders.lookup(db, identifier)
        return {
            'items': [
                dict(r, placeholder=order['environment'] == 'placeholder')
                for r in db.execute(
                    """SELECT actor_id,action,reason,transaction_id,created_at,
                    (SELECT email FROM users WHERE id=billing_audit.actor_id) AS actor_email FROM billing_audit
            WHERE order_id=%s ORDER BY created_at DESC,id DESC""",
                    (identifier,),
                )
            ]
        }


@admin.post('/orders/{identifier}/{action}')
def manage_order(
    service: Admin,
    identifier: str,
    action: Literal['verify', 'reject', 'unmatched', 'restore', 'reference', 'retry', 'query'],
    body: ReviewOperation,
):
    return payments.action_for(identifier, service.user_id, action, body, admin=True)


@admin.post('/users/search')
@admin.get('/users')
def billing_users(
    service: Admin, page: Page = 1, page_size: Size = 50, q: str = '', search: Search | None = None
):
    q = search.q if search else q
    with database_connection() as db:
        return orders.page_rows(
            db,
            "u.id AS user_id,u.email AS username,e.user_id IS NOT NULL AS exempt",
            """users u LEFT JOIN billing_exemptions e ON u.id=e.user_id
            WHERE u.role='customer' AND strpos(lower(u.email||' '||u.id),lower(%s))>0""",
            (q,),
            'u.email',
            page,
            page_size,
        )


@admin.put('/users/{user_id}')
def set_exempt(service: Admin, user_id: str, body: Exemption):
    with database_connection(write=True) as db:
        if not db.execute("SELECT id FROM users WHERE id=%s AND role='customer'", (user_id,)).fetchone():
            raise catalog.missing()
        if body.expected_exempt is not None and body.expected_exempt != catalog.is_exempt(db, user_id):
            raise StorageError('billing_state_changed', '免付费资格已变更，请刷新后重新核对。', 409)
        if body.exempt:
            db.execute(
                'INSERT INTO billing_exemptions(user_id) VALUES (%s) ON CONFLICT DO NOTHING', (user_id,)
            )
        else:
            db.execute('DELETE FROM billing_exemptions WHERE user_id=%s', (user_id,))
        catalog.audit(
            db, service.user_id, 'exempt' if body.exempt else 'revoke', user_id=user_id, reason=body.reason
        )
        return {'user_id': user_id, 'exempt': body.exempt}


@admin.post('/projects/search')
@admin.get('/projects')
def billing_projects(
    service: Admin, page: Page = 1, page_size: Size = 50, q: str = '', user_id: str | None = None,
    search: Search | None = None,
):
    q = search.q if search else q
    with database_connection() as db:
        return orders.page_rows(
            db,
            "b.*,u.email AS username,p.name AS project_name",
            """billing_projects b JOIN projects p ON p.id=b.project_id LEFT JOIN users u ON u.id=b.user_id
            WHERE strpos(lower(concat_ws(' ',p.name,p.id,u.email,b.user_id)),lower(%s))>0"""
            + (' AND b.user_id=%s' if user_id else ''),
            (q, user_id) if user_id else (q,),
            'p.created_at DESC,p.id',
            page,
            page_size,
        )


@admin.post('/projects/{project_id}/{action}')
def manage_project(
    service: Admin,
    project_id: str,
    action: Literal['freeze', 'unfreeze', 'adjust'],
    body: Adjustment,
    key: Annotated[str | None, Header(alias='Idempotency-Key')] = None,
):
    with database_connection(write=True) as db:
        fulfillment.change_project(
            db, project_id, service.user_id, action, body.reason, body.delta_micro_usd, key,
            expected_frozen=body.expected_frozen,
        )
        return {'project_id': project_id}


@admin.get('/projects/{project_id}/ledger')
def ledger(service: Admin, project_id: str, page: Page = 1, page_size: Size = 50):
    with database_connection() as db:
        return orders.page_rows(
            db,
            """order_id,delta_micro_usd,reason,actor_id,created_at,
            (SELECT email FROM users WHERE id=billing_ledger.actor_id) AS actor_email""",
            'billing_ledger WHERE project_id=%s',
            (project_id,),
            'created_at DESC,id',
            page,
            page_size,
        )


@admin.get('/stats')
def business_stats(
    service: Admin,
    period: Literal['day', 'month', 'all'] = 'all',
    day: Annotated[date | None, Query(alias='date')] = None,
    project_id: str | None = None,
):
    with database_connection() as db:
        return reporting.statistics(db, period, day, project_id)


@admin.get('/prices')
def prices(service: Admin):
    with database_connection() as db:
        return {'items': costs.list_prices(db)}


@admin.post('/prices')
def set_price(service: Admin, body: dict):
    with database_connection(write=True) as db:
        return costs.save_price(db, service.user_id, body)


@admin.get('/usage')
def usage(
    service: Admin,
    page: Page = 1,
    page_size: Size = 50,
    user_id: str | None = None,
    project_id: str | None = None,
):
    with database_connection() as db:
        totals = costs.usage_totals(db, user_id=user_id, project_id=project_id)
        items = costs.usage_details(
            db, user_id=user_id, project_id=project_id, limit=page_size, offset=(page - 1) * page_size
        )
        return dict(items=items, total=totals['call_count'], page=page, page_size=page_size, usage=totals)


@admin.post('/usage/{call_id}/reconcile')
def reconcile(service: Admin, call_id: str, body: dict):
    with database_connection() as db:
        row = db.execute('SELECT user_id FROM model_calls WHERE id=%s', (call_id,)).fetchone()
        if not row:
            raise catalog.missing()
    return ModelReconciliationService(row['user_id']).reconcile(call_id, body | {'operator': service.user_id})


@admin.get('/audit')
def audit_trail(
    service: Admin,
    user_id: str | None = None,
    project_id: str | None = None,
    page: Page = 1,
    page_size: Size = 50,
):
    source = 'billing_audit WHERE true'
    params = []
    for key, value in (('user_id', user_id), ('project_id', project_id)):
        if value:
            source += ' AND ' + key + '=%s'
            params.append(value)
    with database_connection() as db:
        return orders.page_rows(
            db,
            """actor_id,action,reason,transaction_id,order_id,project_id,user_id,created_at,
            (SELECT email FROM users WHERE id=billing_audit.actor_id) AS actor_email,
            (SELECT email FROM users WHERE id=billing_audit.user_id) AS user_email,
            (SELECT name FROM projects WHERE id=billing_audit.project_id) AS project_name,
            EXISTS(SELECT FROM billing_orders o WHERE o.id=billing_audit.order_id
            AND o.environment='placeholder') AS placeholder""",
            source,
            tuple(params),
            'created_at DESC,id DESC',
            page,
            page_size,
        )
