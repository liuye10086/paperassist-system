import subprocess
import sys


def test_only_microbiome_computation_loads_its_native_kernel():
    result = subprocess.run([sys.executable, '-c', '''
from app.adapters.bio_insights_engine.worker import actual_identity, warm_microbiome_environment
from app.adapters.bio_insights_engine.runtime_probe import measured_environment
from app.domain.bio_insights.settings import runtime_environment
from app.domain.bioinformatics.contracts import digest

python = actual_identity()
warm_microbiome_environment()
microbiome = actual_identity()
measured = measured_environment()
assert python['environment_digest'] != microbiome['environment_digest']
assert python['environment_digest'] == digest(runtime_environment(measured))
assert microbiome['environment_digest'] == digest(runtime_environment(measured, native_runtime='microbiome'))
'''], capture_output=True, text=True, timeout=60)
    assert result.returncode == 0, result.stderr
