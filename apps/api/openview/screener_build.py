"""Screener v4: snapshot build (bars + quotes + cached fundamentals), progressive fundamentals fill, on-demand rows, heatmap.

Flow
- `build_screener()` downloads 2y daily bars for the universe (chunked), batches quotes, and merges whatever fundamentals
  (`fund:{SYM}`, 24h) and analyst-estimate bundles (`est:{SYM}`, 12h) are already cached. It never blocks on per-symbol
  Yahoo `info` calls; instead `kick_fill()` starts ONE background task that fetches missing fundamentals paced at
  <= 1 call / FUND_PACE seconds, then the estimate bundles, re-merging the snapshot every few symbols.
- The snapshot payload keeps `base` (bar/quote derived rows without fundamentals) so a re-merge needs no network.
"""
from __future__ import annotations

import asyncio
import json
import logging
import math
import os
from typing import Any

from . import indicators as ind
from .cache import UpstreamError, cache_get, cache_set, swr
from .config import settings
from .db import get_db, now
from .providers import grades as gr, yahoo
from .universe import INDEX_LABELS, INDEX_SIZES, SEED, meta_for

log = logging.getLogger("openview.screener")

SCREENER_KEY = "screener:snapshot"
SCREENER_TTL = 6 * 3600
FUND_TTL = 24 * 3600
FUND_PREFIX = "sfund:"  # NOT "fund:" (that key belongs to /api/fundamentals, a different payload shape)
EST_PREFIX = "sest:"
EXTRA_PREFIX = "screener:extra:"
EXTRA_TTL = 3600
FUND_PACE = 1.5  # seconds between real Yahoo info/analysis calls in the background fill
MAX_EXTRA = 12
BAR_PERIOD = "2y"  # >= 1y of bars for perf1y / sma200 / 52w range

# fields pulled from yfinance `info` (superset of yahoo.INFO_FIELDS; one call serves screener, research and dossier)
FUND_STR = ("shortName", "longName", "fullExchangeName", "exchange", "sector", "industry", "currency", "financialCurrency",
            "quoteType", "country", "recommendationKey")
FUND_NUM = (
    "currentPrice", "regularMarketPrice", "marketCap", "enterpriseValue", "trailingPE", "forwardPE", "trailingEps", "forwardEps",
    "priceToSalesTrailing12Months", "priceToBook", "enterpriseToEbitda", "enterpriseToRevenue", "pegRatio", "trailingPegRatio",
    "earningsGrowth", "earningsQuarterlyGrowth", "dividendYield", "dividendRate", "trailingAnnualDividendYield", "payoutRatio",
    "exDividendDate", "profitMargins", "grossMargins", "operatingMargins", "revenueGrowth", "returnOnEquity", "debtToEquity",
    "beta", "shortPercentOfFloat", "floatShares", "sharesOutstanding", "impliedSharesOutstanding", "heldPercentInsiders",
    "heldPercentInstitutions", "fiftyTwoWeekHigh", "fiftyTwoWeekLow", "averageVolume", "averageDailyVolume3Month",
    "recommendationMean", "numberOfAnalystOpinions", "targetLowPrice", "targetMeanPrice", "targetMedianPrice", "targetHighPrice",
    "totalRevenue", "ebitda",
)
_EXCHANGE_NAMES = {"NasdaqGS": "NASDAQ", "NasdaqGM": "NASDAQ", "NasdaqCM": "NASDAQ", "NYSE": "NYSE", "NYSEArca": "NYSE Arca",
                   "NYSE American": "NYSE American", "BATS": "Cboe", "Cboe US": "Cboe", "LSE": "LSE", "XETRA": "XETRA",
                   "Paris": "Euronext Paris", "Amsterdam": "Euronext Amsterdam", "Tokyo": "Tokyo"}

_tasks: set[asyncio.Task] = set()
_fill_task: asyncio.Task | None = None


# ------------------------------------------------------------------ small helpers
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
    """Fraction -> percent (rounded)."""
    x = _f(v)
    return None if x is None else round(x * 100, 4)


def is_fundamental(symbol: str, sector: str | None) -> bool:
    """Equities have company fundamentals; ETFs and crypto do not (skip their info/analysis calls)."""
    return sector != "ETF" and not symbol.upper().endswith("-USD")


# ------------------------------------------------------------------ fundamentals (yfinance info, 24h)
def _info_blocking(symbol: str) -> dict[str, Any]:
    import yfinance as yf

    raw = yf.Ticker(symbol).get_info() or {}
    out: dict[str, Any] = {k: (raw.get(k) if isinstance(raw.get(k), str) else None) for k in FUND_STR}
    out.update({k: _f(raw.get(k)) for k in FUND_NUM})
    return out


async def fetch_fundamentals(symbol: str) -> dict[str, Any]:
    data = await yahoo.call(_info_blocking, symbol)
    if not any(v is not None for v in data.values()):
        raise UpstreamError(f"no info for {symbol}", 404)
    return data


async def get_fundamentals(symbol: str, max_age: int | None = None, force: bool = False) -> tuple[dict[str, Any], bool]:
    """Cached (24h, or `max_age` seconds) extended info. Serves stale on upstream failure; raises UpstreamError if none."""
    symbol = symbol.upper()
    key = FUND_PREFIX + symbol
    if max_age is not None and not force:
        hit = await cache_get(key)
        if hit and now() - hit[1] > max_age:
            force = True
    return await swr(key, FUND_TTL, lambda: fetch_fundamentals(symbol), force)


def _read_prefixed(prefix: str) -> dict[str, dict[str, Any]]:
    rows = get_db().query("SELECT key,value FROM cache WHERE key LIKE ?", (prefix + "%",))
    out: dict[str, dict[str, Any]] = {}
    for r in rows:
        try:
            v = json.loads(r["value"])
        except ValueError:
            continue
        if isinstance(v, dict) and not v.get("_empty"):
            out[r["key"][len(prefix):]] = v
    return out


# ------------------------------------------------------------------ estimate bundle summaries (bundle built by providers/research.py)
def eps_rev_summary(bundle: dict[str, Any] | None) -> dict[str, float | None]:
    """{epsRev30dPct, netRevisions30d, fwdRevenueGrowthPct} from an `est:` bundle (all null when absent)."""
    out: dict[str, float | None] = {"epsRev30dPct": None, "netRevisions30d": None, "fwdRevenueGrowthPct": None}
    if not bundle:
        return out
    tr = (bundle.get("trend") or {}).get("+1y") or {}
    cur, old = _f(tr.get("current")), _f(tr.get("30daysAgo"))
    if cur is not None and old:
        out["epsRev30dPct"] = round((cur - old) / abs(old) * 100, 4)
    revs = bundle.get("revisions") or {}
    for p in ("0y", "+1y"):
        r = revs.get(p) or {}
        up, down = _f(r.get("upLast30days")), _f(r.get("downLast30days"))
        if up is not None and down is not None:
            out["netRevisions30d"] = up - down
            break
    rv = (bundle.get("rev") or {}).get("+1y") or {}
    g = _f(rv.get("growth"))
    if g is None:
        avg, ago = _f(rv.get("avg")), _f(rv.get("yearAgoRevenue"))
        g = (avg / ago - 1) if avg and ago else None
    out["fwdRevenueGrowthPct"] = None if g is None else round(g * 100, 4)
    return out


# ------------------------------------------------------------------ row computation
def _blank_row(symbol: str, name: str, sector: str | None) -> dict[str, Any]:
    m = meta_for(symbol, sector)
    return {
        "symbol": symbol, "name": name, "sector": sector, "country": m["country"], "region": m["region"],
        "exchange": m["exchange"], "currency": m["currency"],
        "price": None, "changePct": None, "marketCap": None,
        "pe": None, "forwardPe": None, "peg": None, "ps": None,
        "revenueGrowthPct": None, "earningsGrowthPct": None,
        "grossMarginPct": None, "operatingMarginPct": None, "netMarginPct": None, "roePct": None, "dividendYieldPct": None,
        "perf1w": None, "perf1m": None, "perf3m": None, "perf6m": None, "perfYtd": None, "perf1y": None,
        "rsi14": None, "sma20": None, "sma50": None, "sma200": None, "priceVsSma50Pct": None, "priceVsSma200Pct": None,
        "relVolume": None, "pctFrom52wHigh": None, "pctFrom52wLow": None, "rangePos52w": None, "beta": None,
        "epsRev30dPct": None, "spark": [], "grades": None, "indices": m["indices"],
    }


def compute_row(symbol: str, name: str, sector: str | None, bars: list[dict], quote: dict | None) -> dict | None:
    """Bar/quote derived row (every v4 field present; fundamentals/grades are filled by `apply_fundamentals`/`grade_rows`)."""
    if not bars:
        return None
    from .providers.dossier import compute_performance

    closes = [b["c"] for b in bars]
    highs = [b["h"] for b in bars]
    lows = [b["l"] for b in bars]
    vols = [b["v"] for b in bars]
    q = quote or {}
    price = q.get("price") if q.get("price") is not None else closes[-1]
    change_pct = q.get("changePct")
    if change_pct is None and len(closes) > 1:
        change_pct = ind.pct_diff(closes[-1], closes[-2])
    row = _blank_row(symbol, q.get("name") or name, sector)
    sma20, sma50, sma200 = ind.sma(closes, 20), ind.sma(closes, 50), ind.sma(closes, 200)
    hi = max(highs[-252:] + [price]) if price is not None else max(highs[-252:])
    lo = min(lows[-252:] + [price]) if price is not None else min(lows[-252:])
    perf = compute_performance(bars)
    row.update({
        "price": price, "changePct": change_pct, "marketCap": q.get("marketCap"), "pe": q.get("pe"), "forwardPe": q.get("forwardPe"),
        "currency": q.get("currency") or row["currency"],
        "perf1w": perf["1W"], "perf1m": perf["1M"], "perf3m": perf["3M"], "perf6m": perf["6M"], "perfYtd": perf["YTD"],
        "perf1y": perf["1Y"],
        "rsi14": ind.rsi(closes, 14), "sma20": sma20, "sma50": sma50, "sma200": sma200,
        "priceVsSma50Pct": ind.pct_diff(price, sma50), "priceVsSma200Pct": ind.pct_diff(price, sma200),
        "relVolume": ind.rel_volume(vols, 30),
        "pctFrom52wHigh": (price / hi - 1) * 100 if price and hi else None,
        "pctFrom52wLow": (price / lo - 1) * 100 if price and lo else None,
        "rangePos52w": max(0.0, min(100.0, (price - lo) / (hi - lo) * 100)) if price is not None and hi and hi > lo else None,
        "spark": [round(c, 4) for c in closes[-30:]],
    })
    return _clean_row(row)


def _clean_row(row: dict[str, Any]) -> dict[str, Any]:
    for k, v in row.items():
        if isinstance(v, float):
            row[k] = None if math.isnan(v) or math.isinf(v) else round(v, 4)
    return row


def apply_fundamentals(row: dict[str, Any], info: dict[str, Any] | None, est: dict[str, Any] | None
                       ) -> tuple[dict[str, Any], dict[str, Any]]:
    """(row with fundamentals filled, extras {evEbitda, fwdRevenueGrowthPct, netRevisions30d} used only for grading)."""
    from .providers.dossier import normalize_dividend_yield, normalize_peg

    r = dict(row)
    summ = eps_rev_summary(est)
    extras: dict[str, Any] = {"evEbitda": None, "fwdRevenueGrowthPct": summ["fwdRevenueGrowthPct"],
                              "netRevisions30d": summ["netRevisions30d"]}
    r["epsRev30dPct"] = summ["epsRev30dPct"]
    if info:
        if r.get("marketCap") is None:
            r["marketCap"] = _f(info.get("marketCap"))
        if r.get("pe") is None:
            r["pe"] = _r(info.get("trailingPE"))
        if r.get("forwardPe") is None:
            r["forwardPe"] = _r(info.get("forwardPE"))
        r["peg"] = normalize_peg(info)
        r["ps"] = _r(info.get("priceToSalesTrailing12Months"))
        r["revenueGrowthPct"] = _pct(info.get("revenueGrowth"))
        r["earningsGrowthPct"] = _pct(info.get("earningsGrowth"))
        r["grossMarginPct"] = _pct(info.get("grossMargins"))
        r["operatingMarginPct"] = _pct(info.get("operatingMargins"))
        r["netMarginPct"] = _pct(info.get("profitMargins"))
        r["roePct"] = _pct(info.get("returnOnEquity"))
        r["dividendYieldPct"] = normalize_dividend_yield(info)
        r["beta"] = _r(info.get("beta"))
        extras["evEbitda"] = _r(info.get("enterpriseToEbitda"))
        ex = info.get("fullExchangeName") or info.get("exchange")
        if ex and not r.get("exchange"):
            r["exchange"] = _EXCHANGE_NAMES.get(str(ex), str(ex))
        if info.get("country") and r["region"] in (None, "US") and meta_for(r["symbol"], r["sector"])["country"] in (None, "United States"):
            r["country"] = info["country"]
        if not r.get("currency") and info.get("currency"):
            r["currency"] = info["currency"]
    return _clean_row(r), extras


def grade_metrics(row: dict[str, Any], extras: dict[str, Any]) -> dict[str, Any]:
    return {**{k: row.get(k) for k in gr.ALL_METRICS}, **{k: extras.get(k) for k in ("evEbitda", "fwdRevenueGrowthPct", "netRevisions30d")}}


def grade_pool(rows: list[dict[str, Any]], extras: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
    return {r["symbol"]: {"sector": r.get("sector"), **grade_metrics(r, extras.get(r["symbol"], {}))} for r in rows}


def grade_rows(rows: list[dict[str, Any]], extras: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    """Fill `grades` on every row (sector-relative vs the other rows of the same list)."""
    pool = grade_pool(rows, extras)
    for r in rows:
        g = gr.compute_grades(r["symbol"], r.get("sector"), pool[r["symbol"]], pool)
        r["grades"] = gr.summarize(g)
    return rows


def merge_rows(base: dict[str, dict[str, Any]], funds: dict[str, dict[str, Any]], ests: dict[str, dict[str, Any]],
               order: list[str]) -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]]]:
    rows: list[dict[str, Any]] = []
    extras: dict[str, dict[str, Any]] = {}
    for s in order:
        b = base.get(s)
        if b is None:
            continue
        r, e = apply_fundamentals(b, funds.get(s), ests.get(s))
        rows.append(r)
        extras[s] = e
    grade_rows(rows, extras)
    return rows, extras


# ------------------------------------------------------------------ universe
_SCHEMA_V4_PREF = "_universe_seed_v4"


def universe_rows(active_only: bool = True) -> list[dict[str, Any]]:
    """Universe rows; on first v4 run merges the new seed symbols into an already-seeded DB (one time, INSERT OR IGNORE)."""
    from . import services

    db = get_db()
    rows = services.universe_rows(active_only)
    if db.get_pref_sync(_SCHEMA_V4_PREF) is None:
        db.transaction([("INSERT OR IGNORE INTO universe(symbol,name,sector,active) VALUES(?,?,?,1)", s) for s in SEED]
                       + [("UPDATE universe SET sector='Utilities' WHERE symbol='NEE' AND sector='Energy'", ())])
        db.set_pref_sync(_SCHEMA_V4_PREF, True)
        rows = services.universe_rows(active_only)
    only = os.environ.get("OPENVIEW_SCREENER_SYMBOLS", "").strip()  # dev/probe knob: restrict the universe
    if only:
        keep = {s.strip().upper() for s in only.split(",") if s.strip()}
        rows = [r for r in rows if r["symbol"] in keep]
    return rows


# ------------------------------------------------------------------ snapshot build
async def build_screener() -> dict[str, Any]:
    from . import services

    uni = await asyncio.to_thread(universe_rows)
    symbols = [u["symbol"] for u in uni]
    bars = await yahoo.daily_bulk(symbols, period=BAR_PERIOD, interval="1d")
    if not bars:
        raise UpstreamError("screener: no daily bars available")
    try:
        quotes, _ = await services.get_quotes(symbols)
    except UpstreamError:
        quotes = []
    qmap = {q["symbol"].upper(): q for q in quotes}
    base: dict[str, dict[str, Any]] = {}
    for u in uni:
        r = compute_row(u["symbol"], u["name"] or u["symbol"], u["sector"] or "Other", bars.get(u["symbol"], []), qmap.get(u["symbol"].upper()))
        if r:
            base[u["symbol"]] = r
    order = [u["symbol"] for u in uni]
    funds, ests = await asyncio.to_thread(lambda: (_read_prefixed(FUND_PREFIX), _read_prefixed(EST_PREFIX)))
    rows, extras = merge_rows(base, funds, ests, order)
    t = now()
    payload = {"rows": rows, "updatedAt": t, "barsAt": t, "base": base, "extras": extras, "order": order,
               "fundamentals": _progress(uni, funds)}
    log.info("screener built: %d/%d symbols (%d with fundamentals)", len(rows), len(symbols), payload["fundamentals"]["ready"])
    kick_fill()
    return payload


def _progress(uni: list[dict[str, Any]], funds: dict[str, Any]) -> dict[str, int]:
    eq = [u["symbol"] for u in uni if is_fundamental(u["symbol"], u.get("sector"))]
    return {"ready": sum(1 for s in eq if s in funds), "total": len(eq)}


async def get_screener(force: bool = False) -> tuple[dict, bool]:
    if not force:
        hit = await cache_get(SCREENER_KEY)
        if hit and not (isinstance(hit[0], dict) and "base" in hit[0]):
            force = True  # snapshot cached by pre-v4 code (no v4 fields): rebuild instead of serving it
    return await swr(SCREENER_KEY, SCREENER_TTL, build_screener, force)


async def refresh_rows() -> bool:
    """Re-merge the cached snapshot with the latest fund:/est: caches (no network). Keeps the snapshot's original expiry."""
    hit = await cache_get(SCREENER_KEY)
    if not hit or not isinstance(hit[0], dict) or "base" not in hit[0]:
        return False
    snap = hit[0]
    funds, ests = await asyncio.to_thread(lambda: (_read_prefixed(FUND_PREFIX), _read_prefixed(EST_PREFIX)))
    rows, extras = merge_rows(snap["base"], funds, ests, snap.get("order") or list(snap["base"]))
    uni = [{"symbol": r["symbol"], "sector": r["sector"]} for r in rows]
    snap = {**snap, "rows": rows, "extras": extras, "updatedAt": now(), "fundamentals": _progress(uni, funds)}
    ttl = max(60, SCREENER_TTL - (now() - hit[1]))  # fetched_at will become now(); expiry stays where it was
    await cache_set(SCREENER_KEY, snap, ttl)
    return True


# ------------------------------------------------------------------ progressive fill (background, paced)
def kick_fill() -> None:
    """Start the single background fundamentals fill unless background work is disabled (tests) or already running."""
    global _fill_task
    if settings.disable_background or (_fill_task is not None and not _fill_task.done()):
        return
    _fill_task = asyncio.ensure_future(_fill_loop())
    _tasks.add(_fill_task)
    _fill_task.add_done_callback(lambda t: (_tasks.discard(t), t.cancelled() or t.exception()))


async def _fill_loop() -> None:
    from .providers import research

    uni = await asyncio.to_thread(universe_rows)
    syms = [u["symbol"] for u in uni if is_fundamental(u["symbol"], u.get("sector"))]
    done = 0
    fails = 0
    for phase in ("fund", "est"):
        for s in syms:
            key = (FUND_PREFIX if phase == "fund" else EST_PREFIX) + s
            hit = await cache_get(key)
            ttl = FUND_TTL if phase == "fund" else research.EST_TTL
            if hit and now() - hit[1] < ttl:
                continue
            try:
                if phase == "fund":
                    await get_fundamentals(s, force=bool(hit))
                else:
                    await research.get_analysis(s, force=bool(hit))
                fails = 0
                done += 1
            except asyncio.CancelledError:
                raise
            except UpstreamError as e:
                if e.status == 404:  # Yahoo has nothing for it: don't ask again for a day
                    await cache_set(key, {"_empty": True}, ttl)
                else:
                    fails += 1
                    log.info("fill %s %s failed: %s", phase, s, str(e)[:120])
            except Exception as e:  # noqa: BLE001
                fails += 1
                log.info("fill %s %s failed: %s", phase, s, str(e)[:120])
            if fails >= 8:
                log.warning("screener fill aborted after repeated upstream failures; will retry on the next cycle")
                await refresh_rows()
                return
            await asyncio.sleep(FUND_PACE * (4 if fails >= 3 else 1))
            if done and done % 10 == 0:
                await refresh_rows()
        await refresh_rows()
    log.info("screener fill finished (%d fetched)", done)


# ------------------------------------------------------------------ on-demand extra symbols (?symbols=A,B), not persisted
async def _build_extra(symbol: str) -> dict[str, Any]:
    from . import services

    candles, _ = await services.get_candles(symbol, "1d", BAR_PERIOD)
    if not candles:
        raise UpstreamError(f"no price history for {symbol}", 404)
    try:
        qs, _ = await services.get_quotes([symbol])
    except Exception:  # noqa: BLE001
        qs = []
    info: dict[str, Any] | None = None
    try:
        info, _ = await get_fundamentals(symbol)
    except Exception as e:  # noqa: BLE001
        log.info("extra %s: no fundamentals (%s)", symbol, type(e).__name__)
    est = (await asyncio.to_thread(_read_prefixed, EST_PREFIX)).get(symbol)
    from .universe import map_yahoo_sector

    sector = map_yahoo_sector((info or {}).get("sector"), (info or {}).get("industry"))
    name = (info or {}).get("shortName") or (info or {}).get("longName") or symbol
    row = compute_row(symbol, name, sector, candles, qs[0] if qs else None)
    if row is None:
        raise UpstreamError(f"no price history for {symbol}", 404)
    return {"base": row, "info": info, "est": est}


async def extra_rows(symbols: list[str], pool_rows: list[dict[str, Any]], pool_extras: dict[str, dict[str, Any]]
                     ) -> tuple[list[dict[str, Any]], list[str]]:
    have = {r["symbol"] for r in pool_rows}
    pool = grade_pool(pool_rows, pool_extras)
    out: list[dict[str, Any]] = []
    missing: list[str] = []
    for s in list(dict.fromkeys(x.upper() for x in symbols))[:MAX_EXTRA]:
        if s in have:
            continue
        try:
            b, _ = await swr(EXTRA_PREFIX + s, EXTRA_TTL, lambda s=s: _build_extra(s))
            row, extra = apply_fundamentals(b["base"], b.get("info"), b.get("est"))
            row["grades"] = gr.summarize(gr.compute_grades(s, row.get("sector"), grade_metrics(row, extra), pool))
            out.append(row)
        except asyncio.CancelledError:
            raise
        except Exception as e:  # noqa: BLE001
            log.info("extra row %s failed: %s", s, str(e)[:120])
            missing.append(s)
    return out, missing


# ------------------------------------------------------------------ heatmap
PERIOD_FIELD = {"1d": "changePct", "1w": "perf1w", "1m": "perf1m", "ytd": "perfYtd"}


def build_heatmap(rows: list[dict[str, Any]], index: str, period: str) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """(tiles, coverage) for an index tag or 'tracked'. Tiles need a market cap (used for sizing)."""
    field = PERIOD_FIELD[period]
    if index == "tracked":
        sel = rows
    else:
        sel = [r for r in rows if index in (r.get("indices") or [])]
    tiles = [{"symbol": r["symbol"], "name": r["name"], "sector": r["sector"], "marketCap": r["marketCap"], "changePct": r.get(field)}
             for r in sel if r.get("marketCap")]
    tiles.sort(key=lambda t: -(t["marketCap"] or 0))
    n = len(tiles)
    if index == "tracked":
        note = f"{n} symbols in your screener universe; sizes use each listing's own currency market cap."
    else:
        total = INDEX_SIZES[index]
        note = f"{n} of {total} {INDEX_LABELS[index]} constituents tracked (a large-cap subset of the screener universe)."
    return tiles, {"tracked": n, "note": note}
