"""Select original report images by their frozen figure numbers and checksums."""
from hashlib import sha256
from io import BytesIO
from zipfile import ZipFile, ZipInfo

import pytest

from app.core.exceptions import StorageError


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


def test_statistics_delivery_distinguishes_methods_and_reuses_the_same_stem_for_word_and_table():
    from app.domain.delivery_packages.reader_files import analysis_member_filenames, summary_title

    def member(method, revision, fmt):
        return dict(id=f'{revision}-{fmt}', format=fmt,
                    selection=dict(kind='research_report_member', version_id=f'report-{revision}'),
                    source_metadata=dict(statistics_summary_title=summary_title('统计结果摘要', method, revision)))

    members = [member('Welch 双样本 t 检验', 2, 'docx'), member('配对 t 检验', 4, 'docx'),
               member('配对 t 检验', 4, 'xlsx')]
    assert analysis_member_filenames(None, 'project', members) == {
        '2-docx': '统计结果摘要 - Welch 双样本 t 检验 - v2.docx',
        '4-docx': '统计结果摘要 - 配对 t 检验 - v4.docx',
        '4-xlsx': '统计结果摘要 - 配对 t 检验 - v4.xlsx',
    }
    assert summary_title('Other report', None, None) == 'Other report'


@pytest.mark.parametrize('archived_platform', [0, 3])
def test_reader_download_preserves_snapshot_zip_platform(archived_platform):
    from app.domain.delivery_packages.reader_files import reader_zip

    original = b'published report'
    stored = BytesIO()
    entry = ZipInfo('members/file.docx')
    entry.create_system = archived_platform
    with ZipFile(stored, 'w') as archive:
        archive.writestr(entry, original)
    member = dict(id='fixed-member', name=entry.filename, size_bytes=len(original), sha256=sha256(original).hexdigest())
    result = reader_zip(stored.getvalue(), [member], {'fixed-member': 'report.docx'})
    with ZipFile(BytesIO(result)) as archive:
        assert archive.getinfo('report.docx').create_system == archived_platform
        assert archive.read('report.docx') == original


def fixture():
    image = b'original chart bytes'
    digest = sha256(image).hexdigest()
    report = dict(language='zh-CN', figures=[
        dict(id='same-id', config={'title': '初始配置'}, document_image=dict(key='selected_png', format='png', sha256=digest)),
        dict(id='same-id', config={'title': '两组 / 对照组'}, document_image=dict(key='original', format='png', sha256=digest)),
    ], reader_report=dict(figures=[dict(number=1, title='组间差异'), dict(number=2, title='配对观测')]))
    buf = BytesIO()
    with ZipFile(buf, 'w') as archive:
        archive.writestr('figures/figure_01/selected_png.png', image)
        archive.writestr('figures/figure_02/original.png', image)
        archive.writestr('figures/figure_02/configuration.json', 'private')
    return report, image, buf.getvalue()


def test_frozen_picture_ordinal_and_final_caption_match_the_report():
    from app.domain.delivery_packages.report_figures import read_report_figures, report_figure_candidates

    report, image, archive = fixture()
    one, two = report_figure_candidates(report)
    assert [(candidate['id'], candidate['figure_number'], candidate['title'], candidate['name'])
            for candidate in (one, two)] == [
                ('figure_01', 1, '组间差异', '图 1 - 组间差异.png'),
                ('figure_02', 2, '配对观测', '图 2 - 配对观测.png')]
    assert read_report_figures(archive, [two]) == {'figure_02': image}
    report.pop('reader_report')
    assert report_figure_candidates(report)[0]['title'] == '初始配置'
    assert report_figure_candidates(report)[1]['name'] == '图 2 - 两组 ／ 对照组.png'


def test_missing_source_image_and_changed_bytes_block_extraction():
    from app.domain.delivery_packages.report_figures import read_report_figures, report_figure_candidates

    report, _, archive = fixture()
    image = report['figures'][0]['document_image']
    for update in ({'sha256': 'b' * 64}, {'key': 'unavailable'}):
        report['figures'][0]['document_image'] = {**image, **update}
        with pytest.raises(StorageError) as err:
            read_report_figures(archive, report_figure_candidates(report)[:1])
        assert err.value.code == 'research_source_conflict'


def test_only_frozen_image_members_are_candidates():
    from app.domain.delivery_packages.report_figures import report_figure_candidates

    report, _, _ = fixture()
    report['figures'][0]['document_image']['format'] = 'pdf'
    assert [figure['id'] for figure in report_figure_candidates(report)] == ['figure_02']
    report['figures'][1]['document_image']['key'] = '../private'
    with pytest.raises(StorageError):
        report_figure_candidates(report)
