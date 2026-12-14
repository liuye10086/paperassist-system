"""Read-only persisted-contract audit; never emits business values or exceptions.

JSON and time validation is application-side: legacy TEXT / DOUBLE PRECISION
columns have no database JSON/time CHECK. Cross-resource run consistency likewise
has single-column foreign keys only; this audit detects that compatibility gap.
"""
import json
import math
import re
import sys
from datetime import datetime, timedelta
from sqlalchemy import inspect, select, CheckConstraint, DateTime, Text, UniqueConstraint, Integer, Float
from sqlalchemy.dialects.postgresql import DOUBLE_PRECISION, dialect as postgresql_dialect
from sqlalchemy.sql.elements import ClauseElement, TextClause
from app.db.schema import metadata
from app.db.database import SCHEMA_HEAD, database_connection, get_database_config


def _finite_json_float(value):
    number = float(value)
    if not math.isfinite(number):
        raise ValueError('nonfinite JSON number')
    return number


def valid_json(value):
    try:
        json.loads(value, parse_float=_finite_json_float, parse_constant=lambda _: (_ for _ in ()).throw(ValueError()))
        return True
    except (ValueError, TypeError, RecursionError):
        return False


def valid_timestamp(value):
    if not isinstance(value, str) or not re.fullmatch(r'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)', value):
        return False
    try:
        parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
        return parsed.utcoffset() == timedelta(0)
    except ValueError:
        return False


def valid_numeric_time(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def valid_datetime(value):
    return isinstance(value, datetime) and value.tzinfo is not None and value.utcoffset() is not None


def _check_signature(value, dialect=None):
    # PostgreSQL rewrites IN lists to = ANY (ARRAY[]) and adds explicit casts.
    if isinstance(value, ClauseElement) and not isinstance(value, TextClause):
        value = value.compile(dialect=dialect or postgresql_dialect(),
                              compile_kwargs={'include_table': False, 'literal_binds': True})
    parts = re.split(r"('(?:''|[^'])*')", str(value))
    # pg_get_constraintdef prints wide integer constants as quoted int8 values.
    # Only fold constants whose unquoted SQL spelling also has type bigint.
    for index in range(1, len(parts), 2):
        integer = re.fullmatch(r"'(-?[1-9][0-9]{0,18})'", parts[index])
        cast = re.match(r'^::bigint\b', parts[index+1], re.I)
        if integer and cast:
            number = int(integer[1])
            if -(2**63) <= number < 2**63 and not -(2**31) <= number < 2**31:
                parts[index] = str(number)
                parts[index+1] = parts[index+1][cast.end():]
    for index in range(0, len(parts), 2):
        # PostgreSQL quotes the lower-case column position before comparison.
        syntax = re.sub(r'(?<![\w"])"position"(?=\s*(?:[<>=]|(?i:\bbetween\b)))', 'position', parts[index]).lower()
        syntax = re.sub(r'::(?:text|character varying|integer|bigint|double precision)', '', syntax)
        syntax = re.sub(r'\btrim\(\s*both\s+from\s+([a-z_][a-z_0-9]*)\s*\)', r'trim(\1)', syntax)
        parts[index] = syntax
    # Only expand the known deterministic scalar forms. Match quoted strings
    # separately so a literal containing SQL-looking text stays untouched.
    identifier = r'[a-z_][a-z_0-9]*'
    quoted = r"'(?:''|[^'])*'"
    argument = rf'(?:btrim\s*\(\s*{identifier}\s*\)|{identifier})'
    array_length = rf'jsonb_array_length\s*\(\s*{identifier}\s*->\s*{quoted}\s*\)'
    scalar = rf'(?:length\s*\(\s*{argument}\s*\)|{array_length}|{identifier})'
    between = rf'{quoted}|"(?:[^"]|"")*"|\b({scalar})\s+between\s+(-?\d+)\s+and\s+(-?\d+)\b'
    expression = re.sub(between, lambda m: f'({m[1]}>={m[2]} and {m[1]}<={m[3]})' if m[1] else m[0],
                        ''.join(parts).strip())
    return _boolean_check_signature(expression)


def _boolean_check_signature(expression):
    """Preserve AND/OR precedence while ignoring redundant same-operator groups.

    This compares local CHECK text; it never evaluates SQL. Literal contents
    and scalar leaves retain the existing normalization. Boolean text inside
    an opaque function/CASE leaf keeps its parentheses conservatively.
    """
    token_pattern=r"'(?:''|[^'])*'|[()\[\]]|\b(?:and|or)\b"
    def tokens(value):
        return re.finditer(token_pattern,value)
    # Only a pair enclosing the entire expression is redundant here.
    while expression.startswith('('):
        depth=0;closing=None
        for token in tokens(expression):
            word=token.group()
            if word=='(':depth+=1
            elif word==')':
                depth-=1
                if depth==0:
                    closing=token.end();break
        if closing!=len(expression):break
        expression=expression[1:-1].strip()
    # OR has lower precedence. Splitting only at depth zero preserves mixed
    # groups; flattening the same operator accepts PostgreSQL's associative form.
    for operator in ('or','and'):
        depth=0;start=0;children=[]
        for token in tokens(expression):
            word=token.group()
            if word in ('(','['):depth+=1
            elif word in (')',']'):depth-=1
            elif depth==0 and word==operator:
                children.append(expression[start:token.start()].strip());start=token.end()
        if children:
            children.append(expression[start:].strip())
            result=[]
            for child in children:
                node=_boolean_check_signature(child)
                result.extend(node[1:] if node[0]==operator else [node])
            return (operator,*result)
    # IS TRUE changes nullable CHECK behavior. Keep it as a semantic wrapper,
    # recursively normalizing only the grouping of the wrapped boolean operand.
    truth_test=re.fullmatch(r'(.+)\s+is\s+true',expression,re.DOTALL)
    if truth_test:
        return ('is_true',_boolean_check_signature(truth_test[1].strip()))
    opaque_boolean=any(token.group() in ('and','or') for token in tokens(expression))
    parts=re.split(r"('(?:''|[^'])*')",expression)
    for index in range(0,len(parts),2):
        syntax=parts[index]
        if not opaque_boolean:
            syntax=re.sub(r'=\s*any\s*\(\s*array\[',' in (',syntax)
        parts[index]=re.sub(r'\s+' if opaque_boolean else r'[\s()\[\]]','',syntax)
    return ('atom', ''.join(parts))


def _defaults_match(db, table, expected, actual, expected_default):
    actual_default=actual.get('default')
    if actual_default is None and expected_default is None:
        return True
    if actual_default is not None and expected_default is not None:
        if _check_signature(actual_default)==_check_signature(expected_default):
            return True
        # PG folds quoted integer defaults to the same typed numeric constant.
        # Do not normalize expressions, strings on text columns, or other values.
        if isinstance(expected.type,Integer):
            def integer_constant(value):
                match=re.fullmatch(r"\s*(?:'(-?\d+)'|(-?\d+))(?:::(?:integer|bigint|smallint))?\s*",str(value))
                return int(match[1] or match[2]) if match else None
            left,right=integer_constant(actual_default),integer_constant(expected_default)
            return left is not None and right is not None and left==right
        return False
    # SERIAL is SQLAlchemy's implicit integer primary-key default. Verify the
    # reflected nextval names the sequence actually owned by this exact column;
    # another table's sequence or an arbitrary numeric default is real drift.
    if (expected_default is None and table._autoincrement_column is expected
            and expected.identity is None and isinstance(expected.type,Integer) and actual.get('autoincrement')):
        match=re.fullmatch(r"nextval\('([^']+)'::regclass\)",actual_default or '')
        if match:
            quote=db.raw_connection.dialect.identifier_preparer.quote
            qualified=quote(db.config.schema)+'.'+quote(table.name)
            owned=db.execute('SELECT pg_catalog.pg_get_serial_sequence(%s,%s) AS name',(qualified,expected.name)).fetchone()['name']
            return bool(owned and db.execute('SELECT pg_catalog.to_regclass(%s)=pg_catalog.to_regclass(%s) AS same',
                (owned,match[1])).fetchone()['same'])
    return False


def _persisted_validator(column):
    if column.name.endswith('_json') and isinstance(column.type, Text):
        return valid_json
    if isinstance(column.type, (DOUBLE_PRECISION, Float)):
        return valid_numeric_time
    if isinstance(column.type, DateTime):
        return valid_datetime
    if column.name.endswith('_at'):
        return valid_timestamp
    return None


def _column_checks(db, table):
    fields = [(c, validator) for c in table.columns if (validator := _persisted_validator(c))]
    if not fields:
        return
    # Read all audited columns in the same snapshot. Stream large legacy text
    # rather than building a result set in client memory for each column.
    invalid = [0] * len(fields)
    total = 0
    statement = select(*(column for column, _ in fields)).execution_options(yield_per=128)
    with db.raw_connection.execute(statement) as rows:
        for row in rows:
            total += 1
            for index, value in enumerate(row):
                if value is not None and not fields[index][1](value):
                    invalid[index] += 1
    for (column, _), count in zip(fields, invalid):
        yield {'table': table.name, 'column': column.name, 'rows': total, 'invalid': count}


def audit_database(db):
    schema = db.config.schema
    inspector = inspect(db.raw_connection)
    issues = []
    def issue(table, kind):
        issues.append({'table': table, 'kind': kind})
    persisted_tables = set(inspector.get_table_names(schema=schema))
    if 'alembic_version' not in persisted_tables:
        issue('alembic_version', 'version')
    else:
        versions = db.execute('SELECT version_num FROM alembic_version').fetchall()
        if len(versions) != 1 or versions[0]['version_num'] != SCHEMA_HEAD:
            issue('alembic_version', 'version')
    tables = persisted_tables - {'alembic_version'}
    for table_name in sorted(tables.symmetric_difference(metadata.tables)):
        issue(table_name, 'table')
    # Reflect the schema in batches, including objects missing from metadata.
    columns = inspector.get_multi_columns(schema=schema)
    primary_keys = inspector.get_multi_pk_constraint(schema=schema)
    foreign_keys = inspector.get_multi_foreign_keys(schema=schema)
    uniques = inspector.get_multi_unique_constraints(schema=schema)
    constraints = inspector.get_multi_check_constraints(schema=schema)
    indexes = inspector.get_multi_indexes(schema=schema)
    for table in metadata.sorted_tables:
        if table.name not in tables:
            continue
        key = (schema, table.name)
        actual = {c['name']: c for c in columns[key]}
        expected = {c.name: c for c in table.columns}
        for name in sorted(set(actual) | set(expected)):
            if name not in actual or name not in expected:
                issue(table.name, 'column:' + name)
                continue
            a, e = actual[name], expected[name]
            expected_default = str(e.server_default.arg) if e.server_default is not None and hasattr(e.server_default, 'arg') else None
            if expected_default is not None and isinstance(e.server_default.arg, str):
                expected_default = "'" + expected_default.replace("'", "''") + "'"
            defaults_match = _defaults_match(db,table,e,a,expected_default)
            identities_match = bool(a.get('identity')) == (e.identity is not None)
            if identities_match and e.identity is not None:
                identities_match = a['identity']['always'] == e.identity.always
            if str(a['type'].compile(dialect=db.raw_connection.dialect)) != str(e.type.compile(dialect=db.raw_connection.dialect)) or a['nullable'] != e.nullable or not defaults_match or not identities_match:
                issue(table.name, 'column:' + name)
        if primary_keys[key]['constrained_columns'] != [c.name for c in table.primary_key]:
            issue(table.name, 'primary_key')
        afk = {(tuple(f['constrained_columns']), f['referred_table'], tuple(f['referred_columns']), f.get('referred_schema'), tuple(sorted(f.get('options', {}).items()))) for f in foreign_keys[key]}
        efk = {(tuple(c.parent.name for c in f.elements), f.elements[0].column.table.name, tuple(c.column.name for c in f.elements), schema, tuple(sorted({k: getattr(f, k) for k in ('onupdate', 'ondelete', 'deferrable', 'initially', 'match') if getattr(f, k) is not None}.items()))) for f in table.foreign_key_constraints}
        if afk != efk:
            issue(table.name, 'foreign_key')
        au = {tuple(u['column_names']) for u in uniques[key]}
        eu = {tuple(c.name for c in u.columns) for u in table.constraints if isinstance(u, UniqueConstraint)}
        if au != eu:
            issue(table.name, 'unique')
        ac = {c['name']: _check_signature(c['sqltext']) for c in constraints[key]}
        ec = {c.name: _check_signature(c.sqltext) for c in table.constraints if isinstance(c, CheckConstraint)}
        if ac != ec:
            issue(table.name, 'check')
        ai = {i['name']: i for i in indexes[key] if not i.get('duplicates_constraint')}
        ei = {i.name: i for i in table.indexes}
        for name in sorted(set(ai) | set(ei)):
            if name not in ai or name not in ei:
                issue(table.name, 'index:' + name)
                continue
            expressions = [str(e.compile(dialect=db.raw_connection.dialect)).split('.')[-1] for e in ei[name].expressions]
            expected_columns = [e.split()[0] for e in expressions]
            expected_sort = {e.split()[0]: ('desc',) for e in expressions if e.endswith(' DESC')}
            actual_sort = {k: tuple(v) for k, v in ai[name].get('column_sorting', {}).items()}
            actual_where = ai[name].get('dialect_options', {}).get('postgresql_where')
            expected_where = ei[name].dialect_options['postgresql'].get('where')
            where_matches = ((actual_where is None and expected_where is None) or
                             (actual_where is not None and expected_where is not None and
                              _check_signature(actual_where) == _check_signature(expected_where, db.raw_connection.dialect)))
            if ai[name]['column_names'] != expected_columns or actual_sort != expected_sort or bool(ai[name]['unique']) != ei[name].unique or not where_matches:
                issue(table.name, 'index:' + name)
    for row in db.execute('''SELECT t.relname AS table_name, i.relname AS index_name, x.indisvalid, x.indisready
        FROM pg_catalog.pg_index x JOIN pg_catalog.pg_class i ON i.oid=x.indexrelid
        JOIN pg_catalog.pg_class t ON t.oid=x.indrelid JOIN pg_catalog.pg_namespace n ON n.oid=t.relnamespace
        WHERE n.nspname=%s''', (schema,)):
        if not row['indisvalid'] or not row['indisready']:
            issue(row['table_name'], 'index_state:' + row['index_name'])
    # Matching text is insufficient: NOT VALID constraints permit invalid old rows.
    for row in db.execute('''SELECT t.relname AS table_name, c.conname AS constraint_name
        FROM pg_catalog.pg_constraint c
        JOIN pg_catalog.pg_class t ON t.oid=c.conrelid
        JOIN pg_catalog.pg_namespace n ON n.oid=t.relnamespace
        WHERE n.nspname=%s AND c.contype IN ('f','c') AND NOT c.convalidated''', (schema,)):
        issue(row['table_name'], 'constraint_state:' + row['constraint_name'])
    checks = []
    # Index/constraint drift must not hide invalid legacy JSON/time or source chains.
    # Missing/incompatible tables and columns make the expected SELECT contract unsafe.
    if not any(i['kind'] == 'table' or i['kind'].startswith('column:') for i in issues):
        for table in metadata.sorted_tables:
            checks.extend(_column_checks(db, table))
        for table, target, key in [('explanations', 'figures', 'figure_id'), ('explanation_jobs', 'figures', 'figure_id'), ('reports', 'explanations', 'explanation_id')]:
            count = db.execute(f'''SELECT count(*) AS count FROM "{table}" r LEFT JOIN "{target}" t ON t.id=r."{key}"
                WHERE t.id IS NULL OR r.analysis_run_id IS DISTINCT FROM t.analysis_run_id''').fetchone()['count']
            checks.append({'table': table, 'column': key, 'invalid': count})
        from app.maintenance.statistics_execution_audit import audit_statistics_execution
        checks.extend(audit_statistics_execution(db))
        from app.maintenance.dataset_source_audit import audit_dataset_sources
        checks.extend(audit_dataset_sources(db))
        from app.maintenance.document_source_audit import audit_documents
        checks.extend(audit_documents(db))
        from app.maintenance.ocr_review_audit import audit_ocr_reviews
        checks.extend(audit_ocr_reviews(db))
        from app.maintenance.analysis_plan_audit import audit_analysis_plans
        checks.extend(audit_analysis_plans(db))
        from app.maintenance.external_evidence_audit import audit_external_evidence
        checks.extend(audit_external_evidence(db))
        from app.maintenance.file_lifecycle_audit import audit_file_lifecycle
        checks.extend(audit_file_lifecycle(db))
        from app.maintenance.figure_report_audit import audit_figure_reports
        checks.extend(audit_figure_reports(db))
        from app.maintenance.literature_audit import audit_literature
        checks.extend(audit_literature(db))
        from app.maintenance.literature_evidence_audit import audit_literature_evidence
        checks.extend(audit_literature_evidence(db))
        from app.maintenance.literature_assistance_audit import audit_literature_assistance
        checks.extend(audit_literature_assistance(db))
        from app.maintenance.literature_citation_audit import audit_literature_citations
        checks.extend(audit_literature_citations(db))
        from app.maintenance.literature_check_audit import audit_literature_checks
        checks.extend(audit_literature_checks(db))
        from app.maintenance.literature_pmc_audit import audit_literature_pmc
        checks.extend(audit_literature_pmc(db))
        from app.maintenance.manuscript_audit import audit_manuscripts
        checks.extend(audit_manuscripts(db))
        from app.maintenance.manuscript_writing_audit import audit_manuscript_writing
        checks.extend(audit_manuscript_writing(db))
        from app.maintenance.manuscript_review_audit import audit_manuscript_reviews
        checks.extend(audit_manuscript_reviews(db))
        from app.maintenance.pdf_export_audit import audit_pdf_exports
        checks.extend(audit_pdf_exports(db))
        from app.maintenance.layout_export_audit import audit_layout_exports
        checks.extend(audit_layout_exports(db))
        from app.maintenance.school_template_audit import audit_school_templates
        checks.extend(audit_school_templates(db))
        from app.maintenance.journal_audit import audit_journals
        checks.extend(audit_journals(db))
        from app.maintenance.journal_format_audit import audit_journal_formats
        checks.extend(audit_journal_formats(db))
        from app.maintenance.journal_adaptation_audit import audit_journal_adaptations
        checks.extend(audit_journal_adaptations(db))
        from app.maintenance.review_round_audit import audit_review_rounds
        checks.extend(audit_review_rounds(db))
        from app.maintenance.review_revision_audit import audit_review_revisions
        checks.extend(audit_review_revisions(db))
        from app.maintenance.review_continuation_audit import audit_review_continuations
        checks.extend(audit_review_continuations(db))
        from app.maintenance.review_science_audit import audit_review_science
        checks.extend(audit_review_science(db))
        from app.maintenance.school_change_audit import audit_school_changes
        checks.extend(audit_school_changes(db))
        from app.maintenance.research_intake_audit import audit_research_intakes
        checks.extend(audit_research_intakes(db))
        from app.maintenance.bio_dataset_audit import audit_bio_datasets
        checks.extend(audit_bio_datasets(db))
        from app.maintenance.bio_analysis_audit import audit_bio_analysis
        checks.extend(audit_bio_analysis(db))
        from app.maintenance.research_results_audit import audit_research_task_sources
        checks.extend(audit_research_task_sources(db))
    return {'schema': schema, 'ok': not issues and not any(c['invalid'] for c in checks), 'schema_issues': issues, 'data_checks': checks,
            'compatibility': 'Legacy JSON/time validated in audit only; task JSONB/time use native types; source chains use single-column foreign keys; values preserved.'}


def main():
    try:
        config = get_database_config()
        with database_connection(config=config) as db:
            result = audit_database(db)
        print(json.dumps(result, ensure_ascii=False, allow_nan=False))
        return 0 if result['ok'] else 1
    except Exception:
        print('数据库审计失败，请检查运行连接、权限和结构。', file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
