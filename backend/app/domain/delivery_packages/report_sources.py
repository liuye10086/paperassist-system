"""Compare independently verified reader reports by their fixed analysis."""

from itertools import combinations
from typing import NamedTuple

from app.adapters.research_results_store import ResearchResultsStore
from app.domain.bioinformatics.contracts import digest


def _without(value, *fields):
    return {key: item for key, item in value.items() if key not in fields}


def _analysis_projection(content):
    proof = _without(content, 'title', 'language')
    proof['figures'] = [
        {**figure, 'config': _without(figure['config'], 'title')}
        for figure in content['figures']
    ]
    if content['selection']['kind'] == 'bulk' and len(content['supporting_sources']) == 1:
        # In v1 these limitations are the built-in, localized report text.
        # The fixed preparation receipt guarantees their origin. Compare
        # the archived proof, independently of the current localized text.
        selection = content['selection']
        fixed = content['supporting_sources'][0]
        facts = fixed['facts']
        scientific = content['scientific']
        localized = ('language', 'facts_digest', 'limitations')
        if (fixed['kind'] == 'bulk' and fixed['delivery'] == selection['delivery']
                and facts['language'] == selection['delivery']['language'] == ('en' if content['language'] == 'en' else 'zh')
                and facts['facts_digest'] == selection['delivery']['facts_digest'] == digest(_without(facts, 'facts_digest'))
                and scientific['limitations'] == facts['limitations']
                and all(scientific['summary'][field] == facts[field] for field in localized)):
            delivery = _without(selection['delivery'], 'language', 'facts_digest')
            proof['selection'] = {**selection, 'delivery': delivery}
            proof['supporting_sources'] = [{**fixed, 'delivery': delivery, 'facts': _without(facts, *localized)}]
            proof['scientific'] = {**_without(scientific, 'limitations'),
                                   'summary': _without(scientific['summary'], *localized)}
    return proof


class ReaderAnalysis(NamedTuple):
    digest: str
    part: str = ''
    cohort: tuple = ()
    labels: tuple = ()


def reader_analysis(content):
    """Different single-cell endpoints can share one immutable annotated population."""
    exact = digest(_analysis_projection(content))
    selection, science = content['selection'], content['scientific']
    if selection['kind'] == 'processed' and science.get('assay') == 'single_cell':
        annotation = selection.get('annotation_version_id')
        if annotation:
            return ReaderAnalysis(exact, 'processed', (selection['processed_version_id'], annotation))
    if selection['kind'] == 'insight':
        design = science.get('study_design', {})
        key = science.get('summary', {}).get('result_member_key')
        if key == 'composition_results' and design.get('method') == 'single_cell_composition':
            source = design
        elif key == 'comparison_results' and design.get('single_cell_selection'):
            source = design['single_cell_selection']
        else:
            return ReaderAnalysis(exact)
        cohort = (source.get('processed_source_id'), source.get('annotation_source_id'))
        if all(cohort) and source.get('label_ids'):
            return ReaderAnalysis(exact, key, cohort, tuple(sorted(source['label_ids'])))
    return ReaderAnalysis(exact)


def reader_report_analysis(db, project, owner, finding_id):
    # Only a finding produced by reader report preparation qualifies. A hand
    # edited finding may select different facts or add different claims.
    context = db.execute('''SELECT c.content_json,c.content_sha256 FROM research_source_bindings b
        JOIN bio_report_context_versions c ON c.id=b.source_id AND c.content_sha256=b.source_sha256
            AND c.project_id=b.project_id AND c.user_id=b.user_id
        WHERE b.project_id=%s AND b.user_id=%s AND b.finding_version_id=%s AND b.source_kind='bio_report_context'
        AND EXISTS (SELECT 1 FROM bio_report_context_requests r WHERE r.context_id=c.id
            AND r.project_id=b.project_id AND r.user_id=b.user_id AND r.finding_version_id=b.finding_version_id)
        AND NOT EXISTS (SELECT 1 FROM research_source_bindings other WHERE other.finding_version_id=b.finding_version_id
            AND other.project_id=b.project_id AND other.user_id=b.user_id AND other.id<>b.id)''',
        (project, owner, finding_id)).fetchone()
    if context is None:
        return None
    content = ResearchResultsStore.verify_content(context)
    if content.get('schema_version') != 1:
        return None
    return reader_analysis(content)


def conflicting_report(analyses, *, allow_complementary):
    """Keep bilingual copies exact within each endpoint, regardless of file order."""
    for (left, a), (right, b) in combinations(analyses.items(), 2):
        if a is not None and b is not None:
            if a == b:
                continue
            if (allow_complementary and a.part != b.part and a.cohort and a.cohort == b.cohort
                    and (not a.labels or not b.labels or a.labels == b.labels)):
                continue
        return left, right
    return None


def statistics_report_datasets(db, project, owner, members):
    """Match complete, verified single-run reports on their frozen worksheet.

    The source reader has already rebuilt each context and checked the run,
    artifacts and receipt. Follow only direct, preparation-issued bindings
    back to that receipt. A separate upload or figure cannot inherit it.
    """
    selections = [member['selection'] for member in members]
    if any(s['kind'] not in ('research_report_member', 'research_report_figure') for s in selections):
        return {}
    reports = {s['version_id'] for s in selections}
    rows = db.execute("""SELECT v.id, v.finding_version_id, t.input_snapshot #> '{setup,source}' AS dataset
        FROM research_report_versions v
        JOIN research_source_bindings rb ON rb.report_version_id=v.id AND rb.project_id=v.project_id
            AND rb.user_id=v.user_id AND rb.source_finding_version_id=v.finding_version_id
        JOIN research_source_bindings b ON b.finding_version_id=v.finding_version_id
            AND b.project_id=v.project_id AND b.user_id=v.user_id
        JOIN statistics_report_context_versions c ON c.id=b.statistics_report_context_id
            AND c.project_id=v.project_id AND c.user_id=v.user_id AND c.content_sha256=b.source_sha256
        JOIN statistics_report_context_items i ON i.context_id=c.id AND i.position=1
        JOIN tasks t ON t.project_id=v.project_id AND t.user_id=v.user_id
            AND t.task_type='statistics_compute' AND t.status='succeeded'
            AND t.result_analysis_run_id=i.analysis_run_id
            AND t.execution_receipt->>'result_sha256'=c.content_json #>> '{runs,0,sha256}'
        WHERE v.project_id=%s AND v.user_id=%s AND v.id=ANY(%s)
            AND c.content_json #>> '{runs,0,execution_verification}'='verified'
            AND c.content_json #>> '{runs,0,id}'=i.analysis_run_id
            AND v.content_json #>> '{reader_report,sources,0,analysis_run_id}'=i.analysis_run_id
            AND v.content_json #>> '{reader_report,sources,0,result_sha256}'=t.execution_receipt->>'result_sha256'
            AND (c.content_json #>> '{selection,kind}', v.content_json #>> '{reader_report,origin}')
                IN (('analysis','saved_explanation_reuse'), ('statistics_summary','statistics_summary'))
            AND EXISTS (SELECT 1 FROM statistics_report_context_requests r WHERE r.context_id=c.id
                AND r.finding_version_id=v.finding_version_id AND r.project_id=v.project_id AND r.user_id=v.user_id)
            AND NOT EXISTS (SELECT 1 FROM research_source_bindings other
                WHERE other.finding_version_id=b.finding_version_id AND other.id<>b.id)
            AND NOT EXISTS (SELECT 1 FROM research_source_bindings other
                WHERE other.report_version_id=v.id AND other.id<>rb.id)""", (project, owner, list(reports))).fetchall()
    if {row['id'] for row in rows} != reports:
        return {}
    # Full identity includes the upload, dataset id/version, parser, sheet
    # index/name and byte hashes. Different methods need no common plan id.
    return {row['finding_version_id']: row['dataset'] for row in rows}
