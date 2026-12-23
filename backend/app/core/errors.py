"""Shared public errors; parameters never contain arbitrary input or exceptions."""
import logging
import re

from starlette.responses import JSONResponse


PUBLIC_CODES = frozenset('''
otp_invalid otp_rate_limited captcha_required mail_unavailable mail_test_rate_limited
email_binding_required email_unavailable registration_retired
billing_not_found billing_order_conflict billing_settings_changed billing_state_changed billing_unavailable billing_manual_limit billing_restore_limit billing_config_invalid
billing_reference_required billing_transaction_claimed billing_reason_required billing_empty billing_busy billing_frozen billing_task_limit
billing_price_invalid billing_project_missing billing_image_invalid account_billing_unsettled
model_reconciliation_input_invalid model_reconciliation_event_conflict model_reconciliation_revision_conflict
model_reconciliation_transition_invalid model_reconciliation_object_mismatch model_reconciliation_container_ambiguous
model_reconciliation_accounting_invalid
draft_feedback_incomplete draft_feedback_too_long
analysis_quality_required customer_sample_information_read_only
bio_design_sample_mismatch
presentation_citation_unresolved presentation_consistency_conflict presentation_language_unavailable
blind_review_removed
bio_cloud_price_unverified bio_cloud_budget_exceeded
bio_cloud_disabled bio_cloud_configuration_invalid bio_cloud_provider_unavailable bio_cloud_not_found bio_cloud_idempotency_conflict bio_cloud_profile_unverified bio_cloud_profile_mismatch bio_cloud_active_run bio_cloud_input_not_ready bio_cloud_configuration_changed bio_cloud_input_limit bio_cloud_retry_requires_review bio_cloud_upload_unknown bio_cloud_upload_not_ready bio_cloud_part_invalid bio_cloud_part_changed bio_cloud_parts_incomplete bio_cloud_upload_integrity bio_cloud_submission_unknown bio_cloud_output_invalid bio_cloud_input_changed bio_cloud_remote_failed bio_cloud_polling_failed bio_cloud_cancelled bio_cloud_reconciliation_invalid
bio_insight_locator_invalid bio_insight_sheet_invalid bio_insight_parse_conflict bio_insight_column_mapping_invalid bio_insight_file_unsupported bio_insight_file_limit_exceeded bio_insight_table_limit_exceeded bio_insight_table_unsupported bio_insight_resource_format_mismatch bio_insight_resource_release_characters bio_insight_source_incomplete bio_insight_source_unsupported bio_insight_source_conflict bio_insight_not_found bio_insight_limit_exceeded bio_insight_revision_conflict bio_insight_idempotency_conflict bio_insight_plan_unconfirmed bio_insight_design_blocked bio_insight_not_ready bio_insight_parse_required bio_insight_table_invalid bio_insight_resource_invalid bio_insight_file_invalid bio_insights_input_invalid bio_insights_figure_layout_too_small bio_insights_output_invalid bio_insights_environment_unavailable bio_insights_isolation_unavailable bio_insights_resource_exceeded bio_insights_timeout bio_insights_design_blocked
reader_report_narrative_required reader_report_not_configured reader_report_input_limit reader_report_budget_limit research_source_conflict research_source_not_found research_source_incomplete research_source_unsupported research_locator_invalid research_source_limit_exceeded research_fact_unresolved research_delivery_unavailable research_figure_limit_exceeded research_export_limit_exceeded research_output_invalid
research_environment_unavailable research_render_timeout research_figure_renderer_retired research_idempotency_conflict paper_figure_original_in_use paper_figure_assembly_cancelled
delivery_source_mismatch delivery_member_source_conflict delivery_member_file_changed delivery_member_source_missing delivery_member_source_incomplete delivery_member_duplicate delivery_requirement_changed delivery_snapshot_changed
delivery_preview_changed delivery_review_required
research_request_key_required research_intake_not_found research_version_not_found research_material_invalid research_design_invalid research_requirement_invalid research_content_too_large research_request_conflict research_revision_conflict research_writing_unavailable
bio_import_not_found bio_dataset_not_found bio_version_not_found bio_member_not_found bio_source_conflict bio_candidate_conflict bio_revision_conflict bio_import_invalid bio_environment_unavailable bio_parse_failed bio_parse_timeout bio_limit_exceeded bio_bundle_invalid bio_output_invalid bio_manifest_invalid bio_role_invalid bio_import_not_ready
bio_parse_resource_limit bio_input_limit bio_archive_invalid bio_matrix_invalid bio_duplicate_coordinate bio_components_mismatch bio_source_changed bio_format_unsupported
bio_isolation_unavailable bio_analysis_timeout bio_resource_exceeded bio_analysis_not_found bio_recipe_not_found bio_mapping_not_found bio_annotation_not_found bio_figure_not_found bio_processed_not_found bio_request_not_found bio_input_integrity_changed bio_recipe_invalid bio_mapping_invalid bio_annotation_invalid bio_annotation_species_invalid bio_confirmation_stale bio_result_not_ready bio_h5_unsupported bio_h5_matrix_mismatch bio_insufficient_observations
manuscript_source_limit manuscript_exists
manuscript_table_empty manuscript_table_limit manuscript_table_values_required manuscript_table_worksheets_required
thesis_chapter_unavailable thesis_chapter_protected thesis_draft_materials_required thesis_work_draft_no_writable_chapter manuscript_review_heading_language manuscript_finding_figure_reference
paper_materials_unavailable paper_material_revision_conflict paper_material_target_unavailable
paper_material_file_unsupported paper_material_file_kind_changed paper_material_file_in_use
service_maintenance service_unavailable
runtime_skills_disabled runtime_skills_unavailable
admin_usage_summary_not_found literature_pmc_not_authorized numeric_process_terminated
review_continuation_invalid review_document_export_not_found review_document_export_not_ready review_document_not_found
review_progress_correction_conflict review_progress_invalid review_return_blocked review_return_invalid review_return_preview_conflict review_revision_not_ready
storage_quota_exceeded storage_disk_insufficient storage_accounting_unknown storage_policy_invalid storage_reservation_conflict storage_policy_revision_conflict
storage_deletion_pending storage_deletion_scope_unknown storage_deletion_not_authorized storage_deletion_plan_changed storage_deletion_blocked storage_deletion_identity_changed storage_deletion_idempotency_conflict storage_deletion_input_invalid storage_deletion_io_failed
configuration_invalid configuration_not_found configuration_binding_conflict configuration_revision_conflict
configuration_idempotency_conflict configuration_no_change configuration_rollback_invalid configuration_validation_required configuration_legacy_inflight
admin_query_invalid admin_user_not_found admin_self_change admin_last_active admin_revision_conflict admin_change_invalid
project_assignment_revision_conflict project_assignment_analyst_invalid project_assignment_stale
account_disabled account_pending_review account_review_rejected account_review_required customer_operation_forbidden
customer_project_type_forbidden materials_not_requested material_file_invalid
project_assignment_type_invalid sci_settings_required sci_settings_revision_conflict sci_settings_unavailable sci_template_unavailable sci_template_outline_invalid sci_resources_invalid
thesis_requirements_changed thesis_requirements_unavailable thesis_template_changed thesis_template_required thesis_figure_resources_invalid thesis_length_conflict thesis_school_length_conflict thesis_draft_length_limit
account_delete_protected account_delete_blocked account_delete_incomplete
registration_rate_limited registration_not_found registration_already_reviewed registration_unavailable auth_content_too_large
school_change_invalid school_change_preview_conflict school_change_blocked
school_export_input_invalid
layout_docx_not_found layout_docx_not_ready layout_retry_not_allowed layout_field_update_failed layout_source_invalid layout_source_mismatch layout_target_invalid layout_formula_invalid layout_formula_too_wide
pdf_export_not_found pdf_source_not_found pdf_source_not_ready pdf_export_not_ready pdf_retry_not_allowed
pdf_renderer_unavailable pdf_conversion_failed pdf_conversion_timeout pdf_renderer_busy pdf_input_invalid pdf_renderer_mismatch
literature_assistance_not_authorized literature_assistance_invalid manuscript_writing_not_authorized manuscript_writing_invalid manuscript_writing_citation_scope manuscript_writing_base_incomplete
manuscript_article_type_changed manuscript_writing_evidence_required manuscript_source_not_visible manuscript_writing_authorization_closed manuscript_writing_sources_refresh manuscript_writing_preview_stale
figure_language_unsupported figure_language_invalid_image figure_language_not_found manuscript_writing_language_invalid manuscript_writing_language_required manuscript_writing_review_invalid manuscript_writing_review_required manuscript_writing_material_blocked manuscript_writing_selection_invalid manuscript_writing_input_limit
ncbi_not_configured ncbi_unavailable ncbi_request_rejected ncbi_response_invalid
literature_not_found literature_source_conflict literature_revision_conflict literature_supplement_limit
literature_citation_conflict manuscript_not_found manuscript_revision_conflict
selected_reference_excluded selected_reference_metadata_incomplete selected_reference_quote_invalid
selected_reference_abstract_unusable selected_reference_abstract_limit
journal_catalog_unavailable sci_target_journal_required
journal_adaptation_invalid journal_adaptation_preview_conflict journal_adaptation_no_changes
manuscript_review_input_invalid manuscript_review_not_found manuscript_review_blocked manuscript_review_v2_workflow_required
authentication_configuration authentication_required csrf_invalid database_configuration
empty_file explanation_input_limit explanation_not_configured explanation_incomplete explanation_invalid explanation_invalid_json
figure_projection_invalid
explanation_output_limit explanation_refused figure_changed figure_conflict figure_missing
figure_not_found file_changed file_missing file_not_found file_not_parsed file_too_large file_metadata_conflict file_query_invalid project_image_invalid
image_not_found invalid_document encrypted_document document_too_large document_changed document_missing document_version_not_found
document_idempotency_conflict document_version_conflict document_parse_active
file_assessment_conflict file_deletion_idempotency_conflict
external_evidence_not_found external_evidence_revision_conflict
ocr_review_active
invalid_analysis_selection invalid_column invalid_credentials invalid_current_password
invalid_recovery_code invalid_request invalid_workbook login_rate_limited missing_file
no_valid_records numeric_precision openai_connection openai_incomplete openai_not_configured
openai_not_found openai_request_failed parse_failed password_rate_limited plot_files_missing
plot_invalid_image plot_invalid_result plot_label_too_long plot_no_execution plot_output_limit
plot_not_configured plot_input_limit plot_container_expired
plot_result_mismatch project_language_invalid project_not_found project_query_invalid
project_summary_query_invalid project_type_immutable project_update_invalid report_changed
report_missing report_not_found report_render_failed report_source_changed report_source_conflict
result_mismatch result_not_found setup_conflict analysis_plan_required sheet_not_found source_conflict storage_unavailable
storage_version unsupported_file_type workbook_too_large internal_error not_found method_not_allowed
request_failed permission_denied ai_configured task_submitting task_running task_completed task_uncertain task_failed task_unknown
task_not_found task_idempotency_conflict task_revision_conflict task_transition_invalid task_input_invalid task_source_conflict
task_worker_interrupted task_execution_failed task_owner_unavailable
file_batch_not_found file_batch_item_not_found file_batch_idempotency_conflict file_batch_item_conflict
file_batch_item_rejected file_upload_mismatch file_parse_pending
dataset_missing dataset_changed structure_version_conflict structure_task_pending preparation_invalid
parse_timeout parse_resource_limit parse_process_failed parse_environment_unavailable parse_output_invalid
model_usage_input_invalid model_configuration_disabled model_budget_missing model_budget_exceeded model_budget_revision_conflict
model_call_idempotency_conflict model_usage_event_conflict model_call_transition_invalid model_call_not_found
model_policy_not_configured model_policy_invalid model_submission_unknown model_response_not_found model_observation_expired
numeric_type recommendation_not_configured recommendation_invalid correlation_invalid_input correlation_sample_size correlation_input_limit correlation_constant correlation_near_constant
group_type unit_conflict pair_id_missing pair_id_duplicate pair_id_type groups_missing group_not_selected
comparison_invalid_input comparison_sample_size comparison_input_limit comparison_constant comparison_near_constant
numeric_input_limit numeric_invalid_input numeric_sample_size numeric_rank numeric_constant numeric_perfect_fit
numeric_descriptive_limit numeric_row_limit numeric_effect_limit numeric_input_bytes_limit
numeric_output_limit numeric_output_missing numeric_output_invalid numeric_timeout_invalid
numeric_separation_check numeric_separation numeric_convergence numeric_unstable numeric_overflow numeric_failure
numeric_timeout numeric_environment_unavailable numeric_resource_limit numeric_encoding numeric_id_missing numeric_id_duplicate numeric_roles_missing
model_provider_unavailable model_authentication_failed model_permission_denied model_request_rejected model_response_invalid

collection_dependencies_missing collection_duplicate_figure collection_explanation_conflict collection_idempotency_conflict collection_input_invalid collection_legacy_numbering collection_not_found collection_plan_required collection_revision_conflict collection_source_conflict figure_missing projection_limit violin_unsupported_group
'''.split())

INTERNAL_MESSAGE = '服务暂时无法完成请求，请稍后重试。'

LAYOUT_EXPRESSION_PATHS = frozenset(f'formulas.{i}.expression' for i in range(40))
LAYOUT_TARGET_PATHS = frozenset(
    [f'formulas.{i}.anchor_id' for i in range(40)]
    + [f'references.{i}.{field}' for i in range(60) for field in ('anchor_id', 'target_id', 'kind')]
    + [f'headings.{i}.anchor_id' for i in range(100)]
    + [f'landscape_anchor_ids.{i}' for i in range(16)]
    + ['pagination.body_anchor_id', 'toc.depth']
)
PUBLIC_FILENAME = re.compile(r'[^/\\<>:"|?*\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]{1,240}')


def safe_params(code, params=None):
    """Each parameter has a code-specific type and bound; no catch-all strings."""
    if not isinstance(params, dict):
        return {}
    result = {}
    if code in ('otp_rate_limited', 'mail_test_rate_limited'):
        seconds = params.get('retry_after')
        if type(seconds) is int and 1 <= seconds <= 86400:
            result['retry_after'] = seconds
    if code == 'thesis_draft_materials_required':
        missing = params.get('missing')
        chapters = params.get('chapters')
        if isinstance(missing, list) and all(item in ('study_results', 'review_evidence') for item in missing):
            result['missing'] = missing
        if isinstance(chapters, list) and len(chapters) <= 300 and all(
            isinstance(title, str) and 0 < len(title) <= 500 for title in chapters
        ):
            result['chapters'] = chapters
        return result
    if code == 'paper_figure_original_in_use':
        file_ids = params.get('file_ids')
        if isinstance(file_ids, list) and 1 <= len(file_ids) <= 6 and all(
            isinstance(file_id, str) and re.fullmatch(r'[^/\\\x00-\x1f]{1,200}', file_id) for file_id in file_ids
        ):
            result['file_ids'] = file_ids
        return result
    if code == 'manuscript_writing_material_blocked':
        reason = params.get('reason')
        if reason in ('unsupported_link', 'local_path', 'credential'):
            result['reason'] = reason
        location = params.get('location')
        position = params.get('position')
        if location in ('document_paragraph', 'document_item', 'figure_title', 'figure_caption', 'figure_panel'):
            if type(position) is int and 1 <= position <= 1_000_000:
                result.update(location=location, position=position)
        elif location in ('file_description', 'instructions', 'keywords', 'acknowledgements', 'length_requirement'):
            result['location'] = location
        name = params.get('file')
        if isinstance(name, str) and name.strip() and PUBLIC_FILENAME.fullmatch(name):
            result['file'] = name
        return result
    if code in ('delivery_source_mismatch', 'delivery_member_source_conflict', 'delivery_member_file_changed',
                'delivery_member_source_missing', 'delivery_member_source_incomplete', 'delivery_member_duplicate'):
        fields = ('file', 'other_file') if code == 'delivery_source_mismatch' else ('file',)
        for field in fields:
            name = params.get(field)
            if isinstance(name, str) and name.strip() and PUBLIC_FILENAME.fullmatch(name):
                result[field] = name
        return result
    if code == 'configuration_legacy_inflight':
        task_id=params.get('task_id')
        if isinstance(task_id,str) and re.fullmatch(r'[0-9a-f-]{36}',task_id):result['task_id']=task_id
        return result
    if code in ('layout_formula_invalid', 'layout_formula_too_wide', 'layout_target_invalid'):
        formula_error = code != 'layout_target_invalid'
        path = params.get('path')
        allowed_paths = LAYOUT_EXPRESSION_PATHS if formula_error else LAYOUT_TARGET_PATHS
        if isinstance(path, str) and len(path) <= 64 and path in allowed_paths:
            result['path'] = path
        formula_id = params.get('formula_id')
        if formula_error and isinstance(formula_id, str) and re.fullmatch(r'[A-Za-z][A-Za-z0-9_]{0,31}', formula_id):
            result['formula_id'] = formula_id
        position = params.get('position')
        if code == 'layout_formula_invalid' and type(position) is int and 0 <= position <= 2000:
            result['position'] = position
        # Raw reasons, source anchor strings and exception text are not public
        # location parameters. The UI uses the code plus these bounded fields.
        return result
    if code == 'figure_projection_invalid':
        reason = params.get('reason')
        allowed = {'missing_fields','missing_group','invalid_group','duplicate_x','invalid_numeric',
            'invalid_category','invalid_datetime','invalid_x_type','ordered_x_required','projection_empty',
            'projection_limit','violin_unsupported_group','violin_numeric_range','invalid_rule','invalid_row',
            'unsupported_projection'}
        return {'reason':reason} if isinstance(reason,str) and reason in allowed else {}
    numeric = {
        'storage_disk_insufficient': {'free_bytes': (0,2**63-1), 'threshold_bytes': (0,2**63-1), 'total_bytes': (0,2**63-1)},
        'file_too_large': {'max_bytes': (1, 2**63 - 1)},
        'numeric_precision': {'row': (1, 1_048_576)},
        'thesis_chapter_protected': {'position': (1, 300)},
        'manuscript_review_heading_language': {'position': (1, 300)},
        'manuscript_finding_figure_reference': {'position': (1, 10_000)},
        'selected_reference_excluded': {'position': (1, 20)},
        'selected_reference_metadata_incomplete': {'position': (1, 20)},
        'selected_reference_quote_invalid': {'position': (1, 20)},
        'selected_reference_abstract_unusable': {'position': (1, 20), 'pmid': (1, 999999999999)},
        'selected_reference_abstract_limit': {'position': (1, 20), 'pmid': (1, 999999999999)},
        'plot_label_too_long': {'max_chars': (1, 10000)},
        'openai_request_failed': {'provider_status': (400, 599)},
    }
    for name, (minimum, maximum) in numeric.get(code, {}).items():
        value = params.get(name)
        if type(value) is int and minimum <= value <= maximum:
            result[name] = value
    if code == 'numeric_precision':
        column = params.get('column')
        if isinstance(column, str) and re.fullmatch(r'[A-Z]{1,3}', column):
            result['column'] = column
    return result


def error_detail(code, message, params=None):
    if not isinstance(code, str) or code not in PUBLIC_CODES:
        code, message, params = 'internal_error', INTERNAL_MESSAGE, None
    return {'code': code, 'message': message, 'params': safe_params(code, params)}


def error_response(status, code, message, params=None, headers=None):
    response_headers = {**(headers or {}), 'Cache-Control': 'no-store'}
    detail = error_detail(code, message, params)
    if status == 429 and 'retry_after' in detail['params']:
        response_headers['Retry-After'] = str(detail['params']['retry_after'])
    return JSONResponse(status_code=status, content={'detail': detail},
                        headers=response_headers)


def unexpected_error_response(exc):
    # Consume API exceptions before the server can log a raw exception body.
    logging.getLogger(__name__).error('Request failed (%s)', type(exc).__name__)
    return error_response(500, 'internal_error', INTERNAL_MESSAGE)


def fallback_error(status):
    """Framework errors must not echo arbitrary HTTPException.detail values."""
    return {
        400: ('invalid_request', '请求格式无效，请检查填写的内容后重试。'),
        401: ('authentication_required', '请登录后继续。'),
        403: ('permission_denied', '无权执行此操作。'),
        404: ('not_found', '请求的资源不存在。'),
        405: ('method_not_allowed', '该操作不受支持，请刷新页面后重试。'),
        422: ('invalid_request', '请求格式无效，请检查填写的内容后重试。'),
    }.get(status, ('internal_error', INTERNAL_MESSAGE) if status >= 500 else ('request_failed', '请求失败，请稍后重试。'))


def job_message(code, params=None):
    """Fields written together with a task message, without changing its lifecycle."""
    return {'message_code': code, 'message_params': safe_params(code, params)}
