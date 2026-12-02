"""Map model-suggested literature citations to exact positions in SCI draft prose."""
import re

from pydantic import Field

from .live_contracts import LiveParagraph
from .school_presentation import CitationAnchor


INSTRUCTIONS = (
    'Use citation_anchors to place literature citations where the reader needs them. For each cited statement, '
    'copy its exact distinctive ending, including final punctuation, from the paragraph into sentence and list '
    'the evidence_aliases supporting it. A few consecutive words normally suffice. Place distinct sources at '
    'their respective statements, and cite the contributing sources together for a genuine synthesis. Nearby '
    'statements clearly attributed to the same source can share one citation. Use an empty list when the '
    'paragraph cites no literature. The union of the anchor aliases must match the paragraph evidence_aliases. '
    'The server inserts bibliography numbers. Leave original study results and transitions uncited unless '
    'they contain a specific comparison with the literature.'
)
PUNCTUATION = r"""[.?!;。！？；][”’」』"')）\]]*"""
ENDING = re.compile(PUNCTUATION + '$')
FOLLOWING_PUNCTUATION = re.compile(PUNCTUATION)


class CitedParagraph(LiveParagraph):
    citation_anchors: list[CitationAnchor] = Field(max_length=100)


def add_anchor_schema(schema):
    definitions = schema['$defs']
    paragraph = definitions['LiveParagraph']
    fields = paragraph['properties']
    anchor = CitationAnchor.model_json_schema()
    anchor['properties']['evidence_aliases']['items'] = fields['evidence_aliases']['items']
    definitions['CitationAnchor'] = anchor
    anchors = CitedParagraph.model_json_schema()['properties']['citation_anchors']
    if fields['evidence_aliases'].get('maxItems') == 0:
        anchors['maxItems'] = 0
    fields['citation_anchors'] = anchors
    paragraph['required'].append('citation_anchors')


def ordered_anchors(paragraph):
    text = paragraph['text']
    found = []
    aliases = set()
    for anchor in paragraph['citation_anchors']:
        ending = anchor['sentence'].strip()
        start = text.find(ending)
        end = start + len(ending)
        if start < 0 or text.find(ending, start + 1) >= 0 or not re.search(r'\w', ending):
            raise ValueError('Citation anchor requires a unique, exact statement ending in the paragraph')
        if not ENDING.search(ending) and end != len(text):
            punctuation = FOLLOWING_PUNCTUATION.match(text, end)
            if punctuation is None:
                raise ValueError('Citation anchor ends within a statement')
            end = punctuation.end()
            ending = text[start:end]
        if ending.endswith('.') and ending[-2:-1].isdigit() and text[end:end + 1].isdigit():
            raise ValueError('Citation anchor ends within a decimal')
        selected = list(dict.fromkeys(anchor['evidence_aliases']))
        aliases.update(selected)
        found.append((start, end, dict(sentence=ending, evidence_aliases=selected)))
    ordered = []
    last_end = 0
    for start, end, anchor in sorted(found, key=lambda row: row[0]):
        if start < last_end:
            raise ValueError('Citation anchor locations overlap')
        ordered.append(anchor)
        last_end = end
    if aliases != set(paragraph['evidence_aliases']):
        raise ValueError('Citation anchors must account for the paragraph evidence')
    return ordered
