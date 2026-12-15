import pytest
from alembic import command

from app.db.database import alembic_config, database_connection
from tests.db.test_task_schema import NOW, seed_owner


@pytest.mark.initial_revision('0073_analysis_request_receipts')
def test_request_identity_survives_refused_downgrade(postgres_migration_config):
    with database_connection(write=True) as db:
        seed_owner(db)
        db.execute('''INSERT INTO analysis_request_receipts
            (id,user_id,project_id,kind,request_key,request_digest,target_id,created_at)
            VALUES ('receipt','u','p','research_report','request',%s,'report',%s)''', ('a' * 64, NOW))
        before = dict(db.execute('SELECT * FROM analysis_request_receipts').fetchone())
    settings = alembic_config()
    settings.attributes['database_config'] = postgres_migration_config
    with pytest.raises(RuntimeError, match='Request identities are retained'):
        command.downgrade(settings, '0072_single_cell_annotations')
    with database_connection() as db:
        assert db.execute('SELECT version_num FROM alembic_version').fetchone()['version_num'] == '0073_analysis_request_receipts'
        assert dict(db.execute('SELECT * FROM analysis_request_receipts').fetchone()) == before


@pytest.mark.initial_revision('0075_account_roles')
@pytest.mark.parametrize('role,active,review_status', [(None, False, 'pending'), ('customer', True, 'approved')])
def test_account_review_survives_refused_downgrade(postgres_migration_config, role, active, review_status):
    with database_connection(write=True) as db:
        db.execute('''INSERT INTO users(id,email,password_hash,role,active,created_at,updated_at,review_status)
            VALUES ('account','review@example.invalid','synthetic',%s,%s,1,1,%s)''', (role, active, review_status))
        before = dict(db.execute('SELECT * FROM users').fetchone())
    settings = alembic_config()
    settings.attributes['database_config'] = postgres_migration_config
    with pytest.raises(RuntimeError, match='Account roles or review records require schema 0075'):
        command.downgrade(settings, '0074_tabular_import_file_limit')
    with database_connection() as db:
        assert db.execute('SELECT version_num FROM alembic_version').fetchone()['version_num'] == '0075_account_roles'
        assert dict(db.execute('SELECT * FROM users').fetchone()) == before

@pytest.mark.initial_revision('0097_delivery_release_audit')
def test_shared_task_keys_survive_upgrade_and_block_destructive_downgrade(postgres_migration_config):
    insert = """INSERT INTO analysis_request_receipts
        (id,user_id,project_id,kind,request_key,request_digest,target_id,created_at)
        VALUES (%s,'u','p',%s,'request',%s,%s,%s)"""
    settings = alembic_config()
    settings.attributes['database_config'] = postgres_migration_config
    with database_connection(write=True) as db:
        seed_owner(db)
        db.execute(insert, ('original', 'research_report', 'a' * 64, 'report', NOW))
        original = dict(db.execute('SELECT * FROM analysis_request_receipts').fetchone())
    command.upgrade(settings, '0098_analysis_task_receipts')
    command.downgrade(settings, '0097_delivery_release_audit')
    with database_connection() as db:
        assert [dict(row) for row in db.execute('SELECT * FROM analysis_request_receipts')] == [original]
    command.upgrade(settings, '0098_analysis_task_receipts')
    with database_connection(write=True) as db:
        for kind in ('statistics_compute', 'analysis_recommendation'):
            db.execute(insert, (kind, kind, 'b' * 64, kind + '-task', NOW))
        before = [dict(row) for row in db.execute('SELECT * FROM analysis_request_receipts ORDER BY id')]
        assert len(before) == 3 and original in before
    with pytest.raises(RuntimeError, match='Shared task receipts exist'):
        command.downgrade(settings, '0097_delivery_release_audit')
    with database_connection() as db:
        assert db.execute('SELECT version_num FROM alembic_version').fetchone()['version_num'] == '0098_analysis_task_receipts'
        assert [dict(row) for row in db.execute('SELECT * FROM analysis_request_receipts ORDER BY id')] == before


def test_signed_release_prevents_downgrade_past_its_attribution(postgres_migration_config):
    from fastapi.testclient import TestClient
    from app.main import app
    from tests.api.test_analyst_workspace import assign, freeze_body, upload_material
    from tests.api.test_customer_workspace import create_customer_project, sign_in, write_requirements

    with TestClient(app) as customer, TestClient(app) as analyst, TestClient(app) as admin:
        owner_id = sign_in(customer, 'owner@audit.test', 'customer')
        analyst_id = sign_in(analyst, 'analyst@audit.test', 'analyst')
        sign_in(admin, 'admin@audit.test', 'admin')
        project = create_customer_project(customer)
        file_id, _ = upload_material(customer, project)
        requirement = write_requirements(customer, project, 1, 'confirm')
        revision = assign(admin, project, analyst_id)
        delivery = analyst.get(project + '/research-intake').json()['deliveries'][0]['id']
        draft = freeze_body(requirement, file_id)
        preview = analyst.post(f'{project}/deliveries/{delivery}/snapshots/preview', json=draft)
        assert preview.status_code == 200, preview.text
        fingerprint = preview.json()['preview_sha256']
        published = analyst.post(project + '/analyst-workspace/publish', json={
            'title': 'Synthetic release', 'assignment_revision': revision, 'delivery_id': delivery,
            'snapshot': draft, 'preview_sha256': fingerprint,
        })
        assert published.status_code == 201, published.text
    settings = alembic_config()
    settings.attributes['database_config'] = postgres_migration_config
    with pytest.raises(RuntimeError, match='Billing records exist'):
        command.downgrade(settings, '0097_delivery_release_audit')
    # Remove only the fixture exemption before testing the older release guard.
    with database_connection(write=True) as db:
        assert db.execute('DELETE FROM billing_exemptions WHERE user_id=%s RETURNING user_id',
                          (owner_id,)).fetchone()['user_id'] == owner_id
    command.downgrade(settings, '0097_delivery_release_audit')
    with pytest.raises(RuntimeError, match='Customer release audit history exists'):
        command.downgrade(settings, '0096_statistics_report_context')
    with database_connection() as db:
        assert db.execute('SELECT version_num FROM alembic_version').fetchone()['version_num'] == '0097_delivery_release_audit'
        audit = db.execute('SELECT assignment_revision, preview_sha256 FROM customer_delivery_publications').fetchone()
        assert dict(audit) == {'assignment_revision': revision, 'preview_sha256': fingerprint}
