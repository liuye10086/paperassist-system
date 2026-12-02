"""Extract supported scalar observations without changing their published spelling."""

import re
import unicodedata

from app.domain.manuscripts.illustrations import BODY_REFERENCE
from .numeric_review import SIGNS, value


_MAGNITUDE = r"(?:\d+(?:[.·]\d+)*|\.\d+)(?:[eE]\s*[+-]?\s*\d+)?"
_SCALAR = rf"(?:[+-]\s*)?{_MAGNITUDE}"
_SUPER = "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻₀₁₂₃₄₅₆₇₈₉₊₋"
_NUMBER = re.compile(_SCALAR)
# A spaced middle dot and explicit arithmetic operators are not decimal marks.
_OPERATOR = r"(?:[×*⋅∙÷/^±∓]|\+/-|(?<=\s)·|·(?=\s))"
_EXPRESSION = re.compile(
    rf"(?<![\d.·])(?:(?:{_SCALAR}\s*)?(?:{_OPERATOR}\s*{_SCALAR}(?:[{_SUPER}]+)?\s*)+"
    rf"|[+-](?:\s*[+-])+\s*{_MAGNITUDE}|(?:{_SCALAR})?[⁺⁻₊₋➕➖]\s*{_SCALAR}"
    rf"|{_SCALAR}[{_SUPER}]+)"
    r"|\b(?:d|h|min|s|kg|g|mg|mol|mmol|m|cm|mm)\([+-]\d+\)"
)
_AFTER_SIGN = re.compile(r"[+-]\s*(?=(\S))")
_MEASURE_UNIT = re.compile(r"\s*(?:%|(?:kg|mg|g|mmol|mol|mmHg|mm|cm|mg/dl)\b)", re.I)
_MEASURE_CONTEXT = re.compile(
    r"\b(?:group|arm|weight|mass|mean|change|difference|estimate|reduction|CR)\b[^.;()]{0,42}$", re.I)
_STAT_CONTEXT = re.compile(
    r"(?:\b(?:p(?:[ -]?value)?|OR|HR|RR|MD)\s*[=:<>≤≥]\s*"
    r"|\bCI\s*[:,]?\s*(?:(?:[+-]\s*)?\d+(?:[·.]\d+)?\s*(?:,|to|–)\s*)?)$", re.I)
_ARITHMETIC_CONTEXT = re.compile(r"\b(?:product|multipl\w*|times|matrix|formula)\b[^.;]{0,40}$", re.I)


def _mask_unsupported(text):
    # Replace with spaces of equal length so every returned offset indexes the original quote.
    def blank(match):
        return " " * len(match[0])

    text = BODY_REFERENCE.sub(blank, text)
    parts = list(text)
    end = 0
    for group in _AFTER_SIGN.finditer(text):
        if group.start() < end or unicodedata.category(group[1]) != "Ps":
            continue
        depth = 1
        end = group.start(1) + 1
        while depth and end < len(text):
            category = unicodedata.category(text[end])
            depth += (category == "Ps") - (category == "Pe")
            end += 1
        parts[group.start():end] = " " * (end - group.start())
    return _EXPRESSION.sub(blank, "".join(parts))


def _reported_decimal(text, start, end):
    before = text[max(0, start - 96):start]
    if _ARITHMETIC_CONTEXT.search(before):
        return False
    return bool(_STAT_CONTEXT.search(before)
                or _MEASURE_CONTEXT.search(before) and _MEASURE_UNIT.match(text, end))


def literature_number_facts(quote):
    """Bind the canonical value to its half-open character span in the unmodified quote."""
    text = _mask_unsupported(quote.translate(SIGNS))
    facts = []
    for match in _NUMBER.finditer(text):
        start, end = match.span()
        raw = match[0]
        if any(ch.isdecimal() and not ch.isascii() for ch in raw):
            continue
        if raw.startswith("-") and start and text[start - 1].isdecimal():
            # In ranges such as '20-40 years', the hyphen separates positive endpoints.
            start += 1
            while text[start].isspace():
                start += 1
            raw = text[start:end]
        if "·" in raw:
            if raw.count("·") != 1 or "." in raw or not _reported_decimal(text, start, end):
                continue
            raw = raw.replace("·", ".")
        if raw.count(".") > 1:
            continue
        facts.append({"fact_path": f"/quote/spans/{start}:{end}", "value": value(raw)})
    return facts
