"""Establish a single cutover, register previous projects and seed one-off prices."""

from alembic import op
from app.db.database import get_database_config
from app.db.schema import billing_tables

revision = '0099_project_billing'
down_revision = '0098_analysis_task_receipts'
branch_labels = depends_on = None


def upgrade():
    db = op.get_bind()
    for table in billing_tables:
        table.create(db)
    db.exec_driver_sql("INSERT INTO billing_activation (id) VALUES (1)")
    db.exec_driver_sql("""INSERT INTO billing_products(code,usd_cents,cny_fen,grant_micro_usd) VALUES
        ('basic',1900,14900,8000000), ('pro',2900,24900,15000000), ('topup',1000,7900,5000000)""")
    test = get_database_config().environment != 'production'
    db.exec_driver_sql(
        """INSERT INTO billing_channels(code,enabled,mode,test)
        VALUES ('alipay',true,'manual',%s),('stripe',true,'manual',%s)""",
        (test, test),
    )
    # No timestamp comparison. Only rows visible in this migration belong to the legacy cohort.
    db.exec_driver_sql("""LOCK TABLE projects IN SHARE ROW EXCLUSIVE MODE""")
    db.exec_driver_sql("""INSERT INTO billing_projects(project_id,user_id,kind,created_at)
        SELECT id,owner_id,'legacy',created_at FROM projects""")
    # Trusted imports, bootstrap ownership changes and direct staff creation all need a cost account.
    # The paid creation path sets plan and balance before the same transaction commits.
    db.exec_driver_sql("""CREATE FUNCTION register_project_billing() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            INSERT INTO billing_projects(project_id,user_id,kind,created_at)
                VALUES (NEW.id,NEW.owner_id,'exempt',NEW.created_at)
                ON CONFLICT (project_id) DO UPDATE SET user_id=EXCLUDED.user_id;
            RETURN NEW;
        END $$""")
    db.exec_driver_sql(
        """CREATE TRIGGER register_project_billing AFTER INSERT OR UPDATE OF owner_id ON projects
        FOR EACH ROW EXECUTE FUNCTION register_project_billing()"""
    )


def downgrade():
    db = op.get_bind()
    if db.exec_driver_sql("""SELECT EXISTS(SELECT FROM billing_orders) OR EXISTS(SELECT FROM billing_drafts)
        OR EXISTS(SELECT FROM billing_audit) OR EXISTS(SELECT FROM billing_exemptions)
        OR EXISTS(SELECT FROM billing_projects WHERE kind='paid')""").scalar_one():
        raise RuntimeError(
            'Billing records exist. Preserve the database and restore a compatible application.'
        )
    db.exec_driver_sql('DROP TRIGGER register_project_billing ON projects')
    db.exec_driver_sql('DROP FUNCTION register_project_billing()')
    for table in reversed(billing_tables):
        table.drop(db)
