"""Bind SCI methods numbers to complete paragraphs in selected source documents."""

from .bundle import document_text_items
from .literature_numbers import literature_number_facts
from .paper_context import add_context_row


def add_method_document_context(base, payload, local):
    sources = {source['id']: source for source in base['sources']}
    for selected in payload['sources']:
        excerpt = selected.get('document_excerpt')
        if selected['role'] != 'methods' or not excerpt:
            continue
        alias = selected['alias']
        source_id = local['sources'][alias]
        offset = 0
        for index, text in document_text_items(sources[source_id]):
            # A truncated last item may end inside a number or omit its qualifier.
            if not excerpt.startswith(text, offset):
                break
            offset += len(text) + 1  # document_excerpt joins items with one newline.
            values = [dict(fact_path=f'/numbers/{i}', value=fact['value'])
                      for i, fact in enumerate(literature_number_facts(text))]
            if values:
                row = dict(kind='provided_context', source_role='methods', origin='user_provided',
                           location=f'{alias}.content.items[{index}]', text=text, values=values)
                add_context_row(payload, local, row, [source_id], [alias])
