"""Bind spatial figures to their rendered data and same-version workbook rows."""
import hashlib
import json
from collections import Counter

from app.adapters.research_results_xlsx import result_cell_location
from app.domain.bioinformatics.contracts import conflict

from .table_evidence import _rows


def read_spatial_member(assets, db, project, figure, key):
    from app.adapters.bio_analysis_store import scoped_object
    from app.adapters.bio_figure_store import BioFigureStore

    source = figure['native_source']
    if source['source_kind'] == 'bio_figure_version':
        row = db.execute('SELECT * FROM bio_figure_members WHERE project_id=%s AND figure_version_id=%s AND key=%s',
                         (project, source['source_id'], key)).fetchone()
    else:
        row = db.execute('SELECT * FROM bio_analysis_artifacts WHERE project_id=%s AND processed_dataset_version_id=%s AND key=%s',
                         (project, source['processed_version_id'], key)).fetchone()
    if row is None:
        return None
    record = scoped_object(db, project, assets.owner_id, row['storage_object_id'])
    if row['sha256'] != record['sha256'] or row['size_bytes'] != record['size_bytes']:
        raise conflict('bio_input_integrity_changed')
    return BioFigureStore(assets).reader(record).read(record)


def _saved_plot_fact(prefix, kind, plot):
    if kind == 'spatial_cluster':
        fact = dict(kind=kind, registered_positions=len(plot['no_matrix_observation']),
                    positions_without_matrix_observation=sum(plot['no_matrix_observation']),
                    excluded_matrix_observations=sum(plot['excluded']), retained_plotted_spots=len(plot['kept_values']))
        if plot.get('image_scale') is not None:
            fact.update(image_scale=plot['image_scale'],
                        coordinate_transform='plot coordinates = full-resolution pixel coordinates × image_scale; unitless image scaling')
        return fact
    if prefix == 'pca_variance' and kind == 'pca' and plot.get('variance_ratio'):
        ratios = plot['variance_ratio']
        return dict(kind='pca_variance', source='saved variance plot data', recorded_components=len(ratios),
                    variance_ratio=ratios, unit='fraction of total variance explained by each principal component')
    if kind in ('marker_dotplot', 'marker_heatmap') and plot.get('display_feature_indices') and plot.get('display_cluster_indices'):
        ids = plot['feature_ids']
        labels = plot.get('feature_labels') or ids
        return dict(kind=kind, displayed_features={ids[i]: labels[i] for i in plot['display_feature_indices']},
                    displayed_clusters=[plot['clusters'][i] for i in plot['display_cluster_indices']])
    return None


def add_spatial_plot_readings(figures, images, read_member):
    for figure, image in zip(figures, images, strict=True):
        png = figure['document_image']
        prefix = png['key'].removesuffix('_png')
        if figure['native_source'].get('source_kind') not in ('bio_analysis_artifact', 'bio_figure_version'):
            continue
        native_spatial = prefix in ('spatial_clusters', 'spatial_cluster') or prefix.startswith('spatial_gene_')
        spatial_panel = (prefix == 'pca_variance' or prefix.startswith(('marker_heatmap','marker_dotplot'))) and any(
            caption.get('summary', {}).get('statistical_unit') == 'spot_exploratory' or caption.get('assay') == 'visium'
            for caption in image.get('caption_facts', []))
        if not (native_spatial or spatial_panel):
            continue
        raw = read_member(figure, prefix + '_manifest')
        if raw is None:
            continue
        manifest = json.loads(raw)
        members = {member['key']: member for member in manifest.get('members', [])}
        if not members:
            continue
        if members.get(png['key'], {}).get('sha256') != png['sha256']:
            raise conflict('bio_input_integrity_changed')
        config = manifest['config']
        kind = config.get('kind')
        if kind == 'spatial_gene' and len(config.get('gene_ids', [])) == 1:
            fact = dict(kind=kind, feature_id=config['gene_ids'][0], layer=config.get('layer', 'log1p'))
        else:
            data_key = prefix + '_data'
            if data_key not in members:
                continue
            raw = read_member(figure, data_key)
            if raw is None:
                raise conflict('bio_input_integrity_changed')
            if hashlib.sha256(raw).hexdigest() != members[data_key]['sha256']:
                raise conflict('bio_input_integrity_changed')
            fact = _saved_plot_fact(prefix, kind, json.loads(raw))
        if fact:
            image['caption_facts'] = [*image.get('caption_facts', []), {'spatial_plot': fact}]


def spatial_observations(entry):
    """Summarize rows on the supplied physical map; never combine registered section frames."""
    rows = _rows(entry)
    if not {'kept', 'x', 'y', 'cluster'} <= set(rows.fieldnames):
        return {}
    fields = {name: column for name, column in [('sample','sample_id'), ('section','section'), ('donor','donor')]
              if column in rows.fieldnames}
    recorded = {name: set() for name in fields}
    missing = Counter()
    bounds = {}
    flags = {name: Counter() for name in ('extreme_counts_candidate', 'extreme_genes_candidate')
             if name in rows.fieldnames}
    any_flag = Counter()
    retained = positioned = 0
    for row in rows:
        if row['kept'].lower() != 'true':
            continue
        retained += 1
        cluster = row['cluster']
        flagged = [name for name in flags if row[name].lower() == 'true']
        for name in flagged:
            flags[name][cluster] += 1
        if flagged:
            any_flag[cluster] += 1
        for name, column in fields.items():
            if row[column] and row.get(column + '_status', 'known') == 'known':
                recorded[name].add(row[column])
            else:
                missing[name] += 1
        if not (row['x'] and row['y']):
            continue
        positioned += 1
        if not cluster:
            continue
        x, y = float(row['x']), float(row['y'])
        group = bounds.setdefault(cluster, dict(cluster=cluster, positioned_spots=0, x_range=[x,x], y_range=[y,y]))
        group['positioned_spots'] += 1
        for axis, coordinate in [('x_range', x), ('y_range', y)]:
            group[axis][0] = min(group[axis][0], coordinate)
            group[axis][1] = max(group[axis][1], coordinate)
    result = dict(worksheet=entry[0]['worksheets'][0], retained_rows=retained, positioned_spots=positioned)
    if flags:
        def clustered(counts):
            return dict(spots=sum(counts.values()), by_cluster={k: v for k, v in counts.items() if k},
                        without_cluster=counts[''])

        result['retained_qc_candidates'] = dict(by_flag={name: clustered(counts) for name, counts in flags.items()},
                                                any_recorded_flag=clustered(any_flag))
    for name, labels in recorded.items():
        result['known_' + name + 's'] = len(labels)
        result['spots_without_' + name + '_label'] = missing[name]
    if bounds and all(len(labels) <= 1 for labels in recorded.values()):
        result['coordinate_system'] = 'full-resolution image pixels; x increases rightward and y downward'
        result['cluster_coordinate_ranges'] = list(bounds.values())
    return result


def _location(table, row_number):
    sheet, row = result_cell_location(table['worksheets'], row_number)
    return dict(worksheet=sheet, worksheet_row=row)


def spatial_marker_pages(tables, figures, images):
    """Link displayed marker panels to rows for those same feature and cluster labels."""
    pages = {}
    for number, (figure, image) in enumerate(zip(figures, images), 1):
        for caption in image.get('caption_facts', []):
            plot = caption.get('spatial_plot', {})
            if plot.get('kind') not in ('marker_dotplot', 'marker_heatmap'):
                continue
            version = figure['native_source']['processed_version_id']
            key = (version, tuple(plot['displayed_features'].items()), tuple(plot['displayed_clusters']))
            pages.setdefault(key, []).append(number)
    result = []
    for (version, features, clusters), numbers in pages.items():
        entry = next((e for e in tables if e[0]['key'] == 'markers_top' and
                      e[0]['source'].get('source_kind') == 'bio_analysis_artifact' and
                      e[0]['source'].get('processed_version_id') == version), None)
        if entry is None:
            continue
        labels = dict(features)
        spans, examples = [], {}
        for i, row in enumerate(_rows(entry), 1):
            feature, cluster = row['feature_id'], row['cluster']
            if feature not in labels or cluster not in clusters:
                continue
            sheet, line = result_cell_location(entry[0]['worksheets'], i)
            if spans and spans[-1]['worksheet'] == sheet and spans[-1]['last_row'] + 1 == line:
                spans[-1]['last_row'] = line
            else:
                spans.append(dict(worksheet=sheet, first_row=line, last_row=line))
            if cluster not in examples and len(examples) < 4:
                examples[cluster] = dict(worksheet=sheet, worksheet_row=line, label=labels[feature],
                                         **{k: row[k] for k in ('feature_id', 'cluster', 'effect_log2_normalized',
                                                                 'detected_group', 'detected_rest', 'q_value', 'reason')
                                            if row.get(k)})
        if spans:
            result.append(dict(figure_numbers=numbers, comparison='each indicated cluster versus remaining retained spots',
                               row_ranges=spans, representative_rows=list(examples.values())))
    return result


def _marker_rows(entry, features):
    columns = ('cluster','n_group','n_rest','effect_log2_normalized','detected_group','detected_rest','q_value','reason')
    counts = Counter()
    for index, row in enumerate(_rows(entry), 1):
        feature = row['feature_id']
        if feature not in features:
            continue
        counts[feature] += 1
        if counts[feature] <= 4:
            values = {key: row[key] for key in columns if row.get(key)}
            features[feature].setdefault('marker_rows', []).append(dict(**_location(entry[0], index), **values))
    for feature, count in counts.items():
        features[feature]['matching_marker_rows_in_sheet'] = count


def spatial_features(tables, figures, figure_inputs):
    by_version = {}
    for number, (figure, image) in enumerate(zip(figures, figure_inputs), 1):
        source = figure['native_source']
        for caption in image.get('caption_facts', []):
            plot = caption.get('spatial_plot')
            if not plot or plot['kind'] != 'spatial_gene':
                continue
            features = by_version.setdefault(source['processed_version_id'], {})
            feature = plot['feature_id']
            features.setdefault(feature, dict(feature_id=feature, figure_numbers=[]))['figure_numbers'].append(number)
    result = []
    for version, features in by_version.items():
        selected = {entry[0]['key']: entry for entry in tables
                    if entry[0]['source'].get('source_kind') == 'bio_analysis_artifact'
                    and entry[0]['source'].get('processed_version_id') == version}
        if 'features' in selected:
            entry = selected['features']
            for index, row in enumerate(_rows(entry), 1):
                if row['feature_id'] in features:
                    item = features[row['feature_id']]
                    item.update(_location(entry[0], index))
                    if row.get('symbol'):
                        item['symbol'] = row['symbol']
        if 'markers_top' in selected:
            _marker_rows(selected['markers_top'], features)
        remaining = {key: item for key, item in features.items() if 'marker_rows' not in item}
        if remaining and 'markers' in selected:
            _marker_rows(selected['markers'], remaining)
        result.extend(features.values())
    return result
