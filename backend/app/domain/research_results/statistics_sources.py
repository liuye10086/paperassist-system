"""Owner/project-bound immutable analysis runs with their original receipt identity."""
from app.adapters.research_results_store import invalid
from app.domain.bioinformatics.contracts import digest

def read_statistics_source(reader,db,project,selection,*,progress=None):
    row=db.execute('SELECT r.* FROM analysis_runs r JOIN files f ON f.id=r.file_id WHERE r.id=%s AND f.project_id=%s',
        (selection.source_id,project)).fetchone()
    if not row:raise invalid('research_source_not_found',404)
    if not row['completed_at']:raise invalid('research_source_incomplete',422)
    from app.adapters.storage import ProjectStore
    import hashlib
    result=ProjectStore.analysis_run_value(row)
    source = result.get('source')
    if not source:
        # Validate an upload used directly before any independent reparse.
        record = reader.assets.file(project, row['file_id'])
        if hashlib.sha256(reader.assets.original(record)).hexdigest() != result['source_sha256']:
            raise invalid()
    verified, observations, sheet = ProjectStore.validate_analysis_result(reader.assets, project, row['file_id'], result)
    if source:
        # Dataset computations use the frozen worksheet, even on the worker.
        # Validate its bytes and upload identity, never substitute a live workbook.
        if source['source_sha256'] != result['source_sha256']:
            raise invalid()
        if sheet is None:
            from app.domain.dataset_analysis import load_dataset
            _, _, sheet = load_dataset(reader.assets, project, row['file_id'], source['dataset_id'],
                                       expected_source=source)
    if not result.get('completed_at') or result['completed_at']!=row['completed_at']:raise invalid('research_source_incomplete',422)
    task=db.execute("SELECT id,status FROM tasks WHERE project_id=%s AND task_type='statistics_compute' AND result_analysis_run_id=%s ORDER BY created_at DESC LIMIT 1",(project,row['id'])).fetchone()
    if task and task['status']!='succeeded':raise invalid('research_source_incomplete',422)
    language=result.get('analysis_context',{}).get('plan',{}).get('research_request',{}).get('output_language','unknown')
    content=dict(result=result,result_sha256=digest(result),execution_verification='verified' if verified else 'legacy_unverified',
        output_language=language,task_id=task['id'] if task else None,
        source_identity=dict(project_id=project,analysis_run_id=row['id'],source_file_id=row['file_id'],source_sha256=result['source_sha256'],
            setup_revision=result['setup_revision'],prepared_source=result.get('source'),analysis_plan=result.get('analysis_plan')))
    roles=result.get('selection',{}).get('data_roles')
    if roles and source:
        from app.domain.statistics_roles import StatisticsDataRoles,sheet_records
        content['role_records']=sheet_records(sheet,StatisticsDataRoles.model_validate(roles))
        if result['selection']['task_type']=='descriptive_boxplot':
            from openpyxl.utils.cell import column_index_from_string
            from app.domain.dataset_profile.scan import missing
            cells={(c.row,c.column):c for c in sheet.cells};included=[];excluded=[]
            s=result['selection'];columns=[s['numeric_column']]+([s['group_column']] if s.get('group_column') else [])
            for item in content['role_records']:
                row_index=item['row'];absent=[col+str(row_index) for col in columns if missing(cells.get((row_index,column_index_from_string(col))))]
                if absent:excluded.append(dict(row=row_index,coordinates=absent,reason='selected_missing'))
                else:included.append(row_index)
            content['frozen_role_audit']=dict(included_rows=included,excluded_rows=excluded,origin='reconstructed_from_frozen_source_not_a_new_test')
    if result.get('result_type')=='group_comparison':
        content['frozen_plot']=dict(groups=observations['groups'],included_rows=result['row_audit']['included_rows'],group_rows=result['row_audit']['group_rows'])
    elif result.get('result_type')=='correlation':
        content['frozen_plot']=dict(rows=observations['rows'],included_rows=result['row_audit']['included_rows'])
    if progress:progress()
    return dict(title=result['filename']+' / '+result['selection'].get('method','descriptive_statistics'),sha256=digest(result),
        provenance='system_computed',source_file_ids=[row['file_id']],content=content)
