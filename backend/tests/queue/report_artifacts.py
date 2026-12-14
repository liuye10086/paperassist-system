"""Count real documents at both sides of the report publication transaction."""
import hashlib
from io import BytesIO
from zipfile import ZipFile, is_zipfile

from app.adapters.research_objects import ResearchObjects
from tests.integration.test_reports import stored_report_path


def stored_documents(assets):
    # Reader exports are content-addressed members. A ZIP or an XLSX is not a
    # second Word document, even though all three are saved as .bin objects.
    paths = set((assets / 'reports').glob('*.docx'))
    for item in (assets / ResearchObjects.prefix).glob('*/*.bin'):
        if is_zipfile(item):
            with ZipFile(item) as package:
                if 'word/document.xml' in package.namelist():
                    paths.add(item)
    return paths


def verify_reader_report(client, report):
    path = stored_report_path(report)
    raw = path.read_bytes()
    assert hashlib.sha256(raw).hexdigest() == report['sha256'] == path.stem
    members = {m['role']: m for m in report['members']}
    assert members['docx']['sha256'] == report['sha256']
    download = client.get(members['zip']['download_url'])
    assert download.status_code == 200
    assert hashlib.sha256(download.content).hexdigest() == members['zip']['sha256']
    with ZipFile(BytesIO(download.content)) as bundle:
        assert bundle.testzip() is None
        assert bundle.read('analysis.docx') == raw
    return path
