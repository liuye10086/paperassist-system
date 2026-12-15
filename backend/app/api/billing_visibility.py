"""Keep internal model accounting out of non-administrator JSON projections.

The original signed writing bundle stays in storage. Buyers review the same external
material without the token ceiling, so that preview has its own verifiable digest.
"""

import hashlib
import json
import re

_PRIVATE = frozenset(
    {
        'price_snapshot',
        'provider_usage',
        'input_token_allowance',
        'estimated_run_cost_usd',
        'max_input_allowance',
        'protocol_allowance',
        'tool_price',
        'token_usage',
        'input_token_limit',
        'price_version',
    }
)
_MARKER = re.compile(
    rb'"(?:[a-z_]*micro_usd[a-z_]*|[a-z_]*_tokens(?:_details)?|price|wire_json|'
    + b'usage_status|' + b'|'.join(name.encode() for name in sorted(_PRIVATE))
    + rb')"\s*:'
)


def public_model_data(value):
    if isinstance(value, list):
        return [public_model_data(item) for item in value]
    if not isinstance(value, dict):
        return value
    result = {}
    for key, item in value.items():
        if key in _PRIVATE or 'micro_usd' in key or key.endswith(('_tokens', '_tokens_details')):
            continue
        if key == 'usage' and 'model' in value and 'usage_status' in value:
            continue
        if key == 'price' and isinstance(item, dict) and ('model' in value or 'version' in item):
            continue
        result[key] = public_model_data(item)
    wire = result.get('wire_json')
    if isinstance(wire, str) and {'wire_sha256', 'wire_bytes', 'bundle_sha256'} <= result.keys():
        try:
            payload = json.loads(wire)
        except ValueError:
            return result
        if isinstance(payload, dict) and 'max_output_tokens' in payload:
            limit = payload.pop('max_output_tokens')
            # Single-response thesis templates repeat the ceiling in the system
            # instructions. Preserve the author's input verbatim, including numbers.
            if isinstance(payload.get('instructions'), str):
                payload['instructions'] = payload['instructions'].replace(
                    f'This single response has {limit} output tokens for all prose, numeric bindings, citations and JSON.',
                    'Use this single response for all prose, numeric bindings, citations and JSON.',
                    1,
                )
            preview = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()
            result.update(
                wire_json=preview.decode(),
                wire_bytes=len(preview),
                wire_sha256=hashlib.sha256(preview).hexdigest(),
            )
    return result


class BillingVisibility:
    """Apply once after FastAPI response validation, leaving streams and file assets untouched."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        user = scope.get('state', {}).get('user')
        if scope['type'] != 'http' or not user or user['role'] == 'admin':
            return await self.app(scope, receive, send)
        start = None
        chunks = []

        async def project(message):
            nonlocal start
            if message['type'] == 'http.response.start':
                headers = dict(message['headers'])
                if (
                    headers.get(b'content-type', b'').split(b';')[0] == b'application/json'
                    and b'content-disposition' not in headers
                ):
                    start = message
                    return
            elif message['type'] == 'http.response.body' and start is not None:
                chunks.append(message.get('body', b''))
                if message.get('more_body'):
                    return
                body = b''.join(chunks)
                if _MARKER.search(body):
                    body = json.dumps(
                        public_model_data(json.loads(body)),
                        ensure_ascii=False,
                        separators=(',', ':'),
                        allow_nan=False,
                    ).encode()
                    headers = [(k, v) for k, v in start['headers'] if k not in (b'content-length', b'etag')]
                    start = {**start, 'headers': headers + [(b'content-length', str(len(body)).encode())]}
                await send(start)
                start = None
                message = {**message, 'body': body}
            await send(message)

        await self.app(scope, receive, project)
