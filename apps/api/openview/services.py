"""Application services: cached quotes/candles/spark/screener built on providers."""
from __future__ import annotations

import asyncio
import json
import logging
from typing import Any

from . import indicators as ind
from .cache import INLINE_TIMEOUT, UpstreamError, swr
from .db import get_db, now
from .market import quote_ttl
from .providers import yahoo
from .universe import SEED

log = logging.getLogger("openview.services")

INTRADAY = {"1m", "5m", "15m", "1h", "4h"}
SCREENER_KEY = "screener:snapshot"
SCREENER_TTL = 6 * 3600


# ------------------------------------------------------------------ quotes
def _read_quotes(symbols: list[str]) -> dict[str, tuple[dict, int, int]]:
    keys = [f"q:{s.upper()}" for s in symbols]
    if not keys:
        return {}
    rows = get_db().query(f"SELECT key,value,fetched_at,ttl FROM cache WHERE key IN ({','.join('?' * len(keys))})", keys)
    out = {}
    for r in rows:
        try:
            out[r["key"][2:]] = (json.loads(r["value"]), r["fetched_at"], r["ttl"])
        except ValueError:
            pass
    return out


def _write_quotes(quotes: list[dict], ttl: int) -> None:
    t = now()
    get_db().transaction([
        ("INSERT INTO cache(key,value,fetched_at,ttl) VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET "
         "value=excluded.value,fetched_at=excluded.fetched_at,ttl=excluded.ttl",
         (f"q:{q['symbol'].upper()}", json.dumps(q), t, ttl))
        for q in quotes
    ])


_quote_inflight: dict[tuple[str, ...], asyncio.Task] = {}


async def _fetch_and_store_quotes(need: list[str], ttl: int) -> list[dict]:
    got = await yahoo.quotes(need)
    await asyncio.to_thread(_write_quotes, got, ttl)
    return got


async def _batch_refresh(need: list[str], ttl: int) -> list[dict]:
    """One de-duplicated, shielded yfinance batch call for `need` (concurrent callers share it; a caller that gives up
    waiting does not cancel it, so the cache still gets filled)."""
    k = tuple(sorted(need))
    task = _quote_inflight.get(k)
    if task is None or task.done():
        async def run() -> list[dict]:
            try:
                return await _fetch_and_store_quotes(need, ttl)
            finally:
                _quote_inflight.pop(k, None)

        task = asyncio.ensure_future(run())
        task.add_done_callback(lambda t: t.cancelled() or t.exception())
        _quote_inflight[k] = task
    return await asyncio.shield(task)


async def get_quotes(symbols: list[str], force: bool = False, inline_timeout: float = INLINE_TIMEOUT) -> tuple[list[dict], bool]:
    """Per-symbol cached quotes. Missing/expired symbols are refreshed INLINE in one batched yfinance call; the
    result is flagged stale only if that refresh failed (or took longer than `inline_timeout` while stale values
    were available, in which case it keeps running in the background and fills the cache)."""
    symbols = list(dict.fromkeys(s.strip().upper() for s in symbols if s.strip()))
    cached = await asyncio.to_thread(_read_quotes, symbols)
    ttl = quote_ttl()
    t = now()
    fresh: dict[str, dict] = {}
    need: list[str] = []
    for s in symbols:
        hit = cached.get(s)
        if hit and not force and t - hit[1] < hit[2]:
            fresh[s] = hit[0]
        else:
            need.append(s)
    stale = False
    if need:
        have_all_stale = all(s in cached for s in need)
        try:
            if have_all_stale:
                got = await asyncio.wait_for(_batch_refresh(need, ttl), inline_timeout)
            else:
                got = await _batch_refresh(need, ttl)  # something is missing entirely: must wait for upstream
            for q in got:
                fresh[q["symbol"].upper()] = q
        except asyncio.CancelledError:
            raise
        except (UpstreamError, asyncio.TimeoutError, Exception) as e:  # noqa: BLE001
            if not any(s in cached for s in need) and not fresh:
                if isinstance(e, UpstreamError):
                    raise
                raise UpstreamError(f"{type(e).__name__}: {e}") from e
            log.warning("quote refresh failed/slow, serving stale: %s", e)
        for s in need:
            if s not in fresh and s in cached:
                fresh[s] = cached[s][0]
                stale = True
    return [fresh[s] for s in symbols if s in fresh], stale


# ------------------------------------------------------------------ candles
async def get_candles(symbol: str, interval: str, rng: str, force: bool = False) -> tuple[list[dict], bool]:
    ttl = 60 if interval in INTRADAY else 6 * 3600
    return await swr(f"c:{symbol.upper()}:{interval}:{rng}", ttl, lambda: yahoo.candles(symbol, interval, rng), force)


async def get_spark(symbols: list[str]) -> tuple[dict[str, list[float]], bool]:
    key = "spark:" + ",".join(sorted(symbols))

    async def fetch() -> dict[str, list[float]]:
        out = await yahoo.spark(symbols)
        if not out:
            raise UpstreamError("spark: no daily bars returned")  # never cache an empty result for 15 min
        return out

    return await swr(key, 900, fetch)


# ------------------------------------------------------------------ universe
def universe_rows(active_only: bool = True) -> list[dict]:
    db = get_db()
    if db.get_pref_sync("_universe_seeded") is None:
        db.transaction([("INSERT OR IGNORE INTO universe(symbol,name,sector,active) VALUES(?,?,?,1)", s) for s in SEED])
        db.set_pref_sync("_universe_seeded", True)
    return db.query("SELECT symbol,name,sector,active FROM universe" + (" WHERE active=1" if active_only else "") + " ORDER BY sector,symbol")


# ------------------------------------------------------------------ screener
def compute_row(symbol: str, name: str, sector: str, bars: list[dict], quote: dict | None) -> dict | None:
    if not bars:
        return None
    closes = [b["c"] for b in bars]
    highs = [b["h"] for b in bars]
    vols = [b["v"] for b in bars]
    q = quote or {}
    price = q.get("price") if q.get("price") is not None else closes[-1]
    change_pct = q.get("changePct")
    if change_pct is None and len(closes) > 1:
        change_pct = ind.pct_diff(closes[-1], closes[-2])
    sma50, sma200 = ind.sma(closes, 50), ind.sma(closes, 200)
    return {
        "symbol": symbol, "name": q.get("name") or name, "sector": sector,
        "price": price, "changePct": change_pct,
        "marketCap": q.get("marketCap"), "pe": q.get("pe"), "forwardPe": q.get("forwardPe"),
        "rsi14": ind.rsi(closes, 14), "sma50": sma50, "sma200": sma200,
        "priceVsSma50Pct": ind.pct_diff(price, sma50), "priceVsSma200Pct": ind.pct_diff(price, sma200),
        "relVolume": ind.rel_volume(vols, 30),
        "pctFrom52wHigh": ind.pct_from_high([price], highs[-252:]) if price else None,
    }


async def build_screener() -> dict[str, Any]:
    uni = await asyncio.to_thread(universe_rows)
    symbols = [u["symbol"] for u in uni]
    bars = await yahoo.daily_bulk(symbols, period="1y", interval="1d")
    if not bars:
        raise UpstreamError("screener: no daily bars available")
    try:
        quotes, _ = await get_quotes(symbols)
    except UpstreamError:
        quotes = []
    qmap = {q["symbol"].upper(): q for q in quotes}
    rows = []
    for u in uni:
        r = compute_row(u["symbol"], u["name"] or u["symbol"], u["sector"] or "Other", bars.get(u["symbol"], []), qmap.get(u["symbol"].upper()))
        if r:
            rows.append(r)
    log.info("screener built: %d/%d symbols", len(rows), len(symbols))
    return {"rows": rows, "updatedAt": now()}


async def get_screener(force: bool = False) -> tuple[dict, bool]:
    return await swr(SCREENER_KEY, SCREENER_TTL, build_screener, force)


# ------------------------------------------------------------------ background warmer
def dashboard_symbols() -> tuple[list[str], list[str]]:
    """(quote symbols, spark symbols) the dashboard needs: indices, macro, yields, movers universe, watchlists."""
    from .routers import market as m  # local import: routers import services

    idx = [s for s, _ in m.INDICES]
    macro = ["DX-Y.NYB", "^VIX", "BTC-USD"]
    yields = [s for _, s in m.YIELDS]
    db = get_db()
    extra: list[str] = []
    try:
        extra += [r["symbol"] for r in db.query("SELECT symbol FROM watchlist")]
    except Exception:  # noqa: BLE001 - table may be gone after the multi-watchlist migration
        pass
    try:
        for r in db.query("SELECT symbols FROM watchlists"):
            extra += [str(x) for x in json.loads(r["symbols"] or "[]")]
    except Exception:  # noqa: BLE001
        pass
    uni = [u["symbol"] for u in universe_rows()]
    quotes = list(dict.fromkeys(idx + macro + yields + uni + extra))
    return quotes, idx + macro


async def warm_once() -> None:
    quotes, spark = await asyncio.to_thread(dashboard_symbols)
    await get_quotes(quotes)
    await get_spark(spark)


async def warm_worker() -> None:
    """Keep the dashboard universe warm (30s in market hours, 5 min otherwise) so the first visitor after idle is fast."""
    from .market import us_market_open

    await asyncio.sleep(3)
    while True:
        try:
            await warm_once()
        except asyncio.CancelledError:
            raise
        except Exception as e:  # noqa: BLE001
            log.warning("warmer cycle failed: %s", e)
        await asyncio.sleep(30 if us_market_open() else 300)
