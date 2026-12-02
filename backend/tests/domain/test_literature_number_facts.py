import pytest

from app.domain.manuscript_writing.numeric_contract import add_literature_numbers, validate_bindings


@pytest.fixture(autouse=True)
def postgres_schema():
    yield None


def numeric_facts(quote):
    excerpt = {"alias": "e1", "quote": quote}
    add_literature_numbers([excerpt], localized_notation=True)
    assert excerpt["quote"] == quote
    return excerpt["numeric_facts"]


def test_typeset_weight_and_confidence_bounds_bind_to_exact_excerpt_spans():
    quote = "Body weight (eTRE group: -4·2 kg; 95 % CI, -5·6, -2·7; dTRE group: −4·8 kg; CR: -4·0 kg)."
    facts = numeric_facts(quote)
    raw_values = ["-4·2", "95", "-5·6", "-2·7", "−4·8", "-4·0"]
    expected = ["-4.2", "95", "-5.6", "-2.7", "-4.8", "-4.0"]
    for fact, raw, value in zip(facts, raw_values, expected, strict=True):
        start = quote.index(raw)
        assert fact == {"fact_path": f"/quote/spans/{start}:{start + len(raw)}", "value": value}
    payload = {"sources": [], "numeric_context": [], "evidence": [{"alias": "e1", "numeric_facts": facts}]}
    paragraph = {"text": "Weight changed by −4.2 kg.", "source_aliases": [], "evidence_aliases": ["e1"],
                 "study_numeric_bindings": [{"source_alias": "e1", **facts[0]}]}
    assert validate_bindings(paragraph, payload)["literature"] == paragraph["study_numeric_bindings"]


def test_prose_dashes_leave_real_values_and_positive_range_endpoints_intact():
    quote = "Two prey species--one fish and one crustacean. In birds aged 20–40 days, growth differed by 15.6 g/day."
    assert [f["value"] for f in numeric_facts(quote)] == ["20", "40", "15.6"]
    assert [f["value"] for f in numeric_facts("Age 20-40 years, change -4.0 kg.")] == ["20", "40", "-4.0"]


@pytest.mark.parametrize("uncertain", [
    "6 ± 3", "6 +/- 3", "--7", "+ -7", "−(7)", "−(2 + (3))", "５.８",
    "＋ （7）", "−【7】", "﹢[7]", "⁻7", "₊7", "➖7", "10⁻3",
    "2 · 3", "2·3", "2·10^5", "3 × 10⁻²", "5 mg·kg⁻¹",
])
def test_ambiguous_term_does_not_generate_a_fact_or_erase_other_measurements(uncertain):
    quote = f"Sample size was 19. The uncertain term was {uncertain}. Follow-up was 12 weeks."
    values = [f["value"] for f in numeric_facts(quote)]
    assert values == (["19", "5", "12"] if uncertain == "5 mg·kg⁻¹" else ["19", "12"])


def test_old_catalog_and_legacy_ambiguous_excerpt_are_unchanged_by_default():
    evidence = [{"quote": "-4·2 kg"}, {"quote": "species--one and another, 15.6 g/day"}]
    add_literature_numbers(evidence)
    assert evidence[0]["numeric_facts"] == [
        {"fact_path": "/quote/numbers/0", "value": "-4"}, {"fact_path": "/quote/numbers/1", "value": "2"},
    ]
    assert evidence[1]["numeric_facts"] == []


def test_measurement_and_explicit_multiplication_use_their_own_local_notation():
    quote = "Mean weight was 4·20 kg. Multiply the mean weight by 2·3 kg. See Figure 4."
    assert [f["value"] for f in numeric_facts(quote)] == ["4.20"]


def test_superscript_units_and_parenthesized_unit_powers_do_not_authorize_exponents():
    quote = "Growth was 15.6 g d(-1), with 5 mg·kg⁻¹ recorded elsewhere."
    assert [f["value"] for f in numeric_facts(quote)] == ["15.6", "5"]


def test_spaced_signed_scientific_exponent_preserves_the_complete_original_span():
    quote = "Concentrations reached 1e − 5 and −2.00E + 03 mol."
    facts = numeric_facts(quote)
    assert [f["value"] for f in facts] == ["1e-5", "-2.00E+03"]
    spans = [tuple(map(int, f["fact_path"].rsplit("/", 1)[1].split(":"))) for f in facts]
    assert [quote[start:end] for start, end in spans] == ["1e − 5", "−2.00E + 03"]
