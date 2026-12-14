"""Each scientific child starts with only the dependencies for its task."""
import json
import os
from pathlib import Path
import struct
import subprocess
import sys

import pytest


@pytest.mark.parametrize(('kind', 'config', 'expected', 'absent'), [
    ('bio_comparison', {'kind': 'comparison', 'mode': 'donor_paired'}, ('pydeseq2',),
     ('rpy2', 'gseapy', 'skbio', 'app.adapters.bio_insights_engine.figures')),
    ('bio_comparison', {'kind': 'comparison', 'schema_version': 5, 'mode': 'descriptive'},
     ('matplotlib.pyplot', 'app.domain.bio_insights.design'), ('pydeseq2', 'gseapy', 'rpy2', 'skbio')),
    ('bio_comparison', {'kind': 'comparison', 'schema_version': 5, 'mode': 'donor_paired'},
     ('matplotlib.pyplot', 'rpy2.robjects'), ('pydeseq2', 'gseapy', 'skbio', 'app.adapters.single_cell_r.topics')),
    ('bio_integration', {'kind': 'integration', 'schema_version': 2, 'method': 'slingshot'},
     ('matplotlib.pyplot', 'rpy2.robjects', 'app.domain.bio_insights.design'), ('pydeseq2', 'gseapy', 'skbio', 'app.adapters.single_cell_r.bridge')),
    ('bio_candidate', {'kind': 'candidate'},
     ('app.domain.bio_insights.contracts', 'app.adapters.bio_insights_engine.mapping'), ('pydeseq2', 'gseapy', 'rpy2')),
    ('bio_feature_extract', {'kind': 'feature_extract'},
     ('app.domain.bio_insights.feature_contracts',), ('pydeseq2', 'gseapy', 'rpy2')),
    ('bio_insight_figure', {'kind': 'figure', 'figure_type': 'volcano', 'result_source_id': 'fixed'},
     ('matplotlib.pyplot',), ('pydeseq2', 'gseapy', 'rpy2', 'skbio', 'app.adapters.bio_insights_engine.topic_figures')),
    ('bio_insight_figure', {'kind': 'figure', 'figure_type': 'topic_cellchat', 'result_source_id': 'fixed'},
     ('matplotlib.pyplot', 'app.adapters.bio_insights_engine.topic_figures'),
     ('pydeseq2', 'gseapy', 'rpy2', 'skbio', 'app.adapters.bio_insights_engine.microbiome_figures')),
    pytest.param('bio_comparison', {'kind': 'comparison', 'schema_version': 4},
                 ('skbio', 'app.adapters.bio_engine.tabular_assays'), ('pydeseq2', 'gseapy', 'rpy2'), id='microbiome'),
])
def test_task_warms_only_its_required_engines(kind, config, expected, absent):
    result = subprocess.run([sys.executable, '-c', '''
import json
import sys
from pathlib import Path
from app.adapters.bio_insights_engine.worker import actual_identity, warm_task_runtime

kind, config, expected, absent = json.loads(sys.argv[1])
assert '_hashlib' not in sys.modules and '_ssl' not in sys.modules
scratch = warm_task_runtime(dict(schema_version=1, kind=kind, config=config))
assert all(name in sys.modules for name in expected), set(expected) - set(sys.modules)
assert all(name not in sys.modules for name in absent), set(absent) & set(sys.modules)
assert actual_identity()['available']
assert bool(scratch) == ('rpy2.robjects' in expected)
maps = Path('/proc/self/maps').read_text()
assert ('/opt/paperassist-single-cell-r/' in maps) == bool(scratch)
''', json.dumps((kind, config, expected, absent))], capture_output=True, text=True, timeout=90)
    assert result.returncode == 0, result.stderr


def test_paired_deseq2_runs_in_a_confined_child_without_r(tmp_path):
    from app.adapters.bio_insights_engine.worker import actual_identity
    from app.adapters.bio_insights_engine import worker
    from test_bio_pseudobulk import donor_fixture

    _, source, config = donor_fixture(tmp_path, paired=True)
    runtime = actual_identity()
    output = tmp_path / 'paired'
    output.mkdir()
    identity = {key: value for key, value in runtime.items() if key != 'available'}
    identity.update(plan_version_id='r05-fixed-plan', run_id='r05-paired')
    payload = dict(schema_version=1, kind='bio_comparison', config=config, sources=[source], identity=identity,
                   _runtime_identity=runtime, output_directory=str(output))
    body = json.dumps(payload).encode()
    process = subprocess.run([sys.executable, '-I', '-B', str(Path(worker.__file__)), str(os.getpid())],
                             input=struct.pack('!I', len(body)) + body, capture_output=True, timeout=90)
    assert process.returncode == 0, process.stderr.decode()
    marker, result = process.stdout.split(b'\n', 1)
    assert marker == b'READY'
    answer = json.loads(result)
    assert 'result' in answer, (answer, list(output.glob('*')))
    data = answer['result']
    assert data['status'] == 'completed' and data['resources']['runtime_dependency'] == 'python'
    assert data['summary']['actual_units'][0]['n_numerator'] == 3
    assert data['identity']['environment_digest'] == runtime['environment_digest']
