"""Application services: cached quotes/candles/spark/screener built on providers."""
from __future__ import annotations

import asyncio
import json
import logging
from typing import Any

from . import indicators as ind
from .cache import UpstreamError, swr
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


async def get_quotes(symbols: list[str], force: bool = False) -> tuple[list[dict], bool]:
    """Per-symbol cached quotes. Missing/expired are batch-fetched; on upstream failure stale values are served."""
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
        try:
            got = await yahoo.quotes(need)
            await asyncio.to_thread(_write_quotes, got, ttl)
            for q in got:
                fresh[q["symbol"].upper()] = q
        except UpstreamError:
            if not any(s in cached for s in need) and not fresh:
                raise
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
    return await swr(key, 900, lambda: yahoo.spark(symbols))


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
