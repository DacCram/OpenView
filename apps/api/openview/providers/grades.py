"""Sector-relative factor grades (pure, no I/O). Contract: ARCHITECTURE.md v4 `Grades`.

Percentile of a symbol's metric vs its sector peers in the screener universe (other symbols only; >=5 peers in the sector,
else the whole universe). Lower-is-better metrics are flipped, valuation multiples <= 0 (loss-making) are treated as not
available instead of "cheap". Factor score = mean of available metric percentiles; overall = mean of available factor
scores (needs >= 2 factors, otherwise null - a single factor is not an overall opinion).
"""
from __future__ import annotations

import math
from statistics import median
from typing import Any, Iterable, Mapping

MIN_SECTOR_PEERS = 5
MIN_METRIC_PEERS = 3  # a metric needs this many peer values to produce a percentile

# (factor key, metric key, label, better)
FACTORS: dict[str, list[tuple[str, str, str]]] = {
    "valuation": [("forwardPe", "Forward P/E", "lower"), ("peg", "PEG", "lower"), ("ps", "Price / sales", "lower"),
                  ("evEbitda", "EV / EBITDA", "lower")],
    "growth": [("revenueGrowthPct", "Revenue growth", "higher"), ("earningsGrowthPct", "Earnings growth", "higher"),
               ("fwdRevenueGrowthPct", "Forward revenue growth", "higher")],
    "profitability": [("grossMarginPct", "Gross margin", "higher"), ("operatingMarginPct", "Operating margin", "higher"),
                      ("netMarginPct", "Net margin", "higher"), ("roePct", "Return on equity", "higher")],
    "momentum": [("perf3m", "3M performance", "higher"), ("perf6m", "6M performance", "higher"),
                 ("perf1y", "1Y performance", "higher"), ("priceVsSma200Pct", "Price vs 200-day average", "higher")],
    "revisions": [("epsRev30dPct", "EPS estimate revision (30d)", "higher"), ("netRevisions30d", "Net upward revisions (30d)", "higher")],
}
FACTOR_KEYS = tuple(FACTORS)
MULTIPLES = {"forwardPe", "peg", "ps", "evEbitda"}  # non-positive => not meaningful
ALL_METRICS: tuple[str, ...] = tuple(m for f in FACTORS.values() for m, _, _ in f)

# (min score, grade) descending
CUTOFFS: list[tuple[float, str]] = [
    (92, "A+"), (85, "A"), (78, "A-"), (70, "B+"), (62, "B"), (55, "B-"), (48, "C+"), (40, "C"), (33, "C-"),
    (26, "D+"), (18, "D"), (10, "D-"),
]


def grade_letter(score: float | None) -> str | None:
    if score is None or (isinstance(score, float) and math.isnan(score)):
        return None
    for lo, g in CUTOFFS:
        if score >= lo:
            return g
    return "F"


def _num(v: Any) -> float | None:
    if v is None or isinstance(v, bool):
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(f) or math.isinf(f) else f


def valid_value(metric: str, v: Any) -> float | None:
    f = _num(v)
    if f is None:
        return None
    if metric in MULTIPLES and f <= 0:
        return None
    return f


def percentile_rank(value: float | None, peers: Iterable[float], better: str = "higher") -> float | None:
    """0..100: share of peers this value beats (ties count half). `better='lower'` flips so the cheapest scores 100.
    None when value is None or fewer than MIN_METRIC_PEERS peer values."""
    if value is None:
        return None
    vals = [p for p in peers if p is not None]
    if len(vals) < MIN_METRIC_PEERS:
        return None
    if better == "lower":
        beaten = sum(1 for p in vals if p > value) + 0.5 * sum(1 for p in vals if p == value)
    else:
        beaten = sum(1 for p in vals if p < value) + 0.5 * sum(1 for p in vals if p == value)
    return round(beaten / len(vals) * 100, 1)


def select_peers(symbol: str, sector: str | None, universe: Mapping[str, Mapping[str, Any]]) -> tuple[dict[str, Mapping[str, Any]], bool]:
    """(peer rows excluding `symbol`, whole_universe_flag). Sector peers when >= MIN_SECTOR_PEERS else everyone."""
    others = {s: r for s, r in universe.items() if s != symbol}
    same = {s: r for s, r in others.items() if sector and r.get("sector") == sector}
    if len(same) >= MIN_SECTOR_PEERS:
        return same, False
    return others, True


def compute_grades(symbol: str, sector: str | None, metrics: Mapping[str, Any],
                   universe: Mapping[str, Mapping[str, Any]]) -> dict[str, Any] | None:
    """Full `Grades` object for `symbol` given its metric values and a {symbol: {sector, **metrics}} universe.
    Returns None when the symbol has no usable metric at all."""
    peers, whole = select_peers(symbol, sector, universe)
    factors: list[dict[str, Any]] = []
    scores: list[float] = []
    any_value = False
    for fkey, metric_defs in FACTORS.items():
        ms: list[dict[str, Any]] = []
        pcts: list[float] = []
        for mkey, label, better in metric_defs:
            v = valid_value(mkey, metrics.get(mkey))
            peer_vals = [pv for pv in (valid_value(mkey, r.get(mkey)) for r in peers.values()) if pv is not None]
            pct = percentile_rank(v, peer_vals, better)
            med = round(median(peer_vals), 4) if len(peer_vals) >= MIN_METRIC_PEERS else None
            if v is not None:
                any_value = True
            if pct is not None:
                pcts.append(pct)
            ms.append({"key": mkey, "label": label, "value": None if v is None else round(v, 4), "sectorMedian": med,
                       "better": better, "percentile": pct})
        score = round(sum(pcts) / len(pcts), 1) if pcts else None
        if score is not None:
            scores.append(score)
        factors.append({"key": fkey, "grade": grade_letter(score), "score": score, "metrics": ms})
    if not any_value:
        return None
    overall_score = sum(scores) / len(scores) if len(scores) >= 2 else None
    return {"sector": sector, "peers": len(peers), "overall": grade_letter(overall_score), "factors": factors,
            "wholeUniverse": whole}


def summarize(grades: dict[str, Any] | None) -> dict[str, str | None] | None:
    """Screener-row form: {valuation, growth, profitability, momentum, revisions, overall} letters (null if no grade at all)."""
    if not grades:
        return None
    out: dict[str, str | None] = {f["key"]: f["grade"] for f in grades["factors"]}
    out["overall"] = grades["overall"]
    if all(v is None for v in out.values()):
        return None
    return out


def public(grades: dict[str, Any] | None) -> dict[str, Any] | None:
    """Strip internal helper keys so the object matches the TS `Grades` shape exactly."""
    if grades is None:
        return None
    return {k: v for k, v in grades.items() if k != "wholeUniverse"}
