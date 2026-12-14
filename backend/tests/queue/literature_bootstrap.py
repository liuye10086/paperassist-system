"""Mounted only by the opt-in isolated queue test; never part of the worker image."""
import os
import re
from types import SimpleNamespace

if (os.environ.get('PAPERASSIST_ENV')!='test' or os.environ.get('PAPERASSIST_QUEUE_TEST_ALLOWED')!='1'
        or not re.fullmatch(r'pa_test_[0-9a-f]{32}',os.environ.get('PAPERASSIST_DB_SCHEMA',''))):
    raise SystemExit('Synthetic literature provider requires an isolated test stack.')

import requests
from tests.helpers.literature import SyntheticNcbi
from tests.queue.offline_retry import first_attempt
from app.domain.literature import execution
from app.workers.__main__ import main


def forbidden(*args,**kwargs):
    raise AssertionError('Real HTTP is forbidden in the synthetic literature queue test.')


requests.Session.request = forbidden


class RetryNcbi(SyntheticNcbi):
    def fetch(self, pmids):
        self.fail_fetches = int(first_attempt('.test-ncbi-fetch'))
        return super().fetch(pmids)


provider = RetryNcbi(25)
provider.settings = SimpleNamespace(enabled=True)
def offline_client(settings, *, timeout_seconds):
    assert timeout_seconds > 0
    return provider


execution.NcbiClient = offline_client
raise SystemExit(main())
