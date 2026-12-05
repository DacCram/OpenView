"""Per-symbol dossier: stats, performance, seasonals, technicals, analyst view, news and filings.

Every part is cached independently (SWR) and fetched concurrently; a failing part becomes null/empty and never fails
the whole dossier. All blocking yfinance work goes through the shared `yahoo.call` helpers (single semaphore).
"""
from __future__ import annotations

import asyncio
import bisect
import logging
import math
import re
from datetime import date, datetime, timedelta, timezone
from typing import Any

from .. import services
from ..cache import UpstreamError, swr
from ..config import redact
from ..db import now
from . import edgar, events, finnhub, technicals, yahoo

log = logging.getLogger("openview.dossier")

TTL_STATS = 6 * 3600
TTL_PERF = 6 * 3600
TTL_TECH = 15 * 60
TTL_ANALYST = 12 * 3600
TTL_NEWS = 10 * 60
TTL_FILINGS = 12 * 3600

PERF_KEYS = ("1W", "1M", "3M", "6M", "YTD", "1Y")


asset_class = events.asset_class


# ------------------------------------------------------------------ pure helpers (unit-tested)
def _f(v: Any) -> float | None:
    if v is None or isinstance(v, bool):
        return None
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(x) or math.isinf(x) else x


def _pct(v: Any) -> float | None:
    """Fraction -> percent."""
    x = _f(v)
    return None if x is None else round(x * 100, 4)


def _r(v: Any, d: int = 4) -> float | None:
    x = _f(v)
    return None if x is None else round(x, d)


def normalize_dividend_yield(info: dict[str, Any]) -> float | None:
    """Dividend yield in PERCENT regardless of yfinance's historical unit.

    yfinance used to return `dividendYield` as a fraction (0.0052) and now returns percent (0.52). Cross-check against an
    independent reference: dividendRate / price, else trailingAnnualDividendYield (always a fraction); pick whichever of
    (v, v*100) is closer to the reference. Without a reference assume the modern percent form, except for values below
    0.02 which are far more plausibly an old-style fraction than a 0.02% yield.
    """
    v = _f(info.get("dividendYield"))
    price = _f(info.get("currentPrice")) or _f(info.get("regularMarketPrice"))
    rate = _f(info.get("dividendRate"))
    ref: float | None = None
    if rate and rate > 0 and price and price > 0:
        ref = rate / price * 100
    else:
        t = _f(info.get("trailingAnnualDividendYield"))
        if t and t > 0:
            ref = t * 100
    if v is None:
        return round(ref, 4) if ref else None
    if v <= 0:
        return 0.0
    if ref and ref > 0:
        out = min((v, v * 100), key=lambda x: abs(math.log(x / ref)))
    else:
        out = v * 100 if v < 0.02 else v
    return round(out, 4) if out <= 100 else None


def normalize_peg(info: dict[str, Any]) -> float | None:
    for k in ("pegRatio", "trailingPegRatio"):
        v = _f(info.get(k))
        if v is not None:
            return round(v, 4)
    pe, g = _f(info.get("forwardPE")) or _f(info.get("trailingPE")), _f(info.get("earningsGrowth"))
    if pe and g and g > 0:
        return round(pe / (g * 100), 4)
    return None


def map_stats(info: dict[str, Any], next_earnings: dict[str, Any] | None = None) -> dict[str, Any]:
    ne = next_earnings or {}
    de = _f(info.get("debtToEquity"))
    return {
        "marketCap": _f(info.get("marketCap")), "pe": _r(info.get("trailingPE")), "forwardPe": _r(info.get("forwardPE")),
        "peg": normalize_peg(info), "dividendYield": normalize_dividend_yield(info),
        "evEbitda": _r(info.get("enterpriseToEbitda")), "priceSales": _r(info.get("priceToSalesTrailing12Months")),
        "priceBook": _r(info.get("priceToBook")),
        "grossMargin": _pct(info.get("grossMargins")), "operatingMargin": _pct(info.get("operatingMargins")),
        "netMargin": _pct(info.get("profitMargins")), "revenueGrowth": _pct(info.get("revenueGrowth")),
        "roe": _pct(info.get("returnOnEquity")),
        # Yahoo reports debt/equity as a percentage (154.5); the contract/UI shows the ratio (1.55)
        "debtEquity": None if de is None else round(de / 100, 4),
        "beta": _r(info.get("beta")), "shortPctFloat": _pct(info.get("shortPercentOfFloat")), "eps": _r(info.get("trailingEps")),
        "high52w": _f(info.get("fiftyTwoWeekHigh")), "low52w": _f(info.get("fiftyTwoWeekLow")),
        "avgVolume30d": _f(info.get("averageVolume")) or _f(info.get("averageDailyVolume3Month")),
        "nextEarnings": {"date": ne.get("date"), "daysUntil": ne.get("daysUntil"), "epsEstimate": ne.get("epsEstimate"),
                         "time": ne.get("time")},
    }


def empty_stats() -> dict[str, Any]:
    return map_stats({}, None)


def bar_date(t: int) -> date:
    """Calendar date of a daily bar. Yahoo stamps bars at exchange-local midnight; +12h makes the UTC date equal the
    exchange date for every timezone from Honolulu to Auckland."""
    return datetime.fromtimestamp(t + 43200, timezone.utc).date()


def _minus_months(d: date, m: int) -> date:
    y, mo = divmod(d.year * 12 + d.month - 1 - m, 12)
    mo += 1
    last = (date(y + (mo == 12), mo % 12 + 1, 1) - timedelta(days=1)).day
    return date(y, mo, min(d.day, last))


def compute_performance(candles: list[dict[str, Any]]) -> dict[str, float | None]:
    """Percent change of the last close vs the close on/before each target date (YTD vs last close of the prior year)."""
    out: dict[str, float | None] = {k: None for k in PERF_KEYS}
    if not candles:
        return out
    dates = [bar_date(c["t"]) for c in candles]
    closes = [c["c"] for c in candles]
    last_d, last_c = dates[-1], closes[-1]

    def at_or_before(target: date) -> float | None:
        i = bisect.bisect_right(dates, target) - 1
        return closes[i] if i >= 0 else None

    targets = {
        "1W": last_d - timedelta(days=7), "1M": _minus_months(last_d, 1), "3M": _minus_months(last_d, 3),
        "6M": _minus_months(last_d, 6), "YTD": date(last_d.year - 1, 12, 31), "1Y": _minus_months(last_d, 12),
    }
    for k, target in targets.items():
        ref = at_or_before(target)
        if ref and ref > 0:
            out[k] = round((last_c / ref - 1) * 100, 3)
    return out


def compute_seasonals(candles: list[dict[str, Any]], years: int = 3) -> dict[str, Any]:
    """Cumulative % since the previous year's last close (or the year's first close if unavailable) by day-of-year,
    for the latest bar's year and the `years-1` years before it (current year first)."""
    if not candles:
        return {"series": []}
    dated = [(bar_date(c["t"]), c["c"]) for c in candles]
    cur = dated[-1][0].year
    series = []
    for year in range(cur, cur - years, -1):
        rows = [(d, c) for d, c in dated if d.year == year]
        if not rows:
            continue
        prev = [c for d, c in dated if d.year == year - 1]
        base = prev[-1] if prev else rows[0][1]
        if not base:
            continue
        series.append({"year": year, "points": [{"doy": d.timetuple().tm_yday, "pct": round((c / base - 1) * 100, 3)} for d, c in rows]})
    return {"series": series}


def rating_from_mean(mean: float | None) -> str | None:
    if mean is None:
        return None
    if mean <= 1.5:
        return "Strong Buy"
    if mean <= 2.5:
        return "Buy"
    if mean <= 3.5:
        return "Neutral"
    if mean <= 4.5:
        return "Sell"
    return "Strong Sell"


def mean_from_counts(c: dict[str, int]) -> float | None:
    n = sum(c.values())
    if not n:
        return None
    return (c["strongBuy"] + 2 * c["buy"] + 3 * c["hold"] + 4 * c["sell"] + 5 * c["strongSell"]) / n


def build_analyst(info: dict[str, Any], yahoo_counts: dict[str, int] | None, fh_counts: dict[str, int] | None,
                  price: float | None) -> dict[str, Any] | None:
    """Merge Yahoo (mean, targets, counts) with Finnhub counts. Yahoo is primary; Finnhub fills gaps."""
    yc = yahoo_counts if yahoo_counts and sum(yahoo_counts.values()) else None
    fc = fh_counts if fh_counts and sum(fh_counts.values()) else None
    counts = yc or fc
    mean = _f(info.get("recommendationMean"))
    if mean is None and counts:
        mean = mean_from_counts(counts)
    tl, tm, tmed, th = (_f(info.get(k)) for k in ("targetLowPrice", "targetMeanPrice", "targetMedianPrice", "targetHighPrice"))
    cur = price if price else (_f(info.get("currentPrice")) or _f(info.get("regularMarketPrice")))
    target = None
    if any(v is not None for v in (tl, tm, tmed, th)):
        target = {"low": tl, "mean": tm, "median": tmed, "high": th, "current": cur,
                  "upsidePct": round((tm / cur - 1) * 100, 2) if tm and cur else None}
    n = _f(info.get("numberOfAnalystOpinions"))
    num = int(n) if n else (sum(counts.values()) if counts else None)
    if mean is None and counts is None and target is None:
        return None
    srcs = []
    if yc is not None or _f(info.get("recommendationMean")) is not None or target is not None:
        srcs.append("yahoo")
    if fc is not None:
        srcs.append("finnhub")
    return {"rating": rating_from_mean(mean), "recommendationMean": _r(mean, 3), "counts": counts, "target": target,
            "numAnalysts": num, "source": "+".join(srcs) or "yahoo"}


def _norm_url(u: str) -> str:
    u = re.sub(r"^https?://(www\.)?", "", u.strip().lower())
    return re.sub(r"[?#].*$", "", u).rstrip("/")


def _norm_title(t: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", t.lower())


def merge_news(*lists: list[dict[str, Any]], limit: int = 20) -> list[dict[str, Any]]:
    seen_u: set[str] = set()
    seen_t: set[str] = set()
    out: list[dict[str, Any]] = []
    for it in sorted((i for l in lists for i in l), key=lambda i: i["publishedAt"], reverse=True):
        u, t = _norm_url(it["url"]), _norm_title(it["title"])
        if u in seen_u or (t and t in seen_t):
            continue
        seen_u.add(u)
        seen_t.add(t)
        out.append(it)
        if len(out) >= limit:
            break
    return out


# ------------------------------------------------------------------ parts (each: async fn -> JSON-able value)
async def _info(symbol: str) -> tuple[dict[str, Any], bool]:
    return await swr(f"info:{symbol}", TTL_STATS, lambda: yahoo.info(symbol))


async def part_stats(symbol: str) -> dict[str, Any]:
    async def fetch() -> dict[str, Any]:
        info, _ = await _info(symbol)
        ne: dict[str, Any] | None = None
        if asset_class(symbol) == "equity":
            try:
                ne = await events.next_earnings(symbol)
            except Exception as e:  # noqa: BLE001
                log.info("next earnings %s unavailable: %s", symbol, type(e).__name__)
        return {
            "meta": {"name": info.get("shortName") or info.get("longName"), "exchange": info.get("fullExchangeName") or info.get("exchange"),
                     "sector": info.get("sector"), "industry": info.get("industry")},
            "stats": map_stats(info, ne),
        }

    v, st = await swr(f"dossier:stats:{symbol}", TTL_STATS, fetch)
    return {**v, "_stale": st}


async def part_performance(symbol: str) -> dict[str, Any]:
    async def fetch() -> dict[str, Any]:
        candles, _ = await services.get_candles(symbol, "1d", "5y")
        return {"performance": compute_performance(candles), "seasonals": compute_seasonals(candles)}

    v, st = await swr(f"dossier:perf:{symbol}", TTL_PERF, fetch)
    return {**v, "_stale": st}


async def part_technicals(symbol: str) -> dict[str, Any]:
    async def fetch() -> dict[str, Any]:
        candles, _ = await services.get_candles(symbol, "1d", "2y")  # market_router fallbacks + shared 6h cache
        res = technicals.compute_technicals([c["h"] for c in candles], [c["l"] for c in candles], [c["c"] for c in candles])
        if res is None:
            raise UpstreamError(f"not enough history for technicals ({symbol})", 404)
        return res

    v, st = await swr(f"dossier:tech:{symbol}", TTL_TECH, fetch)
    return {"technicals": v, "_stale": st}


async def part_analyst(symbol: str) -> dict[str, Any]:
    async def fetch() -> dict[str, Any] | None:
        info_t = asyncio.ensure_future(_info(symbol))
        yc_t = asyncio.ensure_future(yahoo.recommendation_counts(symbol))
        fc_t = asyncio.ensure_future(finnhub.recommendation_counts(symbol))
        res = await asyncio.gather(info_t, yc_t, fc_t, return_exceptions=True)
        info = res[0][0] if not isinstance(res[0], BaseException) else {}
        yc = res[1] if not isinstance(res[1], BaseException) else None
        fc = res[2] if not isinstance(res[2], BaseException) else None
        if isinstance(res[2], BaseException):
            log.info("finnhub recommendation %s failed: %s", symbol, redact(type(res[2]).__name__))
        if all(isinstance(r, BaseException) for r in res[:2]) and fc is None:
            raise UpstreamError("analyst data unavailable")
        price: float | None = None
        try:
            qs, _ = await services.get_quotes([symbol])
            price = qs[0].get("price") if qs else None
        except Exception:  # noqa: BLE001
            pass
        # JSON null marks "no coverage" so a legitimately empty result is cached too
        return {"analyst": build_analyst(info, yc, fc, price)}

    v, st = await swr(f"dossier:analyst:{symbol}", TTL_ANALYST, fetch)
    return {"analyst": v["analyst"], "_stale": st}


async def part_news(symbol: str) -> dict[str, Any]:
    async def fetch() -> list[dict[str, Any]]:
        res = await asyncio.gather(finnhub.company_news(symbol), yahoo.ticker_news(symbol), return_exceptions=True)
        if all(isinstance(r, BaseException) for r in res):
            raise UpstreamError("news unavailable")
        return merge_news(*[r for r in res if not isinstance(r, BaseException)])

    v, st = await swr(f"dossier:news:{symbol}", TTL_NEWS, fetch)
    return {"news": v, "_stale": st}


async def part_filings(symbol: str) -> dict[str, Any]:
    async def fetch() -> list[dict[str, Any]]:
        if asset_class(symbol) != "equity" or not finnhub.is_us_equity(symbol):
            return []
        return await edgar.filings(symbol, 8)

    v, st = await swr(f"dossier:filings:{symbol}", TTL_FILINGS, fetch)
    return {"filings": v, "_stale": st}


# ------------------------------------------------------------------ assembly
async def build_dossier(symbol: str) -> dict[str, Any]:
    names = ("stats", "perf", "tech", "analyst", "news", "filings")
    equityish = asset_class(symbol) in ("equity",)
    coros = [part_stats(symbol), part_performance(symbol), part_technicals(symbol),
             part_analyst(symbol) if equityish else _none(), part_news(symbol), part_filings(symbol)]
    results = dict(zip(names, await asyncio.gather(*coros, return_exceptions=True)))
    failed = [n for n, r in results.items() if isinstance(r, BaseException)]
    for n in failed:
        r = results[n]
        log.warning("dossier %s part %s failed: %s", symbol, n, redact(f"{type(r).__name__}: {r}")[:200])

    def get(n: str) -> dict[str, Any]:
        r = results[n]
        return {} if isinstance(r, BaseException) or r is None else r

    s, p, t, a, nw, fl = (get(n) for n in names)
    meta = s.get("meta") or {}
    name = meta.get("name")
    if not name and "stats" in failed:
        try:  # info failed: fall back to the (cached) quote for the display name
            qs, _ = await services.get_quotes([symbol])
            name = qs[0].get("name") if qs else None
        except Exception:  # noqa: BLE001
            name = None
    stale = any(bool(get(n).get("_stale")) for n in names) or ("stats" in failed and "perf" in failed)
    stats = s.get("stats") or empty_stats()
    ne = stats["nextEarnings"]
    if ne.get("date"):  # recompute: the stats part is cached for hours but "days until" is day-granular
        ne["daysUntil"] = max(0, (datetime.fromtimestamp(ne["date"], timezone.utc).date() - datetime.fromtimestamp(now(), timezone.utc).date()).days)
    return {
        "symbol": symbol, "name": name, "exchange": meta.get("exchange"), "sector": meta.get("sector"),
        "industry": meta.get("industry"), "asOf": now(),
        "stats": stats,
        "performance": p.get("performance") or {k: None for k in PERF_KEYS},
        "seasonals": p.get("seasonals") or {"series": []},
        "technicals": t.get("technicals"),
        "analyst": a.get("analyst"),
        "news": nw.get("news") or [],
        "filings": fl.get("filings") or [],
        "stale": stale,
    }


async def _none() -> None:
    return None
