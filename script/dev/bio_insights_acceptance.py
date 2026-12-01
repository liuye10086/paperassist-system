"""Run a frozen image's synthetic insights probe against its general runtime receipt."""
import argparse
from contextlib import redirect_stdout
from importlib import import_module
import json
import os
from pathlib import Path
import sys
import tempfile


def run(profile, directory, manifest):
    from app.adapters.bio_insights_engine.worker import actual_identity, warm_render_environment
    from app.adapters.single_cell_r.bridge import initialize_propeller
    from app.domain.bio_insights.settings import RUNTIME_MANIFEST_ENV, runtime_identity

    os.environ[RUNTIME_MANIFEST_ENV] = str(manifest.absolute())
    expected = runtime_identity()
    if not expected['available']:
        raise ValueError('The general runtime receipt does not match this candidate')
    if directory.exists() and (not directory.is_dir() or any(directory.iterdir())):
        raise ValueError('Use an empty directory for this synthetic probe')

    probe = import_module(f'app.adapters.bio_insights_engine.{profile}_probe')
    with tempfile.TemporaryDirectory(prefix='insights-acceptance-') as temporary:
        scratch = Path(temporary)
        with redirect_stdout(sys.stderr):
            warm_render_environment(scratch)
            initialize_propeller(scratch)
        if actual_identity() != expected:
            raise ValueError('The warmed scientific interpreter differs from the general runtime receipt')
        # Each existing probe launches the frozen Worker as a fresh isolated process.
        report = probe.exercise(directory.absolute())
    if report['runtime_identity'] != expected:
        raise ValueError('The synthetic probe returned a different runtime identity')
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('profile', choices=('quantitative', 'qpcr', 'microbiome', 'feature', 'integration'))
    parser.add_argument('directory', type=Path, help='Empty directory for synthetic inputs and outputs')
    parser.add_argument('--manifest', required=True, type=Path, help='General insights receipt from this image')
    args = parser.parse_args()
    print(json.dumps(run(args.profile, args.directory, args.manifest), sort_keys=True, allow_nan=False))
