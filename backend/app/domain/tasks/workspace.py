"""Read a task and its exact saved artifacts without advancing any execution."""
import json
from urllib.parse import quote

from app.adapters.task_store import DatasetTaskAssets, TaskStore, source_conflict, snapshots_match
from app.auth.project_access import ASSIGNED_TASK_TYPES
from app.core.exceptions import StorageError
from app.domain.tasks.contracts import TaskCreateRequest
from app.domain.tasks.legacy import missing_task
from app.domain.bio_insights.task_contracts import INSIGHT_TASKS


class TaskWorkspaceService:
    def __init__(self, user_id, config=None):
        self.store = TaskStore(user_id, config)

    def source(self, db, task, *, manuscript_sources=None):
        snapshot = task['input_snapshot']
        if task['task_type'] == 'reader_report_narrative':
            from app.domain.reader_reports.service import input_version
            input_version(task)
            return dict(file_id=None, filename=snapshot['request']['report']['title'], analysis_run_id=None, is_current=True)
        if task['task_type']=='bio_cloud_run':
            from app.domain.bioinformatics.contracts import digest
            row=db.execute('SELECT snapshot_json FROM bio_cloud_runs WHERE task_id=%s AND project_id=%s',(task['id'],task['project_id'])).fetchone()
            return dict(file_id=None,filename='单细胞云端预处理 · '+snapshot['request']['sample_id'],analysis_run_id=None,is_current=bool(row and row['snapshot_json']==snapshot and digest(snapshot)==task['input_digest']))
        if task['task_type'] in INSIGHT_TASKS:
            from app.domain.bio_insights.execution import source_current
            return dict(file_id=None,filename='差异与功能分析',analysis_run_id=None,is_current=source_current(db,task))
        if task['task_type'] in ('research_figure','research_report','research_fact_draft','delivery_package'):
            from app.domain.research_results.execution import source_current
            return dict(file_id=None,filename=snapshot.get('config',{}).get('title') or '研究成果',analysis_run_id=None,is_current=source_current(db,task))
        if task['task_type']=='bio_annotation':
            from app.domain.bioinformatics.annotation_service import source_current
            return dict(file_id=None,filename='SingleR 参考候选注释',analysis_run_id=None,is_current=source_current(db,task))
        if task['task_type'] in ('bio_analysis', 'bio_figure'):
            from app.domain.bioinformatics.analysis_contracts import validate_snapshot
            from app.domain.bioinformatics.analysis_service import source_current
            validate_snapshot(task)
            return dict(file_id=None, filename='空间转录组分析' if task['task_type']=='bio_analysis' else '生信单图',
                        analysis_run_id=None, is_current=source_current(db, task))
        if task['task_type']=='bio_import':
            from app.domain.bioinformatics.contracts import validate_snapshot
            snapshot=validate_snapshot(task)
            current=all(db.execute('SELECT id FROM files WHERE id=%s AND project_id=%s AND sha256=%s AND size_bytes=%s',
                (f['id'],task['project_id'],f['sha256'],f['size_bytes'])).fetchone() for f in snapshot['files'])
            return dict(file_id=snapshot['files'][0]['id'],filename=snapshot['name'],analysis_run_id=None,is_current=current)
        if task['task_type']=='review_document_export':
            from app.domain.review_rounds.document_exports import workspace
            return workspace(db,task)['source']
        if task['task_type']=='review_revision':
            from app.domain.review_rounds.revisions import input_version
            input_version(task)
            return dict(file_id=None,filename='有依据的实际修改',analysis_run_id=None,is_current=True)
        if task['task_type']=='review_round_plan':
            from app.domain.review_rounds.service import input_version
            input_version(task)
            return dict(file_id=None,filename=snapshot['title'],analysis_run_id=None,is_current=True)
        if task['task_type']=='journal_adaptation':
            from app.domain.journals.adaptation_service import AdaptationService
            from app.domain.report_collections.service import scoped_store
            service=AdaptationService(scoped_store(task['user_id'],self.store.config))
            row=service.adaptation_row(db,task['project_id'],snapshot['id'])
            return dict(file_id=None,filename='期刊显示适配',analysis_run_id=None,is_current=True)
        if task['task_type']=='journal_format_check':
            from app.domain.journals.format_service import FormatService
            from app.domain.report_collections.service import scoped_store
            service=FormatService(scoped_store(task['user_id'],self.store.config))
            row=service.check_row(db,task['project_id'],snapshot['id'])
            return dict(file_id=None,filename=row['snapshot_json']['manuscript']['snapshot']['title'],analysis_run_id=None,is_current=True)
        if task['task_type']=='journal_recommendation':
            from app.domain.journals.service import input_version
            input_version(task)
            return dict(file_id=None,filename=snapshot['research']['title'],analysis_run_id=None,is_current=True)
        if task['task_type']=='school_rule_suggestion':
            from app.domain.school_templates.suggestion_service import SuggestionService
            from app.domain.report_collections.service import scoped_store
            service=SuggestionService(scoped_store(task['user_id'],self.store.config))
            row=service.row(db,task['project_id'],snapshot['template_version_id']);sources,_=service.validate(db,row)
            source=next(s for s in sources if s['role']=='template')
            return dict(file_id=source['file_id'],filename=row['name'],analysis_run_id=None,is_current=not service.current_changes(db,row,sources))
        if task['task_type']=='school_template_parse':
            from app.domain.school_templates.service import SchoolTemplateService
            from app.domain.report_collections.service import scoped_store
            service=SchoolTemplateService(scoped_store(task['user_id'],self.store.config))
            row=service.row(db,task['project_id'],snapshot['template_version_id'])
            sources,_=service.validate(db,row)
            source=next(s for s in sources if s['role']=='template')
            return dict(file_id=source['file_id'],filename=source['filename'],analysis_run_id=None,is_current=not bool(service.current_changes(db,row,sources)))
        if task['task_type']=='manuscript_writing':
            from app.domain.manuscript_writing.service import require_snapshot
            snap=require_snapshot(task)
            return dict(file_id=None,filename=snap['base_snapshot']['title'],analysis_run_id=None,is_current=True)
        if task['task_type'] in ('pdf_export','layout_docx'):
            if task['task_type']=='layout_docx':
                from app.domain.layout_exports.service import LayoutExportService as PdfExportService
            else:
                from app.domain.pdf_exports.service import PdfExportService
            from app.domain.report_collections.service import scoped_store
            service=PdfExportService(scoped_store(task['user_id'],self.store.config))
            row=service.row(db,task['project_id'],snapshot['export_id']);service.verify(db,row)
            return dict(file_id=None,filename=row['input_json']['source']['metadata']['filename'],analysis_run_id=None,is_current=True)
        if task['task_type'] in ('manuscript_draft','manuscript_docx'):
            from app.domain.manuscripts.service import ManuscriptService
            from app.domain.manuscripts.sources import changes
            from app.domain.report_collections.service import scoped_store
            service=ManuscriptService(scoped_store(task['user_id'],self.store.config))
            version=service.verify_task(db,task,read_versions=manuscript_sources)
            key=('manuscript-current',id(db),task['user_id'],task['project_id'],version['id'],version['snapshot_sha256'])
            # The verified frozen version has identical source/citation checks
            # for every export on this page. Never retain these across requests.
            if manuscript_sources is None or key not in manuscript_sources:
                is_current=not bool(changes(service,task['project_id'],version['snapshot_json'],current_sources=manuscript_sources))
                if manuscript_sources is not None:manuscript_sources[key]=is_current
            else:is_current=manuscript_sources[key]
            return dict(file_id=None,filename=version['snapshot_json']['title'],analysis_run_id=None,is_current=is_current)
        if task['task_type'] == 'literature_assistance':
            from app.domain.literature_assistance.service import require_snapshot
            snapshot = require_snapshot(task)
            current = True
            if snapshot['input']['kind'] in ('evidence_review','evidence_comparison'):
                from app.domain.literature_assistance.service import LiteratureAssistanceService
                try:
                    LiteratureAssistanceService(self.store).assert_current(task)
                except StorageError as exc:
                    if exc.status not in (404,409): raise
                    current = False
            label = snapshot['input'].get('research_topic') or snapshot['material'].get('sentence') or snapshot['material']['claim']['content']
            return dict(file_id=None,filename=label,analysis_run_id=None,is_current=current)
        if task['task_type'] == 'literature_search':
            from app.domain.literature.service import require_snapshot
            snapshot = require_snapshot(task)
            return dict(file_id=None, filename=snapshot['input']['research_topic'], analysis_run_id=None, is_current=True)
        if task['task_type'] == 'statistics_compute':
            from app.domain.statistics_execution.service import require_snapshot
            snapshot = require_snapshot(task)
            current = db.execute('SELECT setup_json FROM analysis_setups WHERE file_id=%s',(snapshot['file']['id'],)).fetchone()
            return dict(file_id=snapshot['file']['id'],filename=snapshot['file']['filename'],analysis_run_id=None,
                is_current=bool(current and json.loads(current['setup_json'])==snapshot['setup']),
                **({'dataset_source':snapshot['setup']['source']} if snapshot['setup'].get('source') else {}))
        if task['task_type'] in ('figure_projection','figure_workbench','figure_explanation'):
            from app.domain.figure_workbench.tasks import task_source
            return task_source(self.store, db, task)
        if task['task_type'] == 'collection_word_report':
            from app.domain.report_collections.service import collection_task_source
            return collection_task_source(self.store, db, task)
        if task['task_type'] == 'analysis_recommendation':
            from app.domain.analysis_recommendation.service import RecommendationService
            snapshot=RecommendationService(DatasetTaskAssets(self.store.user_id,self.store.config)).require_material(task)
            return dict(file_id=snapshot['source']['file_id'],filename=snapshot['filename'],analysis_run_id=None,is_current=True,dataset_source=snapshot['source'])
        if task['task_type'] == 'analysis_plan':
            from app.domain.analysis_plan.service import validate_snapshot, AnalysisPlanService
            snapshot = validate_snapshot(task)
            assets = DatasetTaskAssets(self.store.user_id, self.store.config)
            if task['workflow_version'] in ('analysis_plan_v4','analysis_plan_v5'):
                view=AnalysisPlanService(assets).get_task(task['id'])
                source=view['source']
                return dict(file_id=source['file_id'] if source else None,filename=snapshot.get('filename') or '',
                            analysis_run_id=None,is_current=True,**({'dataset_source':source} if source else {}),
                            material_versions=view['evidence_versions'],
                            **({'continuation_task_id':view['continuation']['task']['id']} if view.get('continuation') else {}))
            AnalysisPlanService(assets).require_source(snapshot['source'], task['project_id'])
            return dict(file_id=snapshot['source']['file_id'], filename=snapshot['filename'],
                        analysis_run_id=None, is_current=True, dataset_source=snapshot['source'])
        if task['task_type'] == 'review_ocr':
            from app.domain.ocr_review.service import validate_snapshot, OcrReviewService
            from app.domain.report_collections.service import scoped_store

            snapshot = validate_snapshot(task)
            assets = scoped_store(self.store.user_id,self.store.config)
            OcrReviewService(assets).require_raw(snapshot['source'],task['project_id'])
            return dict(file_id=snapshot['source']['file_id'],filename=snapshot['filename'],
                        analysis_run_id=None,is_current=True)
        if task['task_type'] == 'prepare_dataset':
            from app.domain.dataset_preparation.service import validate_snapshot, DatasetPreparationService
            snapshot = validate_snapshot(task)
            assets = DatasetTaskAssets(self.store.user_id, self.store.config)
            service = DatasetPreparationService
            if task['workflow_version'] == 'dataset_preparation_v2':
                from app.domain.dataset_preparation.quality_service import QualityPreparationService
                service = QualityPreparationService
            elif task['workflow_version']=='dataset_preparation_v3':
                from app.domain.dataset_preparation.derivation_service import DerivationPreparationService
                service=DerivationPreparationService
            service(assets).require_raw(snapshot['source'], task['project_id'])
            return dict(file_id=snapshot['source']['file_id'], filename=snapshot['filename'],
                        analysis_run_id=None, is_current=True, dataset_source=snapshot['source'])
        if task['task_type'] in ('parse_file','extract_dataset'):
            if task['task_type'] == 'extract_dataset':
                from app.domain.datasets.snapshots import require_structure_source as require_parse_source, validate_snapshot
            else:
                from app.domain.file_parsing import require_parse_source, validate_snapshot
            snapshot = validate_snapshot(task)
            self.store.require_project(db, task['project_id'])
            try:
                require_parse_source(db, task)
                is_current = True
            except StorageError:
                is_current = False
            return dict(file_id=snapshot['file']['id'], filename=snapshot['file']['filename'],
                        analysis_run_id=None, is_current=is_current)
        try:
            request = TaskCreateRequest(task_type=task['task_type'], file_id=snapshot['file']['id'],
                analysis_run_id=snapshot['result']['id'], expected_revision=snapshot['result']['setup_revision'],
                figure_id=snapshot['figure']['id'] if task['task_type'] in ('explanation', 'word_report') else None,
                explanation_id=snapshot['explanation']['id'] if task['task_type'] == 'word_report' else None)
            project = self.store.require_project(db, task['project_id'])
            # Historical configuration changes do not invalidate an intact
            # frozen source, but must never hide corruption of that source.
            if ('source' in snapshot or 'source' in snapshot['result']
                    or task['workflow_version'].endswith('_v2')):
                from app.domain.analysis_sources import source_dict
                from app.domain.dataset_analysis import load_dataset
                frozen = source_dict(snapshot['source'])
                if (snapshot['schema_version'] != 2 or type(snapshot['schema_version']) is not int
                        or snapshot['result'].get('source') != frozen
                        or frozen['file_id'] != request.file_id
                        or frozen['source_sha256'] != snapshot['file']['sha256']
                        or task['workflow_version'] != task['task_type'] + '_v2'):
                    raise source_conflict()
                try:
                    load_dataset(DatasetTaskAssets(self.store.user_id, self.store.config), project['id'],
                                 request.file_id, frozen['dataset_id'], expected_source=frozen)
                except StorageError as exc:
                    raise source_conflict() from exc
            from app.domain.analysis_plan.service import validate_plan_reference
            validate_plan_reference(DatasetTaskAssets(self.store.user_id, self.store.config),
                                    project['id'], request.file_id, snapshot['result'])
            try:
                current = self.store.source_snapshot(db, project, request, report_policy=snapshot.get('reader_export',{}).get('policy'))
                is_current = snapshots_match(current, snapshot)
            except StorageError as exc:
                if exc.code != 'task_source_conflict':
                    raise
                is_current = False
            return dict(file_id=request.file_id, filename=snapshot['file']['filename'],
                        analysis_run_id=request.analysis_run_id, is_current=is_current,
                        **({'dataset_source': snapshot['source']} if 'source' in snapshot else {}))
        except (KeyError, TypeError, ValueError) as exc:
            raise source_conflict() from exc

    def list(self, project_id, *, page=1, page_size=10, status=None, task_type=None, dataset_id=None):
        if (type(page) is not int or not 1 <= page <= 1_000_000
                or type(page_size) is not int or not 1 <= page_size <= 50
                or (dataset_id is not None and task_type != 'analysis_recommendation')
                or status not in (None, 'cancelled', 'queued', 'running', 'waiting_input', 'waiting_confirmation', 'succeeded', 'failed')
                or task_type not in (None, 'bio_cloud_run', 'boxplot', 'explanation', 'word_report', 'parse_file', 'extract_dataset', 'prepare_dataset', 'review_ocr', 'analysis_plan', 'analysis_recommendation', 'figure_projection', 'figure_workbench', 'figure_explanation', 'collection_word_report', 'statistics_compute', 'literature_search', 'literature_assistance', 'manuscript_draft', 'manuscript_docx', 'pdf_export', 'layout_docx', 'manuscript_writing', 'school_template_parse', 'school_rule_suggestion', 'reader_report_narrative', 'journal_recommendation', 'journal_format_check', 'journal_adaptation', 'review_round_plan', 'review_revision', 'review_document_export', 'bio_import', 'bio_analysis', 'bio_annotation', 'bio_figure', 'research_figure', 'research_report', 'research_fact_draft','delivery_package', *INSIGHT_TASKS)):
            raise StorageError('task_input_invalid', '任务列表查询参数无效。', 422)
        from app.adapters.legacy_task_query import mixed_task_page, require_legacy_task
        from app.domain.tasks.legacy import public_legacy_task, legacy_source
        from app.domain.tasks.legacy_artifacts import exact_legacy_artifact
        with self.store.connection() as db:
            self.store.require_project(db, project_id)
            total, rows = mixed_task_page(db, self.store.user_id, project_id, page=page, page_size=page_size,
                                         status=status, task_type=task_type, dataset_id=dataset_id,
                                         allowed_types=ASSIGNED_TASK_TYPES if self.store.assignment else None)
            items = []
            manuscript_sources = {}
            for candidate in rows:
                if candidate['origin'] == 'legacy':
                    row = require_legacy_task(db, self.store.user_id, candidate['id'])
                    items.append({'task': public_legacy_task(row, exact_legacy_artifact(db, row)),
                                  'source': legacy_source(row)})
                else:
                    row = self.store.require_task(db, candidate['id'])
                    items.append({'task': self.store.public_task(row), 'source': self.source(db, row, manuscript_sources=manuscript_sources)})
        return dict(project_id=project_id, items=items, total=total, page=page, page_size=page_size)

    @staticmethod
    def _saved_artifact(db, task, kind):
        tables = {'figure': ('figures', 'figure_json'), 'explanation': ('explanations', 'explanation_json'),
                  'report': ('reports', 'report_json')}
        reference = task.get('result_' + kind + '_id')
        if not reference:
            return None
        table, column = tables[kind]
        row = db.execute('SELECT a.*,r.file_id AS source_file_id FROM ' + table
                         + ' a JOIN analysis_runs r ON r.id=a.analysis_run_id WHERE a.id=%s AND a.analysis_run_id=%s',
                         (reference, task['input_snapshot']['result']['id'])).fetchone()
        if row is None:
            raise source_conflict()
        try:
            value = json.loads(row[column])
            snapshot = task['input_snapshot']
            if (value.get('source') != snapshot['result'].get('source')
                    or snapshot.get('source') != snapshot['result'].get('source')
                    or value['id'] != reference or value['analysis_run_id'] != snapshot['result']['id']
                    or row['source_file_id'] != snapshot['file']['id']
                    or value['source_sha256'] != snapshot['file']['sha256']
                    or value['setup_revision'] != snapshot['result']['setup_revision']):
                raise source_conflict()
            if kind == 'figure' and value['file_id'] != snapshot['file']['id']:
                raise source_conflict()
            if kind == 'explanation' and (row['figure_id'] != snapshot['figure']['id']
                                          or value['figure_id'] != snapshot['figure']['id']
                                          or value['figure_sha256'] != snapshot['figure']['sha256']):
                raise source_conflict()
            if kind == 'report':
                saved_input = json.loads(row['input_json'])
                from app.adapters.report_store import digest
                if (saved_input.get('source') != snapshot.get('source')
                        or value['input_sha256'] != digest(saved_input)
                        or row['explanation_id'] != snapshot['explanation']['id']
                        or value['explanation_id'] != snapshot['explanation']['id']
                        or value['figure_id'] != snapshot['figure']['id']
                        or value['figure_sha256'] != snapshot['figure']['sha256']
                        or any(saved_input[key] != snapshot[key] for key in ('result', 'figure', 'explanation'))):
                    raise source_conflict()
            return value
        except (KeyError, TypeError, ValueError) as exc:
            raise source_conflict() from exc

    @staticmethod
    def _reader_context_id(db, task, report):
        from app.domain.bioinformatics.contracts import digest

        if report['figure_version_ids']:
            return None
        scope = (task['project_id'], task['user_id'])
        finding = db.execute('''SELECT content_json,content_sha256 FROM research_finding_versions
            WHERE id=%s AND project_id=%s AND user_id=%s''', (report['finding_version_id'], *scope)).fetchone()
        if not finding or digest(finding['content_json']) != finding['content_sha256']:
            return None
        sources = finding['content_json']['sources']
        if len(sources) != 1 or sources[0]['source_kind'] != 'bio_report_context':
            return None
        source = sources[0]
        context = db.execute('''SELECT c.id,c.content_json,c.content_sha256 FROM bio_report_context_versions c
            WHERE c.id=%s AND c.project_id=%s AND c.user_id=%s
            AND EXISTS (SELECT 1 FROM bio_report_context_requests r WHERE r.context_id=c.id
                AND r.project_id=c.project_id AND r.user_id=c.user_id AND r.finding_version_id=%s)''',
            (source['source_id'], *scope, report['finding_version_id'])).fetchone()
        if (context and digest(context['content_json']) == context['content_sha256'] == source['sha256']
                and context['content_json']['language'] == report['language']):
            return context['id']
        return None

    def artifacts(self, db, task):
        result = {'figure': None, 'explanation': None, 'report': None}
        from app.domain.statistics_reader_reports.legacy_exports import is_reader_export
        if is_reader_export(task):
            marker=task['input_snapshot']['reader_export']
            result['reader_export']={key:marker[key] for key in ('policy','context_id','report_version_id','adapter_version')}
            result['reader_export'].update(task_id=task['id'],task_type=task['task_type'],origin='saved_explanation_reuse')
        if task['task_type']=='bio_cloud_run':
            row=db.execute('SELECT id,status,provider_run_id FROM bio_cloud_runs WHERE task_id=%s',(task['id'],)).fetchone()
            if row:result['bio_cloud']=dict(run_id=row['id'],status=row['status'],provider_run_id=row['provider_run_id'],engine=task['input_snapshot']['profile']['engine'])
            return result
        if task['task_type'] in INSIGHT_TASKS:
            result['bio_insights']=dict(kind=task['task_type'],run_id=task['input_snapshot'].get('run_id'),
                resource_version_id=task['input_snapshot'].get('resource_version_id'),result_version_id=task.get('result_bio_insight_result_version_id'))
            return result
        if task['task_type'] in ('research_figure','research_report','research_fact_draft','delivery_package'):
            result['research_results']=dict(kind=task['task_type'],source_sha256=task['input_digest'],figure_version_id=task['input_snapshot'].get('figure_version_id'),
                report_version_id=task['input_snapshot'].get('report_version_id'),candidate_id=task['input_snapshot'].get('candidate_id'))
            return result
        if task['task_type']=='bio_annotation':
            from app.domain.bioinformatics.analysis_service import latest_checkpoint
            cp=latest_checkpoint(db,task);result_id=cp['state_json'].get('result_id')
            result['bioinformatics']=dict(annotation_run_id=task['id'],annotation_version_id=result_id,annotation_set_id=result_id,processed_source=task['input_snapshot']['parent_processed_source'])
            return result
        if task['task_type'] in ('bio_analysis', 'bio_figure'):
            from app.domain.bioinformatics.analysis_service import task_artifacts
            result.update(task_artifacts(db, task))
            return result
        if task['task_type']=='bio_import':
            from app.domain.bioinformatics.service import task_artifacts
            result.update(task_artifacts(db,task))
            return result
        if task['task_type'] == 'reader_report_narrative':
            report = task['input_snapshot']['request']['report']
            context_id = self._reader_context_id(db, task, report)
            if context_id is not None:
                result['bio_reader_report_context_id'] = context_id
                result['bio_reader_report_request'] = {**report, 'reader_narrative_id': None}
            return result
        if task['task_type']=='school_rule_suggestion':
            from app.domain.school_templates.suggestion_service import SuggestionService
            from app.domain.report_collections.service import scoped_store
            value=SuggestionService(scoped_store(task['user_id'],self.store.config)).get_suggestion(task['project_id'],task['input_snapshot']['suggestion_id'])
            return result|dict(school_rule_suggestion=value)
        if task['task_type']=='review_document_export':
            from app.domain.review_rounds.document_exports import workspace
            result['review']=workspace(db,task)['results'];return result
        if task['task_type']=='review_revision':
            from app.domain.review_rounds.revisions import RevisionService
            from app.domain.report_collections.service import scoped_store
            service=RevisionService(scoped_store(task['user_id'],self.store.config))
            result['review']=service.view_revision(db,service.revision_row(db,task['project_id'],task['input_snapshot']['id']));return result
        if task['task_type'] in ('school_template_parse', 'school_rule_suggestion','journal_recommendation', 'journal_format_check', 'journal_adaptation', 'review_round_plan', 'review_revision', 'review_document_export'): return result
        if task['task_type']=='manuscript_writing':
            from app.domain.manuscript_writing.service import require_snapshot
            require_snapshot(task)
            return result
        if task['task_type'] in ('pdf_export','layout_docx'):
            if task['task_type']=='layout_docx':
                from app.domain.layout_exports.service import LayoutExportService as PdfExportService
            else:
                from app.domain.pdf_exports.service import PdfExportService
            from app.domain.report_collections.service import scoped_store
            service=PdfExportService(scoped_store(task['user_id'],self.store.config))
            row=service.row(db,task['project_id'],task['input_snapshot']['export_id']);view=service.view(db,row)
            if view['download_url']: result['report']=dict(filename=view['filename'],download_url=view['download_url'])
            return result
        if task['task_type'] in ('manuscript_draft','manuscript_docx'):
            from app.domain.manuscripts.service import ManuscriptService
            from app.domain.report_collections.service import scoped_store
            service=ManuscriptService(scoped_store(task['user_id'],self.store.config))
            version=service.verify_task(db,task)
            result['manuscript']=dict(id=version['manuscript_id'],version_id=version['id'],revision=version['revision'],download_url=None)
            if task['task_type']=='manuscript_docx':
                view=service.export_view(db,version,task['input_snapshot']['export_id'])
                if view['download_url']: result['report']=dict(filename=view['filename'],download_url=view['download_url'])
            return result
        if task['task_type'] == 'literature_assistance':
            from app.domain.literature_assistance.service import LiteratureAssistanceService
            view = LiteratureAssistanceService(self.store).view(db,task['project_id'],task['id'])
            result['literature_assistance'] = dict(kind=view['kind'],result=view['result'],real_calls_enabled=False)
            return result
        if task['task_type'] == 'literature_search':
            from app.domain.literature.service import require_snapshot
            require_snapshot(task)
            row = db.execute('SELECT retrieved_count,matched_count FROM literature_searches WHERE task_id=%s', (task['id'],)).fetchone()
            if not row: raise source_conflict()
            result['literature'] = dict(search_id=task['id'], **dict(row))
            return result
        if task['task_type'] in ('figure_projection','figure_workbench','figure_explanation'):
            from app.domain.figure_workbench.tasks import task_artifacts
            return task_artifacts(self.store, db, task)
        if task['task_type'] == 'collection_word_report':
            from app.domain.report_collections.service import collection_task_artifact
            result['report'] = collection_task_artifact(self.store, db, task)
            return result
        if task['task_type'] == 'statistics_compute':
            if task.get('result_analysis_run_id'):
                from app.domain.statistics_execution.execution import assets_for
                from app.adapters.task_execution_store import TaskExecutionStore
                assets = assets_for(TaskExecutionStore(config=self.store.config), task)
                value = assets.analysis_result_by_id(task['project_id'],task['input_snapshot']['file']['id'],task['result_analysis_run_id'])
                result['analysis'] = value
            return result
        if task['task_type'] in ('analysis_plan','analysis_recommendation'):
            return result
        if task['task_type'] == 'review_ocr':
            row = db.execute('SELECT id,version FROM ocr_review_versions WHERE task_id=%s',(task['id'],)).fetchone()
            if row:
                from app.domain.ocr_review.service import OcrReviewService
                from app.domain.report_collections.service import scoped_store

                summary = OcrReviewService(scoped_store(self.store.user_id,self.store.config)).get_version(
                    task['project_id'],task['input_snapshot']['source']['file_id'],row['id'])
                result['ocr_review'] = dict(filename=f"ocr-review-v{row['version']}.json",download_url=summary['download_url'])
            return result
        if task['task_type'] == 'prepare_dataset':
            row = db.execute('SELECT id,version FROM prepared_dataset_versions WHERE task_id=%s',(task['id'],)).fetchone()
            if row:
                from app.domain.dataset_preparation.service import DatasetPreparationService
                assets = DatasetTaskAssets(self.store.user_id, self.store.config)
                summary = DatasetPreparationService(assets).get_version(task['project_id'], task['input_snapshot']['source']['file_id'], row['id'])
                result['dataset'] = dict(filename=f"prepared-data-v{row['version']}.json",download_url=summary['download_url'])
            return result
        if task['task_type'] in ('parse_file','extract_dataset'):
            return result
        snapshot = task['input_snapshot']
        prefix = '/api/v1/projects/{}/files/{}/analysis-runs/{}'.format(
            *[quote(value, safe='') for value in (task['project_id'], snapshot['file']['id'], snapshot['result']['id'])])
        try:
            figure = self._saved_artifact(db, task, 'figure')
            if figure:
                result['figure'] = {key: figure[key] for key in ('title', 'caption')}
                result['figure']['download_url'] = prefix + '/figures/' + quote(figure['id'], safe='') + '/download'
            explanation = self._saved_artifact(db, task, 'explanation')
            if explanation:
                result['explanation'] = {'sections': [{key: section[key] for key in ('key', 'title', 'text')}
                                                     for section in explanation['sections']],
                                         'limitations': explanation['limitations']}
            report = self._saved_artifact(db, task, 'report')
            if report:
                result['report'] = {'filename': report['filename'],
                                    'download_url': prefix + '/report/' + quote(report['id'], safe='') + '/download',
                                    **{key:report[key] for key in ('reader_export','reader_report','members') if key in report}}
            return result
        except (KeyError, TypeError, ValueError) as exc:
            raise source_conflict() from exc

    def get(self, task_id, *, customer=False):
        from app.domain.tasks.waits import get_open_wait, allowed_recovery_actions
        from app.auth.sci_access import PAPER_RECOVERY_TASK_TYPES

        with self.store.connection() as db:
            from app.domain.tasks.legacy import is_legacy_id, public_legacy_task, legacy_source
            if is_legacy_id(task_id):
                if self.store.assignment is not None:
                    raise missing_task()
                from app.adapters.legacy_task_query import require_legacy_task
                from app.domain.tasks.legacy_artifacts import exact_legacy_artifact, legacy_artifacts
                row = require_legacy_task(db, self.store.user_id, task_id)
                artifact = exact_legacy_artifact(db, row)
                return {'task': public_legacy_task(row, artifact), 'source': legacy_source(row),
                        'wait': None, 'allowed_actions': [], 'artifacts': legacy_artifacts(row, artifact)}
            task = self.store.require_task(db, task_id)
            source = self.source(db, task)
            from app.domain.tasks.local_cancel import can_cancel
            actions = ['cancel'] if can_cancel(task) else allowed_recovery_actions(db, task) if source['is_current'] else []
            if (not source['is_current'] and task['task_type'] == 'explanation'
                    and task.get('error_code') == 'explanation_invalid'):
                from app.domain.explanation_tasks import check_retry_sources
                try:
                    check_retry_sources(self.store, db, task)
                except StorageError as exc:
                    if exc.code != 'task_source_conflict':
                        raise
                else:
                    actions = allowed_recovery_actions(db, task)
            if customer and task['task_type'] not in PAPER_RECOVERY_TASK_TYPES:
                actions = []
            return {'task': self.store.public_task(task), 'source': source, 'wait': get_open_wait(db, task),
                    'allowed_actions': actions,
                    'artifacts': self.artifacts(db, task),
                    **({'verification_failure':task['verification_failure']} if task.get('verification_failure') else {})}
