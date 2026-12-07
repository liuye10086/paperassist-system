"""Relate fitted Slingshot coordinates to the selected cells and their recorded samples."""

from collections import Counter
import json
import re

from .table_evidence import _rows


MAX_TRAJECTORY_ROWS = 24


def _trajectory_row(row):
    return dict(cluster=row['cluster'], lineage=row['lineage_id'], pseudotime=row['pseudotime'] or None,
                weight=row['weight'] or None, covered=row['covered'].lower() == 'true')


def _numbered_groups(question, label):
    numbers = r'\d+(?:\s*(?:[,，、]?\s*(?:and|or|versus|vs\.?|和|及|与)|[,，、&])\s*\d+)*'
    matches = re.findall(rf'(?:{label})\s*({numbers})(?![A-Za-z0-9_])', question, re.I)
    return {number for match in matches for number in re.findall(r'\d+', match)}


def _row_location(table, index):
    from app.adapters.research_results_xlsx import result_cell_location

    sheet, number = result_cell_location(table['worksheets'], index)
    return {'worksheet': sheet, 'worksheet_row': number}


def _linked_trajectory_row(table, index, row, selected):
    example = {**_trajectory_row(row), **_row_location(table, index)}
    if row['barcode'] in selected:
        example['selection_row'] = selected[row['barcode']][0]
    return example


def _trajectory_groups(question):
    from .question import question_text

    question = question_text(question)
    clusters = _numbered_groups(question, r'簇|分群|(?<![A-Za-z0-9_])clusters?')
    lineages = {label.casefold() for label in
                re.findall(r'(?<![A-Za-z0-9_])(?:L\d+|Lineage\d+)(?![A-Za-z0-9_])', question, re.I)}
    for number in _numbered_groups(question, r'谱系|(?<![A-Za-z0-9_])lineages?\s+'):
        lineages.update(('l' + number, 'lineage' + number))
    return clusters, lineages


def _requested_trajectory_rows(entry, clusters, lineages, selected):
    if not (clusters or lineages):
        return []
    groups = {}
    size = 0
    for index, row in enumerate(_rows(entry), 1):
        cluster, lineage = row['cluster'], row['lineage_id'].casefold()
        if (clusters and cluster not in clusters) or (lineages and lineage not in lineages):
            continue
        key = (cluster if clusters else None, lineage if lineages else None)
        if size == MAX_TRAJECTORY_ROWS:
            # Preserve room for later requested groups in a table ordered by lineage or cluster.
            largest = max(groups.values(), key=len)
            if len(groups.get(key, ())) >= len(largest) - 1:
                continue
            largest.pop()
        else:
            size += 1
        groups.setdefault(key, []).append((index, row))
    return [_linked_trajectory_row(entry[0], index, row, selected)
            for index, row in sorted(item for group in groups.values() for item in group)]


def _record_range(groups, key, pt):
    span = groups.setdefault(key, {'covered_cells': 0, 'pseudotime_range': [pt, pt]})
    span['covered_cells'] += 1
    limits = span['pseudotime_range']
    limits[0] = min(limits[0], pt)
    limits[1] = max(limits[1], pt)


def _lineage_samples(cells, selected, sample_refs):
    samples = {}
    donors = set()
    unmatched = unlabeled = missing_donor = 0
    for barcode, pt in cells.items():
        if barcode not in selected:
            unmatched += 1
        else:
            _, sample, donor = selected[barcode]
            if sample:
                _record_range(samples, sample, pt)
            else:
                unlabeled += 1
            if donor:
                donors.add(donor)
            else:
                missing_donor += 1
    # One stable worksheet reference per sample links its support across branches
    # without disclosing sample identifiers in the request.
    labels = sorted(samples, key=lambda label: (sample_refs[label]['worksheet'], sample_refs[label]['worksheet_row']))
    evidence = dict(cells_without_sample_label=unlabeled, cells_without_selection_match=unmatched,
                    known_sample_count=len(samples), samples=[dict(first_selection_row=sample_refs[label], **samples[label])
                                                              for label in labels[:MAX_TRAJECTORY_ROWS]])
    if donors:
        evidence.update(known_donor_count=len(donors), cells_without_donor_label=missing_donor)
    return evidence


def _selection_rows(selection):
    selected, sample_refs, exclusions = {}, {}, {}
    if selection:
        for index, row in enumerate(_rows(selection), 1):
            location = _row_location(selection[0], index)
            if row['selected'].lower() == 'true':
                sample = row['sample']
                selected[row['barcode']] = (location, sample, row.get('donor'))
                if sample:
                    sample_refs.setdefault(sample, location)
            else:
                reason = row.get('exclusion_reason') or None
                group = exclusions.setdefault(reason, dict(reason=reason, cells=0, first_row=location))
                group['cells'] += 1
    return selected, sample_refs, list(exclusions.values())


def _trajectory_coverage(entry, selection, question):
    table = entry[0]
    selected, sample_refs, exclusions = _selection_rows(selection)

    clusters, requested = _trajectory_groups(question)
    lineages, examples = {}, []
    memberships = Counter()
    for index, row in enumerate(_rows(entry), 1):
        lineage = lineages.setdefault(row['lineage_id'], {'cells': {}, 'clusters': {}, 'rows': 0, 'first_row': index})
        lineage['rows'] += 1
        if table['expected_rows'] <= MAX_TRAJECTORY_ROWS:
            examples.append(_linked_trajectory_row(table, index, row, selected))
        if row['covered'].lower() != 'true' or not row['pseudotime']:
            continue
        # The native writer has one row per cell and fitted lineage. Only a covered
        # row has positive lineage weight and a usable ordering coordinate.
        barcode = row['barcode']
        pt = float(row['pseudotime'])
        lineage['cells'][barcode] = pt
        memberships[barcode] += 1
        _record_range(lineage['clusters'], row['cluster'], pt)
        if 'earliest' not in lineage or pt < lineage['earliest'][0]:
            lineage['earliest'] = (pt, index, row)
        if 'latest' not in lineage or pt > lineage['latest'][0]:
            lineage['latest'] = (pt, index, row)

    details = []
    order = sorted(lineages, key=lambda name: name.casefold() not in requested)
    for name in order[:MAX_TRAJECTORY_ROWS]:
        lineage = lineages[name]
        cells = lineage['cells']
        detail = dict(lineage=name, trajectory_rows=lineage['rows'], covered_cells=len(cells),
                      shared_covered_cells=sum(memberships[cell] > 1 for cell in cells))
        groups = lineage['clusters']
        ordered = sorted(groups, key=lambda label: (label not in clusters, groups[label]['pseudotime_range'][0], label))
        detail['covered_cluster_count'] = len(groups)
        detail['clusters'] = [dict(cluster=label, **groups[label]) for label in ordered[:MAX_TRAJECTORY_ROWS]]
        for edge in ('earliest', 'latest'):
            if edge in lineage:
                _, index, row = lineage[edge]
                detail[edge] = _linked_trajectory_row(table, index, row, selected)
        if selection:
            detail.update(_lineage_samples(cells, selected, sample_refs))
        details.append(detail)
    evidence = dict(lineage_count=len(lineages), lineages=details)
    if len(order) > len(details):
        columns = ['lineage', 'covered_cells', 'pseudotime_min', 'pseudotime_max', 'worksheet', 'worksheet_row']
        if selection:
            columns += ['known_sample_count', 'cells_without_sample_label', 'cells_without_selection_match']
        rows = []
        for name in order[len(details):]:
            lineage = lineages[name]
            cells = lineage['cells']
            index = lineage['earliest'][1] if cells else lineage['first_row']
            location = _row_location(table, index)
            row = [name, len(cells), lineage['earliest'][0] if cells else None, lineage['latest'][0] if cells else None,
                   location['worksheet'], location['worksheet_row']]
            if selection:
                labels = [selected[cell][1] for cell in cells if cell in selected]
                row.extend([len({label for label in labels if label}), labels.count(''), len(cells)-len(labels)])
            rows.append(row)
        evidence['remaining_lineages'] = dict(columns=columns, rows=rows)
    if selection:
        evidence['selection_join'] = dict(worksheet=selection[0]['worksheets'][0], column='barcode')
    if exclusions:
        evidence['selection_exclusions'] = exclusions
    if examples:
        evidence['rows'] = examples
    elif clusters or requested:
        evidence['requested_row_examples'] = _requested_trajectory_rows(entry, clusters, requested, selected)
    return evidence


def trajectory_evidence(tables, *, question=None, source_linked=False):
    trajectory = next((entry for entry in tables if entry[0]['key'] == 'trajectory_results'), None)
    if trajectory is None:
        return {}
    count = trajectory[0]['expected_rows']
    evidence = {'row_count': count}
    if source_linked:
        selection = next((entry for entry in tables if entry[0]['key'] == 'topic_selection'
                          and entry[0]['source'].get('result_version_id') == trajectory[0]['source'].get('result_version_id')), None)
        evidence.update(_trajectory_coverage(trajectory, selection, question))
    elif count <= MAX_TRAJECTORY_ROWS:
        evidence['rows'] = [_trajectory_row(row) for row in _rows(trajectory)]
    units = next((entry for entry in tables if entry[0]['key'] == 'topic_units'
                  and entry[0]['source'].get('result_version_id') == trajectory[0]['source'].get('result_version_id')), None)
    if units is not None:
        samples = {sample for row in _rows(units) for sample in json.loads(row['samples']) if sample}
        if samples:
            evidence['known_selected_sample_count'] = len(samples)
    return evidence


def lineage_registration(tables, raws, libraries, read_mapping, question=None):
    """Locate covered cells in the import libraries when their sample or donor evidence is incomplete."""
    entries = [(t, raw) for t, raw in zip(tables, raws, strict=True)
               if t['source'].get('source_kind') == 'bio_insight_result_member']
    trajectory = next((e for e in entries if e[0]['key'] == 'trajectory_results'), None)
    if not trajectory:
        return {}
    version = trajectory[0]['source']['result_version_id']
    selection = next((e for e in entries if e[0]['key'] == 'topic_selection'
                      and e[0]['source'].get('result_version_id') == version), None)
    if not selection:
        return {}
    labels = {r['barcode']: (r.get('sample'), r.get('donor')) for r in _rows(selection) if r['selected'].lower() == 'true'}
    registered_donors = any(library.get('donor') for library in libraries)
    missing = {cell for cell, (sample, donor) in labels.items() if not sample or (registered_donors and not donor)}
    if not missing:
        return {}
    affected = dict.fromkeys(r['lineage_id'] for r in _rows(trajectory)
                             if r['barcode'] in missing and r['covered'].lower() == 'true')
    if not affected:
        return {}
    # Match the complete barcode, including its library prefix, against this raw version's own map.
    cell_library = {r['barcode']: r['library_id'] for r in read_mapping() if r['barcode'] in labels}
    library_records = {r['library_id']: (i, r) for i, r in enumerate(libraries, 1)}
    first_sample_record = {}
    for index, registration in enumerate(libraries, 1):
        if registration.get('sample_id'):
            first_sample_record.setdefault(registration['sample_id'], index)

    _, requested = _trajectory_groups(question)
    order = sorted(affected, key=lambda label: label.casefold() not in requested)
    branches = {name: dict(lineage=name, covered_cells=0, unmapped_cells=0, conflicting_cells=0,
                           cells_without_sample_label=0, cells_without_donor_label=0,
                           records=set(), donors=set(), samples={}) for name in order}
    for row in _rows(trajectory):
        branch = branches.get(row['lineage_id'])
        if branch is None or row['covered'].lower() != 'true':
            continue
        branch['covered_cells'] += 1
        cell = row['barcode']
        registered = library_records.get(cell_library.get(cell))
        if not registered:
            branch['unmapped_cells'] += 1
            continue
        index, library = registered
        sample, donor = library.get('sample_id'), library.get('donor')
        topic_sample, topic_donor = labels[cell]
        if (sample and topic_sample and sample != topic_sample) or (donor and topic_donor and donor != topic_donor):
            branch['conflicting_cells'] += 1
            continue
        branch['records'].add(index)
        if sample:
            _record_range(branch['samples'], first_sample_record[sample], float(row['pseudotime']))
        else:
            branch['cells_without_sample_label'] += 1
        if donor:
            branch['donors'].add(donor)
        else:
            branch['cells_without_donor_label'] += 1
    for branch in branches.values():
        records = sorted(branch.pop('records'))
        branch['known_library_count'] = len(records)
        branch['library_records'] = records[:MAX_TRAJECTORY_ROWS]
        branch['known_donor_count'] = len(branch.pop('donors'))
        samples = branch.pop('samples')
        branch['known_sample_count'] = len(samples)
        branch['samples'] = [dict(first_library_record=index, **samples[index]) for index in sorted(samples)[:MAX_TRAJECTORY_ROWS]]
    result = dict(source='observation_map_index', join_column='barcode', affected_lineage_count=len(affected),
                  lineages=[branches[name] for name in order[:MAX_TRAJECTORY_ROWS]])
    if len(order) > MAX_TRAJECTORY_ROWS:
        columns = ['lineage', 'covered_cells', 'known_library_count', 'known_sample_count', 'known_donor_count',
                   'cells_without_sample_label', 'cells_without_donor_label', 'unmapped_cells', 'conflicting_cells']
        result['remaining_lineages'] = dict(columns=columns, rows=[
            [branches[name][key] for key in columns] for name in order[MAX_TRAJECTORY_ROWS:]])
    return result
