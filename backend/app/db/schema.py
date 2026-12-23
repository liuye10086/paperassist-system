"""SQLAlchemy Core metadata matching the persisted PaperAssist v6 contract."""

from sqlalchemy.dialects.postgresql import DOUBLE_PRECISION, JSONB

from sqlalchemy import (
    Boolean, BigInteger, CheckConstraint, Column, ForeignKey, Identity, Index, Integer,
    MetaData, Table, Text, UniqueConstraint, text,
)


metadata = MetaData()

projects = Table(
    "projects", metadata,
    Column("id", Text, primary_key=True),
    Column("name", Text, nullable=False),
    Column("research_topic", Text, nullable=False),
    Column("project_type", Text, nullable=False),
    Column("created_at", Text, nullable=False),
    Column("updated_at", Text, nullable=False),
    Column("owner_id", Text, ForeignKey("users.id")),
    Column("default_output_language", Text, nullable=False, server_default="zh-CN"),
    UniqueConstraint('id', 'owner_id', name='projects_owner_scope_key'),
    CheckConstraint("default_output_language IN ('zh-CN', 'en')", name="projects_output_language_check"),
    CheckConstraint("project_type IN ('sci', 'thesis', 'research')", name="projects_project_type_check"),
)

files = Table(
    "files", metadata,
    Column("id", Text, primary_key=True),
    Column("project_id", Text, ForeignKey("projects.id"), nullable=False),
    Column("filename", Text, nullable=False),
    Column("file_type", Text, nullable=False),
    CheckConstraint("file_type IN ('xlsx','docx','pdf','png','jpeg','tiff','bio_bundle','bio_component')", name="files_type_check"),
    Column("size_bytes", BigInteger, nullable=False),
    Column("sha256", Text, nullable=False),
    Column("uploaded_at", Text, nullable=False),
    Column("parse_status", Text, nullable=False),
    Column("error_json", Text),
    Column("preview_json", Text),
    Column("uploader_id", Text, ForeignKey("users.id")),
    Column("storage_backend", Text, nullable=False, server_default="local"),
    Column("object_key", Text),
    Column("metadata_revision", Integer, nullable=False, server_default=text("1")),
    Column("parse_revision", Integer, nullable=False, server_default=text("0")),
    Column("upload_item_id", Text, ForeignKey("file_upload_items.id", name="files_upload_item_id_fkey")),
    Column('upload_actor_id', Text, ForeignKey('users.id', name='files_upload_actor_fk')),
    UniqueConstraint("upload_item_id", name="files_upload_item_key"),
    CheckConstraint("parse_revision >= 0", name="files_parse_revision_check"),
    CheckConstraint("storage_backend = 'local'", name="files_storage_backend_check"),
    CheckConstraint("metadata_revision >= 1", name="files_metadata_revision_check"),
    CheckConstraint("parse_status IN ('queued', 'parsing', 'parsed', 'failed', 'stored')", name="files_parse_status_check"),
)
Index("files_project", files.c.project_id, files.c.uploaded_at.desc())
Index("files_project_uploaded_id", files.c.project_id, files.c.uploaded_at.desc(), files.c.id.asc())

file_purposes = Table(
    "file_purposes", metadata,
    Column("file_id", Text, ForeignKey("files.id"), primary_key=True),
    Column("purpose", Text, primary_key=True),
    Column("assigned_by", Text, ForeignKey("users.id")),
    Column("assigned_at", Text, nullable=False),
    CheckConstraint("purpose IN ('raw_data','figure','methods','school_template','paper','revision_material')", name="file_purposes_purpose_check"),
)

analysis_setups = Table(
    "analysis_setups", metadata,
    Column("file_id", Text, ForeignKey("files.id"), primary_key=True),
    Column("revision", Integer, nullable=False),
    Column("setup_json", Text, nullable=False),
)

analysis_runs = Table(
    "analysis_runs", metadata,
    Column("id", Text, primary_key=True),
    Column("file_id", Text, ForeignKey("files.id"), nullable=False),
    Column("setup_revision", Integer, nullable=False),
    Column("engine_version", Text, nullable=False),
    Column("completed_at", Text, nullable=False),
    Column("result_json", Text, nullable=False),
    UniqueConstraint("file_id", "setup_revision", "engine_version", name="analysis_runs_input_key"),
)

figures = Table(
    "figures", metadata,
    Column("id", Text, primary_key=True),
    Column("analysis_run_id", Text, ForeignKey("analysis_runs.id"), nullable=False),
    Column("renderer_version", Text, nullable=False),
    Column("figure_json", Text, nullable=False),
    Column("figure_config_version_id", Text, ForeignKey("figure_config_versions.id"), nullable=True),
)

figure_jobs = Table(
    "figure_jobs", metadata,
    Column("id", Text, primary_key=True),
    Column("analysis_run_id", Text, ForeignKey("analysis_runs.id"), nullable=False),
    Column("renderer_version", Text, nullable=False),
    Column("created_at", Text, nullable=False),
    Column("job_json", Text, nullable=False),
    Column("seq", BigInteger, Identity(always=True), nullable=False, unique=True),
)
Index("figure_jobs_run", figure_jobs.c.analysis_run_id, figure_jobs.c.created_at.desc())

explanations = Table(
    "explanations", metadata,
    Column("id", Text, primary_key=True),
    Column("analysis_run_id", Text, ForeignKey("analysis_runs.id"), nullable=False),
    Column("figure_id", Text, ForeignKey("figures.id"), nullable=False),
    Column("engine_version", Text, nullable=False),
    Column("explanation_json", Text, nullable=False),
    UniqueConstraint("figure_id", "engine_version", name="explanations_input_key"),
)

explanation_jobs = Table(
    "explanation_jobs", metadata,
    Column("id", Text, primary_key=True),
    Column("analysis_run_id", Text, ForeignKey("analysis_runs.id"), nullable=False),
    Column("figure_id", Text, ForeignKey("figures.id"), nullable=False),
    Column("engine_version", Text, nullable=False),
    Column("created_at", Text, nullable=False),
    Column("job_json", Text, nullable=False),
    Column("seq", BigInteger, Identity(always=True), nullable=False, unique=True),
)
Index("explanation_jobs_figure", explanation_jobs.c.figure_id, explanation_jobs.c.created_at.desc())

reports = Table(
    "reports", metadata,
    Column("id", Text, primary_key=True),
    Column("analysis_run_id", Text, ForeignKey("analysis_runs.id"), nullable=False),
    Column("explanation_id", Text, ForeignKey("explanations.id"), nullable=False),
    Column("renderer_version", Text, nullable=False),
    Column("report_json", Text, nullable=False),
    Column("input_json", Text, nullable=False),
    Column("report_context_id", Text, nullable=False, server_default=text("''")),
    UniqueConstraint("explanation_id", "renderer_version", "report_context_id", name="reports_input_key"),
)

Index("projects_owner", projects.c.owner_id)
users = Table("users", metadata,
    Column("id", Text, primary_key=True),
    Column("email", Text, nullable=False, unique=True),
    Column("password_hash", Text),
    Column("email_verified_at", DOUBLE_PRECISION),
    Column("auth_version", BigInteger, nullable=False, server_default=text('1')),
    Column("role", Text),
    Column("active", Boolean, nullable=False),
    Column("review_status", Text, nullable=False, server_default="approved"),
    Column("created_at", DOUBLE_PRECISION, nullable=False),
    Column("updated_at", DOUBLE_PRECISION, nullable=False),
    Column("admin_revision", Integer, nullable=False, server_default=text('1')),
    CheckConstraint('admin_revision>=1', name='users_admin_revision_check'),
    Column("ui_language", Text, nullable=False, server_default="zh-CN"),
    CheckConstraint("ui_language IN ('zh-CN', 'en')", name="users_ui_language_check"),
    CheckConstraint("role IN ('customer','admin','analyst')", name="users_role_check"),
    CheckConstraint("(review_status='approved' AND role IS NOT NULL) OR "
                    "(review_status IN ('pending','rejected') AND role IS NULL AND NOT active)",
                    name="users_review_status_check"))
account_deletions = Table("account_deletions", metadata,
    Column("user_id", Text, ForeignKey("users.id"), primary_key=True),
    Column("assets", JSONB, nullable=False),
)
sessions = Table("sessions", metadata,
    Column("token_hash", Text, primary_key=True),
    Column("user_id", Text, ForeignKey("users.id"), nullable=False),
    Column("csrf_token", Text, nullable=False),
    Column("created_at", DOUBLE_PRECISION, nullable=False),
    Column("last_seen_at", DOUBLE_PRECISION, nullable=False),
    Column("activity_at", DOUBLE_PRECISION),
    Column("password_at", DOUBLE_PRECISION),
    Column("auth_method", Text),
    Column("legacy_idle_seconds", Integer),
    Column("expires_at", DOUBLE_PRECISION, nullable=False))
Index("sessions_user", sessions.c.user_id)
auth_login_attempts = Table("auth_login_attempts", metadata,
    Column("id", BigInteger, Identity(), primary_key=True),
    Column("email", Text, nullable=False),
    Column("client_ip", Text, nullable=False),
    Column("attempted_at", DOUBLE_PRECISION, nullable=False))
Index("auth_attempts_email_time", auth_login_attempts.c.email, auth_login_attempts.c.attempted_at)
Index("auth_attempts_ip_time", auth_login_attempts.c.client_ip, auth_login_attempts.c.attempted_at)

session_revocations = Table("session_revocations", metadata,
    Column("token_hash", Text, primary_key=True),
    Column("user_id", Text, ForeignKey("users.id"), nullable=False),
    Column("reason", Text, nullable=False),
    Column("revoked_at", DOUBLE_PRECISION, nullable=False),
    Column("source", Text, nullable=False))
Index("session_revocations_user_time", session_revocations.c.user_id, session_revocations.c.revoked_at)

password_recovery_codes = Table("password_recovery_codes", metadata,
    Column("code_hash", Text, primary_key=True),
    Column("user_id", Text, ForeignKey("users.id"), nullable=False),
    Column("created_at", DOUBLE_PRECISION, nullable=False),
    Column("expires_at", DOUBLE_PRECISION, nullable=False),
    Column("used_at", DOUBLE_PRECISION),
    Column("revoked_at", DOUBLE_PRECISION),
    CheckConstraint("used_at IS NULL OR revoked_at IS NULL", name="recovery_single_terminal_state"))
Index("password_recovery_user", password_recovery_codes.c.user_id)

auth_password_attempts = Table("auth_password_attempts", metadata,
    Column("id", BigInteger, Identity(), primary_key=True),
    Column("user_id", Text, ForeignKey("users.id")),
    Column("code_hash", Text),
    Column("client_ip", Text, nullable=False),
    Column("attempted_at", DOUBLE_PRECISION, nullable=False))
Index("password_attempts_user_time", auth_password_attempts.c.user_id, auth_password_attempts.c.attempted_at)
Index("password_attempts_code_time", auth_password_attempts.c.code_hash, auth_password_attempts.c.attempted_at)
Index("password_attempts_ip_time", auth_password_attempts.c.client_ip, auth_password_attempts.c.attempted_at)
Index("projects_owner_updated", projects.c.owner_id, projects.c.updated_at.desc(), projects.c.id.asc())
Index("explanations_run", explanations.c.analysis_run_id)
Index("explanation_jobs_run", explanation_jobs.c.analysis_run_id)
Index("reports_run", reports.c.analysis_run_id)

from app.db.task_schema import define_task_tables

tasks, task_attempts, task_events, task_outbox = define_task_tables(metadata)

from app.db.model_usage_schema import define_model_usage_tables

model_budgets, model_calls, usage_events, budget_reservations = define_model_usage_tables(metadata)

from app.db.task_wait_schema import define_task_wait_tables

task_waits, task_resume_requests = define_task_wait_tables(metadata)

from app.db.task_error_schema import add_task_error_columns

add_task_error_columns(tasks, task_attempts, task_events)
tasks.append_column(Column('verification_failure', JSONB(none_as_null=True)))

from app.db.file_parsing_schema import define_file_parsing_tables
file_upload_batches, file_upload_items, file_parse_results = define_file_parsing_tables(metadata)

from app.db.dataset_schema import define_dataset_tables
file_structure_versions, dataset_versions = define_dataset_tables(metadata)

from app.db.dataset_preparation_schema import define_dataset_preparation_tables
task_checkpoints, dataset_preparation_decisions, prepared_dataset_versions = define_dataset_preparation_tables(metadata)
from app.db.quality_derivations_schema import define_quality_derivations
prepared_dataset_derivations = define_quality_derivations(metadata)

from app.db.analysis_plan_schema import define_analysis_plan_tables
analysis_plan_decisions, confirmed_analysis_plans = define_analysis_plan_tables(metadata)

from app.db.ocr_review_schema import define_ocr_review_tables
ocr_review_decisions, ocr_review_versions = define_ocr_review_tables(metadata)

from app.db.file_lifecycle_schema import define_file_lifecycle_tables
file_deletion_requests, file_reparse_assessments = define_file_lifecycle_tables(metadata)
Index('file_upload_batches_owner_created', file_upload_batches.c.project_id, file_upload_batches.c.user_id,
      file_upload_batches.c.created_at.desc(), file_upload_batches.c.id)

from app.db.figure_workbench_schema import define_figure_workbench_tables
figure_configurations, figure_config_versions, figure_projection_decisions, figure_projection_results = define_figure_workbench_tables(metadata)
Index('figures_legacy_input_key', figures.c.analysis_run_id, figures.c.renderer_version,
      unique=True, postgresql_where=text('figure_config_version_id IS NULL'))
Index('figures_config_input_key', figures.c.figure_config_version_id, figures.c.renderer_version,
      unique=True, postgresql_where=text('figure_config_version_id IS NOT NULL'))

from app.db.report_collection_schema import define_report_collection_tables
report_collections, report_collection_versions, report_collection_items, report_build_requests, collection_reports = define_report_collection_tables(metadata)

from app.db.research_materials_schema import define_research_materials
prepared_dataset_derivations_v3, external_evidence_versions = define_research_materials(metadata)

from app.db.literature_schema import define_literature_tables
literature_records, literature_searches, project_references, literature_fetch_receipts, literature_search_hits, ncbi_rate_limits = define_literature_tables(metadata)

from app.db.literature_evidence_schema import define_literature_evidence_tables
literature_materials, literature_claims, literature_claim_versions, literature_claim_evidence, literature_claim_reviews, literature_claim_supplements = define_literature_evidence_tables(metadata)

from app.db.literature_assistance_schema import define_literature_assistance_tables
literature_assistance_requests, = define_literature_assistance_tables(metadata)

from app.db.literature_pmc_schema import define_literature_pmc_tables
literature_pmc_receipts, = define_literature_pmc_tables(metadata)

from app.db.literature_citation_schema import define_literature_citation_tables
literature_citation_metadata_versions, literature_material_confirmations, literature_citation_drafts, literature_citation_versions = define_literature_citation_tables(metadata)

from app.db.literature_check_schema import define_literature_check_tables
literature_check_receipts, = define_literature_check_tables(metadata)

from app.db.manuscript_schema import define_manuscript_tables
manuscripts, manuscript_versions, manuscript_sources, manuscript_citations, manuscript_exports = define_manuscript_tables(metadata)
from app.db.manuscript_presentation_schema import define_manuscript_presentation_table
manuscript_presentation_versions=define_manuscript_presentation_table(metadata)

from app.db.pdf_export_schema import define_pdf_export_tables
pdf_exports, = define_pdf_export_tables(metadata)

from app.db.manuscript_writing_schema import define_manuscript_writing_tables
manuscript_writing_requests, = define_manuscript_writing_tables(metadata)
from app.db.manuscript_review_schema import define_manuscript_review_tables
manuscript_reviews, = define_manuscript_review_tables(metadata)

from app.db.layout_export_schema import define_layout_export_tables
layout_exports, = define_layout_export_tables(metadata)

from app.db.manuscript_writing_live_schema import define_manuscript_writing_live_tables
manuscript_writing_bundles, manuscript_writing_authorizations, manuscript_writing_authorized_tasks, manuscript_writing_call_admissions = define_manuscript_writing_live_tables(metadata)

from app.db.manuscript_writing_review_schema import define_manuscript_writing_review_tables
(manuscript_writing_reviews,) = define_manuscript_writing_review_tables(metadata)

from app.db.manuscript_writing_language_schema import define_manuscript_writing_language_tables
(manuscript_writing_language_reviews,) = define_manuscript_writing_language_tables(metadata)

from app.db.manuscript_figure_language_schema import define_manuscript_figure_language_tables
(manuscript_figure_language_versions,) = define_manuscript_figure_language_tables(metadata)

# Scoped original/document references for school template snapshots.
UniqueConstraint(files.c.id,files.c.project_id,name='files_project_scope_key')
UniqueConstraint(file_parse_results.c.id,file_parse_results.c.file_id,name='fpr_file_scope_key')
from app.db.paper_materials_schema import define_paper_material_notes
paper_material_notes = define_paper_material_notes(metadata)

from app.db.school_template_schema import define_school_template_tables
thesis_profiles,school_template_versions,school_template_sources,school_template_confirmations=define_school_template_tables(metadata)

from app.db.school_change_schema import define_school_change_table
manuscript_school_changes=define_school_change_table(metadata)

from app.db.journal_schema import define_journal_tables
journal_profiles,journal_recommendations,journal_material_refs=define_journal_tables(metadata)

from app.db.journal_format_schema import define_journal_format_tables
journal_guides,journal_targets,journal_format_checks=define_journal_format_tables(metadata)

from .journal_adaptation_schema import define_journal_adaptation_tables
journal_adaptations,journal_submission_events=define_journal_adaptation_tables(metadata)

from app.db.review_round_schema import define_review_round_tables
review_rounds,review_round_events=define_review_round_tables(metadata)

from app.db.review_revision_schema import define_review_revision_tables
review_revision_runs,review_documents,review_document_exports=define_review_revision_tables(metadata)

from app.db.review_continuation_schema import define_review_continuation_tables
review_round_user_returns,review_round_continuations,project_review_progress_events=define_review_continuation_tables(metadata)

from app.db.review_science_schema import define_review_science_tables
review_opinion_task_links,review_analysis_adoptions=define_review_science_tables(metadata)
from app.db.review_figure_schema import define_review_figure_tables
review_figure_adoptions,=define_review_figure_tables(metadata)

from app.db.admin_operations_schema import define_admin_operations_tables
admin_audit_events,operational_request_events,operational_collection=define_admin_operations_tables(
    metadata, include_task_operation=True, include_account_roles=True, include_registration_review=True)

from app.db.account_registration_schema import define_registration_tables
account_registrations, auth_registration_attempts = define_registration_tables(metadata)

from app.db.admin_configuration_schema import define_admin_configuration_tables
admin_configuration_versions,admin_configuration_validations,admin_configuration_pointer,admin_configuration_events,admin_configuration_bindings,admin_usage_summaries=define_admin_configuration_tables(metadata)

from app.db.storage_governance_schema import define_storage_governance_tables
storage_policies,storage_objects,storage_references,storage_reservations,storage_inventory_scans,storage_policy_events=define_storage_governance_tables(metadata)
from app.db.storage_deletion_schema import define_storage_deletion_tables
storage_disposable_fixtures,storage_deletion_operations,storage_deletion_items,storage_deletion_events=define_storage_deletion_tables(metadata)

from .school_suggestion_schema import define_school_suggestion_table
school_rule_suggestions=define_school_suggestion_table(metadata)
from .reader_report_schema import define_reader_report_tables
reader_report_narratives, reader_report_narrative_requests = define_reader_report_tables(metadata)

from app.db.research_intake_schema import define_research_intake_tables
research_intakes,research_deliveries,research_requirement_versions,research_design_versions,research_material_refs=define_research_intake_tables(metadata)
from app.db.bio_dataset_schema import define_bio_dataset_tables
bio_datasets,bio_imports,bio_import_files,bio_dataset_versions,bio_dataset_members=define_bio_dataset_tables(metadata)

from app.db.bio_analysis_schema import define_bio_analysis_tables
define_bio_analysis_tables(metadata)

from app.db.research_results_schema import define_research_results_tables
define_research_results_tables(metadata)

from .bio_report_context_schema import define_bio_report_context_tables
define_bio_report_context_tables(metadata)

from .statistics_report_context_schema import define_statistics_report_context_tables
define_statistics_report_context_tables(metadata)

from app.db.bio_insights_schema import define_bio_insights_tables
define_bio_insights_tables(metadata)

from app.db.delivery_schema import define_delivery_tables
define_delivery_tables(metadata)

from app.db.customer_workspace_schema import define_customer_workspace_tables, define_material_submission_tables
define_customer_workspace_tables(metadata, include_assignment_revision=True, include_materials_submitted=True,
                                 include_release_audit=True)
define_material_submission_tables(metadata)

from app.db.project_assignment_schema import define_project_assignment_tables
define_project_assignment_tables(metadata)

from app.db.bio_cloud_schema import define_bio_cloud_tables
define_bio_cloud_tables(metadata)

from app.db.analysis_request_receipt_schema import define_analysis_request_receipts
analysis_request_receipts=define_analysis_request_receipts(metadata)

from app.db.delivery_artifact_schema import define_delivery_artifact_sources
delivery_artifact_sources = define_delivery_artifact_sources(metadata)

from .statistics_legacy_export_schema import define_statistics_legacy_exports
define_statistics_legacy_exports(metadata)

from .billing_schema import ORDER_MODE_0099, define_billing_tables
define_billing_tables(metadata)

# Revision 0099 imports billing_tables directly. Preserve its original order constraint and Stripe column.
_billing_0099 = MetaData()
for _name in ('users', 'projects'):
    metadata.tables[_name].to_metadata(_billing_0099)
billing_tables = define_billing_tables(_billing_0099, order_mode=ORDER_MODE_0099, stripe_asset='payment_link')

from .billing_usage_schema import define_billing_usage_tables
define_billing_usage_tables(metadata)

from .email_auth_schema import define_email_auth
email_auth_tables = define_email_auth(metadata)
