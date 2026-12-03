"""Select the commissioned question once when preparing an analysis report."""
from app.adapters.research_intake_store import latest_confirmed_requirement


def current_report_question(db, project_id, project_topic, *, include_focus_objects=False):
    version = latest_confirmed_requirement(db, project_id, include_analysis_request=True)
    request = (version['analysis_request'] or {}) if version else {}

    def declared(field):
        value = request.get(field) or {}
        return value['value'].strip() if value.get('state') == 'known' else ''

    question = declared('core_question')
    result = dict(question=question or project_topic.strip(), comparisons=declared('comparisons'),
                  source='confirmed_requirement' if question else 'project_goal',
                  requirement_version_id=version['id'] if version else None,
                  requirement_sha256=version['sha256'] if version else None)
    if include_focus_objects and request.get('focus_objects'):
        result['focus_objects'] = request['focus_objects']
    return result


def question_text(question):
    if not isinstance(question, dict):
        return question or ''
    return ' '.join(filter(None, (question.get('question'), question.get('comparisons'), *question.get('focus_objects', ()))))


def reader_question(question):
    return {key: question[key] for key in ('source', 'question', 'comparisons', 'focus_objects') if key in question}
