"""Admission for individual 4 MiB snapshot columns shared by research and delivery."""
from psycopg.types.json import Jsonb


def jsonb_limit_exceeded(db, *values):
    # jsonb::text uses PostgreSQL's own whitespace and number formatting.
    # Check every JSON column in a single trip before a constraint can abort the transaction.
    params = tuple(Jsonb(value) for value in values if isinstance(value, (dict, list)))
    if not params:
        return False
    lengths = ','.join(['octet_length(%s::jsonb::text)'] * len(params))
    return db.execute(f'SELECT greatest({lengths}) AS bytes', params).fetchone()['bytes'] > 4 * 1024 * 1024
