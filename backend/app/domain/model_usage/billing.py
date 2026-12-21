"""Admin price history and read models over the existing usage ledger."""
from collections import defaultdict
from datetime import timezone
from uuid import uuid4

from psycopg.types.json import Jsonb
from pydantic import ValidationError

from app.core.exceptions import StorageError
from app.domain.model_usage.accounting import tool_applicable, tool_only_failure
from app.domain.model_usage.contracts import MAX_MICRO_USD, PriceSnapshot
from app.domain.model_usage.provenance import PROVENANCE_MARKERS_JOIN, public_provider_provenance
from app.domain.model_usage.sol_policy import ADMIN_STANDARD_PRICE_PREFIX, standard_price


def list_prices(db):
    """Return current overrides, with the installed rate and other observed policy prices as defaults."""
    installed = standard_price().model_dump()
    result = {installed['model']: dict(installed, tool_micro_usd=None)}
    for row in db.execute("""SELECT DISTINCT ON (model) model,price_snapshot FROM model_calls
                             ORDER BY model,created_at DESC,id DESC"""):
        try:
            snapshot = PriceSnapshot.model_validate(row['price_snapshot'])
        except ValidationError:
            continue  # A historical call may not carry a usable policy.
        if snapshot.model == row['model']:
            result.setdefault(snapshot.model, dict(snapshot.model_dump(), tool_micro_usd=None))
    for row in db.execute("""SELECT DISTINCT ON (model) model,price_snapshot,tool_micro_usd
                             FROM billing_model_prices ORDER BY model,created_at DESC,version DESC"""):
        result[row['model']] = dict(row['price_snapshot'], tool_micro_usd=row['tool_micro_usd'])
    return [result[name] for name in sorted(result)]


def save_price(db, actor_id, data):
    from app.domain.admin_operations import require_identity
    require_identity(db, actor_id)
    try:
        fields = dict(data)
        tool = fields.pop('tool_micro_usd', None)
        if tool is not None and (type(tool) is not int or not 0 <= tool <= MAX_MICRO_USD):
            raise ValueError('Invalid tool price.')
        fields['version'] = ADMIN_STANDARD_PRICE_PREFIX + uuid4().hex
        price = PriceSnapshot.model_validate(fields)
    except (TypeError, ValueError, ValidationError) as error:
        raise StorageError('billing_price_invalid', '请核对模型名称及以微美元填写的模型和工具单价。', 422) from error
    snapshot = price.model_dump()
    db.execute("""INSERT INTO billing_model_prices(version,model,price_snapshot,tool_micro_usd,actor_id)
                  VALUES (%s,%s,%s,%s,%s)""", (price.version, price.model, Jsonb(snapshot), tool, actor_id))
    return dict(snapshot, tool_micro_usd=tool)


def call_price(db, policy):
    """The signed execution policy stays unchanged. A new call freezes the current accounting rates."""
    row = db.execute("""SELECT price_snapshot,tool_micro_usd FROM billing_model_prices
        WHERE model=%s ORDER BY created_at DESC,version DESC LIMIT 1""", (policy.model,)).fetchone()
    if row is None:
        return policy.price, None
    return PriceSnapshot.model_validate(row['price_snapshot']), row['tool_micro_usd'] if policy.tools else None


def cost_projection(call):
    """Value each component once, preferring verified evidence, including an explicit zero."""
    token, tool = call.get('actual_token_micro_usd'), call.get('actual_tool_micro_usd')
    tools = tool_applicable(call)
    if token is None and tool_only_failure(call):
        token = 0  # The request was never sent. Do not invent a token receipt in model_calls.
    if token is not None and (not tools or tool is not None):
        return token + (tool or 0), 'actual'
    if token is None:
        token = call.get('billing_token_estimate_micro_usd')
    if token is None:
        token = call.get('historical_token_micro_usd')
    if tool is None:
        tool = call.get('billing_tool_estimate_micro_usd') if tools else 0
    if token is None and call['usage_status'] == 'estimated' and call['estimated_cost_micro_usd'] is not None:
        # Some pre-cutover observations have only a combined amount. Never add a tool twice.
        if not tools or call.get('actual_tool_micro_usd') is None:
            return call['estimated_cost_micro_usd'], 'estimated'
    partial = call.get('actual_token_micro_usd') is None and (call.get('provider_state') or {}).get('billing_token_pending')
    status = 'pending' if token is None or tool is None or partial else 'estimated'
    return (token or 0) + (tool or 0), status


def _usage_rows(db, *, project_id, user_id, start, end, live_only, details=False, limit=None, offset=0):
    from app.domain.admin_operations import bounds, filtered_time
    from app.domain.admin_usage import token_projection
    start, end = bounds(start, end)
    clauses = ["c.status NOT IN ('reserved','released')"]
    values = []
    for field, value in (('project_id', project_id), ('user_id', user_id)):
        if value is not None:
            clauses.append('c.' + field + '=%s')
            values.append(value)
    filtered_time(clauses, values, 'c.created_at', start, end)
    observation = """(SELECT e.provider_usage FROM (
            SELECT DISTINCT ON (event_digest) provider_usage,created_at,id FROM usage_events
            WHERE call_id=c.id AND event_type='observation'
            ORDER BY event_digest,created_at,id) e
            ORDER BY e.created_at DESC,e.id DESC LIMIT 1)""" if details else 'NULL'
    pagination = ''
    if details and not live_only:
        pagination = 'LIMIT %s OFFSET %s'
        values.extend((limit, offset))
    # Project only provenance markers. A chapter task can otherwise deserialize its
    # entire manuscript once per call when the administrator requests totals.
    projection = 'NULL'
    markers = ''
    if details or live_only:
        markers = PROVENANCE_MARKERS_JOIN
        projection = 'to_jsonb(flags)'
    order = 'ORDER BY c.created_at DESC,c.id DESC' if details else ''
    labels = """(SELECT name FROM projects WHERE id=c.project_id) AS project_name,
            (SELECT email FROM users WHERE id=c.user_id) AS user_email,
            (SELECT email FROM users WHERE id=b.actor_id) AS actor_email,""" if details else ''
    rows = db.execute(f"""SELECT c.*,t.task_type,t.workflow_version,t.status AS task_status,
            {labels}
            {projection} AS input_snapshot,
            b.actor_id, e.reason,COALESCE(e.charged_micro_usd,0) AS charged_micro_usd,
            CASE WHEN c.billing_token_estimate_micro_usd IS NULL AND c.actual_token_micro_usd IS NULL
                AND c.usage_status='pending' AND c.policy_snapshot->'tools' ? 'code_interpreter'
                THEN (SELECT u.estimated_cost_micro_usd FROM usage_events u
                    WHERE u.call_id=c.id AND u.event_type='observation' AND u.reason_code='tool_cost_unknown'
                    ORDER BY u.created_at DESC,u.id DESC LIMIT 1)
            END AS historical_token_micro_usd,
            {observation} AS provider_usage
        FROM model_calls c JOIN tasks t ON t.id=c.task_id AND t.project_id=c.project_id AND t.user_id=c.user_id
        {markers}
        LEFT JOIN billing_tasks b ON b.task_id=c.task_id
        LEFT JOIN LATERAL (SELECT reason,charged_micro_usd FROM billing_usage_events
            WHERE call_id=c.id ORDER BY revision DESC LIMIT 1) e ON TRUE
        WHERE {' AND '.join(clauses)} {order} {pagination}""", tuple(values))
    for row in rows:
        origin = public_provider_provenance(row) if details or live_only else None
        if live_only and origin != 'openai_live':
            continue
        amount, state = cost_projection(row)
        charged = row['charged_micro_usd']
        result = dict(project_id=row['project_id'], created_at=row['created_at'],
                      cost_micro_usd=amount, charged_micro_usd=charged,
                      platform_micro_usd=amount - charged, cost_status=state)
        if details:
            usage = row['provider_usage'] or {}
            tokens = token_projection(usage)
            info = usage.get('input_tokens_details')
            cached = info.get('cached_tokens') if isinstance(info, dict) else None
            if type(cached) is not int or tokens['input_tokens'] is None or not 0 <= cached <= tokens['input_tokens']:
                cached = None
            fields = ('user_id', 'user_email', 'project_name', 'task_id', 'task_type', 'actor_id', 'actor_email', 'model', 'status',
                      'task_status', 'price_snapshot', 'estimated_cost_micro_usd',
                      'actual_token_micro_usd', 'actual_tool_micro_usd')
            result.update({field: row[field] for field in fields})
            result.update(call_id=row['id'], provider_object_id=row['provider_response_id'],
                          tool_object_id=(row.get('provider_state') or {}).get('container_id'),
                          expected_revision=row['reconciliation_revision'], provider_provenance=origin or 'unknown',
                          input_tokens=tokens['input_tokens'], cached_input_tokens=cached,
                          output_tokens=tokens['output_tokens'], tool_micro_usd=row['billing_tool_micro_usd'],
                          reason=row['reason'] or ('free' if not row['actor_id'] else 'running'))
        yield result


def usage_details(db, *, project_id=None, user_id=None, start=None, end=None, live_only=False, limit=100, offset=0):
    from itertools import islice
    rows = _usage_rows(db, project_id=project_id, user_id=user_id, start=start, end=end,
                       live_only=live_only, details=True, limit=limit, offset=offset)
    return list(islice(rows, offset, offset + limit)) if live_only else list(rows)


_COUNTS = ('pending_count', 'estimated_count', 'actual_count')
_DAILY_FIELDS = ('cost_micro_usd', 'charged_micro_usd', *_COUNTS)


def _empty_day():
    return dict.fromkeys(_DAILY_FIELDS, 0)


def _accumulate(totals, row):
    totals[row['cost_status'] + '_count'] += 1
    totals['cost_micro_usd'] += row['cost_micro_usd']
    totals['charged_micro_usd'] += row['charged_micro_usd']


def archive_user_costs(db, user_id):
    """Run once inside account erasure, before deleting the user's projects and call history."""
    days = defaultdict(_empty_day)
    for row in _usage_rows(db, project_id=None, user_id=user_id, start=None, end=None, live_only=True):
        day = row['created_at'].astimezone(timezone.utc).date()
        _accumulate(days[row['project_id'], day], row)
    for (project, day), totals in days.items():
        db.execute("""INSERT INTO billing_closed_costs
            (project_id,usage_day,cost_micro_usd,charged_micro_usd,pending_count,estimated_count,actual_count)
            VALUES (%s,%s,%s,%s,%s,%s,%s)""", (project, day, *(totals[key] for key in _DAILY_FIELDS)))


def _add_closed_days(db, totals, project_id, start, end):
    # Business reports use UTC day boundaries. Do not assign a whole archived
    # day to a narrower interval when the original timestamps no longer exist.
    clauses, values = ['true'], []
    if project_id is not None:
        clauses.append('project_id=%s')
        values.append(project_id)
    if start:
        clauses.append('usage_day >= %s')
        values.append(start.astimezone(timezone.utc).replace(tzinfo=None))
    if end:
        clauses.append('usage_day < %s')
        values.append(end.astimezone(timezone.utc).date())
    columns = ','.join(f'sum({key}) AS {key}' for key in _DAILY_FIELDS)
    aggregate = db.execute(f"SELECT {columns} FROM billing_closed_costs WHERE {' AND '.join(clauses)}",
                           tuple(values)).fetchone()
    for key in _DAILY_FIELDS:
        totals[key] += int(aggregate[key] or 0)


def usage_totals(db, *, project_id=None, user_id=None, start=None, end=None, live_only=False):
    totals = _empty_day()
    for row in _usage_rows(db, project_id=project_id, user_id=user_id, start=start, end=end, live_only=live_only):
        _accumulate(totals, row)
    if live_only and user_id is None:
        _add_closed_days(db, totals, project_id, start, end)
    return dict(totals, call_count=sum(totals[key] for key in _COUNTS),
                platform_micro_usd=totals['cost_micro_usd'] - totals['charged_micro_usd'])
