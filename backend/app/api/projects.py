import json
from typing import Annotated, Any, Literal
from urllib.parse import quote

from fastapi import APIRouter, Body, Depends, File, Header, HTTPException, Query, Response, UploadFile
from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, model_validator

from app.core.config import ExcelSettings, get_request_excel_settings
from app.adapters.excel import WorkbookPreview, fail, parse_workbook, read_upload
from app.adapters.project_images import IMAGE_MEDIA_TYPES, PREVIEW_MAX_SIDE, tiff_as_png, validate_project_image
from app.adapters.storage import DEFAULT_PROJECT_OUTPUT_LANGUAGE, PROJECT_UPDATE_LIMITS, ProjectStore, get_request_project_store
from app.auth.permissions import require_customer_role
from app.domain.project_summary import ProjectSummary, read_project_summary
from app.domain.research_intake.sci_resources import (
    FigureResourcesState, FigureResourcesWrite, SciResourcesState, SciResourcesWrite, sci_resources,
)
from app.domain.research_intake.sci_settings import (
    SciSettingsPayload, SciSettingsState, SciSettingsWrite, SciTemplateWrite, sci_settings, sci_template_settings,
)
from app.domain.school_templates.thesis_figure_resources import thesis_figure_resources
from app.domain.school_templates.thesis_requirements import ThesisBasics, ThesisRequirementsWrite, suggested_length, thesis_requirements
from app.domain.school_templates.thesis_length import EducationLevel, ThesisLanguage, ThesisType
from app.domain.workflow_state import WorkflowState, read_workflow_state
from app.domain.files import (ProjectFile, FilePage, FileMetadata, FileDetails, FilePurposesInput,
                              query_files, read_file_details, assign_file_purposes)

router = APIRouter(prefix="/api/v1/projects", tags=["项目与文件"])
Store = Annotated[ProjectStore, Depends(get_request_project_store)]


class ProjectInput(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    name: str = Field(min_length=1, max_length=120)
    research_topic: str = Field(min_length=1, max_length=500)
    project_type: Literal["sci", "thesis", "research"]
    default_output_language: Literal["zh-CN", "en"] = DEFAULT_PROJECT_OUTPUT_LANGUAGE
    delivery_kinds: list[Literal['analysis','sci_draft','thesis_draft']] | None = Field(default=None,min_length=1,max_length=3)
    sci_settings: SciSettingsPayload | None = None
    thesis_requirements: ThesisBasics | None = None

    @model_validator(mode='after')
    def deliveries_valid(self):
        if self.delivery_kinds is not None and len(self.delivery_kinds)!=len(set(self.delivery_kinds)):
            raise ValueError('Delivery kinds must be unique')
        if self.project_type=='research' and not self.delivery_kinds:
            raise ValueError('Research projects require delivery kinds')
        if self.project_type!='research' and self.delivery_kinds is not None:
            raise ValueError('Legacy projects retain their original delivery contract')
        if self.project_type != 'sci' and self.sci_settings is not None:
            raise ValueError('SCI settings require an SCI project')
        if self.project_type != 'thesis' and self.thesis_requirements is not None:
            raise ValueError('Thesis requirements require a thesis project')
        return self


class ProjectLanguageInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    default_output_language: Literal["zh-CN", "en"]


class Project(BaseModel):
    name: str
    research_topic: str
    project_type: Literal['sci','thesis','research']
    default_output_language: Literal['zh-CN','en'] = DEFAULT_PROJECT_OUTPUT_LANGUAGE
    id: str
    created_at: str
    updated_at: str
    file_count: int


class ProjectPage(BaseModel):
    items: list[Project]
    total: int
    page: int
    page_size: int


class AssignedProject(Project):
    assignment_revision: int = Field(ge=1)


class CustomerPaperProject(Project):
    project_type: Literal['sci', 'thesis']
    has_analysis_history: bool


class SavedUpload(BaseModel):
    file: ProjectFile
    preview: WorkbookPreview | None


def decimal_query_integer(value):
    # Validate the raw HTTP string before Pydantic can coerce "1.0" to 1.
    if value is not None and (not isinstance(value, str) or not value.isascii() or not value.isdecimal()):
        raise ValueError('页码和页面大小须为十进制整数字符串。')
    return value


@router.get("", response_model=list[Project] | ProjectPage,
            description='无page/page_size/q/type参数返回数组，任一显式参数启用分页对象。')
def list_projects(
    store: Store,
    page: Annotated[int | None, Query(ge=1, le=1_000_000), BeforeValidator(decimal_query_integer)] = None,
    page_size: Annotated[int | None, Query(ge=1, le=100), BeforeValidator(decimal_query_integer)] = None,
    q: Annotated[str | None, Query()] = None,
    project_type: Annotated[Literal['sci', 'thesis', 'research'] | None, Query(alias='type')] = None,
):
    if all(value is None for value in (page, page_size, q, project_type)):
        return store.projects()
    return store.query_projects(page=page if page is not None else 1,
                                page_size=page_size if page_size is not None else 10,
                                q=q if q is not None else '', project_type=project_type)


class ProjectDraft(BaseModel):
    draft_id: str


@router.post("", status_code=201, response_model=Project | ProjectDraft,
             responses={202: {'model': ProjectDraft}})
def create_project(project: ProjectInput, store: Store, response: Response,
                   idempotency_key: Annotated[str | None, Header(alias='Idempotency-Key')] = None,
                   draft_id: Annotated[str | None, Header(alias='Billing-Draft-Id')] = None):
    data = project.model_dump()
    if 'default_output_language' not in project.model_fields_set:
        # Preserve the distinction between a default and an explicit selection on retries.
        data.pop('default_output_language')
    if project.thesis_requirements is not None:
        data['thesis_requirements'] = project.thesis_requirements.model_dump(exclude_unset=True)
    result = store.create_project(**data, idempotency_key=idempotency_key, draft_id=draft_id)
    if 'draft_id' in result:
        response.status_code = 202
    if result.pop('_creation_replayed',False):
        response.status_code=200
    return result


@router.get("/{project_id}/workflow-state", response_model=WorkflowState)
def get_workflow_state(project_id: str, store: Store):
    return read_workflow_state(store, project_id)


@router.get('/thesis-length-suggestion', dependencies=[Depends(require_customer_role)])
def thesis_length_suggestion(store: Store, education_level: EducationLevel, thesis_type: ThesisType,
                            language: ThesisLanguage, project_id: str | None = None):
    return suggested_length(store, project_id, education_level, thesis_type, language)


@router.get("/{project_id}", response_model=AssignedProject | CustomerPaperProject | Project)
def get_project(project_id: str, store: Store):
    project = store.project(project_id)
    if store.assignment is not None:
        project['assignment_revision'] = store.assignment.revision
    elif store.customer and project['project_type'] in ('sci', 'thesis'):
        with store.connection() as db:
            project['has_analysis_history'] = db.execute('''SELECT EXISTS (
                SELECT 1 FROM research_deliveries WHERE project_id=%s AND kind='analysis'
            ) AS registered''', (project_id,)).fetchone()['registered']
    return project


@router.get("/{project_id}/language", response_model=Project)
def get_project_language(project_id: str, store: Store):
    return store.project(project_id)


@router.patch("/{project_id}/language", response_model=Project)
def update_project_language(project_id: str, changes: ProjectLanguageInput, store: Store):
    return store.update_project_language(project_id, changes.default_output_language)


@router.get("/{project_id}/sci-settings", response_model=SciSettingsState, response_model_exclude_unset=True,
            dependencies=[Depends(require_customer_role)])
def get_sci_settings(project_id: str, store: Store):
    return sci_settings(store, project_id)


@router.put("/{project_id}/sci-settings", response_model=SciSettingsState, response_model_exclude_unset=True,
            dependencies=[Depends(require_customer_role)])
def update_sci_settings(project_id: str, changes: SciSettingsWrite, store: Store):
    return sci_settings(store, project_id, changes)


@router.get('/{project_id}/sci-template', dependencies=[Depends(require_customer_role)])
def get_sci_template(project_id: str, store: Store):
    return sci_template_settings(store, project_id)


@router.put('/{project_id}/sci-template', dependencies=[Depends(require_customer_role)])
def update_sci_template(project_id: str, changes: SciTemplateWrite, store: Store):
    return sci_template_settings(store, project_id, changes)


@router.get('/{project_id}/sci-resources', response_model=SciResourcesState, response_model_exclude_unset=True,
            dependencies=[Depends(require_customer_role)])
def get_sci_resources(project_id: str, store: Store):
    return sci_resources(store, project_id)


@router.put('/{project_id}/sci-resources', response_model=SciResourcesState, response_model_exclude_unset=True,
            dependencies=[Depends(require_customer_role)])
def update_sci_resources(project_id: str, changes: SciResourcesWrite, store: Store):
    return sci_resources(store, project_id, changes)


@router.get('/{project_id}/thesis-requirements', dependencies=[Depends(require_customer_role)])
def get_thesis_requirements(project_id: str, store: Store):
    return thesis_requirements(store, project_id)


@router.put('/{project_id}/thesis-requirements', dependencies=[Depends(require_customer_role)])
def update_thesis_requirements(project_id: str, changes: ThesisRequirementsWrite, store: Store):
    return thesis_requirements(store, project_id, changes)


@router.get('/{project_id}/thesis-figure-resources', response_model=FigureResourcesState, response_model_exclude_unset=True,
            dependencies=[Depends(require_customer_role)])
def get_thesis_figure_resources(project_id: str, store: Store):
    return thesis_figure_resources(store, project_id)


@router.put('/{project_id}/thesis-figure-resources', response_model=FigureResourcesState, response_model_exclude_unset=True,
            dependencies=[Depends(require_customer_role)])
def update_thesis_figure_resources(project_id: str, changes: FigureResourcesWrite, store: Store):
    return thesis_figure_resources(store, project_id, changes)


@router.get('/{project_id}/summary', response_model=ProjectSummary)
def get_project_summary(
    project_id: str, store: Store,
    task_page: Annotated[int | None, Query(ge=1, le=1_000_000), BeforeValidator(decimal_query_integer)] = None,
    artifact_page: Annotated[int | None, Query(ge=1, le=1_000_000), BeforeValidator(decimal_query_integer)] = None,
    page_size: Annotated[int | None, Query(ge=1, le=50), BeforeValidator(decimal_query_integer)] = None,
):
    return read_project_summary(store, project_id, task_page=task_page if task_page is not None else 1,
                                artifact_page=artifact_page if artifact_page is not None else 1,
                                page_size=page_size if page_size is not None else 10)


@router.patch('/{project_id}', response_model=Project,
              openapi_extra={'requestBody': {'required': True}})
def update_project(project_id: str, store: Store, changes: Annotated[Any, Body(
    description='仅修改名称或研究主题，项目类型创建后不可更改。',
    json_schema_extra={
        'type': 'object', 'minProperties': 1, 'additionalProperties': False,
        'properties': {field: {'type': 'string', 'minLength': 1, 'maxLength': limit}
                       for field, limit in PROJECT_UPDATE_LIMITS.items()},
    },
)] = None):
    # The persistence boundary validates raw JSON once and returns stable
    # application errors, including null, unknown fields and type lock attempts.
    return store.update_project(project_id, changes)


@router.get("/{project_id}/files", response_model=list[ProjectFile] | FilePage)
def list_files(
    project_id: str, store: Store,
    page: Annotated[int | None, Query(ge=1, le=1_000_000), BeforeValidator(decimal_query_integer)] = None,
    page_size: Annotated[int | None, Query(ge=1, le=100), BeforeValidator(decimal_query_integer)] = None,
    outside_document_batches: bool = False,
    outside_batch_profile: Literal['documents', 'bioinformatics_v1'] | None = None,
):
    profile = outside_batch_profile or ('documents' if outside_document_batches else None)
    if page is None and page_size is None and profile is None:
        return store.files(project_id)
    return query_files(store, project_id, page=page if page is not None else 1,
                       page_size=page_size if page_size is not None else 10,
                       outside_batch_profile=profile)


@router.get('/{project_id}/files/{file_id}/details', response_model=FileDetails)
def file_details(project_id: str, file_id: str, store: Store):
    return read_file_details(store, project_id, file_id)


@router.put('/{project_id}/files/{file_id}/purposes', response_model=FileMetadata)
def file_purposes(project_id: str, file_id: str, changes: FilePurposesInput, store: Store):
    return assign_file_purposes(store, project_id, file_id, changes)


@router.post("/{project_id}/files", status_code=201, response_model=SavedUpload)
def upload_file(
    project_id: str, store: Store,
    settings: Annotated[ExcelSettings, Depends(get_request_excel_settings)],
    file: Annotated[UploadFile | None, File(description="一个 .xlsx 工作簿")] = None,
    idempotency_key: Annotated[str | None, Header(alias='Idempotency-Key')] = None,
):
    store.project(project_id)
    filename, content = read_upload(file, settings)
    preview, error = None, None
    try:
        preview = parse_workbook(content, filename, settings)
    except HTTPException as exc:
        if exc.status_code != 422:
            raise
        error = exc.detail
    record = store.save_file(project_id, filename, content, preview.model_dump_json() if preview else None, error,operation_id=idempotency_key)
    saved=store.file(project_id,record['id'])
    persisted_preview=WorkbookPreview.model_validate_json(saved['preview_json']) if saved['preview_json'] else None
    return SavedUpload(file=record, preview=persisted_preview)


@router.get("/{project_id}/files/{file_id}/preview", response_model=WorkbookPreview)
def get_preview(project_id: str, file_id: str, store: Store):
    record = store.file(project_id, file_id)
    if record['file_type'] != 'xlsx':
        fail('unsupported_file_type', '此预览仅支持 Excel 工作簿。', 422)
    store.original(record)
    if record['parse_status'] in ('queued', 'parsing'):
        fail('file_parse_pending', '文件正在等待解析或解析中，请稍后刷新。', 409)
    if record["parse_status"] == "failed":
        error = json.loads(record["error_json"])
        fail(error["code"], error["message"], params=error.get("params"))
    return WorkbookPreview.model_validate_json(record["preview_json"])


@router.get("/{project_id}/files/{file_id}/download")
def download_file(project_id: str, file_id: str, store: Store):
    from app.domain.delivery_packages.reader_files import analyst_file_names

    record = store.file(project_id, file_id)
    filename = record['filename']
    if store.assignment is not None:
        with store.connection() as db:
            filename = analyst_file_names(db, store, project_id, [file_id]).get(file_id, filename)
    media_type = IMAGE_MEDIA_TYPES.get(record['file_type']) or {
        'pdf': 'application/pdf',
        'xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    }.get(record['file_type'], 'application/octet-stream')
    return Response(store.original(record), media_type=media_type, headers={
        "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename, safe='')}",
        "X-Content-Type-Options": "nosniff",
    })


@router.get('/{project_id}/files/{file_id}/image-preview', response_class=Response)
def get_image_preview(project_id: str, file_id: str, store: Store):
    record = store.file(project_id, file_id)
    file_type = record['file_type']
    if file_type not in IMAGE_MEDIA_TYPES:
        fail('unsupported_file_type', '此预览仅支持 PNG、JPEG 和 TIFF 图片。', 422)
    original = store.original(record)
    if file_type == 'tiff':
        content = tiff_as_png(original, max_side=PREVIEW_MAX_SIDE)
        media_type = 'image/png'
    else:
        validate_project_image(original, file_type)
        content, media_type = original, IMAGE_MEDIA_TYPES[file_type]
    return Response(content, media_type=media_type, headers={
        'Content-Disposition': 'inline',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
    })
