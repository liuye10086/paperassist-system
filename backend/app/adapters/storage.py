"""PostgreSQL project metadata with immutable local file assets."""

from contextlib import contextmanager, nullcontext
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
from uuid import NAMESPACE_URL, UUID, uuid4, uuid5

from fastapi import Request
from psycopg.pq import TransactionStatus
from sqlalchemy.exc import SQLAlchemyError

from app.core.config import get_data_dir
from app.adapters.file_objects import LocalFileObjects
from app.auth.project_access import ACTIVE_ASSIGNMENTS_FROM, assignment_for_owner
from app.db.database import database_connection, ensure_schema_current, get_database_config, SchemaVersionError
from app.domain.files import require_project, require_project_file
from app.domain.regression.common import NumericError


PROJECT_UPDATE_LIMITS = {'name': 120, 'research_topic': 500}
DEFAULT_PROJECT_OUTPUT_LANGUAGE = 'en'
_LANGUAGE_UNSET = object()


from app.core.exceptions import StorageError


@contextmanager
def _storage_connection(write=False, config=None, *, serialize_writes=True):
    try:
        with database_connection(write=write, config=config, serialize_writes=serialize_writes) as db:
            try:
                yield db
            except NumericError as exc:
                connection = db.raw_connection
                if exc.code == 'numeric_timeout' and not connection.invalidated:
                    # A wall-clock timeout can interrupt libpq before it finishes the query.
                    # SQLAlchemy cannot roll back this transaction over the still-busy connection.
                    if connection.connection.driver_connection.info.transaction_status == TransactionStatus.ACTIVE:
                        connection.invalidate()
                raise
    except ValueError as exc:
        if isinstance(exc, NumericError) and exc.code == 'numeric_timeout':
            raise
        raise StorageError("database_configuration", "PostgreSQL连接配置无效，请检查本项目专用数据库配置。") from exc
    except SchemaVersionError as exc:
        raise StorageError("storage_version", "数据库结构未升级或版本不兼容，请先执行Alembic迁移。") from exc
    except SQLAlchemyError as exc:
        from app.domain.fixed_statistics_runtime import scope_active
        if scope_active() and getattr(getattr(exc,'orig',None),'sqlstate',None) in ('57014','55P03'):
            raise NumericError('numeric_timeout','统计节点数据库等待超过期限。') from exc
        raise StorageError("storage_unavailable", "PostgreSQL暂不可用，请检查数据库连接和权限后重试。") from exc


def check_database_ready():
    with _storage_connection() as db:
        ensure_schema_current(db)


class MaterialVisibility:
    """Select material visible to the current reader. Background workers validate frozen task inputs."""
    customer = False

    @property
    def material_filter(self):
        # Customer material reads include their own uploads and historical
        # originals. Analysis releases use their frozen snapshot.
        return ''' AND NOT EXISTS (SELECT 1 FROM projects material_project WHERE material_project.id=files.project_id
            AND coalesce(files.upload_actor_id,files.uploader_id,material_project.owner_id) IS DISTINCT FROM material_project.owner_id)
            AND NOT EXISTS (SELECT 1 FROM bio_cloud_outputs o
            WHERE o.project_id=files.project_id AND o.file_id=files.id)''' if self.customer else ''


class ProjectStore(MaterialVisibility):
    # Trusted background workers also build scoped instances without __init__.
    assignment = None

    def __init__(self, directory: Path, *, owner_id: str | None = None, customer: bool = False):
        # None is reserved for trusted local management and recovery workers.
        if owner_id is not None and not owner_id:
            raise ValueError('An owner scope must be non-empty.')
        self.owner_id = owner_id
        self.customer = customer
        self.assignment = assignment_for_owner(owner_id)
        self.directory = directory
        self.objects = LocalFileObjects(directory)
        self.files_dir = directory / "files"
        self.figures_dir = directory / "figures"
        try:
            self.db_config = get_database_config()
            self.files_dir.mkdir(parents=True, exist_ok=True)
            with self.connection() as db:
                ensure_schema_current(db)
        except ValueError as exc:
            raise StorageError("database_configuration", "PostgreSQL连接配置无效，请检查本项目专用数据库配置。") from exc
        except OSError as exc:
            raise StorageError("storage_unavailable", "无法访问数据目录，请检查目录权限和磁盘空间。") from exc

    @contextmanager
    def connection(self, write=False):
        with _storage_connection(write=write, config=self.db_config) as db:
            yield db

    @property
    def actor_id(self):
        return self.assignment.analyst_id if self.assignment else self.owner_id

    def require_project_scope(self, project_id):
        if self.assignment is not None:
            self.assignment.require_project(project_id)

    @property
    def project_fields(self):
        return f'''projects.id, name, research_topic, project_type, default_output_language, created_at, updated_at,
            (SELECT count(*) FROM files WHERE project_id=projects.id{self.material_filter}) AS file_count'''

    def projects(self):
        scope = ' WHERE owner_id = %s' if self.owner_id is not None else ''
        parameters = (self.owner_id,) if self.owner_id is not None else ()
        if self.assignment is not None:
            scope += ' AND id=%s'
            parameters += (self.assignment.project_id,)
        with self.connection() as db:
            return [dict(row) for row in db.execute(f'SELECT {self.project_fields} FROM projects'
                + scope + ' ORDER BY updated_at DESC, id', parameters)]

    def query_projects(self, *, page=1, page_size=10, q='', project_type=None, assigned=False) -> dict:
        invalid = StorageError('project_query_invalid',
                               '页码须为1–1000000，页面大小须为1–100，搜索最多120字符，类型仅支持sci、thesis或research。', 422)
        if (type(page) is not int or not 1 <= page <= 1_000_000
                or type(page_size) is not int or not 1 <= page_size <= 100
                or not isinstance(q, str) or len(q.strip()) > 120 or '\x00' in q
                or (project_type is not None and project_type not in ('sci', 'thesis', 'research'))):
            raise invalid
        q = q.strip()
        conditions, parameters = [], []
        if assigned:
            conditions.append('id IN (SELECT a.project_id ' + ACTIVE_ASSIGNMENTS_FROM + ' AND analyst.id=%s)')
            parameters.append(self.actor_id)
        elif self.owner_id is not None:
            conditions.append('owner_id = %s')
            parameters.append(self.owner_id)
        if self.assignment is not None:
            conditions.append('id=%s')
            parameters.append(self.assignment.project_id)
        if project_type is not None:
            conditions.append('project_type = %s')
            parameters.append(project_type)
        if q:
            # strpos provides literal substring semantics without LIKE escapes:
            # percent, underscore, backslash and quotes remain bound data.
            conditions.append('strpos(lower(name), lower(%s)) > 0')
            parameters.append(q)
        where = ' WHERE ' + ' AND '.join(conditions) if conditions else ''
        parameters = tuple(parameters)
        projection = f'SELECT {self.project_fields} FROM projects'
        # connection() opens one read-only REPEATABLE READ transaction; count
        # and rows use the identical predicates and the same committed snapshot.
        with self.connection() as db:
            total = db.execute('SELECT count(*) AS total FROM projects' + where, parameters).fetchone()['total']
            rows = db.execute(projection + where + ' ORDER BY updated_at DESC, id ASC LIMIT %s OFFSET %s',
                              (*parameters, page_size, (page - 1) * page_size))
            return {'items': [dict(row) for row in rows], 'total': total,
                    'page': page, 'page_size': page_size}

    def project(self, project_id: str):
        self.require_project_scope(project_id)
        scope = ' AND owner_id = %s' if self.owner_id is not None else ''
        parameters = (project_id, self.owner_id) if self.owner_id is not None else (project_id,)
        with self.connection() as db:
            row = db.execute(f'SELECT {self.project_fields} FROM projects WHERE id = %s' + scope, parameters).fetchone()
        if row is None:
            raise StorageError("project_not_found", "项目不存在，请刷新项目列表。", 404)
        return dict(row)

    def create_project(self, name: str, research_topic: str, project_type: str, default_output_language=_LANGUAGE_UNSET,
                       *, delivery_kinds=None, sci_settings=None, thesis_requirements=None, idempotency_key=None,
                       draft_id=None):
        language_omitted = default_output_language is _LANGUAGE_UNSET
        if language_omitted:
            default_output_language = DEFAULT_PROJECT_OUTPUT_LANGUAGE
        if default_output_language not in ('zh-CN', 'en'):
            raise StorageError('project_language_invalid', '项目默认输出语言仅支持中文或英文。', 422)
        from app.domain.research_intake.service import digest, request_key
        body = dict(name=name, research_topic=research_topic, project_type=project_type,
                    default_output_language=default_output_language)
        if project_type == 'research':
            if not self.owner_id or not isinstance(delivery_kinds,list) or not 1 <= len(delivery_kinds) <= 3 or len(set(delivery_kinds)) != len(delivery_kinds) or any(x not in ('analysis','sci_draft','thesis_draft') for x in delivery_kinds):
                raise StorageError('research_requirement_invalid','研究项目须有owner及一至三种不重复交付。',422)
            body['delivery_kinds'] = sorted(delivery_kinds)
        if sci_settings is not None:
            body['sci_settings'] = sci_settings
        if thesis_requirements is not None:
            if project_type != 'thesis' or not self.owner_id:
                raise StorageError('thesis_requirements_unavailable', '毕业论文需求须绑定毕业论文项目及所有者。', 422)
            body['thesis_requirements'] = thesis_requirements
        creation_digest = None
        if project_type == 'research' or self.customer or idempotency_key is not None:
            request_key(idempotency_key)
            if not self.owner_id:
                raise StorageError('research_requirement_invalid', '建项回执须绑定项目所有者。', 422)
            creation_digest = digest(body)
        with self.connection(write=True) as db:
            if creation_digest is not None:
                replay = db.execute('SELECT project_id,creation_digest FROM research_intakes WHERE owner_id=%s AND creation_request_key=%s',(self.owner_id,idempotency_key)).fetchone()
                if replay:
                    # A pre-English-default receipt includes zh-CN even when the caller omitted it.
                    if replay['creation_digest'] != creation_digest and not (
                        language_omitted and replay['creation_digest'] == digest(dict(body, default_output_language='zh-CN'))
                    ):
                        raise StorageError('research_request_conflict','相同请求键已用于不同项目。',409)
                    result = self.project(replay['project_id'])
                    result['_creation_replayed'] = True
                    return result
            if self.customer and project_type == 'sci':
                if not sci_settings or 'proposed_title' not in sci_settings:
                    raise StorageError('sci_settings_required', '请填写完整的 SCI 建项资料。', 422)
                if sci_settings.get('target_journal') is None:
                    from app.domain.research_intake.sci_settings import sci_target_journal_required
                    raise sci_target_journal_required()
            if self.customer and project_type == 'research' and delivery_kinds != ['analysis']:
                raise StorageError('research_requirement_invalid', '分析项目建项须选择数据分析交付。', 422)
            if self.customer:
                from app.domain.billing.orders import prepare_draft
                if language_omitted:
                    # Prefer a retry's own snapshot over an earlier draft being edited.
                    saved = db.execute("""
                        SELECT payload->>'default_output_language' AS language FROM billing_drafts
                        WHERE user_id=%s AND (request_key=%s OR id=%s)
                        ORDER BY (request_key=%s) DESC LIMIT 1
                    """, (self.owner_id, idempotency_key, draft_id, idempotency_key)).fetchone()
                    if saved and saved['language'] == 'zh-CN':
                        default_output_language = body['default_output_language'] = 'zh-CN'
                        creation_digest = digest(body)
                if thesis_requirements is not None:
                    from app.domain.school_templates.thesis_length import validate_new_override
                    validate_new_override(default_output_language, thesis_requirements.get('length_override'))
                pending = prepare_draft(db, self.owner_id, body, idempotency_key, creation_digest, draft_id)
                if pending:
                    return {'draft_id': pending}
            project_id = self._insert_project(db, body, idempotency_key, creation_digest)
        return self.project(project_id)

    def _insert_project(self, db, body, idempotency_key, creation_digest):
        """Insert an already validated project and its receipt in the caller's transaction."""
        from app.adapters.research_intake_store import initialize_intake
        project_id = str(uuid4())
        now = datetime.now(timezone.utc).isoformat()
        db.execute("""INSERT INTO projects
            (id, name, research_topic, project_type, created_at, updated_at, owner_id, default_output_language)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""",
                   (project_id, body['name'], body['research_topic'], body['project_type'], now, now,
                    self.owner_id, body['default_output_language']))
        from app.domain.storage_governance.service import initialize_policy
        initialize_policy(db,'project',project_id)
        initialize_intake(db,project_id,self.owner_id,body['project_type'],delivery_kinds=body.get('delivery_kinds'),
                          creation_key=idempotency_key,creation_digest=creation_digest,sci_settings=body.get('sci_settings'))
        if 'thesis_requirements' in body:
            from app.domain.school_templates.thesis_requirements import initialize_thesis_requirements
            initialize_thesis_requirements(db, self, project_id, body['thesis_requirements'], body['default_output_language'])
        return project_id

    def project_creation_request(self, key):
        from app.domain.research_intake.service import request_key
        request_key(key)
        if not self.owner_id:
            raise StorageError('project_not_found','项目不存在。',404)
        with self.connection() as db:
            row=db.execute('SELECT project_id FROM research_intakes WHERE owner_id=%s AND creation_request_key=%s',(self.owner_id,key)).fetchone()
        if row is None:
            raise StorageError('project_not_found','项目创建结果尚未登记。',404)
        return self.project(row['project_id'])

    def update_project(self, project_id: str, changes: dict) -> dict:
        self.require_project_scope(project_id)
        # This entry point also serves trusted local tools: never rely on HTTP
        # validation for immutable fields or dynamically constructed SQL columns.
        if isinstance(changes, dict) and 'project_type' in changes:
            raise StorageError('project_type_immutable', '项目类型创建后不可更改。', 422)
        invalid = StorageError('project_update_invalid', '请仅提交项目名称或研究主题；名称为1–120字符，主题为1–500字符。', 422)
        if not isinstance(changes, dict) or not changes or changes.keys() - PROJECT_UPDATE_LIMITS.keys():
            raise invalid
        normalized = {}
        for field, limit in PROJECT_UPDATE_LIMITS.items():
            if field in changes:
                value = changes[field]
                if not isinstance(value, str) or not 1 <= len(value.strip()) <= limit:
                    raise invalid
                normalized[field] = value.strip()

        scope = ' AND owner_id = %s' if self.owner_id is not None else ''
        parameters = (project_id, self.owner_id) if self.owner_id is not None else (project_id,)
        projection = self.project_fields
        with self.connection(write=True) as db:
            row = db.execute('SELECT ' + projection + ' FROM projects WHERE id = %s' + scope
                             + ' FOR UPDATE OF projects', parameters).fetchone()
            if row is None:
                raise StorageError('project_not_found', '项目不存在，请刷新项目列表。', 404)
            changed_fields = [field for field in PROJECT_UPDATE_LIMITS
                              if field in normalized and normalized[field] != row[field]]
            if not changed_fields:
                return dict(row)
            # Column names come only from the fixed whitelist; all values and
            # owner identifiers remain parameters. Return within the write lock.
            assignments = ', '.join(field + ' = %s' for field in changed_fields)
            now = datetime.now(timezone.utc).isoformat()
            updated = db.execute('UPDATE projects SET ' + assignments
                                 + ', updated_at = GREATEST(updated_at, %s) WHERE id = %s'
                                 + scope + ' RETURNING ' + projection,
                                 tuple(normalized[field] for field in changed_fields) + (now,) + parameters).fetchone()
            return dict(updated)

    def update_project_language(self, project_id: str, default_output_language: str, *, connection=None) -> dict:
        self.require_project_scope(project_id)
        if default_output_language not in ('zh-CN', 'en'):
            raise StorageError('project_language_invalid', '项目默认输出语言仅支持中文或英文。', 422)
        scope = ' AND owner_id = %s' if self.owner_id is not None else ''
        parameters = (project_id, self.owner_id) if self.owner_id is not None else (project_id,)
        projection = self.project_fields
        transaction = self.connection(write=True) if connection is None else nullcontext(connection)
        with transaction as db:
            row = db.execute('SELECT ' + projection + ' FROM projects WHERE id = %s' + scope
                             + ' FOR UPDATE OF projects', parameters).fetchone()
            if row is None:
                raise StorageError('project_not_found', '项目不存在，请刷新项目列表。', 404)
            if row['default_output_language'] == default_output_language:
                return dict(row)
            now = datetime.now(timezone.utc).isoformat()
            updated = db.execute('UPDATE projects SET default_output_language = %s, '
                                 'updated_at = GREATEST(updated_at, %s) WHERE id = %s' + scope + ' RETURNING ' + projection,
                                 (default_output_language, now, *parameters)).fetchone()
            return dict(updated)

    @staticmethod
    def file_record(row):
        result = {key: row[key] for key in ('id', 'project_id', 'filename', 'file_type', 'size_bytes',
                                          'sha256', 'uploaded_at', 'parse_status')}
        error = row['error_json']
        result["error"] = json.loads(error) if error else None
        result.pop("preview_json", None)
        return result

    def files(self, project_id: str):
        from app.domain.delivery_packages.reader_files import analyst_file_names

        with self.connection() as db:
            require_project(db, self, project_id)
            rows = db.execute("""
                SELECT id, project_id, filename, file_type, size_bytes, sha256,
                       uploaded_at, parse_status, error_json
                FROM files WHERE project_id = %s
            """ + self.material_filter + ' ORDER BY uploaded_at DESC, id', (project_id,)).fetchall()
            names = analyst_file_names(db, self, project_id, [row['id'] for row in rows])
            return [dict(self.file_record(row), filename=names.get(row['id'], row['filename'])) for row in rows]

    def file(self, project_id: str, file_id: str):
        with self.connection() as db:
            return dict(require_project_file(db, self, project_id, file_id))

    def save_file(self, project_id: str, filename: str, content: bytes, preview: str | None, error: dict | None, *, operation_id: str | None = None):
        self.require_project_scope(project_id)
        if operation_id is not None:
            try:
                if str(UUID(operation_id))!=operation_id:raise ValueError()
            except (ValueError,TypeError,AttributeError):
                raise StorageError('invalid_request','上传幂等身份必须为规范 UUID。',422) from None
        operation_prefix = 'sync:'
        if self.assignment is not None:
            actor_digest = hashlib.sha256(self.actor_id.encode('utf-8')).hexdigest()
            operation_prefix = f'sync-assignment:{actor_digest}:'
            if operation_id is not None:
                operation_id = str(uuid5(NAMESPACE_URL, operation_prefix + operation_id))
        fingerprint=hashlib.sha256(json.dumps([filename,hashlib.sha256(content).hexdigest()],
            ensure_ascii=False,separators=(',',':')).encode()).hexdigest()
        now = datetime.now(timezone.utc).isoformat()
        # Published bytes survive rollback and unknown commit. Only the byte
        # adapter may clean its own exact unpublished temporary name.
        with self.connection(write=True) as db:
            from app.domain.storage_governance.service import reconcile_intents,invalid,NAMESPACE
            current=db.execute('SELECT owner_id FROM projects WHERE id=%s',(project_id,)).fetchone()
            if not current or (self.owner_id is not None and current['owner_id']!=self.owner_id):
                raise StorageError('project_not_found','项目不存在。',404)
            if reconcile_intents(db,self.directory):raise invalid()
            if operation_id is None:
                # Old clients do not send an idempotency key. Only a unique,
                # unfinished, exact filename/content identity may be recovered;
                # an already successful upload still permits an independent copy.
                pending=list(db.execute("SELECT operation_key FROM storage_reservations WHERE namespace=%s AND project_id=%s AND kind='original' AND state IN ('reserved','unknown') AND operation_key LIKE %s",
                    (NAMESPACE,project_id,operation_prefix+'%:'+fingerprint)))
                if len(pending)>1:
                    raise StorageError('storage_reservation_conflict','存在多个相同上传候选，请使用明确的原操作身份恢复。',409)
                operation_id=pending[0]['operation_key'].rsplit(':',2)[1] if pending else str(uuid4())
            operation_key=operation_prefix+operation_id+':'+fingerprint
            prior=list(db.execute('SELECT operation_key FROM storage_reservations WHERE namespace=%s AND project_id=%s AND operation_key LIKE %s',
                (NAMESPACE,project_id,operation_prefix+operation_id+':%')))
            if any(row['operation_key']!=operation_key for row in prior):
                raise StorageError('storage_reservation_conflict','上传幂等身份已绑定不同文件名或内容。',409)
            existing=db.execute('''SELECT f.* FROM files f JOIN storage_reservations r
                ON f.project_id=r.project_id AND f.object_key=r.object_key
                WHERE r.namespace=%s AND r.project_id=%s AND r.operation_key=%s''',
                (NAMESPACE,project_id,operation_key)).fetchone()
            if existing:
                if existing['filename']!=filename or existing['sha256']!=hashlib.sha256(content).hexdigest():raise invalid()
                # A published replay is a read, never an implicit repair.
                # Verify before invoking any byte writer, including when the
                # old reservation is settled and current quota/disk is lower.
                self.original(dict(existing))
                return self.file_record(existing)
            descriptor = self.objects.put_original(project_id, operation_id, 'xlsx', content, db=db,operation_key=operation_key)
            file_id = descriptor.id
            db.execute("""INSERT INTO files (id, project_id, filename, file_type, size_bytes, sha256,
                uploaded_at, parse_status, error_json, preview_json, uploader_id, object_key, storage_backend, upload_actor_id)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""", (
                file_id, project_id, filename, descriptor.file_type, descriptor.size_bytes, descriptor.sha256,
                now, "failed" if error else "parsed", json.dumps(error, ensure_ascii=False) if error else None, preview,
                self.owner_id, descriptor.object_key, descriptor.storage_backend, self.actor_id,
            ))
            db.execute("UPDATE projects SET updated_at = GREATEST(updated_at, %s) WHERE id = %s", (now, project_id))
        return self.file_record(self.file(project_id, file_id))

    def original(self, record: dict) -> bytes:
        if 'project_id' in record:
            self.require_project_scope(record['project_id'])
        return self.objects.original(record)

    def analysis_setup(self, project_id: str, file_id: str):
        return self.analysis_setup_with_plan(project_id, file_id)[0]

    def analysis_setup_with_plan(self, project_id: str, file_id: str):
        """Read the saved snapshot and its verified plan without changing either."""
        from app.domain.analysis_plan.service import validate_plan_reference

        with self.connection() as db:
            require_project_file(db, self, project_id, file_id)
            row = db.execute('SELECT setup_json FROM analysis_setups WHERE file_id = %s', (file_id,)).fetchone()
        if not row:
            return None, None
        saved = json.loads(row['setup_json'])
        return saved, validate_plan_reference(self, project_id, file_id, saved)

    def save_analysis_setup(self, project_id: str, file_id: str, expected_revision: int, setup: dict, *, run_after_save=False):
        with self.connection(write=True) as db:
            record = require_project_file(db, self, project_id, file_id)
            if setup.get('source') is not None:
                from app.domain.dataset_analysis import load_dataset
                load_dataset(self, project_id, file_id, setup['source']['dataset_id'], expected_source=setup['source'])
            saved = None
            if run_after_save:
                row = db.execute('SELECT setup_json FROM analysis_setups WHERE file_id=%s AND revision=%s',
                                 (file_id, expected_revision)).fetchone()
                if row:
                    current = json.loads(row['setup_json'])
                    if 'analysis_plan' not in current and all(current.get(k) == v for k, v in setup.items()):
                        saved = current
            if not saved:
                saved = self.save_analysis_setup_in_transaction(db, project_id, file_id, expected_revision, setup,
                    datetime.now(timezone.utc))
            if run_after_save:
                from app.adapters.task_store import TaskStore
                from app.domain.statistics_execution.service import enqueue_validated
                enqueue_validated(db, TaskStore(self.owner_id, self.db_config), project_id, record, saved, None, None)
        return saved

    @staticmethod
    def save_analysis_setup_in_transaction(db, project_id, file_id, expected_revision, setup, now):
        """Caller holds the serialized write transaction; publication stays atomic."""
        row = db.execute('SELECT revision FROM analysis_setups WHERE file_id=%s', (file_id,)).fetchone()
        revision = row['revision'] if row else 0
        if revision != expected_revision:
            raise StorageError('setup_conflict', '分析配置已在其他页面更新，请重新载入配置后再修改。', 409)
        saved = {**setup, 'revision': revision + 1, 'updated_at': now.isoformat()}
        db.execute('''INSERT INTO analysis_setups(file_id,revision,setup_json) VALUES (%s,%s,%s)
            ON CONFLICT(file_id) DO UPDATE SET revision=excluded.revision,setup_json=excluded.setup_json''',
            (file_id,saved['revision'],json.dumps(saved,ensure_ascii=False,allow_nan=False)))
        db.execute('UPDATE projects SET updated_at=GREATEST(updated_at,%s) WHERE id=%s',(saved['updated_at'],project_id))
        return saved

    def analysis_run(self, project_id: str, file_id: str, revision: int, engine: str):
        with self.connection() as db:
            require_project_file(db, self, project_id, file_id)
            # Check the revision and cache together in one read snapshot.
            self.require_analysis_revision(db, file_id, revision)
            row = db.execute('''SELECT * FROM analysis_runs
                WHERE file_id = %s AND setup_revision = %s AND engine_version = %s''',
                (file_id, revision, engine)).fetchone()
        result = self.analysis_run_value(row) if row else None
        if result is not None:
            self.validate_analysis_result(project_id, file_id, result)
        return result

    def validate_analysis_result(self, project_id, file_id, result):
        """Check one saved run and return its receipt status, observations and plan sheet."""
        from app.domain.analysis_plan.service import checked_plan_inputs
        from app.domain.statistics_execution.verification import require_receipt
        verified = require_receipt(self, project_id, file_id, result)
        plan, record, sheet = checked_plan_inputs(self, project_id, file_id, result)
        kind = result.get('result_type')
        if kind in ('regression', 'roc', 'survival'):
            from app.domain.regression.service import model_observations
            observations = model_observations(kind, result, plan, record, sheet)
        elif kind == 'correlation':
            from app.domain.correlation.service import correlation_observations
            observations = correlation_observations(result, plan, record, sheet)
        elif kind == 'group_comparison':
            from app.domain.comparison.service import comparison_observations
            observations = comparison_observations(result, plan, record, sheet)
        else:
            from app.domain.descriptive import verify_result
            verify_result(self, project_id, file_id, result, record=record, sheet=sheet)
            observations = None
        return verified, observations, sheet

    @staticmethod
    def analysis_run_value(row):
        """Bind JSON revision to its stored identity before any plan lookup."""
        try:
            value=json.loads(row['result_json'])
            from app.domain.descriptive import result_model
            result_model(value).model_validate(value,strict=True)
            if (value['id']!=row['id'] or value['file_id']!=row['file_id']
                    or type(value['setup_revision']) is not int or value['setup_revision']!=row['setup_revision']
                    or value['engine']['id']!=row['engine_version']):
                raise ValueError('Analysis result identity differs.')
            return value
        except (KeyError,TypeError,ValueError) as exc:
            raise StorageError('task_source_conflict','统计结果与保存版本不一致，请重新读取。',409) from exc

    @staticmethod
    def require_analysis_revision(db, file_id, revision):
        current = db.execute('SELECT revision FROM analysis_setups WHERE file_id = %s', (file_id,)).fetchone()
        if current is None or current['revision'] != revision:
            raise StorageError('setup_conflict', '分析配置已变化或尚未保存，请重新载入配置后再执行。', 409)

    def save_analysis_run(self, project_id: str, file_id: str, result: dict):
        with self.connection(write=True) as db:
            require_project_file(db, self, project_id, file_id)
            revision, engine = result['setup_revision'], result['engine']['id']
            self.require_analysis_revision(db, file_id, revision)
            current = json.loads(db.execute('SELECT setup_json FROM analysis_setups WHERE file_id=%s', (file_id,)).fetchone()['setup_json'])
            from app.domain.analysis_plan.service import validate_plan_reference
            validate_plan_reference(self, project_id, file_id, current)
            validate_plan_reference(self, project_id, file_id, result)
            if current.get('analysis_plan') != result.get('analysis_plan'):
                raise StorageError('source_conflict', '统计计划与当前配置不一致。', 409)
            if current.get('source') != result.get('source'):
                raise StorageError('source_conflict', '分析配置与待发布统计来源不一致。', 409)
            if result.get('source') is not None:
                from app.domain.dataset_analysis import load_dataset
                load_dataset(self, project_id, file_id, result['source']['dataset_id'], expected_source=result['source'])
            existing = db.execute('''SELECT * FROM analysis_runs
                WHERE file_id = %s AND setup_revision = %s AND engine_version = %s''',
                (file_id, revision, engine)).fetchone()
            if existing:
                cached = self.analysis_run_value(existing)
                self.validate_analysis_result(project_id, file_id, cached)
                if cached.get('source') != result.get('source'):
                    raise StorageError('source_conflict', '缓存统计与配置来源不一致。', 409)
                return cached
            saved = {**result, 'id': str(uuid4())}
            db.execute('INSERT INTO analysis_runs(id,file_id,setup_revision,engine_version,completed_at,result_json) VALUES (%s, %s, %s, %s, %s, %s)',
                (saved['id'], file_id, revision, engine, saved['completed_at'],
                 json.dumps(saved, ensure_ascii=False, allow_nan=False)))
            db.execute('UPDATE projects SET updated_at = GREATEST(updated_at, %s) WHERE id = %s',
                (saved['completed_at'], project_id))
        return saved

    def latest_analysis_result(self, project_id: str, file_id: str, engine: str):
        with self.connection() as db:
            require_project_file(db, self, project_id, file_id)
            setup = db.execute('SELECT revision FROM analysis_setups WHERE file_id = %s', (file_id,)).fetchone()
            row = db.execute('''SELECT * FROM analysis_runs WHERE file_id = %s
                ORDER BY setup_revision DESC, completed_at DESC, id DESC LIMIT 1''', (file_id,)).fetchone()
        revision = setup['revision'] if setup else None
        result = self.analysis_run_value(row) if row else None
        if result is not None:
            self.validate_analysis_result(project_id, file_id, result)
        return {'current_revision': revision, 'result': result,
                'is_current': bool(result and result['setup_revision'] == revision and result['engine']['id'] == engine)}

    def analysis_result_by_id(self, project_id: str, file_id: str, run_id: str):
        return self.analysis_result_with_sheet(project_id, file_id, run_id)[0]

    def analysis_result_with_sheet(self, project_id: str, file_id: str, run_id: str):
        with self.connection() as db:
            require_project_file(db, self, project_id, file_id)
            row = db.execute('SELECT * FROM analysis_runs WHERE id = %s AND file_id = %s',
                             (run_id, file_id)).fetchone()
        if row is None:
            raise StorageError('result_not_found', '当前文件中没有此统计结果，请重新读取统计结果。', 404)
        result = self.analysis_run_value(row)
        _, _, sheet = self.validate_analysis_result(project_id, file_id, result)
        return result, sheet

    def figure_state(self, result: dict, renderer: str, engine: str):
        with self.connection() as db:
            setup = db.execute('SELECT revision,setup_json FROM analysis_setups WHERE file_id = %s', (result['file_id'],)).fetchone()
            row = db.execute('SELECT figure_json FROM figures WHERE analysis_run_id = %s AND renderer_version = %s AND figure_config_version_id IS NULL',
                             (result['id'], renderer)).fetchone()
        revision = setup['revision'] if setup else None
        current_source = json.loads(setup['setup_json']).get('source') if setup else None
        figure = json.loads(row['figure_json']) if row else None
        if figure is not None and figure.get('source') != result.get('source'):
            raise StorageError('source_conflict', '图表与统计冻结来源不一致。', 409)
        if figure is not None and result.get('result_type') in ('group_comparison','regression','roc','survival'):
            from app.domain.comparison_material import validate_figure_source
            if result.get('result_type') in ('regression','roc','survival'):
                from app.domain.modeling_material import validate_figure_source
            with self.connection() as db:
                file=db.execute('SELECT project_id FROM files WHERE id=%s',(result['file_id'],)).fetchone()
            if file is None:raise StorageError('source_conflict','比较图表的文件来源不存在。',409)
            validate_figure_source(self,file['project_id'],result['file_id'],result,figure)
        return {'current_revision': revision,
                'is_current': revision == result['setup_revision'] and result['engine']['id'] == engine
                    and current_source == result.get('source'),
                'figure': figure}

    def figure_job(self, run_id: str, renderer: str):
        with self.connection() as db:
            row = db.execute('SELECT job_json FROM figure_jobs WHERE analysis_run_id = %s AND renderer_version = %s '
                             'ORDER BY created_at DESC, seq DESC LIMIT 1', (run_id, renderer)).fetchone()
        return json.loads(row['job_json']) if row else None

    def pending_figures(self):
        with self.connection() as db:
            return [dict(row) for row in db.execute('''
                SELECT j.id AS job_id, j.analysis_run_id AS run_id, r.file_id, f.project_id
                FROM figure_jobs j JOIN analysis_runs r ON r.id = j.analysis_run_id JOIN files f ON f.id = r.file_id
                WHERE (j.job_json::jsonb ->> 'status') IN ('running', 'submitting')
                ORDER BY j.created_at
            ''')]

    def begin_figure_job(self, result: dict, renderer: str, payload: dict, expected: dict, model: str, retry: bool):
        with self.connection(write=True) as db:
            self.require_analysis_revision(db, result['file_id'], result['setup_revision'])
            row = db.execute('SELECT job_json FROM figure_jobs WHERE analysis_run_id = %s AND renderer_version = %s '
                             'ORDER BY created_at DESC, seq DESC LIMIT 1', (result['id'], renderer)).fetchone()
            existing = json.loads(row['job_json']) if row else None
            if existing and (existing['status'] not in ('failed', 'uncertain') or not retry):
                return existing, False
            job = {'id': str(uuid4()), 'analysis_run_id': result['id'], 'status': 'submitting',
                   'message_code': 'task_submitting', 'message_params': {},
                   'message': '正在向 OpenAI 提交数据，请勿重复生成。', 'response_id': None, 'container_id': None,
                   'created_at': datetime.now(timezone.utc).isoformat(), 'model': model,
                   'payload': payload, 'expected': expected}
            db.execute('INSERT INTO figure_jobs (id, analysis_run_id, renderer_version, created_at, job_json) VALUES (%s, %s, %s, %s, %s)',
                       (job['id'], result['id'], renderer, job['created_at'], json.dumps(job, ensure_ascii=False, allow_nan=False)))
        return job, True

    def update_figure_job(self, job_id: str, **changes):
        with self.connection(write=True) as db:
            row = db.execute('SELECT job_json FROM figure_jobs WHERE id = %s', (job_id,)).fetchone()
            job = json.loads(row['job_json'])
            # A concurrent poll must not revert a completed download to running/failed.
            if job['status'] == 'completed':
                return job
            job.update(changes)
            db.execute('UPDATE figure_jobs SET job_json = %s WHERE id = %s',
                       (json.dumps(job, ensure_ascii=False, allow_nan=False), job_id))
        return job

    def record_legacy_plot_mismatch(self,job_id,*,differences,manifest,provenance):
        """Commit legacy failure and bounded evidence together; keep saved figures."""
        from math import isfinite
        from app.domain.plot_response import bounded_manifest
        def scalar(value):
            if value is None or type(value) in (bool,int):return value
            if type(value) is float:return value if isfinite(value) else str(value)
            if isinstance(value,str):return value[:500]
            return '[structured value omitted]'
        safe=[]
        for item in list(differences)[:100]:
            if not isinstance(item,dict):continue
            path=str(item.get('path',''))[:200]
            if any(word in path.lower() for word in ('rows','values','payload','input','research','id_column')):continue
            safe.append(dict(path=path,expected=scalar(item.get('expected')),actual=scalar(item.get('actual')),reason=scalar(item.get('reason'))))
        evidence=dict(schema_version=1,status='mismatched',differences=safe,manifest=bounded_manifest(manifest),
            provenance={key:scalar(provenance[key]) for key in ('response_id','container_id','model','prompt_version','png_file_id','result_file_id')
                if isinstance(provenance,dict) and key in provenance},recorded_at=datetime.now(timezone.utc).isoformat())
        with self.connection(write=True) as db:
            scope=' AND p.owner_id=%s' if self.owner_id is not None else ''
            parameters=(job_id,self.owner_id) if self.owner_id is not None else (job_id,)
            row=db.execute('''SELECT j.job_json FROM figure_jobs j JOIN analysis_runs r ON r.id=j.analysis_run_id
                JOIN files f ON f.id=r.file_id JOIN projects p ON p.id=f.project_id WHERE j.id=%s'''+scope+' FOR UPDATE OF j',parameters).fetchone()
            if row is None:raise StorageError('result_not_found','绘图任务不存在或不可访问。',404)
            job=json.loads(row['job_json'])
            if job['status']=='completed':return job
            job.update(status='failed',message_code='plot_result_mismatch',message_params={},
                message='云端计算结果、标签或图注与本地核对不一致，差异已保留，未发布图表。',differences=safe,output_json=evidence)
            db.execute('UPDATE figure_jobs SET job_json=%s WHERE id=%s',(json.dumps(job,ensure_ascii=False,allow_nan=False),job_id))
        return job

    def figure_png(self, figure: dict):
        path = self.figures_dir / (figure['id'] + '.png')
        try:
            with path.open('rb') as stream:
                content = stream.read(figure['size_bytes'] + 1)
        except FileNotFoundError as exc:
            raise StorageError('figure_missing', '已保存的图片缺失，请恢复完整数据目录；也可另存配置并重新统计、生成新图。', 410) from exc
        except OSError as exc:
            raise StorageError('storage_unavailable', '无法读取图片，请检查目录权限。') from exc
        if len(content) != figure['size_bytes'] or hashlib.sha256(content).hexdigest() != figure['sha256']:
            raise StorageError('figure_changed', '已保存的图片内容发生变化，请恢复原图或另存配置生成新图。', 409)
        return content

    def save_figure(self, project_id: str, file_id: str, figure: dict, content: bytes, *, storage_candidate=None, explicit_recovery=False):
        result=self.analysis_result_by_id(project_id, file_id, figure['analysis_run_id'])
        figure_id = figure['id'] if storage_candidate is not None else str(uuid4())
        temporary, target = (self.figures_dir / (figure_id + suffix) for suffix in ('.part', '.png'))
        try:
            with self.connection(write=True) as db:
                self.require_analysis_revision(db, file_id, figure['setup_revision'])
                if storage_candidate is not None:
                    from app.domain.storage_governance.service import invalid
                    hold=db.execute('SELECT * FROM storage_reservations WHERE id=%s',(storage_candidate,)).fetchone()
                    if not hold or hold['project_id']!=project_id or hold['object_key']!=target.relative_to(self.directory).as_posix() or hold['size_bytes']!=len(content) or hold['sha256']!=hashlib.sha256(content).hexdigest():raise invalid()
                    if hold['operation_key']=='legacy-figure:'+hold['task_id']:
                        from app.domain.boxplot import require_legacy_predecessor
                        original=db.execute('SELECT job_json FROM figure_jobs WHERE id=%s',(hold['task_id'],)).fetchone()
                        if not original:raise invalid()
                        require_legacy_predecessor(self,project_id,result,json.loads(original['job_json']),db=db)
                existing = db.execute('SELECT figure_json FROM figures WHERE analysis_run_id = %s AND renderer_version = %s AND figure_config_version_id IS NULL',
                    (figure['analysis_run_id'], figure['engine']['id'])).fetchone()
                if existing:
                    saved = json.loads(existing['figure_json'])
                    self.figure_png(saved)
                    return saved
                from app.domain.storage_governance.guards import require_scope_open
                require_scope_open(db,project_id,file_ids=(file_id,))
                from app.domain.storage_governance.service import publication,publish_candidate,invalid
                if storage_candidate is not None:
                    publish_candidate(db,self.directory,storage_candidate,explicit_recovery=explicit_recovery)
                else:
                  with publication(db, self.directory, project_id, 'figure:'+figure_id,
                                   target, content, kind='figure'):
                    self.figures_dir.mkdir(parents=True, exist_ok=True)
                    with temporary.open('xb') as stream:
                        stream.write(content)
                        stream.flush()
                        os.fsync(stream.fileno())
                    temporary.rename(target)
                saved = {**figure, 'id': figure_id, 'size_bytes': len(content),
                         'sha256': hashlib.sha256(content).hexdigest()}
                db.execute('INSERT INTO figures(id,analysis_run_id,renderer_version,figure_json) VALUES (%s, %s, %s, %s)', (figure_id, figure['analysis_run_id'],
                    figure['engine']['id'], json.dumps(saved, ensure_ascii=False, allow_nan=False)))
                db.execute('UPDATE projects SET updated_at = GREATEST(updated_at, %s) WHERE id = %s',
                           (saved['created_at'], project_id))
            return saved
        except (OSError, StorageError) as exc:
            # A transaction failure may mean COMMIT succeeded but its reply was
            # lost. Keep the immutable target and intent for reconciliation.
            for path in (() if storage_candidate is not None else (temporary,)):
                try:
                    path.unlink(missing_ok=True)
                except OSError:
                    pass
            if isinstance(exc, StorageError):
                raise
            raise StorageError('storage_unavailable', '图片保存失败，请检查目录权限和磁盘空间。') from exc


def get_project_store() -> ProjectStore:
    """Trusted system scope for recovery workers and local administration only."""
    return ProjectStore(get_data_dir())


def get_request_project_store(request: Request) -> ProjectStore:
    """An HTTP request must never fall back to the system-wide store."""
    user = getattr(request.state, 'user', None)
    if not isinstance(user, dict) or not isinstance(user.get('id'), str) or not user['id']:
        raise StorageError('authentication_required', '请先登录。', 401)
    assignment = getattr(request.state, 'project_assignment', None)
    owner_id = assignment.owner_id if assignment else user['id']
    return ProjectStore(get_data_dir(), owner_id=owner_id, customer=user['role'] == 'customer')
