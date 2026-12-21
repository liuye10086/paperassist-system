"""Safe capacity metadata. Research access remains strictly owner scoped."""
from typing import Literal
from datetime import datetime,timezone
from fastapi import APIRouter, Request
from pydantic import BaseModel, ConfigDict, Field
from app.core.config import get_data_dir
from app.core.exceptions import StorageError
from app.db.database import database_connection
from app.domain.account_deletion import DELETED_ACTOR_ID
from app.domain.admin_operations import require_identity
from app.domain.storage_governance.service import disk_status,inventory,usage,set_policy,preview_intents

router=APIRouter(prefix='/api/v1',tags=['存储治理'])


def identity(request):
    return getattr(request.state,'user',{}).get('id')


def usage_preview(db,*,user_id=None,project_id=None):
    value=usage(db,user_id=user_id,project_id=project_id)
    value.update(reconciled_at=datetime.now(timezone.utc).isoformat(),reconciliation_status='deferred')
    try:
        preview=preview_intents(db,get_data_dir(),user_id=user_id,project_id=project_id)
    except StorageError as exc:
        if exc.code!='storage_accounting_unknown':raise
        value['status']='unknown'
        return value
    for key in ('reserved_bytes','unknown_reservation_count','reservation_count'):
        value[key]+=preview[key]
    if preview['unresolved']:value['status']='unknown'
    if user_id is None:value['unattributed_intent_count']=preview['unresolved']
    return value


@router.get('/me/storage')
def own_storage(request:Request,project_id:str|None=None):
    with database_connection() as db:
        user=require_identity(db,identity(request),admin=False)
        if project_id is not None and not db.execute('SELECT id FROM projects WHERE id=%s AND owner_id=%s',(project_id,user['id'])).fetchone():
            raise StorageError('project_not_found','项目不存在。',404)
        return {**usage_preview(db,user_id=user['id'],project_id=project_id), 'disk':disk_status(get_data_dir())}


def _policy_rows(db, *, include_labels: bool, audit: bool = False):
    if audit:
        fields = '''s.id,s.scope_type,s.scope_id,s.revision,s.actor_user_id,s.reason,
            s.before_limit_bytes,s.after_limit_bytes,s.before_mode,s.after_mode,s.created_at'''
        source = 'storage_policy_events s'
        order = 's.created_at DESC,s.id LIMIT 100'
    else:
        fields = 's.scope_type,s.scope_id,s.mode,s.limit_bytes,s.revision,s.updated_at'
        source = 'storage_policies s'
        order = 's.scope_type,s.scope_id'
    params = ()
    if include_labels:
        # Match the admin billing directory's project/owner pair. Never read research or file records.
        fields += ',p.name AS project_name,u.email AS user_email'
        source += """ LEFT JOIN billing_projects b ON s.scope_type='project' AND b.project_id=s.scope_id
            LEFT JOIN projects p ON p.id=b.project_id AND p.owner_id=b.user_id
            LEFT JOIN users u ON u.id=CASE WHEN s.scope_type='user' THEN s.scope_id ELSE p.owner_id END
                AND u.id<>%s"""
        params = (DELETED_ACTOR_ID,)
        if audit:
            fields += ',actor.email AS actor_email'
            source += ' LEFT JOIN users actor ON actor.id=s.actor_user_id AND actor.id<>%s'
            params += (DELETED_ACTOR_ID,)
    return [dict(row) for row in db.execute(f'SELECT {fields} FROM {source} ORDER BY {order}', params)]


@router.get('/admin/storage')
def admin_storage(request:Request, include_labels: bool = False):
    with database_connection() as db:
        require_identity(db,identity(request))
        policies = _policy_rows(db, include_labels=include_labels)
        scan=db.execute('SELECT summary FROM storage_inventory_scans WHERE id=1').fetchone()
        return {**usage_preview(db),'disk':disk_status(get_data_dir()),'policies':policies,'inventory':scan['summary'] if scan else None}


@router.get('/admin/storage/recovery')
def recovery_status(request:Request):
    from app.core.config import local_config
    from app.db.database import get_database_config
    from app.maintenance.backup_manifest import status_summary
    with database_connection() as db:
        require_identity(db,identity(request))
        return status_summary(local_config().get('PAPERASSIST_RECOVERY_STATUS_FILE'),get_database_config().schema)


@router.post('/admin/storage/scan')
def scan_storage(request:Request):
    with database_connection(write=True) as db:
        require_identity(db,identity(request))
        scanned=inventory(db,get_data_dir())
        value=usage(db)
        unresolved=scanned.get('unattributed_intent_count')
        if unresolved is not None:value['unattributed_intent_count']=unresolved
        if unresolved!=0:value['status']='unknown'
        return {**value,'reconciled_at':scanned['scanned_at'],
                'reconciliation_status':'current' if unresolved==0 else 'unresolved',
                'disk':disk_status(get_data_dir()),'inventory':scanned}


class StoragePolicy(BaseModel):
    model_config=ConfigDict(extra='forbid',strict=True)
    mode:Literal['enforced','observe_only']
    limit_bytes:int=Field(ge=0,le=2**63-1)
    expected_revision:int=Field(ge=0)
    reason:str=Field(min_length=5,max_length=500)


@router.put('/admin/storage/policies/{scope_type}/{scope_id}')
def update_storage_policy(request:Request,scope_type:Literal['user','project'],scope_id:str,body:StoragePolicy):
    with database_connection(write=True) as db:
        require_identity(db,identity(request))
        return set_policy(db,scope_type,scope_id,body.limit_bytes,body.mode,
            expected_revision=body.expected_revision,actor_user_id=identity(request),reason=body.reason)


@router.get('/admin/storage/policy-events')
def policy_events(request:Request, include_labels: bool = False):
    with database_connection() as db:
        require_identity(db,identity(request))
        return {'items': _policy_rows(db, include_labels=include_labels, audit=True)}
