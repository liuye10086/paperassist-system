"""Capture exactly the object bytes needed to resume failed publications."""

import json
from pathlib import Path
import sys
from uuid import UUID


class BioRecoveryUnavailable(ValueError):
    def __init__(self, task_id, volume):
        self.task_id=str(UUID(str(task_id)))
        self.volume=volume
        super().__init__(f'Cannot verify prepared biological output for {self.task_id} in {volume}')


def capture_members(task, checkpoint, identifier, objects, archived, staging_path, *, candidate_ref=False):
    from app.domain.bioinformatics.contracts import canonical

    prepared=checkpoint['prepared']
    fields=('object_key','size_bytes','sha256')
    members={m['object_key']:{k:m[k] for k in fields} for m in prepared['members']}
    leaves={leaf['record']['object_key']:leaf for leaf in checkpoint['prepared_leaves']}
    if (prepared['input_sha256']!=task['input_digest'] or not members
            or len(leaves)!=len(checkpoint['prepared_leaves'])
            or members!={key:leaf['record'] for key,leaf in leaves.items()}):
        raise ValueError('Prepared checkpoint differs from its output members')
    refs=[(objects.describe(identifier,canonical(prepared['manifest']),json=True),prepared['manifest_ref'])]
    if candidate_ref:
        refs.append((objects.describe(identifier,canonical(prepared),json=True),checkpoint['prepared_candidate_ref']))
    for expected,record in refs:
        if expected!=record:
            raise ValueError('Prepared JSON reference differs from its checkpoint')
        if objects.path(record['object_key']).exists():
            objects.verified_path(record)
    entries=[]
    for key,leaf in leaves.items():
        record=leaf['record']
        if key!=f'{objects.prefix}/{identifier}/{record["sha256"]}.bin':
            raise ValueError('Prepared member belongs to a different result')
        if objects.path(key).exists():
            objects.verified_path(record)
        elif archived is None:
            raise ValueError('Backup is missing a prepared output')
        else:
            archived.write_path(record,staging_path(task,leaf['path']))
            entries.append(dict(path=key,bytes=record['size_bytes'],sha256=record['sha256']))
    return entries


def prepared_research_assets(db, assets, staging, snapshot=None):
    tasks = db.execute("""SELECT t.* FROM tasks t
        WHERE t.status='failed' AND (
            t.task_type IN ('research_figure','research_report','research_fact_draft','delivery_package')
            OR (t.task_type IN ('word_report','collection_word_report')
                AND t.input_snapshot->'reader_export'->>'policy'='statistics_reader_export_v1'))
        AND (SELECT c.next_node FROM task_checkpoints c WHERE c.task_id=t.id
             ORDER BY c.seq DESC LIMIT 1)='publish' ORDER BY t.id""").fetchall()
    if not tasks:
        return []

    from app.adapters.research_objects import ResearchObjects
    from app.adapters.task_execution_store import TaskExecutionStore
    from app.domain.research_results.execution import ResearchExecution, checkpoint_for, result_identifier

    objects = ResearchObjects(assets)
    archived = ResearchObjects(snapshot) if snapshot is not None else None
    execution = ResearchExecution(TaskExecutionStore(directory=assets), staging)
    entries = []
    for task in tasks:
        checkpoint = checkpoint_for(db, task)['state_json']
        entries.extend(capture_members(task,checkpoint,result_identifier(task),objects,archived,execution.staging_path))
    return entries


def prepared_bio_assets(db, assets, staging, insights_staging, snapshot=None):
    # A bio_import publishes its bytes before the confirmation checkpoint.
    # The following task types persist still-staged leaves at their publish checkpoint.
    tasks=db.execute("""SELECT t.* FROM tasks t WHERE t.status='failed' AND t.task_type IN
        ('bio_analysis','bio_figure','bio_annotation','bio_resource_import','bio_comparison','bio_result_import',
         'bio_enrichment','bio_candidate','bio_insight_figure','bio_feature_extract','bio_integration')
        AND (SELECT c.next_node FROM task_checkpoints c WHERE c.task_id=t.id
             ORDER BY c.seq DESC LIMIT 1)='publish' ORDER BY t.id""").fetchall()
    if not tasks:
        return []

    from app.adapters.bio_objects import BioAnalysisObjects,BioAnnotationObjects,BioFigureObjects
    from app.adapters.bio_insights_store import BioInsightsObjects
    from app.core.exceptions import StorageError
    from app.domain.bio_insights.execution import BioInsightsExecution,checkpoint_for,result_identifier
    from app.domain.bioinformatics.analysis_service import latest_checkpoint
    from app.domain.storage_governance.deterministic import STORAGE_RETRY_CODES

    base_types={'bio_analysis':BioAnalysisObjects,'bio_figure':BioFigureObjects,'bio_annotation':BioAnnotationObjects}
    entries={}
    for task in tasks:
        kind=task['task_type']
        base=kind in base_types
        retry_codes={'bio_environment_unavailable'} if base else {
            'bio_insights_environment_unavailable','bio_insights_timeout','bio_insights_resource_exceeded'}
        if task['error_code'] not in STORAGE_RETRY_CODES | retry_codes:
            continue
        volume='bio-staging' if base else 'bio-insights-staging'
        try:
            root=Path(staging if base else insights_staging)
            # Both scientific workers bound staging to a task UUID and reject link traversal.
            if str(UUID(str(task['id'])))!=str(task['id']):
                raise ValueError('Invalid prepared task identity')
            path_check=BioInsightsExecution(None,root).staging_path
            cp=(latest_checkpoint if base else checkpoint_for)(db,task)
            identifier=(task['input_snapshot'].get('run_id') or task['input_snapshot']['figure_version_id']) if base else result_identifier(task)
            object_type=base_types.get(kind,BioInsightsObjects)
            archived=object_type(snapshot) if snapshot is not None else None
            for row in capture_members(task,cp['state_json'],identifier,object_type(assets),archived,path_check,candidate_ref=base):
                entries[row['path']]=row
        except (KeyError,TypeError,ValueError,OSError,StorageError) as exc:
            raise BioRecoveryUnavailable(task['id'],volume) from exc
    return list(entries.values())


if __name__ == '__main__':
    from app.workers.config import load_secrets
    from app.db.database import database_connection

    load_secrets()
    snapshot = Path('/backup-assets') if sys.argv[1:] == ['capture'] else None
    with database_connection() as db:
        entries = prepared_research_assets(db, Path('/data'), Path('/research-staging'), snapshot)
        try:
            entries.extend(prepared_bio_assets(db,Path('/data'),Path('/bio-staging'),Path('/bio-insights-staging'),snapshot))
        except BioRecoveryUnavailable as exc:
            entries=dict(error='prepared_bio_unavailable',task_id=exc.task_id,volume=exc.volume)
    print(json.dumps(entries))
