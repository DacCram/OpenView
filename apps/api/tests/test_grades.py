import pytest

from openview.providers import grades as g


def test_cutoffs_exact():
    table = [(100, "A+"), (92, "A+"), (91.9, "A"), (85, "A"), (84.9, "A-"), (78, "A-"), (77.9, "B+"), (70, "B+"), (69.9, "B"),
             (62, "B"), (61.9, "B-"), (55, "B-"), (54.9, "C+"), (48, "C+"), (47.9, "C"), (40, "C"), (39.9, "C-"), (33, "C-"),
             (32.9, "D+"), (26, "D+"), (25.9, "D"), (18, "D"), (17.9, "D-"), (10, "D-"), (9.9, "F"), (0, "F")]
    for score, letter in table:
        assert g.grade_letter(score) == letter, score
    assert g.grade_letter(None) is None


def test_percentile_higher_and_lower_flip():
    peers = [1, 2, 3, 4, 5]
    assert g.percentile_rank(6, peers) == 100.0 and g.percentile_rank(0, peers) == 0.0
    assert g.percentile_rank(3, peers) == 50.0  # 2 below + half of the single tie... (2 + .5) / 5
    assert g.percentile_rank(3, peers) == pytest.approx((2 + 0.5) / 5 * 100)
    # lower-is-better: the cheapest value beats every peer
    assert g.percentile_rank(0, peers, "lower") == 100.0 and g.percentile_rank(6, peers, "lower") == 0.0
    assert g.percentile_rank(None, peers) is None and g.percentile_rank(1, [1, 2]) is None  # < 3 peer values


def _universe(n: int, sector: str = "Tech/AI") -> dict:
    return {f"S{i}": {"sector": sector, "forwardPe": 10 + i, "revenueGrowthPct": float(i), "grossMarginPct": 50.0 + i,
                      "perf3m": float(i)} for i in range(n)}


def test_grades_sector_peers_and_flip():
    uni = _universe(8)
    cheap = {"forwardPe": 5.0, "revenueGrowthPct": 100.0, "grossMarginPct": 99.0, "perf3m": 50.0}
    out = g.compute_grades("NEW", "Tech/AI", cheap, uni)
    assert out["peers"] == 8 and out["sector"] == "Tech/AI"
    val = next(f for f in out["factors"] if f["key"] == "valuation")
    fpe = next(m for m in val["metrics"] if m["key"] == "forwardPe")
    assert fpe["better"] == "lower" and fpe["percentile"] == 100.0 and fpe["value"] == 5.0
    assert fpe["sectorMedian"] == pytest.approx(13.5)  # median of 10..17
    assert val["score"] == 100.0 and val["grade"] == "A+"  # only forwardPe available among valuation metrics
    expensive = g.compute_grades("NEW", "Tech/AI", {"forwardPe": 99.0, "revenueGrowthPct": -5.0}, uni)
    assert next(f for f in expensive["factors"] if f["key"] == "valuation")["grade"] == "F"
    assert out["overall"] == "A+"
    assert [f["key"] for f in out["factors"]] == ["valuation", "growth", "profitability", "momentum", "revisions"]
    assert set(out["factors"][0]["metrics"][0]) == {"key", "label", "value", "sectorMedian", "better", "percentile"}


def test_self_excluded_from_peers():
    uni = _universe(8)
    out = g.compute_grades("S0", "Tech/AI", uni["S0"], uni)
    assert out["peers"] == 7  # S0 is not its own peer
    fpe = out["factors"][0]["metrics"][0]
    assert fpe["percentile"] == 100.0  # S0 has the lowest forward P/E of its 7 peers


def test_whole_universe_fallback_when_few_sector_peers():
    uni = _universe(4, "Defense")
    uni.update({f"T{i}": {"sector": "Tech/AI", "forwardPe": 20.0 + i} for i in range(10)})
    out = g.compute_grades("S1", "Defense", uni["S1"], uni)
    assert out["peers"] == len(uni) - 1  # 3 sector peers (< 5) -> whole universe


def test_non_positive_multiples_are_not_ranked_and_overall_needs_two_factors():
    uni = _universe(8)
    out = g.compute_grades("NEW", "Tech/AI", {"forwardPe": -4.0}, uni)
    assert out is None  # nothing usable
    only_val = g.compute_grades("NEW", "Tech/AI", {"forwardPe": 11.0, "perf3m": None}, uni)
    assert only_val["overall"] is None  # one factor is not an overall grade
    assert g.summarize(only_val)["valuation"] is not None and g.summarize(only_val)["overall"] is None
    assert g.summarize(None) is None


def test_public_strips_internal_flag():
    out = g.compute_grades("NEW", "Tech/AI", {"forwardPe": 11.0, "revenueGrowthPct": 3.0}, _universe(8))
    assert "wholeUniverse" in out and "wholeUniverse" not in g.public(out)
