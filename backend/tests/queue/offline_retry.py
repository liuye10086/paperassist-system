"""Persist a single injected failure across real prefork child recycling."""
import os
from pathlib import Path


def first_attempt(marker):
    try:
        (Path(os.environ['PAPERASSIST_DATA_DIR']) / marker).touch(exist_ok=False)
    except FileExistsError:
        return False
    return True
