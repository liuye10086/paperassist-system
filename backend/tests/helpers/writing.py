"""Compare the non-admin material preview with the immutable provider payload."""
import hashlib
import json

from app.db.database import database_connection


def frozen_writing_bundle(preview):
    with database_connection() as db:
        stored = db.execute(
            "SELECT bundle_json FROM manuscript_writing_bundles WHERE id=%s AND bundle_sha256=%s",
            (preview["id"], preview["bundle_sha256"]),
        ).fetchone()["bundle_json"]
    wire = json.loads(stored["wire_json"])
    limit = wire.pop('max_output_tokens')
    assert limit > 0
    if isinstance(wire.get('instructions'), str):
        wire['instructions'] = wire['instructions'].replace(
            f'This single response has {limit} output tokens for all prose, numeric bindings, citations and JSON.',
            'Use this single response for all prose, numeric bindings, citations and JSON.', 1)
        assert ' output tokens for all prose' not in wire['instructions']
    assert json.loads(preview["wire_json"]) == wire
    assert hashlib.sha256(preview["wire_json"].encode()).hexdigest() == preview["wire_sha256"]
    assert "reserved_micro_usd" not in preview and "input_token_allowance" not in preview
    return stored
