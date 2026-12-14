"""Single allowlist for dispatch, expired leases and original-task recovery."""

from collections.abc import Callable
from dataclasses import dataclass
from importlib import import_module

from app.domain.bio_insights.task_contracts import INSIGHT_TASKS


DEFERRED_TASK_TYPES = frozenset({
    'bio_cloud_run', 'explanation', 'boxplot', 'analysis_recommendation',
    'figure_workbench', 'figure_explanation', 'literature_search', 'literature_assistance',
    'manuscript_writing', 'school_rule_suggestion', 'reader_report_narrative',
})
# Only compute from stored inputs. Creating a narrative or requesting a
# new model-generated figure still waits for the remote task to finish.
LOCAL_ANALYSIS_TASK_TYPES = frozenset({
    'parse_file', 'extract_dataset', 'prepare_dataset', 'analysis_plan', 'statistics_compute',
    'figure_projection', 'research_figure', 'word_report', 'collection_word_report',
    'research_report', 'delivery_package',
})


def _resolve(path: str) -> Callable:
    module, function = path.rsplit('.', 1)
    return getattr(import_module('app.domain.' + module), function)


@dataclass(frozen=True)
class TaskHandlers:
    execute_path: str
    retry_path: str | None = None
    # Only operations that treat the previous revision as a receipt may
    # replay it. Other handlers must evaluate the original revision check.
    retry_receipts: tuple[str, ...] = ()

    def executor(self) -> Callable:
        return _resolve(self.execute_path)

    def retry(self) -> Callable | None:
        return _resolve(self.retry_path) if self.retry_path else None


# Only code-owned paths are resolved. Historical PDF tasks remain readable but
# deliberately absent. Layout and cloud tasks have dedicated recovery endpoints.
TASK_HANDLERS = {
    'bio_cloud_run': TaskHandlers('bio_cloud.execution.run_bio_cloud_task'),
    'word_report': TaskHandlers('tasks.execution.run_word_task',
                                'report_tasks.retry_word_in_transaction',
                                retry_receipts=('retry_requested',)),
    'explanation': TaskHandlers('tasks.execution.run_explanation_task',
                                'explanation_tasks.retry_explanation_in_transaction',
                                retry_receipts=('retry_requested', 'confirmation_received')),
    'boxplot': TaskHandlers('tasks.execution.run_boxplot_task',
                            'plot_tasks.retry_boxplot_in_transaction',
                            retry_receipts=('retry_requested', 'confirmation_received')),
    'parse_file': TaskHandlers('tasks.file_parse_execution.run_parse_file_task',
                               'tasks.file_parse_retry.retry_parse_in_transaction',
                               retry_receipts=('retry_requested',)),
    'extract_dataset': TaskHandlers('tasks.dataset_execution.run_dataset_task',
                                    'tasks.dataset_retry.retry_dataset_in_transaction',
                                    retry_receipts=('retry_requested',)),
    'prepare_dataset': TaskHandlers('tasks.dataset_preparation_execution.run_preparation_task',
                                    'dataset_preparation.service.retry_preparation_in_transaction',
                                    retry_receipts=('retry_requested',)),
    'review_ocr': TaskHandlers('tasks.ocr_review_execution.run_ocr_review_task',
                               'ocr_review.service.retry_ocr_review_in_transaction',
                               retry_receipts=('retry_requested',)),
    'analysis_plan': TaskHandlers('tasks.analysis_plan_execution.run_analysis_plan_task',
                                  'analysis_plan.service.retry_plan_in_transaction',
                                  retry_receipts=('retry_requested',)),
    'analysis_recommendation': TaskHandlers('tasks.recommendation_execution.run_recommendation_task',
                                            'analysis_recommendation.service.retry_in_transaction'),
    'figure_projection': TaskHandlers('figure_workbench.projection_execution.run_projection_task',
                                      'figure_workbench.tasks.retry_in_transaction'),
    'figure_workbench': TaskHandlers('figure_workbench.execution.run_figure_workbench_task',
                                     'figure_workbench.tasks.retry_in_transaction'),
    'figure_explanation': TaskHandlers('figure_workbench.execution.run_figure_explanation_task',
                                       'figure_workbench.tasks.retry_in_transaction'),
    'collection_word_report': TaskHandlers('report_collections.execution.run_collection_word_task',
                                           'report_collections.execution.retry_collection_in_transaction'),
    'statistics_compute': TaskHandlers('statistics_execution.execution.run_statistics_task',
                                       'statistics_execution.service.retry_in_transaction',
                                       retry_receipts=('retry_requested',)),
    'literature_search': TaskHandlers('literature.execution.run_literature_task',
                                      'literature.service.retry_in_transaction'),
    'literature_assistance': TaskHandlers('literature_assistance.execution.run_assistance_task',
                                          'literature_assistance.service.retry_in_transaction'),
    'manuscript_draft': TaskHandlers('manuscripts.execution.run_manuscript_task',
                                     'manuscripts.execution.retry_in_transaction'),
    'manuscript_docx': TaskHandlers('manuscripts.execution.run_manuscript_task',
                                    'manuscripts.execution.retry_in_transaction'),
    'layout_docx': TaskHandlers('layout_exports.execution.run_layout_task'),
    'manuscript_writing': TaskHandlers('manuscript_writing.execution.run_manuscript_writing_task',
                                       'manuscript_writing.service.retry_in_transaction'),
    'school_template_parse': TaskHandlers('school_templates.execution.run_school_template_task',
                                          'school_templates.service.retry_in_transaction'),
    'school_rule_suggestion': TaskHandlers('school_templates.suggestion_execution.run_school_suggestion_task',
                                           'school_templates.suggestion_execution.retry_in_transaction'),
    'reader_report_narrative': TaskHandlers('reader_reports.execution.run_reader_report_task',
                                            'reader_reports.execution.retry_in_transaction'),
    'journal_recommendation': TaskHandlers('journals.execution.run_journal_task',
                                           'journals.service.retry_in_transaction'),
    'journal_format_check': TaskHandlers('journals.format_execution.run_format_task',
                                         'journals.format_service.retry_in_transaction'),
    'journal_adaptation': TaskHandlers('journals.adaptation_execution.run_adaptation_task',
                                       'journals.adaptation_service.retry_in_transaction'),
    'review_round_plan': TaskHandlers('review_rounds.execution.run_review_round_task',
                                      'review_rounds.execution.retry_in_transaction'),
    'review_revision': TaskHandlers('review_rounds.revision_execution.run_review_revision_task',
                                    'review_rounds.revisions.retry_in_transaction'),
    'review_document_export': TaskHandlers('review_rounds.document_execution.run_review_document_export_task',
                                           'review_rounds.document_exports.retry_in_transaction'),
    'bio_import': TaskHandlers('bioinformatics.execution.run_bio_import_task',
                               'bioinformatics.service.retry_in_transaction'),
    'bio_analysis': TaskHandlers('bioinformatics.analysis_execution.run_bio_analysis_task',
                                 'bioinformatics.analysis_service.retry_in_transaction'),
    'bio_annotation': TaskHandlers('bioinformatics.analysis_execution.run_bio_annotation_task',
                                   'bioinformatics.annotation_service.retry_in_transaction'),
    'bio_figure': TaskHandlers('bioinformatics.analysis_execution.run_bio_figure_task',
                               'bioinformatics.analysis_service.retry_in_transaction'),
    'research_figure': TaskHandlers('research_results.execution.run_research_figure_task',
                                    'research_results.execution.retry_in_transaction'),
    'research_report': TaskHandlers('research_results.execution.run_research_report_task',
                                    'research_results.execution.retry_in_transaction'),
    'research_fact_draft': TaskHandlers('research_results.execution.run_research_candidate_task',
                                        'research_results.execution.retry_in_transaction'),
    'delivery_package': TaskHandlers('delivery_packages.service.run_delivery_package_task',
                                     'research_results.execution.retry_in_transaction'),
    **dict.fromkeys(INSIGHT_TASKS, TaskHandlers('bio_insights.execution.run_bio_insight_task',
                                                'bio_insights.execution.retry_in_transaction')),
}
SUPPORTED_TASK_TYPES = tuple(TASK_HANDLERS)
