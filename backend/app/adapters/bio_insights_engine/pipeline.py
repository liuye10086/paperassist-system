"""One output envelope for six typed offline B04 operations."""
from importlib import import_module
from pathlib import Path
from app.adapters.bio_engine.manifest import Writer, clean
from .transport import project_transport_payload,hydrate_single_cell_annotations

ENGINE_VERSION='bio_insights_v1.0.0'


def portable(value):
    if isinstance(value,dict):return {key:portable(item) for key,item in value.items() if key not in ('path','output_directory','_runtime_identity')}
    if isinstance(value,list):return [portable(item) for item in value]
    return value


_RUNNERS = {
    'bio_comparison': ('comparison', 'run_comparison'),
    'bio_result_import': ('result_import', 'run_result_import'),
    'bio_resource_import': ('resources', 'run_resource_import'),
    'bio_enrichment': ('enrichment', 'run_enrichment'),
    'bio_candidate': ('candidates', 'run_candidates'),
    'bio_insight_figure': ('figures', 'run_figure'),
    'bio_feature_extract': ('feature_extract', 'run_feature_extract'),
    'bio_integration': ('integration', 'run_integration'),
}
_COMPARISONS = {
    2: ('quantitative', 'run_quantitative'),
    3: ('qpcr', 'run_qpcr'),
    4: ('microbiome', 'run_microbiome'),
    5: ('single_cell_composition', 'run_composition'),
}


def _runner(payload):
    kind, config = payload['kind'], payload['config']
    if payload.get('schema_version') != 1 or kind not in _RUNNERS:
        raise ValueError('unsupported_insight_task')
    module, handler = _RUNNERS[kind]
    version = config.get('schema_version')
    if kind == 'bio_comparison':
        module, handler = _COMPARISONS.get(2 if config.get('bulk_model') == 'shared_wald_v1' else version, (module, handler))
    elif kind == 'bio_integration' and version == 2:
        module, handler = 'single_cell_topics', 'run_topics'
    elif kind == 'bio_candidate' and version == 2:
        module, handler = 'external_evidence', 'run_external_evidence'
    return getattr(import_module('.' + module, __package__), handler)


def run(payload):
    transported=project_transport_payload(payload)
    payload=hydrate_single_cell_annotations(transported)
    runner=_runner(payload)
    writer=Writer(payload['output_directory']);writer.identity=payload['identity']
    result=clean(runner(payload,writer))
    if not all(isinstance(result.get(key),dict) for key in ('summary','methods')):raise ValueError('invalid_engine_result')
    if isinstance(result.get('provenance'),dict):
        result['provenance_details']=result['provenance']
        result['provenance']='external_result' if payload['kind']=='bio_result_import' else 'system_computed'
    scopes=set()
    for source in payload['sources']:
        meta=source.get('metadata',{});scopes.update(meta.get('upstream_inference_scopes',[]))
        if meta.get('inference_scope') in ('spot_exploratory','donor_inference','sample_exploratory','sample_inference','external_result'):scopes.add(meta['inference_scope'])
    if result['inference_scope'] in ('spot_exploratory','donor_inference','sample_exploratory','sample_inference','external_result'):scopes.add(result['inference_scope'])
    result['methods']['upstream_inference_scopes']=sorted(scopes)
    result['methods']['data_driven_grouping']=bool(payload['config'].get('data_driven_grouping') or
        any(s.get('metadata',{}).get('data_driven_grouping') is True for s in payload['sources']))
    writer.json('methods',result['methods'])
    writer.json('recipe',portable(transported))
    manifest=dict(schema_version=1,engine_version=ENGINE_VERSION,kind=payload['kind'],identity=payload['identity'],
                  summary=result['summary'],methods=result['methods'],inference_scope=result['inference_scope'],
                  provenance=result['provenance'],provenance_details=result.get('provenance_details',{}),source_bindings=portable(transported['sources']),
                  members=[{k:v for k,v in item.items() if k!='path'} for item in writer.artifacts])
    writer.json('manifest',manifest)
    return dict(schema_version=1,engine_version=ENGINE_VERSION,kind=payload['kind'],identity=payload['identity'],status='completed',
                outputs=writer.artifacts,manifest=manifest,**result)
