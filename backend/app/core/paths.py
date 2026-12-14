"""Stable filesystem roots, independent of module and caller locations."""
import hashlib
import os
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[2]
PROJECT_ROOT = BACKEND_ROOT.parent


def development_worker_project(root: Path = PROJECT_ROOT) -> str:
    identity = hashlib.sha256(os.path.normcase(str(root.resolve())).encode()).hexdigest()[:12]
    return 'paperassist-' + identity
