"""Verify source-bound spatial evidence through the native HTTP preview and immutable object store."""
import hashlib
import io
import json
from pathlib import Path

from PIL import Image

from tests.api.test_bio_reader_report_api import prepare
from tests.api.test_projects import client
from tests.api.test_reader_report_narratives import reader_policy
from tests.integration.test_bio_analysis_wait import payload_engine
from tests.integration.test_bio_default_figure_publication import compute


def spatial_engine(payload, output, mode):
    result = payload_engine(payload, output, mode)
    canvas = io.BytesIO()
    Image.new('RGB', (4, 4), color='blue').save(canvas, 'PNG')

    def add(key, fmt, raw):
        path = Path(output) / (key + '.' + fmt)
        path.write_bytes(raw)
        item = dict(key=key, format=fmt, role='figure_' + fmt, path=str(path), size_bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest())
        result['outputs'].append(item)
        return {k: item[k] for k in ('key','sha256','format','size_bytes')}

    for prefix, kind in [('spatial_clusters','spatial_cluster'), ('spatial_gene_0','spatial_gene')]:
        png = add(prefix + '_png', 'png', canvas.getvalue())
        data = add(prefix + '_data', 'json', json.dumps(dict(value_kind='cluster' if kind=='spatial_cluster' else 'expression',
                   no_matrix_observation=[False,False,True], excluded=[False,False,False], kept_values=[0,0])).encode())
        config = dict(kind=kind, gene_ids=['ENSG_TEST_1'] if kind=='spatial_gene' else [], title='Custom test title')
        manifest = dict(config=config, members=[png,data], dpi=150, width_inches=6, height_inches=5)
        add(prefix + '_manifest', 'json', json.dumps(manifest).encode())
    return result


def test_native_spatial_preview_finds_real_source_objects_for_both_figure_origins(client, monkeypatch, tmp_path):
    base, task = compute(client, monkeypatch, tmp_path, spatial_engine)
    assert task['status']=='succeeded', task
    pid = task['result_bio_processed_dataset_version_id']
    saved = client.get(base + '/bio-processed-datasets/' + pid).json()['figures']
    reverse_order = [next(f['id'] for f in saved if f['config']['kind']==kind) for kind in ('spatial_gene','spatial_cluster')]
    for name, selected in [('artifacts',[]), ('figure-versions',reverse_order)]:
        body = dict(title='Spatial scope '+name, language='en',
                    selection=dict(kind='processed',processed_version_id=pid,annotation_version_id=None,figure_version_ids=selected))
        context = prepare(client, base, body, key='spatial-'+name)
        preview = client.post(base+'/research-report-narratives/preview', json=context['report'])
        assert preview.status_code==200, preview.text
        material = preview.json()
        panels = {i: c['spatial_plot'] for i,image in enumerate(material['figures'],1)
                  for c in image['caption_facts'] if 'spatial_plot' in c}
        assert len(panels)==2
        gene = material['facts']['table_evidence']['spatial_features'][0]
        assert gene['symbol']=='G1' and gene['worksheet_row']==2
        assert gene['feature_id']==panels[gene['figure_numbers'][0]]['feature_id']=='ENSG_TEST_1'
        spatial = next(f for f in panels.values() if f['kind']=='spatial_cluster')
        assert (spatial['registered_positions'],spatial['positions_without_matrix_observation'],spatial['retained_plotted_spots'])==(3,1,2)
        if selected:
            assert panels[1]['kind']=='spatial_gene' and panels[2]['kind']=='spatial_cluster'
