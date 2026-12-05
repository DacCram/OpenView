"""Research bundle for /api/research/{symbol}: estimates, targets, calendar, snapshot, signals, grades, financials, ownership.

Every part is cached independently (SQLite SWR) and fails independently (null part + `errors[part]`), never the whole
response. Yahoo calls go through `yahoo.call` (shared limiter / circuit breaker); Finnhub (keyed) supplements or backs up.
Pure mapping helpers (no I/O) are unit-tested in tests/test_research.py.
"""
from __future__ import annotations

import asyncio
import logging
import math
import re
from datetime import date, datetime, timedelta, timezone
from typing import Any, Awaitable, Callable

from .. import indicators as ind, screener_build as sb, services
from ..cache import UpstreamError, cache_get
from ..config import redact, settings
from ..db import now
from ..freshness import iso, with_meta
from . import dossier, finnhub, grades as gr, technicals as tech, yahoo

log = logging.getLogger("openview.research")

EST_TTL = 12 * 3600
TARGETS_TTL = 12 * 3600
CAL_TTL = 12 * 3600
FIN_TTL = 24 * 3600
OWN_TTL = 24 * 3600
SNAP_TTL = 15 * 60
PART_TIMEOUT = 40.0
PERIODS_ANNUAL = ("0y", "+1y", "+2y")
PERIODS_QUARTER = ("0q", "+1q")


# ------------------------------------------------------------------ generic helpers
def _f(v: Any) -> float | None:
    if v is None or isinstance(v, bool):
        return None
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(x) or math.isinf(x) else x


def _r(v: Any, d: int = 4) -> float | None:
    x = _f(v)
    return None if x is None else round(x, d)


def _pct(v: Any) -> float | None:
    x = _f(v)
    return None if x is None else round(x * 100, 4)


def _date_iso(d: Any) -> str | None:
    if d is None:
        return None
    try:
        if hasattr(d, "to_pydatetime"):
            d = d.to_pydatetime()
        if isinstance(d, datetime):
            return d.date().isoformat()
        if isinstance(d, date):
            return d.isoformat()
        s = str(d)[:10]
        return s if re.match(r"^\d{4}-\d{2}-\d{2}$", s) else None
    except Exception:  # noqa: BLE001
        return None


def _date_ts(d: Any) -> int | None:
    """Date-only value -> unix seconds pinned at 13:00 UTC (every timezone shows the right calendar day)."""
    s = _date_iso(d)
    if not s:
        return None
    y, m, dd = (int(x) for x in s.split("-"))
    return int(datetime(y, m, dd, 13, tzinfo=timezone.utc).timestamp())


def _err(e: BaseException) -> str:
    return redact(f"{type(e).__name__}: {e}")[:200]


def df_records(df: Any) -> dict[str, dict[str, Any]]:
    """yfinance DataFrame indexed by period -> {period: {column: float|str|None}} (NaN -> None)."""
    out: dict[str, dict[str, Any]] = {}
    if df is None or len(df) == 0:
        return out
    for idx, row in df.iterrows():
        rec: dict[str, Any] = {}
        for c, v in row.items():
            if isinstance(v, str):
                rec[str(c)] = v
            else:
                rec[str(c)] = _f(v)
        out[str(idx)] = rec
    return out


def _time_of(hour: int, minute: int = 0) -> str | None:
    if hour == 0 and minute == 0:
        return None
    return "bmo" if hour < 12 else "amc"


# ------------------------------------------------------------------ fiscal labels
def fy_label(end: str | None) -> str | None:
    return f"FY{end[:4]}" if end and re.match(r"^\d{4}", end) else None


def fq_label(end: str | None, fye_month: int | None) -> str | None:
    """'Q3 FY27' for a fiscal quarter ending `end` given the fiscal-year-end month (None when it cannot be derived)."""
    d = _date_iso(end)
    if not d or not fye_month:
        return None
    y, m = int(d[:4]), int(d[5:7])
    q = {0: 4, 3: 1, 6: 2, 9: 3}.get((m - fye_month) % 12)
    if q is None:
        return None
    fy = y if m <= fye_month else y + 1
    return f"Q{q} FY{fy % 100:02d}"


def fye_month_of(end_dates: dict[str, Any]) -> int | None:
    d = _date_iso((end_dates or {}).get("0y")) or _date_iso((end_dates or {}).get("+1y"))
    return int(d[5:7]) if d else None


# ------------------------------------------------------------------ analysis bundle (est:{SYM}) - yfinance earnings trend
def _analysis_blocking(symbol: str) -> dict[str, Any]:
    import yfinance as yf

    t = yf.Ticker(symbol)
    out: dict[str, Any] = {"est": {}, "rev": {}, "trend": {}, "revisions": {}, "growth": {}, "history": [], "endDates": {},
                           "src": ["yahoo"]}
    errors = 0
    for key, attr in (("est", "earnings_estimate"), ("rev", "revenue_estimate"), ("trend", "eps_trend"),
                      ("revisions", "eps_revisions"), ("growth", "growth_estimates")):
        try:
            out[key] = df_records(getattr(t, attr))
        except Exception as e:  # noqa: BLE001
            errors += 1
            log.info("analysis %s.%s: %s", symbol, attr, type(e).__name__)
    try:  # fiscal period end dates live in the raw earnings-trend module (already fetched above, no extra request)
        tr = t._analysis._fetch_earnings_trend()  # noqa: SLF001
        out["endDates"] = {str(it.get("period")): it.get("endDate") for it in (tr or {}).get("trend", []) if it.get("period")}
    except Exception as e:  # noqa: BLE001
        log.info("analysis %s endDates: %s", symbol, type(e).__name__)
    try:
        h = t.earnings_history
        if h is not None and len(h):
            for q, r in zip(h.index, h.to_dict("records")):
                out["history"].append({"quarter": _date_iso(q), "epsActual": _f(r.get("epsActual")), "epsEstimate": _f(r.get("epsEstimate")),
                                       "surprisePct": _pct(r.get("surprisePercent"))})
    except Exception as e:  # noqa: BLE001
        errors += 1
        log.info("analysis %s history: %s", symbol, type(e).__name__)
    if errors >= 5 and not (out["est"] or out["rev"]):
        raise RuntimeError("estimates lookup failed")
    return out


async def fetch_analysis(symbol: str) -> dict[str, Any]:
    bundle = await yahoo.call(_analysis_blocking, symbol)
    if not bundle["history"] and finnhub.is_us_equity(symbol) and settings.finnhub_api_key:
        try:  # Finnhub /stock/earnings backs up Yahoo's earnings history
            rows = await finnhub._get_json("/stock/earnings", {"symbol": finnhub.to_finnhub_symbol(symbol), "limit": 8})  # noqa: SLF001
            bundle["fhHistory"] = map_finnhub_surprises(rows)
            if bundle["fhHistory"]:
                bundle["src"].append("finnhub")
        except Exception as e:  # noqa: BLE001
            log.info("finnhub earnings %s: %s", symbol, redact(type(e).__name__))
    return bundle


def map_finnhub_surprises(rows: Any) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    if not isinstance(rows, list):
        return out
    for r in rows:
        if not isinstance(r, dict):
            continue
        act, est = _f(r.get("actual")), _f(r.get("estimate"))
        if act is None and est is None:
            continue
        sp = _f(r.get("surprisePercent"))
        if sp is None and act is not None and est:
            sp = round((act - est) / abs(est) * 100, 4)
        out.append({"quarter": _date_iso(r.get("period")), "epsActual": act, "epsEstimate": est, "surprisePct": sp})
    out.sort(key=lambda x: x["quarter"] or "")
    return out


async def get_analysis(symbol: str, force: bool = False) -> tuple[dict[str, Any], bool]:
    return await _cached(sb.EST_PREFIX + symbol.upper(), EST_TTL, lambda: fetch_analysis(symbol.upper()), force)


async def _cached(key: str, ttl: int, fetch: Callable[[], Awaitable[Any]], force: bool = False) -> tuple[Any, bool]:
    from ..cache import swr

    return await swr(key, ttl, fetch, force)


# ------------------------------------------------------------------ calendar bundle (cal:{SYM})
def _calendar_blocking(symbol: str) -> dict[str, Any]:
    import yfinance as yf

    t = yf.Ticker(symbol)
    out: dict[str, Any] = {"dates": [], "exDividend": None, "dividend": None}
    errors = 0
    try:
        df = t.get_earnings_dates(limit=12)
        if df is not None and len(df):
            for ts, r in zip(df.index, df.to_dict("records")):
                out["dates"].append({"ts": int(ts.timestamp()), "time": _time_of(ts.hour, ts.minute),
                                     "epsEstimate": _f(r.get("EPS Estimate")), "epsActual": _f(r.get("Reported EPS")),
                                     "surprisePct": _f(r.get("Surprise(%)"))})
    except Exception as e:  # noqa: BLE001
        errors += 1
        log.info("earnings dates %s: %s", symbol, type(e).__name__)
    try:
        cal = t.calendar or {}
        out["exDividend"] = _date_ts(cal.get("Ex-Dividend Date"))
        out["dividend"] = _date_ts(cal.get("Dividend Date"))
        if not out["dates"]:
            for d in cal.get("Earnings Date") or []:
                ts = _date_ts(d)
                if ts:
                    out["dates"].append({"ts": ts, "time": None, "epsEstimate": _f(cal.get("Earnings Average")), "epsActual": None,
                                         "surprisePct": None})
    except Exception as e:  # noqa: BLE001
        errors += 1
        log.info("calendar %s: %s", symbol, type(e).__name__)
    if errors == 2 and not out["dates"]:
        raise RuntimeError("calendar lookup failed")
    out["dates"].sort(key=lambda r: r["ts"])
    return out


async def get_calendar_bundle(symbol: str) -> tuple[dict[str, Any], bool]:
    return await _cached(f"cal:{symbol}", CAL_TTL, lambda: yahoo.call(_calendar_blocking, symbol))


# ------------------------------------------------------------------ estimates mapping (pure)
def price_for_currency(price: float | None, quote_ccy: str | None, est_ccy: str | None) -> float | None:
    """Price expressed in the estimate currency (GBp -> GBP); None when the currencies cannot be reconciled."""
    if price is None:
        return None
    if not quote_ccy or not est_ccy or quote_ccy == est_ccy:
        return price
    if quote_ccy == "GBp" and est_ccy == "GBP":
        return price / 100
    if quote_ccy == "GBP" and est_ccy == "GBp":
        return price * 100
    return None


def _range3(row: dict[str, Any] | None, ago_key: str) -> dict[str, Any] | None:
    if not row or all(row.get(k) is None for k in ("avg", "low", "high")):
        return None
    avg = _f(row.get("avg"))
    g = _f(row.get("growth"))
    ago = _f(row.get(ago_key))
    yoy = g * 100 if g is not None else ((avg / ago - 1) * 100 if avg is not None and ago and ago > 0 else None)
    n = _f(row.get("numberOfAnalysts"))
    return {"low": _f(row.get("low")), "avg": avg, "high": _f(row.get("high")), "yoyPct": _r(yoy), "analysts": None if n is None else int(n)}


def map_estimates(bundle: dict[str, Any], cal: dict[str, Any] | None, *, price: float | None, quote_ccy: str | None,
                  market_cap: float | None, shares: float | None) -> dict[str, Any] | None:
    """Contract `Estimates`. Forward multiples are *implied* from the live price (never extrapolated; +2y only if Yahoo sends it)."""
    est, rev = bundle.get("est") or {}, bundle.get("rev") or {}
    ends = bundle.get("endDates") or {}
    fye = fye_month_of(ends)
    periods = [p for p in PERIODS_ANNUAL + PERIODS_QUARTER if p in est or p in rev]
    if not periods and not (bundle.get("history") or bundle.get("fhHistory")):
        return None

    def build(p: str) -> dict[str, Any]:
        e, rv = est.get(p), rev.get(p)
        end = _date_iso(ends.get(p))
        annual = p in PERIODS_ANNUAL
        label = (fy_label(end) if annual else fq_label(end, fye)) or {"0y": "Current year", "+1y": "Next year", "+2y": "Year after next",
                                                                      "0q": "Current quarter", "+1q": "Next quarter"}[p]
        eps, revenue = _range3(e, "yearAgoEps"), _range3(rv, "yearAgoRevenue")
        row: dict[str, Any] = {"period": p, "label": label, "endDate": end, "revenue": revenue, "eps": eps, "netIncome": None,
                               "forwardPe": None, "forwardPs": None, "peg": None}
        if eps and eps["avg"] is not None and shares:
            row["netIncome"] = round(eps["avg"] * shares, 2)
        if annual:
            ept = (e or {}).get("currency") if isinstance((e or {}).get("currency"), str) else None
            px = price_for_currency(price, quote_ccy, ept)
            if px and eps and eps["avg"] and eps["avg"] > 0:
                row["forwardPe"] = round(px / eps["avg"], 4)
                if eps["yoyPct"] and eps["yoyPct"] > 0:
                    row["peg"] = round(row["forwardPe"] / eps["yoyPct"], 4)
            rcc = (rv or {}).get("currency") if isinstance((rv or {}).get("currency"), str) else None
            mc_ccy = "GBP" if quote_ccy == "GBp" else quote_ccy
            if market_cap and revenue and revenue["avg"] and revenue["avg"] > 0 and (not rcc or not mc_ccy or rcc == mc_ccy):
                row["forwardPs"] = round(market_cap / revenue["avg"], 4)
        return row

    annual = [build(p) for p in PERIODS_ANNUAL if p in est or p in rev]
    quarterly = [build(p) for p in PERIODS_QUARTER if p in est or p in rev]
    revisions = []
    for p in PERIODS_QUARTER + PERIODS_ANNUAL:
        rv, tr = (bundle.get("revisions") or {}).get(p), (bundle.get("trend") or {}).get(p)
        if not rv and not tr:
            continue
        rv, tr = rv or {}, tr or {}
        revisions.append({"period": p, "up7d": _f(rv.get("upLast7days")), "up30d": _f(rv.get("upLast30days")),
                          "down7d": _f(rv.get("downLast7Days")), "down30d": _f(rv.get("downLast30days")),
                          "trend": {"current": _f(tr.get("current")), "d7": _f(tr.get("7daysAgo")), "d30": _f(tr.get("30daysAgo")),
                                    "d60": _f(tr.get("60daysAgo")), "d90": _f(tr.get("90daysAgo"))}})
    return {"annual": annual, "quarterly": quarterly, "revisions": revisions, "surprises": map_surprises(bundle, cal)}


def map_surprises(bundle: dict[str, Any], cal: dict[str, Any] | None) -> list[dict[str, Any]]:
    """Reported quarters oldest -> newest (<= 8). Prefers Yahoo earnings dates (dated, 8+), labels from earnings history."""
    fye = fye_month_of(bundle.get("endDates") or {})
    hist = [h for h in (bundle.get("history") or []) if h.get("quarter")]
    out: list[dict[str, Any]] = []

    def label_for(ts: int | None) -> str | None:
        if ts is None:
            return None
        d = datetime.fromtimestamp(ts, timezone.utc).date()
        best = None  # the most recent quarter end before the announcement (within ~4 months)
        for h in hist:
            gap = (d - date.fromisoformat(h["quarter"])).days
            if 0 < gap <= 130 and (best is None or gap < best[0]):
                best = (gap, h["quarter"])
        return (fq_label(best[1], fye) or best[1]) if best else d.isoformat()

    for r in (cal or {}).get("dates") or []:
        if r.get("epsActual") is None:
            continue
        est = r.get("epsEstimate")
        sp = r.get("surprisePct")
        if sp is None and est:
            sp = round((r["epsActual"] - est) / abs(est) * 100, 4)
        out.append({"period": label_for(r["ts"]), "date": r["ts"], "epsActual": r["epsActual"], "epsEstimate": est, "surprisePct": _r(sp)})
    if not out:
        rows = hist or bundle.get("fhHistory") or []
        for h in rows:
            if h.get("epsActual") is None:
                continue
            out.append({"period": (fq_label(h["quarter"], fye) or h["quarter"]) if h.get("quarter") else None,
                        "date": _date_ts(h.get("quarter")), "epsActual": h["epsActual"], "epsEstimate": h.get("epsEstimate"),
                        "surprisePct": h.get("surprisePct")})
    out.sort(key=lambda x: x["date"] or 0)
    return out[-8:]


# ------------------------------------------------------------------ targets + calendar mapping (pure)
def _rec_blocking(symbol: str) -> dict[str, int] | None:
    import yfinance as yf

    df = yf.Ticker(symbol).recommendations_summary
    if df is None or len(df) == 0:
        return None
    row = df.iloc[0]
    try:
        return {k: int(row[k]) for k in ("strongBuy", "buy", "hold", "sell", "strongSell")}
    except (KeyError, TypeError, ValueError):
        return None


async def fetch_targets_raw(symbol: str) -> dict[str, Any]:
    info, _ = await sb.get_fundamentals(symbol, max_age=TARGETS_TTL)
    src = ["yahoo"]
    counts: dict[str, int] | None = None
    try:
        counts = await yahoo.call(_rec_blocking, symbol)
    except Exception as e:  # noqa: BLE001
        log.info("recommendations %s: %s", symbol, type(e).__name__)
    if not (counts and sum(counts.values())) and finnhub.is_us_equity(symbol) and settings.finnhub_api_key:
        try:
            fc = await finnhub.recommendation_counts(symbol)
            if fc and sum(fc.values()):
                counts = fc
                src.append("finnhub")
        except Exception as e:  # noqa: BLE001
            log.info("finnhub recommendation %s: %s", symbol, redact(type(e).__name__))
    return {"info": {k: info.get(k) for k in ("targetLowPrice", "targetHighPrice", "targetMeanPrice", "targetMedianPrice",
                                             "numberOfAnalystOpinions", "recommendationMean")},
            "counts": counts, "src": src}


def map_targets(raw: dict[str, Any], price: float | None) -> dict[str, Any] | None:
    info, counts = raw.get("info") or {}, raw.get("counts")
    low, high, mean, med = (_f(info.get(k)) for k in ("targetLowPrice", "targetHighPrice", "targetMeanPrice", "targetMedianPrice"))
    cnt = counts if counts and sum(counts.values()) else None
    rmean = _f(info.get("recommendationMean"))
    if rmean is None and cnt:
        rmean = dossier.mean_from_counts(cnt)
    if all(v is None for v in (low, high, mean, med)) and cnt is None and rmean is None:
        return None
    n = _f(info.get("numberOfAnalystOpinions"))
    rating = {k: int((cnt or {}).get(k, 0)) for k in ("strongBuy", "buy", "hold", "sell", "strongSell")}
    rating.update({"mean": _r(rmean, 3), "label": dossier.rating_from_mean(rmean)})
    return {"price": price, "low": low, "high": high, "mean": mean, "median": med,
            "analysts": int(n) if n else (sum(cnt.values()) if cnt else None),
            "upsidePct": _r((mean / price - 1) * 100, 2) if mean and price else None, "rating": rating}


def map_calendar(cal: dict[str, Any] | None, info: dict[str, Any] | None, ts_now: int | None = None) -> dict[str, Any] | None:
    cal, info = cal or {}, info or {}
    t = ts_now if ts_now is not None else now()
    upcoming = [r for r in cal.get("dates") or [] if r["ts"] >= t - 6 * 3600]
    nxt = upcoming[0] if upcoming else None
    ex = cal.get("exDividend")
    if ex is None and _f(info.get("exDividendDate")):
        ex = _date_ts(datetime.fromtimestamp(info["exDividendDate"], timezone.utc))
    out = {"earningsDate": nxt["ts"] if nxt else None, "earningsTime": nxt["time"] if nxt else None, "exDividendDate": ex,
           "dividendDate": cal.get("dividend"), "dividendRate": _r(info.get("dividendRate")),
           "dividendYieldPct": dossier.normalize_dividend_yield(info) if info else None, "payoutRatioPct": _pct(info.get("payoutRatio"))}
    return out if any(v is not None for v in out.values()) else None


# ------------------------------------------------------------------ snapshot + signals (pure on bars)
def build_snapshot(bars: list[dict[str, Any]], info: dict[str, Any] | None, quote: dict[str, Any] | None,
                   est: dict[str, Any] | None = None, symbol: str = "X") -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    """(Snapshot, screener-style row, grading extras). Raises ValueError without bars."""
    row = sb.compute_row(symbol, symbol, None, bars, quote)
    if row is None:
        raise ValueError("no price history")
    row, extras = sb.apply_fundamentals(row, info, est)
    info = info or {}
    price = row["price"]
    closes, highs, lows = [b["c"] for b in bars], [b["h"] for b in bars], [b["l"] for b in bars]
    atr = ind.atr(highs, lows, closes, 14)
    de = _f(info.get("debtToEquity"))
    vols = [b["v"] for b in bars if b["v"]]
    snap: dict[str, Any] = {
        "marketCap": row["marketCap"], "beta": row["beta"], "shortFloatPct": _pct(info.get("shortPercentOfFloat")),
        "relVolume": row["relVolume"], "atr14": _r(atr), "atrPct": _r(atr / price * 100) if atr and price else None,
        "rsi14": row["rsi14"], "sma20Pct": _r(ind.pct_diff(price, row["sma20"])), "sma50Pct": row["priceVsSma50Pct"],
        "sma200Pct": row["priceVsSma200Pct"], "from52wHighPct": row["pctFrom52wHigh"], "from52wLowPct": row["pctFrom52wLow"],
        "perf1w": row["perf1w"], "perf1m": row["perf1m"], "perf3m": row["perf3m"], "perf6m": row["perf6m"], "perfYtd": row["perfYtd"],
        "perf1y": row["perf1y"],
        "avgVolume": _f(info.get("averageVolume")) or _f(info.get("averageDailyVolume3Month")) or (sum(vols[-30:]) / len(vols[-30:]) if vols else None),
        "sharesFloat": _f(info.get("floatShares")), "pe": row["pe"], "forwardPe": row["forwardPe"], "peg": row["peg"], "ps": row["ps"],
        "pb": _r(info.get("priceToBook")), "evEbitda": extras["evEbitda"], "roePct": row["roePct"],
        "grossMarginPct": row["grossMarginPct"], "operatingMarginPct": row["operatingMarginPct"], "netMarginPct": row["netMarginPct"],
        "debtToEquity": None if de is None else round(de / 100, 4),  # Yahoo reports a percentage; the UI shows the ratio
    }
    return snap, row, extras


def detect_signals(bars: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Technical signals from daily bars (oldest -> newest). Windows: crosses 10 sessions, MACD 3 sessions, gap = last session."""
    out: list[dict[str, Any]] = []
    n = len(bars)
    if n < 30:
        return out
    closes, highs, lows, vols = [b["c"] for b in bars], [b["h"] for b in bars], [b["l"] for b in bars], [b["v"] for b in bars]
    price = closes[-1]

    def add(sid: str, label: str, tone: str, detail: str) -> None:
        out.append({"id": sid, "label": label, "tone": tone, "detail": detail})

    s50, s200 = tech.sma_series(closes, 50), tech.sma_series(closes, 200)
    cross: tuple[str, int] | None = None
    for back in range(min(10, n - 1)):
        i = n - 1 - back
        a0, b0, a1, b1 = s50[i - 1], s200[i - 1], s50[i], s200[i]
        if None in (a0, b0, a1, b1):
            continue
        if a0 <= b0 and a1 > b1:
            cross = ("golden_cross", back)
            break
        if a0 >= b0 and a1 < b1:
            cross = ("death_cross", back)
            break
    if cross:
        when = "today" if cross[1] == 0 else f"{cross[1]} sessions ago"
        if cross[0] == "golden_cross":
            add("golden_cross", "Golden cross", "bull", f"50-day average crossed above the 200-day {when}")
        else:
            add("death_cross", "Death cross", "bear", f"50-day average crossed below the 200-day {when}")
    rsi = ind.rsi(closes, 14)
    if rsi is not None and rsi < 30:
        add("rsi_oversold", "RSI oversold", "neutral", f"RSI(14) is {rsi:.1f}, below 30")
    elif rsi is not None and rsi > 70:
        add("rsi_overbought", "RSI overbought", "neutral", f"RSI(14) is {rsi:.1f}, above 70")
    hi, lo = max(highs[-252:] + [price]), min(lows[-252:] + [price])
    if hi and price / hi - 1 >= -0.03:
        add("near_52w_high", "Near 52-week high", "neutral", f"{(price / hi - 1) * 100:.1f}% from the 52-week high")
    if lo and price / lo - 1 <= 0.03:
        add("near_52w_low", "Near 52-week low", "neutral", f"{(price / lo - 1) * 100:.1f}% above the 52-week low")
    rv = ind.rel_volume(vols, 30)
    if rv is not None and rv >= 2:
        add("unusual_volume", "Unusual volume", "neutral", f"Volume is {rv:.1f}x the 30-day average")
    if s200[-1] is not None:
        d = (price / s200[-1] - 1) * 100
        if price >= s200[-1]:
            add("above_sma200", "Above 200-day average", "bull", f"{d:.1f}% above the 200-day average")
        else:
            add("below_sma200", "Below 200-day average", "bear", f"{abs(d):.1f}% below the 200-day average")
    _, _, hist = tech.macd_series(closes)
    for back in range(3):
        i = n - 1 - back
        h0, h1 = hist[i - 1], hist[i]
        if h0 is None or h1 is None:
            continue
        when = "today" if back == 0 else f"{back} session{'s' if back > 1 else ''} ago"
        if h0 <= 0 < h1:
            add("macd_bull_cross", "MACD bullish cross", "bull", f"MACD crossed above its signal line {when}")
            break
        if h0 >= 0 > h1:
            add("macd_bear_cross", "MACD bearish cross", "bear", f"MACD crossed below its signal line {when}")
            break
    prev_c, o = closes[-2], bars[-1]["o"]
    if prev_c:
        gap = (o / prev_c - 1) * 100
        if gap >= 3:
            add("gap_up", "Gap up", "bull", f"Opened {gap:.1f}% above the previous close")
        elif gap <= -3:
            add("gap_down", "Gap down", "bear", f"Opened {abs(gap):.1f}% below the previous close")
    return out


# ------------------------------------------------------------------ financials
INCOME_LINES = [("totalRevenue", "Total revenue", ("Total Revenue", "Operating Revenue")),
                ("grossProfit", "Gross profit", ("Gross Profit",)),
                ("operatingIncome", "Operating income", ("Operating Income", "Total Operating Income As Reported")),
                ("netIncome", "Net income", ("Net Income Common Stockholders", "Net Income")),
                ("dilutedEps", "Diluted EPS", ("Diluted EPS",)),
                ("ebitda", "EBITDA", ("EBITDA", "Normalized EBITDA"))]
BALANCE_LINES = [("totalCash", "Cash and short-term investments", ("Cash Cash Equivalents And Short Term Investments", "Cash And Cash Equivalents")),
                 ("totalDebt", "Total debt", ("Total Debt",)),
                 ("totalAssets", "Total assets", ("Total Assets",)),
                 ("totalLiabilities", "Total liabilities", ("Total Liabilities Net Minority Interest",)),
                 ("stockholdersEquity", "Stockholders' equity", ("Stockholders Equity", "Common Stock Equity"))]
CASHFLOW_LINES = [("operatingCashFlow", "Operating cash flow", ("Operating Cash Flow",)),
                  ("capitalExpenditure", "Capital expenditure", ("Capital Expenditure",)),
                  ("freeCashFlow", "Free cash flow", ("Free Cash Flow",)),
                  ("shareRepurchases", "Share repurchases", ("Repurchase Of Capital Stock",)),
                  ("dividendsPaid", "Dividends paid", ("Cash Dividends Paid", "Common Stock Dividend Paid"))]


def frame_to_table(df: Any) -> dict[str, dict[str, float | None]]:
    """yfinance statement DataFrame (rows=line items, columns=period-end timestamps) -> {label: {isoDate: value}}."""
    out: dict[str, dict[str, float | None]] = {}
    if df is None or len(df) == 0:
        return out
    cols = [(c, _date_iso(c)) for c in df.columns]
    for label, row in df.iterrows():
        out[str(label)] = {d: _f(row[c]) for c, d in cols if d}
    return out


def yoy_series(values: list[float | None], lag: int) -> list[float | None]:
    out: list[float | None] = []
    for i, v in enumerate(values):
        p = values[i + lag] if i + lag < len(values) else None
        out.append(round((v - p) / abs(p) * 100, 2) if v is not None and p not in (None, 0) else None)
    return out


def map_statement(table: dict[str, dict[str, float | None]], defs: list[tuple[str, str, tuple[str, ...]]], periods: list[str], lag: int,
                  extra: dict[str, dict[str, float | None]] | None = None) -> list[dict[str, Any]]:
    lines = []
    for key, label, names in defs:
        src = next((table[n] for n in names if n in table and any(v is not None for v in table[n].values())), None)
        if src is None and extra and key in extra:
            src = extra[key]
        vals = [None if src is None else src.get(p) for p in periods]
        lines.append({"key": key, "label": label, "values": vals, "yoy": yoy_series(vals, lag)})
    return lines


def map_financials(raw: dict[str, Any], freq: str, currency: str | None) -> dict[str, Any]:
    """raw = {income, balance, cashflow} tables (see frame_to_table). Periods = union of statement dates, newest first."""
    inc, bal, cf = raw.get("income") or {}, raw.get("balance") or {}, raw.get("cashflow") or {}
    dates: set[str] = set()
    for tbl in (inc, bal, cf):
        for row in tbl.values():
            dates.update(row)
    periods = sorted(dates, reverse=True)[:8 if freq == "quarterly" else 5]
    lag = 4 if freq == "quarterly" else 1  # quarterly: same quarter a year earlier
    extra: dict[str, dict[str, float | None]] = {}
    ni = next((inc[n] for n in ("Net Income Common Stockholders", "Net Income") if n in inc), None)
    sh = inc.get("Diluted Average Shares")
    if "Diluted EPS" not in inc and ni and sh:
        extra["dilutedEps"] = {p: (ni[p] / sh[p] if ni.get(p) is not None and sh.get(p) else None) for p in periods}
    return {"currency": currency, "freq": freq, "periods": periods,
            "income": map_statement(inc, INCOME_LINES, periods, lag, extra), "balance": map_statement(bal, BALANCE_LINES, periods, lag),
            "cashflow": map_statement(cf, CASHFLOW_LINES, periods, lag)}


def _statements_blocking(symbol: str, freq: str) -> dict[str, Any]:
    import yfinance as yf

    t = yf.Ticker(symbol)
    q = freq == "quarterly"
    out: dict[str, Any] = {}
    errors = 0
    for key, attr in (("income", "quarterly_income_stmt" if q else "income_stmt"),
                      ("balance", "quarterly_balance_sheet" if q else "balance_sheet"),
                      ("cashflow", "quarterly_cashflow" if q else "cashflow")):
        try:
            out[key] = frame_to_table(getattr(t, attr))
        except Exception as e:  # noqa: BLE001
            errors += 1
            out[key] = {}
            log.info("statements %s.%s: %s", symbol, attr, type(e).__name__)
    if errors == 3:
        raise RuntimeError("financial statements lookup failed")
    return out


async def fetch_financials(symbol: str, freq: str) -> dict[str, Any]:
    raw = await yahoo.call(_statements_blocking, symbol, freq)
    if not any(raw.get(k) for k in ("income", "balance", "cashflow")):
        raise UpstreamError(f"no financial statements for {symbol}", 404)
    ccy = None
    try:
        info, _ = await sb.get_fundamentals(symbol)
        ccy = info.get("financialCurrency") or info.get("currency")
    except Exception:  # noqa: BLE001
        pass
    return map_financials(raw, freq, ccy)


# ------------------------------------------------------------------ ownership
_PRICE_RE = re.compile(r"at price\s+([\d.,]+)(?:\s*-\s*([\d.,]+))?", re.I)


def classify_tx(text: str | None) -> str:
    t = (text or "").lower()
    if "sale" in t or "sold" in t or t.startswith("sell"):
        return "sell"
    if "purchase" in t or "bought" in t or t.startswith("buy"):
        return "buy"
    return "other"


def map_yahoo_insiders(df: Any) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    if df is None or len(df) == 0:
        return out
    for r in df.to_dict("records"):
        d = _date_iso(r.get("Start Date"))
        name = str(r.get("Insider") or "").strip()
        if not d or not name:
            continue
        shares, value = _f(r.get("Shares")), _f(r.get("Value"))
        price = None
        m = _PRICE_RE.search(str(r.get("Text") or ""))
        if m:
            try:
                lo = float(m.group(1).replace(",", ""))
                hi = float(m.group(2).replace(",", "")) if m.group(2) else lo
                price = (lo + hi) / 2
            except ValueError:
                price = None
        if value and shares:
            price = value / shares
        out.append({"name": name.title() if name.isupper() else name, "title": (str(r.get("Position")).strip() or None) if r.get("Position") else None,
                    "date": d, "type": classify_tx(r.get("Text") or r.get("Transaction")), "shares": shares,
                    "price": _r(price, 4), "value": value or (round(shares * price, 2) if shares and price else None)})
    return out


def map_finnhub_insiders(payload: Any) -> list[dict[str, Any]]:
    rows = payload.get("data") if isinstance(payload, dict) else None
    out: list[dict[str, Any]] = []
    for r in rows or []:
        if not isinstance(r, dict):
            continue
        d = _date_iso(r.get("transactionDate") or r.get("filingDate"))
        name = str(r.get("name") or "").strip()
        change = _f(r.get("change"))
        code = str(r.get("transactionCode") or "").upper()
        if not d or not name or change is None:
            continue
        shares = abs(change)
        price = _f(r.get("transactionPrice"))
        typ = "buy" if code == "P" else "sell" if code == "S" else "other"
        out.append({"name": name.title() if name.isupper() else name, "title": None, "date": d, "type": typ, "shares": shares,
                    "price": price, "value": round(shares * price, 2) if price else None})
    return out


def merge_insiders(*lists: list[dict[str, Any]], limit: int = 40) -> list[dict[str, Any]]:
    seen: set[tuple[str, str, int]] = set()
    out: list[dict[str, Any]] = []
    for it in sorted((i for l in lists for i in l), key=lambda i: i["date"], reverse=True):
        k = (re.sub(r"[^A-Z]", "", it["name"].upper()), it["date"], int(it["shares"] or 0))
        if k in seen:
            continue
        seen.add(k)
        out.append(it)
    return out[:limit]


def insider_sentiment(tx: list[dict[str, Any]], window_days: int = 180, today: date | None = None) -> dict[str, Any] | None:
    if not tx:
        return None
    cutoff = ((today or datetime.now(timezone.utc).date()) - timedelta(days=window_days)).isoformat()
    buys = sells = 0
    nshares = nvalue = 0.0
    for t in tx:
        if t["date"] < cutoff or t["type"] == "other":
            continue
        sign = 1 if t["type"] == "buy" else -1
        buys += sign == 1
        sells += sign == -1
        nshares += sign * (t["shares"] or 0)
        nvalue += sign * (t["value"] or 0)
    return {"buys": int(buys), "sells": int(sells), "netShares": nshares, "netValue": round(nvalue, 2), "windowDays": window_days}


def map_ownership(major: dict[str, float | None], holders: list[dict[str, Any]], insiders: list[dict[str, Any]], src: list[str]) -> dict[str, Any]:
    tx = merge_insiders(insiders)
    count = major.get("institutionsCount")
    return {"insidersPct": _pct(major.get("insidersPercentHeld")), "institutionsPct": _pct(major.get("institutionsPercentHeld")),
            "institutionsCount": None if count is None else int(count), "topHolders": holders[:10], "insiderTx": tx,
            "insiderSentiment": insider_sentiment(tx), "src": src}


def _ownership_blocking(symbol: str) -> dict[str, Any]:
    import yfinance as yf

    t = yf.Ticker(symbol)
    out: dict[str, Any] = {"major": {}, "holders": [], "insiders": []}
    errors = 0
    try:
        mh = t.major_holders
        if mh is not None and len(mh):
            out["major"] = {str(k): _f(v) for k, v in zip(mh.index, mh.iloc[:, 0])}
    except Exception as e:  # noqa: BLE001
        errors += 1
        log.info("major holders %s: %s", symbol, type(e).__name__)
    try:
        ih = t.institutional_holders
        if ih is not None and len(ih):
            for r in ih.to_dict("records")[:10]:
                out["holders"].append({"holder": str(r.get("Holder")), "shares": _f(r.get("Shares")), "pctHeld": _pct(r.get("pctHeld")),
                                       "value": _f(r.get("Value")), "dateReported": _date_iso(r.get("Date Reported")),
                                       "changePct": _pct(r.get("pctChange"))})
    except Exception as e:  # noqa: BLE001
        errors += 1
        log.info("institutional holders %s: %s", symbol, type(e).__name__)
    try:
        out["insiders"] = map_yahoo_insiders(t.insider_transactions)
    except Exception as e:  # noqa: BLE001
        errors += 1
        log.info("insider transactions %s: %s", symbol, type(e).__name__)
    if errors == 3:
        raise RuntimeError("ownership lookup failed")
    return out


async def fetch_ownership(symbol: str) -> dict[str, Any]:
    raw = await yahoo.call(_ownership_blocking, symbol)
    src = ["yahoo"]
    fh: list[dict[str, Any]] = []
    if settings.finnhub_api_key and finnhub.is_us_equity(symbol):
        try:
            fh = map_finnhub_insiders(await finnhub._get_json("/stock/insider-transactions", {"symbol": finnhub.to_finnhub_symbol(symbol)}))  # noqa: SLF001
            if fh:
                src.append("finnhub")
        except Exception as e:  # noqa: BLE001
            log.info("finnhub insiders %s: %s", symbol, redact(type(e).__name__))
    return map_ownership(raw["major"], raw["holders"], raw["insiders"] + fh, src)


# ------------------------------------------------------------------ orchestration
class Parts:
    """Collects per-part errors + stale flag + data sources for one response."""

    def __init__(self) -> None:
        self.errors: dict[str, str] = {}
        self.stale = False
        self.sources: set[str] = {"yahoo"}
        self.fetched: list[int] = []


async def _part(p: Parts, name: str, coro: Awaitable[Any]) -> Any:
    try:
        return await asyncio.wait_for(coro, PART_TIMEOUT)
    except asyncio.CancelledError:
        raise
    except asyncio.TimeoutError:
        p.errors[name] = "timed out waiting for upstream"
    except Exception as e:  # noqa: BLE001
        p.errors[name] = _err(e)
        log.info("research part %s failed: %s", name, p.errors[name])
    return None


def _src(p: Parts, srcs: list[str] | None) -> None:
    for s in srcs or []:
        p.sources.add(s)


async def _pool() -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    """(rows by symbol, extras by symbol) from the cached screener snapshot (stale ok); empty when none built yet."""
    hit = await cache_get(sb.SCREENER_KEY)
    if not hit or not isinstance(hit[0], dict):
        return {}, {}
    snap = hit[0]
    return {r["symbol"]: r for r in snap.get("rows", [])}, snap.get("extras") or {}


def compute_research_grades(symbol: str, sector: str | None, row: dict[str, Any], extras: dict[str, Any],
                            pool_rows: dict[str, dict[str, Any]], pool_extras: dict[str, dict[str, Any]]) -> dict[str, Any] | None:
    pool = sb.grade_pool(list(pool_rows.values()), pool_extras)
    return gr.public(gr.compute_grades(symbol, sector, sb.grade_metrics(row, extras), pool))


async def build_research(symbol: str) -> dict[str, Any]:
    symbol = symbol.upper()
    p = Parts()
    quote: dict[str, Any] | None = None
    try:
        qs, qstale = await services.get_quotes([symbol])
        quote = qs[0] if qs else None
        p.stale |= qstale
    except Exception as e:  # noqa: BLE001
        p.errors["quote"] = _err(e)
    price = quote.get("price") if quote else None

    async def info_part() -> dict[str, Any]:
        info, st = await sb.get_fundamentals(symbol)
        p.stale |= st
        return info

    async def analysis_part() -> dict[str, Any]:
        b, st = await get_analysis(symbol)
        p.stale |= st
        _src(p, b.get("src"))
        return b

    async def cal_part() -> dict[str, Any]:
        c, st = await get_calendar_bundle(symbol)
        p.stale |= st
        return c

    async def bars_part() -> list[dict[str, Any]]:
        c, st = await services.get_candles(symbol, "1d", sb.BAR_PERIOD)
        p.stale |= st
        return c

    async def targets_part() -> dict[str, Any] | None:
        raw, st = await _cached(f"res:targets:{symbol}", TARGETS_TTL, lambda: fetch_targets_raw(symbol))
        p.stale |= st
        _src(p, raw.get("src"))
        return map_targets(raw, price)

    info_r, ana_r, cal_r, bars_r, targets = await asyncio.gather(
        _part(p, "info", info_part()), _part(p, "estimates", analysis_part()), _part(p, "calendar", cal_part()),
        _part(p, "snapshot", bars_part()), _part(p, "targets", targets_part()))
    info = info_r or {}
    p.errors.pop("info", None)  # info only feeds derived fields (shares, dividends, margins); parts that need it report it themselves
    if quote is None and "quote" in p.errors and info.get("currentPrice"):
        price = info.get("currentPrice")
    qccy = (quote or {}).get("currency") or info.get("currency")

    estimates = None
    if ana_r is not None:
        try:
            estimates = map_estimates(ana_r, cal_r, price=price, quote_ccy=qccy, market_cap=(quote or {}).get("marketCap") or info.get("marketCap"),
                                      shares=info.get("sharesOutstanding") or info.get("impliedSharesOutstanding"))
        except Exception as e:  # noqa: BLE001
            p.errors["estimates"] = _err(e)
    calendar = None
    if cal_r is not None or info:
        try:
            calendar = map_calendar(cal_r, info)
        except Exception as e:  # noqa: BLE001
            p.errors["calendar"] = _err(e)
        if "calendar" in p.errors and info and cal_r is None:
            calendar = map_calendar(None, info)  # dividends still known from info
    snapshot = signals = grades = None
    if bars_r:
        try:
            snapshot, row, extras = build_snapshot(bars_r, info or None, quote, ana_r, symbol)
            signals = detect_signals(bars_r)
            pool_rows, pool_extras = await _pool()
            sector = pool_rows[symbol]["sector"] if symbol in pool_rows else (sb_sector(info))
            if pool_rows:
                grades = compute_research_grades(symbol, sector, row, extras, pool_rows, pool_extras)
                if grades is None:
                    p.errors["grades"] = "not enough fundamentals to grade yet"
            else:
                p.errors["grades"] = "screener snapshot not built yet"
        except Exception as e:  # noqa: BLE001
            p.errors["snapshot"] = p.errors.get("snapshot") or _err(e)
    sector_out = sb_sector(info) or (info.get("sector") if info else None)
    name = (quote or {}).get("name") or info.get("longName") or info.get("shortName")
    payload = {"symbol": symbol, "name": name, "price": price, "currency": qccy, "sector": sector_out, "estimates": estimates,
              "targets": targets, "calendar": calendar, "snapshot": snapshot, "signals": signals or [], "grades": grades,
              "errors": p.errors}
    source = "mixed" if len(p.sources) > 1 else next(iter(p.sources))
    return with_meta(payload, source, symbol=symbol, stale=p.stale,
                     error=None if (estimates or targets or snapshot) else "no research data available")


def sb_sector(info: dict[str, Any] | None) -> str | None:
    from ..universe import map_yahoo_sector

    return map_yahoo_sector((info or {}).get("sector"), (info or {}).get("industry"))


async def build_financials(symbol: str, freq: str) -> dict[str, Any]:
    symbol = symbol.upper()
    data, stale = await _cached(f"res:fin:{symbol}:{freq}", FIN_TTL, lambda: fetch_financials(symbol, freq))
    return with_meta({"symbol": symbol, **data}, "yahoo", symbol=symbol, stale=stale)


async def build_ownership(symbol: str) -> dict[str, Any]:
    symbol = symbol.upper()
    data, stale = await _cached(f"res:own:{symbol}", OWN_TTL, lambda: fetch_ownership(symbol))
    data = dict(data)
    src = data.pop("src", ["yahoo"])
    return with_meta(data, "mixed" if len(src) > 1 else "yahoo", symbol=symbol, stale=stale)
