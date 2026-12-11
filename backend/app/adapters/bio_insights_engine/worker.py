"""Warm trusted libraries, attest exact environment, then isolate input reads."""
import os
for _key in ('OPENBLAS_NUM_THREADS','OMP_NUM_THREADS','MKL_NUM_THREADS','NUMBA_NUM_THREADS','NUMEXPR_NUM_THREADS',
             'VECLIB_MAXIMUM_THREADS','BLIS_NUM_THREADS','RAYON_NUM_THREADS'):
    os.environ[_key]='1'
os.environ.update(MPLBACKEND='Agg',MPLCONFIGDIR='/tmp/b04-mpl',XDG_CACHE_HOME='/tmp/b04-cache',
                  HDF5_PLUGIN_PATH='/nonexistent',HDF5_PLUGIN_PRELOAD='::')
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[3]))
import codecs
from contextlib import redirect_stdout
import importlib
import json
import signal
import struct
import tempfile
import time
import resource
import traceback
from app.domain.bio_insights.runtime_dependencies import r_method, task_native_runtime


def records(payload):
    from app.domain.bio_insights.settings import BioInsightsLimits

    result=[]
    for source in payload.get('sources',[]):
        for container in (source,source.get('raw',{})):
            result.extend(container.get('members',{}).values())
    if not 1<=len(result)<=BioInsightsLimits().max_input_members:raise ValueError('input_member_limit')
    return result


def actual_identity():
    import hashlib
    from app.adapters.bio_insights_engine.runtime_probe import measured_environment
    from app.domain.bio_insights.settings import engine_code_digest

    environment=measured_environment()
    return dict(available=True,engine_version='bio_insights_v1.0.0',code_digest=engine_code_digest(),lock_sha256=environment['lock_sha256'],
                environment_digest=hashlib.sha256(json.dumps(environment,sort_keys=True,separators=(',',':')).encode()).hexdigest())


def warm_render_environment(output, formats=('png', 'svg', 'tiff')):
    from app.adapters.bio_insights_engine.runtime_probe import warm_plot_formats

    warm_plot_formats(output, formats)


def warm_microbiome_environment():
    from app.adapters.bio_engine import tabular_assays
    from app.adapters.bio_insights_engine.microbiome import beta_tests
    beta_tests([[0.,.1,.2,.7,.8,.9],[.1,0.,.1,.6,.7,.8],[.2,.1,0.,.5,.6,.7],[.7,.6,.5,0.,.1,.2],[.8,.7,.6,.1,0.,.1],[.9,.8,.7,.2,.1,0.]],['a','a','a','b','b','b'],permutations=0)


def warm_figure_environment(config):
    from app.adapters.bio_insights_engine import figures, tables
    from app.domain.bio_insights.contracts import FigureConfig

    options = FigureConfig.model_validate(config)
    figure = options.figure_type
    if figure == 'distribution' or (figure == 'heatmap' and options.sample_groups):
        from app.adapters.bio_insights_engine import quantitative_figures
    elif figure == 'single_cell_composition':
        from app.adapters.bio_insights_engine import single_cell_composition
    elif figure == 'qpcr_samples':
        from app.adapters.bio_insights_engine import qpcr_figures
    elif figure.startswith(('feature_', 'integration_', 'microbiome_', 'topic_', 'evidence_')):
        name = figure.split('_', 1)[0] + '_figures'
        importlib.import_module('app.adapters.bio_insights_engine.' + name)
    with tempfile.TemporaryDirectory(prefix='bio-insight-plot-') as warm:
        warm_render_environment(Path(warm), options.formats)


def warm_task_runtime(payload):
    method = r_method(payload['config'])
    r_scratch = None
    if method:
        # Both R bridge modules pin the native C++ ABI on import. Do that
        # before the task runner imports NumPy or other numerical extensions.
        r_scratch = Path(tempfile.mkdtemp(prefix='b04-propeller-', dir='/tmp'))
        with redirect_stdout(sys.stderr):
            if method == 'propeller':
                from app.adapters.single_cell_r.bridge import initialize_propeller
                initialize_propeller(r_scratch)
            else:
                from app.adapters.single_cell_r.topics import initialize_topics
                initialize_topics(r_scratch, method)

    from app.adapters.bio_insights_engine.pipeline import _runner
    from app.adapters.bio_insights_engine import tables
    from app.adapters.bio_insights_engine.runtime_probe import warm_deseq2,warm_gsea
    _runner(payload)
    codecs.lookup('utf-8-sig')
    kind, config = payload['kind'], payload['config']
    version = config.get('schema_version', 1)
    if kind == 'bio_comparison':
        if version == 1 and config['mode'] in ('donor_paired', 'donor_unpaired'):
            from app.domain.bio_insights import single_cell_composition
            warm_deseq2()
        elif version == 2 and config['mode'] == 'bulk_counts':
            from app.adapters.bio_insights_engine import counts_model
            from app.domain.bio_insights import bulk_model_design
            warm_deseq2()
        elif version == 4:
            warm_microbiome_environment()
    elif kind == 'bio_enrichment' and config['kind'] == 'gsea_prerank':
        warm_gsea()
    elif kind == 'bio_feature_extract':
        from app.adapters.bio_insights_engine import candidates, resources
    elif kind == 'bio_resource_import':
        if config['kind'] in ('sample_correspondence', 'object_correspondence'):
            from app.adapters.bio_insights_engine import integration
        elif config['kind'] in ('sequence', 'structure'):
            from app.adapters.bio_insights_engine import feature_extract
    if ((kind == 'bio_resource_import' and config['kind'] == 'structure')
            or (kind == 'bio_feature_extract' and config.get('structure_selections'))):
        import Bio.PDB.MMCIF2Dict
        import Bio.PDB.Polypeptide
    if kind == 'bio_insight_figure':
        warm_figure_environment(config)
    elif (kind == 'bio_comparison' and version == 5) or (kind == 'bio_integration' and version == 2):
        with tempfile.TemporaryDirectory(prefix='bio-insight-plot-') as warm:
            warm_render_environment(Path(warm), ('png',))
    return r_scratch


def main():
    sys.stdout.buffer.write(b'READY\n');sys.stdout.buffer.flush();pinned=[];output=None;phase='transport'
    try:
        header=sys.stdin.buffer.read(4)
        if len(header)!=4:raise ValueError('invalid_transport')
        length=struct.unpack('!I',header)[0]
        if not 0<length<=2*1024**2:raise ValueError('input_transport_limit')
        body=sys.stdin.buffer.read(length)
        if len(body)!=length or sys.stdin.buffer.read(1):raise ValueError('invalid_transport')
        def pairs(items):
            result={}
            for key,value in items:
                if key in result:raise ValueError('duplicate_json_key')
                result[key]=value
            return result
        payload=json.loads(body,object_pairs_hook=pairs,parse_constant=lambda _:(_ for _ in ()).throw(ValueError('nonfinite_json')))
        candidate=Path(payload['output_directory'])
        if candidate.is_symlink() or not candidate.is_dir() or any(candidate.iterdir()):raise ValueError('output_not_empty')
        output=candidate;phase='warmup';warm_started=time.monotonic()
        def deadline(*_):raise TimeoutError('bio_insights_deadline')
        dependency=r_method(payload['config'])
        if dependency:
            from app.adapters.single_cell_r.bootstrap import preload_runtime_libraries
            preload_runtime_libraries()
        from app.domain.bio_insights.settings import BioInsightsLimits
        limits=BioInsightsLimits();signal.signal(signal.SIGALRM,deadline);signal.setitimer(signal.ITIMER_REAL,limits.warmup_seconds)
        reviewed_bulk = payload['kind']=='bio_comparison' and payload['config'].get('bulk_model')=='shared_wald_v1'
        r_scratch=warm_task_runtime(payload)
        from app.adapters.bio_engine.manifest import canonical
        from app.adapters.bio_insights_engine.pipeline import run
        from app.adapters.bio_insights_engine.sandbox import enter
        from app.adapters.bio_insights_engine.transport import project_result_transport
        actual=actual_identity()
        warmup_ms=round((time.monotonic()-warm_started)*1000)
        dependency=dependency or task_native_runtime(payload['config'])
        phase='environment_identity'
        if actual!=payload['_runtime_identity']:raise RuntimeError('bio_insights_environment_unavailable')
        if any(payload['identity'].get(key)!=actual[key] for key in ('engine_version','code_digest','environment_digest','lock_sha256')):
            raise RuntimeError('bio_insights_environment_unavailable')
        files=records(payload)
        for item in files:
            path=Path(item['path'])
            if not path.is_absolute() or path.is_symlink() or not path.is_file():raise ValueError('invalid_input_path')
        signal.setitimer(signal.ITIMER_REAL,limits.compute_wall_seconds)
        phase='isolation';pinned=enter(files,output,int(sys.argv[1]),r_scratch=r_scratch);phase='analysis'
        result=run(payload)
        result['resources']=dict(child_peak_rss_kib=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
                                 runtime_dependency=dependency,warmup_ms=warmup_ms)
        answer=canonical({'result':project_result_transport(result) if reviewed_bulk else result})
        if len(answer)>2*1024**2:raise ValueError('output_transport_limit')
    except Exception as exc:
        from app.adapters.excel_sandbox import SandboxUnavailable
        code='bio_insights_input_invalid'
        if isinstance(exc,MemoryError):code='bio_insights_resource_exceeded'
        elif isinstance(exc,TimeoutError):code='bio_insights_timeout'
        elif isinstance(exc,SandboxUnavailable):code='bio_insights_isolation_unavailable'
        elif isinstance(exc,RuntimeError) and str(exc)=='bio_insights_environment_unavailable':code=str(exc)
        elif isinstance(exc,ValueError) and str(exc)=='figure_layout_too_small':code='bio_insights_figure_layout_too_small'
        elif 'design' in str(exc) or 'pseudobulk_model_failed' in str(exc):code='bio_insights_design_blocked'
        if output is not None:
            # Kept only in this attempt's protected staging directory, never a
            # public error response. No locals, environment or credentials.
            diagnostic=dict(code=code,phase=phase,exception_type=type(exc).__name__,message=str(exc)[:2000],
                frames=[dict(file=Path(frame.filename).name,line=frame.lineno,function=frame.name)
                        for frame in traceback.extract_tb(exc.__traceback__)[-20:]],
                child_peak_rss_kib=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)
            try:(output/'failure-diagnostics.json').write_text(json.dumps(diagnostic),encoding='utf-8')
            except OSError:pass
        answer=json.dumps({'error':{'code':code}}).encode()
    finally:
        for fd in pinned:os.close(fd)
    sys.stdout.buffer.write(answer);sys.stdout.buffer.flush()


if __name__=='__main__':main()
