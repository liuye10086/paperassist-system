"""Read and download the deliveries explicitly released to a project's customer."""

from hashlib import sha256
from io import BytesIO
from pathlib import PurePosixPath
from urllib.parse import quote
from uuid import uuid4
from zipfile import BadZipFile, ZipFile

from app.adapters.research_intake_store import latest_confirmed_requirement
from app.adapters.research_results_store import invalid
from app.auth.project_access import read_current_assignment
from app.core.exceptions import StorageError
from app.domain.delivery_packages.service import DeliveryService
from app.domain.research_results.report_package import make_package
from app.domain.storage_governance.guards import require_scope_open


_DELIVERIES = '''SELECT s.id, p.title, d.kind, s.revision, p.published_at, p.delivery_id, s.requirement_version_id,
        jsonb_array_length(s.snapshot_json->'members') AS member_count,
        s.snapshot_json#>>'{members,0,id}' AS first_member
    FROM customer_delivery_publications p
    JOIN delivery_snapshots s ON s.id=p.snapshot_id AND s.project_id=p.project_id AND s.delivery_id=p.delivery_id
    JOIN research_deliveries d ON d.id=p.delivery_id AND d.project_id=p.project_id
    WHERE p.project_id=%s AND s.user_id=%s'''


def read_published_deliveries(db, project_id, owner_id, *, kind=None):
    return db.execute(_DELIVERIES + ' AND (%s::text IS NULL OR d.kind=%s) ORDER BY p.published_at DESC, s.id',
                      (project_id, owner_id, kind, kind))


def confirmed_progress(db, project_id, owner_id, requirement, assignment):
    if requirement is None:
        return dict(status='draft', requirement_version=None, submitted_at=None, updated_at=None, note=None)

    published_at = db.execute('''SELECT max(p.published_at) AS published_at
        FROM customer_delivery_publications p
        JOIN delivery_snapshots s ON s.id=p.snapshot_id AND s.project_id=p.project_id
        WHERE p.project_id=%s AND s.user_id=%s AND s.requirement_version_id=%s''',
        (project_id, owner_id, requirement['id'])).fetchone()['published_at']
    submitted_at = requirement['created_at']
    result = dict(requirement_version=requirement['version'], submitted_at=submitted_at)
    if published_at:
        return dict(result, status='delivered', note=None, updated_at=published_at)

    # Revision-free rows from the customer workspace rollout apply only to
    # projects that have never had an assignment.
    progress = db.execute('''SELECT p.status, p.note, p.updated_at FROM customer_requirement_progress p
        WHERE p.project_id=%s AND p.requirement_version_id=%s AND (
            p.assignment_revision=%s::bigint OR (p.assignment_revision IS NULL AND NOT EXISTS (
                SELECT 1 FROM project_assignments a WHERE a.project_id=p.project_id
            ))
        )''', (project_id, requirement['id'], assignment.revision if assignment else None)).fetchone()
    if progress:
        return dict(result, **progress)

    assignment_time = assignment.updated_at if assignment else None
    return dict(result, status='assigned' if assignment else 'pending_assignment', note=None,
                updated_at=max(submitted_at, assignment_time or submitted_at))


def read_submissions(db, project_id, requirement, submission_id=None):
    """Every submission under the current requirement, across grants, newest first."""
    if requirement is None:
        return []
    rows = db.execute('''SELECT s.id, s.note, s.created_at, coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.filename)
            ORDER BY f.uploaded_at, f.id) FILTER (WHERE f.id IS NOT NULL), '[]') AS files
        FROM customer_material_submissions s
        LEFT JOIN customer_material_submission_files m ON m.submission_id=s.id AND m.project_id=s.project_id
        LEFT JOIN files f ON f.id=m.file_id AND f.project_id=m.project_id
        WHERE s.project_id=%s AND s.requirement_version_id=%s AND (%s::text IS NULL OR s.id=%s)
        GROUP BY s.id ORDER BY s.created_at DESC, s.id''', (project_id, requirement['id'], submission_id, submission_id))
    return [dict(row, requirement_version=requirement['version'], file_ids=[f['id'] for f in row['files']]) for row in rows]


class CustomerWorkspace:
    def __init__(self, projects):
        self.delivery = DeliveryService(projects)
        self.store = self.delivery.store

    def _feedback(self, db, project_id, snapshot_id):
        return [dict(row) for row in db.execute('''SELECT id, message, created_at FROM customer_feedback
            WHERE project_id=%s AND user_id=%s AND snapshot_id IS NOT DISTINCT FROM %s::text
            ORDER BY created_at DESC, id''', (project_id, self.store.user_id, snapshot_id))]

    def progress(self, project_id):
        with self.store.connection() as db:
            self.store.require_project(db, project_id, role='customer')
            requirement = latest_confirmed_requirement(db, project_id)
            assignment = read_current_assignment(db, project_id)
            progress = confirmed_progress(db, project_id, self.store.user_id, requirement, assignment)
            return dict(progress, feedback=self._feedback(db, project_id, None),
                        submissions=read_submissions(db, project_id, requirement))

    def summary(self, project_id):
        from app.domain.customer_summary import summarize

        with self.store.connection() as db:
            project = self.store.require_project(db, project_id, role='customer')
            return summarize(db, project, self.store.user_id, self.delivery.assets)

    @staticmethod
    def _summary(row):
        return {key: row[key] for key in ('id', 'delivery_id', 'title', 'kind', 'revision', 'published_at', 'member_count')}

    def deliveries(self, project_id):
        with self.store.connection() as db:
            self.store.require_project(db, project_id, role='customer')
            rows = list(read_published_deliveries(db, project_id, self.store.user_id))
            if not rows:
                return {'items': []}
            # The list needs only a download target. Read no feedback or source
            # materials here. The download itself rechecks publication and bytes.
            ready = {task['id'] for task in db.execute(
                """SELECT input_snapshot->>'snapshot_id' AS id FROM tasks
                   WHERE project_id=%s AND user_id=%s AND task_type='delivery_package'
                     AND status='succeeded'""", (project_id, self.store.user_id))}
            downloads = {}
            for row in rows:
                if row['id'] in ready:
                    downloads[row['id']] = dict(delivery_id=row['delivery_id'], kind='package')
                elif row['member_count'] == 1:
                    downloads[row['id']] = dict(delivery_id=row['delivery_id'], kind='member',
                                                member_id=row['first_member'])
            return dict(items=[self._summary(row) for row in rows], downloads=downloads)

    def _publication(self, db, project_id, snapshot_id):
        row = db.execute(_DELIVERIES + ' AND s.id=%s', (project_id, self.store.user_id, snapshot_id)).fetchone()
        if row is None:
            raise invalid('research_source_not_found', 404)
        return row

    def detail(self, project_id, snapshot_id):
        with self.store.connection() as db:
            self.store.require_project(db, project_id, role='customer')
            publication = self._publication(db, project_id, snapshot_id)
            row = self.delivery.row(db, project_id, publication['delivery_id'], snapshot_id)
            base = f'/api/v1/projects/{quote(project_id, safe="")}/customer-workspace/deliveries/{snapshot_id}'
            shown = self.delivery.reader_view(db, row['snapshot_json'])
            members = [dict(id=m['id'], name=m.get('display_name') or PurePosixPath(m['name']).name, format=m['format'],
                            size_bytes=m['size_bytes'], download_url=f'{base}/members/{m["id"]}/download')
                       for m in shown['members']]
            return dict(self._summary(publication), members=members,
                        package_url=f'{base}/download' if self.delivery.ready_package(db, row) else None,
                        feedback=self._feedback(db, project_id, snapshot_id))

    def member(self, project_id, snapshot_id, member_id):
        with self.store.connection() as db:
            self.store.require_project(db, project_id, role='customer')
            publication = self._publication(db, project_id, snapshot_id)
            row = self.delivery.row(db, project_id, publication['delivery_id'], snapshot_id)
            member, raw = self.delivery.member_bytes(db, row, member_id)
            shown = self.delivery.reader_view(db, row['snapshot_json'])
            display = next(m.get('display_name') for m in shown['members'] if m['id'] == member_id)
            return dict(filename=display or PurePosixPath(member['name']).name, sha256=member['sha256']), raw

    def package(self, project_id, snapshot_id):
        with self.store.connection() as db:
            self.store.require_project(db, project_id, role='customer')
            publication = self._publication(db, project_id, snapshot_id)
            row = self.delivery.row(db, project_id, publication['delivery_id'], snapshot_id)
            if row['snapshot_json'].get('delivery_kind') == 'analysis' and row['snapshot_json']['mode'] == 'complete':
                return self.delivery.reader_package(db, row)
            metadata, stored = self.delivery.package_bytes(db, row)

        # The existing archive includes internal source and change metadata.
        # Export just the explicitly released member bytes and their hashes.
        files = {}
        try:
            with ZipFile(BytesIO(stored)) as archive:
                for member in row['snapshot_json']['members']:
                    name = PurePosixPath(member['name']).name
                    raw = archive.read(member['name'])
                    if name in files or len(raw) != member['size_bytes'] or sha256(raw).hexdigest() != member['sha256']:
                        raise invalid()
                    files[name] = raw
            del stored
            public, _ = make_package(files, {'kind': 'delivery', 'snapshot_id': snapshot_id})
        except (BadZipFile, KeyError, ValueError) as exc:
            raise invalid('research_output_invalid') from exc
        return dict(filename=metadata['filename'], sha256=sha256(public).hexdigest()), public

    def submit_feedback(self, project_id, request, key):
        with self.store.connection(write=True) as db:
            self.store.require_project(db, project_id, role='customer')
            if request.snapshot_id is not None:
                self._publication(db, project_id, request.snapshot_id)
            existing = db.execute('''SELECT id, message, created_at, snapshot_id FROM customer_feedback
                WHERE project_id=%s AND user_id=%s AND request_key=%s''',
                (project_id, self.store.user_id, key)).fetchone()
            if existing:
                if existing['message'] != request.message or existing['snapshot_id'] != request.snapshot_id:
                    raise StorageError('research_request_conflict', '相同请求键已用于不同内容。', 409)
                return {field: existing[field] for field in ('id', 'message', 'created_at')}, 200
            require_scope_open(db, project_id)
            row = db.execute('''INSERT INTO customer_feedback (id, project_id, user_id, snapshot_id, message, request_key)
                VALUES (%s, %s, %s, %s, %s, %s) RETURNING id, message, created_at''',
                (str(uuid4()), project_id, self.store.user_id, request.snapshot_id, request.message, key)).fetchone()
            return dict(row), 201

    def submit_materials(self, project_id, request, key):
        with self.store.connection(write=True) as db:
            self.store.require_project(db, project_id, role='customer')
            # Requirement confirmation and analyst progress writes take this lock first.
            db.execute('SELECT project_id FROM research_intakes WHERE project_id=%s FOR UPDATE', (project_id,)).fetchone()
            requirement = latest_confirmed_requirement(db, project_id)
            note = request.note or None
            existing = db.execute('''SELECT s.id AS submission_id, r.id, r.version FROM customer_material_submissions s
                JOIN research_requirement_versions r ON r.id=s.requirement_version_id AND r.project_id=s.project_id
                WHERE s.project_id=%s AND s.user_id=%s AND s.request_key=%s''', (project_id, self.store.user_id, key)).fetchone()
            if existing:
                saved, = read_submissions(db, project_id, existing, existing['submission_id'])
                if (saved['requirement_version'], saved['note'], sorted(saved['file_ids'])) != (
                        request.requirement_version, note, sorted(request.file_ids)):
                    raise StorageError('research_request_conflict', '相同请求键已用于不同内容。', 409)
                return saved, 200
            if requirement is None or requirement['version'] != request.requirement_version:
                raise StorageError('research_revision_conflict', '需求已更新，请重新读取任务进度。', 409)
            assignment = read_current_assignment(db, project_id, lock=True)
            db.execute('SELECT status FROM customer_requirement_progress WHERE requirement_version_id=%s FOR UPDATE',
                       (requirement['id'],)).fetchone()
            progress = confirmed_progress(db, project_id, self.store.user_id, requirement, assignment)
            if progress['status'] != 'needs_materials':
                raise StorageError('materials_not_requested', '分析员当前没有请求补充资料，请重新读取任务进度。', 409)
            found = db.execute('SELECT count(*) AS n FROM files WHERE project_id=%s AND id=ANY(%s)'
                               + self.delivery.assets.material_filter, (project_id, request.file_ids)).fetchone()['n']
            if found != len(request.file_ids):
                raise StorageError('material_file_invalid', '请选择本项目已上传完成的资料文件。', 422)
            require_scope_open(db, project_id, file_ids=request.file_ids)
            revision = assignment.revision if assignment else None
            submission = str(uuid4())
            db.execute('''INSERT INTO customer_material_submissions
                (id, project_id, requirement_version_id, assignment_revision, user_id, request_key, note)
                VALUES (%s,%s,%s,%s,%s,%s,%s)''',
                (submission, project_id, requirement['id'], revision, self.store.user_id, key, note))
            for file_id in request.file_ids:
                db.execute('''INSERT INTO customer_material_submission_files (submission_id, file_id, project_id)
                    VALUES (%s,%s,%s)''', (submission, file_id, project_id))
            db.execute('''UPDATE customer_requirement_progress SET status='materials_submitted', updated_at=clock_timestamp()
                WHERE requirement_version_id=%s AND project_id=%s AND assignment_revision IS NOT DISTINCT FROM %s::bigint''',
                (requirement['id'], project_id, revision))
            return read_submissions(db, project_id, requirement, submission)[0], 201
