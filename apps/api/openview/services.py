"""Application services: cached quotes/candles/spark/ribbon built on the provider router (+ screener, owned elsewhere)."""
from __future__ import annotations

import asyncio
import json
import logging
import random
from typing import Any

from . import indicators as ind
from .cache import INLINE_TIMEOUT, UpstreamError, swr, swr_ex
from .db import get_db, now
from .market import session_for, us_session
from .providers import market_router, yahoo
from .universe import SEED

log = logging.getLogger("openview.services")

INTRADAY = {"1m", "5m", "15m", "1h", "4h"}


# ------------------------------------------------------------------ quotes
def quote_ttl_for(symbol: str) -> int:
    """Per-symbol quote TTL: 20s while its market trades (crypto and open futures included), 30s in US pre/after-hours,
    5 min when closed."""
    ses = session_for(symbol)
    if ses == "regular":
        return 20
    return 30 if ses in ("pre", "after") else 300


def _read_quotes(symbols: list[str]) -> dict[str, tuple[dict, int, int]]:
    keys = [f"q:{s.upper()}" for s in symbols]
    if not keys:
        return {}
    rows = get_db().query(f"SELECT key,value,fetched_at,ttl FROM cache WHERE key IN ({','.join('?' * len(keys))})", keys)
    out = {}
    for r in rows:
        try:
            q = json.loads(r["value"])
        except ValueError:
            continue
        if isinstance(q, dict):
            _upgrade_legacy_quote(q, r["key"][2:], r["fetched_at"])
        out[r["key"][2:]] = (q, r["fetched_at"], r["ttl"])
    return out


def _upgrade_legacy_quote(q: dict, symbol: str, fetched_at: int) -> None:
    """Quotes cached by pre-v4 code lack the freshness fields; fill them in place so every consumer can rely on them."""
    from .freshness import iso

    q.setdefault("source", "yahoo")
    q.setdefault("session", session_for(q.get("symbol") or symbol))
    q.setdefault("asOf", iso(fetched_at))


def _write_quotes(quotes: list[dict]) -> None:
    t = now()
    get_db().transaction([
        ("INSERT INTO cache(key,value,fetched_at,ttl) VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET "
         "value=excluded.value,fetched_at=excluded.fetched_at,ttl=excluded.ttl",
         (f"q:{q['symbol'].upper()}", json.dumps(q), t, quote_ttl_for(q["symbol"])))
        for q in quotes
    ])


_quote_inflight: dict[tuple[str, ...], asyncio.Task] = {}


async def _fetch_and_store_quotes(need: list[str], overlay: bool) -> list[dict]:
    got = await market_router.get_quotes(need, overlay=overlay)
    await asyncio.to_thread(_write_quotes, got)
    return got


async def _batch_refresh(need: list[str], overlay: bool = True) -> list[dict]:
    """One de-duplicated, shielded provider-router batch call for `need` (concurrent callers share it; a caller that
    gives up waiting does not cancel it, so the cache still gets filled)."""
    k = tuple(sorted(need))
    task = _quote_inflight.get(k)
    if task is None or task.done():
        async def run() -> list[dict]:
            try:
                return await _fetch_and_store_quotes(need, overlay)
            finally:
                _quote_inflight.pop(k, None)

        task = asyncio.ensure_future(run())
        task.add_done_callback(lambda t: t.cancelled() or t.exception())
        _quote_inflight[k] = task
    return await asyncio.shield(task)


async def get_quotes(symbols: list[str], force: bool = False, inline_timeout: float = INLINE_TIMEOUT,
                     overlay: bool = True) -> tuple[list[dict], bool]:
    """Per-symbol cached quotes. Missing/expired symbols are refreshed INLINE in one batched router call; the
    result is flagged stale only if that refresh failed (or took longer than `inline_timeout` while stale values
    were available, in which case it keeps running in the background and fills the cache). On total failure the
    SQLite copy is served with stale=True; with no copy at all the UpstreamError (HTTP 503) propagates."""
    symbols = list(dict.fromkeys(s.strip().upper() for s in symbols if s.strip()))
    cached = await asyncio.to_thread(_read_quotes, symbols)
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
                got = await asyncio.wait_for(_batch_refresh(need, overlay), inline_timeout)
            else:
                got = await _batch_refresh(need, overlay)  # something is missing entirely: must wait for upstream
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
def candle_ttl(symbol: str, interval: str) -> int:
    ses = session_for(symbol)
    if interval in INTRADAY:
        return 60 if ses != "closed" else 120
    return 300 if ses != "closed" else 3600


async def _reconcile_candles(symbol: str, interval: str, candles: list[dict]) -> list[dict]:
    """Newest daily/weekly/monthly bar must agree with the live regular-session quote (Yahoo may omit or lag the latest
    session). Uses the per-symbol quote cache (no extra upstream call while a fresh quote exists); never fails the request."""
    if interval not in market_router.RECONCILE_INTERVALS or not candles:
        return candles
    try:
        qs, qstale = await get_quotes([symbol])
    except asyncio.CancelledError:
        raise
    except Exception as e:  # noqa: BLE001
        log.info("candle reconcile skipped for %s: %s", symbol, e)
        return candles
    if qstale or not qs:
        return candles  # an old cached quote must not rewrite a newer bar
    return market_router.reconcile_with_quote(symbol, interval, candles, qs[0])


async def get_candles_full(symbol: str, interval: str, rng: str, force: bool = False, prepost: bool = False,
                           reconcile: bool = True) -> dict[str, Any]:
    """{candles, source, stale, fetchedAt}. Cached per (symbol, interval, range, prepost); on total failure the cached
    copy is served with stale=True, else UpstreamError (503). `reconcile` patches/appends the newest 1d/1w/1mo bar from
    the cached live quote on every read (the cached candles themselves are never mutated)."""
    s = symbol.upper()
    pp = bool(prepost) and interval in INTRADAY
    key = f"c:{s}:{interval}:{rng}" + (":pp" if pp else "")

    async def fetch() -> dict[str, Any]:
        data, source = await market_router.get_candles(s, interval, rng, pp)
        return {"candles": data, "source": source}

    value, stale, fetched = await swr_ex(key, candle_ttl(s, interval), fetch, force)
    if isinstance(value, list):  # entries written before v4
        value = {"candles": value, "source": "yahoo"}
    candles = value["candles"]
    if reconcile:
        candles = await _reconcile_candles(s, interval, candles)
    return {"candles": candles, "source": value.get("source", "yahoo"), "stale": stale, "fetchedAt": fetched}


async def get_candles(symbol: str, interval: str, rng: str, force: bool = False, reconcile: bool = False) -> tuple[list[dict], bool]:
    """Internal bulk callers (screener, portfolio, research) read raw bars; pass reconcile=True for user-facing charts."""
    r = await get_candles_full(symbol, interval, rng, force, reconcile=reconcile)
    return r["candles"], r["stale"]


async def get_spark(symbols: list[str]) -> tuple[dict[str, list[float]], bool]:
    key = "spark:" + ",".join(sorted(symbols))

    async def fetch() -> dict[str, list[float]]:
        out = await yahoo.spark(symbols)
        if not out:
            raise UpstreamError("spark: no daily bars returned")  # never cache an empty result for 15 min
        return out

    return await swr(key, 900, fetch)


# ------------------------------------------------------------------ ribbon
RIBBON = [  # key, label, cash symbol, future symbol
    ("spx", "S&P 500", "^GSPC", "ES=F"), ("ndx", "Nasdaq 100", "^NDX", "NQ=F"), ("dji", "Dow", "^DJI", "YM=F"),
    ("rut", "Russell 2000", "^RUT", "RTY=F"), ("ftse", "FTSE 100", "^FTSE", None), ("n225", "Nikkei 225", "^N225", "NIY=F"),
    ("dax", "DAX", "^GDAXI", None), ("vix", "VIX", "^VIX", None), ("btc", "Bitcoin", "BTC-USD", "BTC=F"),
]
RIBBON_COMMODITIES = [("GC=F", "Gold"), ("CL=F", "WTI crude"), ("ZN=F", "10Y note"), ("DX-Y.NYB", "Dollar index")]
RIBBON_KEY = "ribbon:v1"
RIBBON_SPARK_KEY = "ribbon:spark"


def ribbon_symbols() -> list[str]:
    out = [s for _, _, c, f in RIBBON for s in (c, f) if s] + [s for s, _ in RIBBON_COMMODITIES]
    return list(dict.fromkeys(out))


def _ribbon_ttl() -> int:
    return 30 if us_session() != "closed" else 60


async def build_ribbon() -> dict[str, Any]:
    syms = ribbon_symbols()
    qs, stale = await get_quotes(syms)
    q = {x["symbol"].upper(): x for x in qs}
    try:
        # sparks are decorative: never make the ribbon wait for (or be flagged stale by) a slow spark refresh
        spark, _sp_stale, _ = await swr_ex(RIBBON_SPARK_KEY, 120, lambda: market_router.get_sparks(syms), inline_timeout=0.75)
    except UpstreamError as e:
        log.info("ribbon sparks unavailable: %s", e)
        spark = {}

    def leg(sym: str | None) -> dict[str, Any] | None:
        if not sym or sym not in q:
            return None
        return {"symbol": sym, "quote": q[sym], "spark": spark.get(sym, [])}

    items = []
    for key, label, cash, fut in RIBBON:
        c = leg(cash)
        if c:
            items.append({"key": key, "label": label, "cash": c, "future": leg(fut)})
    commodities = [{"symbol": s, "name": n, **leg(s)} for s, n in RIBBON_COMMODITIES if leg(s)]
    if not items and not commodities:
        raise UpstreamError("ribbon: no quotes available")
    srcs = {x.get("source") or "yahoo" for x in qs}
    return {"items": items, "commodities": commodities, "stale": stale,
            "_source": srcs.pop() if len(srcs) == 1 else "mixed", "_asOf": min((_iso_ts(x["asOf"]) for x in qs if x.get("asOf")), default=now())}


def _iso_ts(v: str) -> int:
    from datetime import datetime

    try:
        return int(datetime.fromisoformat(v.replace("Z", "+00:00")).timestamp())
    except ValueError:
        return now()


async def get_ribbon(force: bool = False) -> dict[str, Any]:
    """Cached 30s (market) / 60s (closed) SWR payload incl. freshness meta."""
    from .freshness import meta

    payload, stale, _ = await swr_ex(RIBBON_KEY, _ribbon_ttl(), build_ribbon, force, inline_timeout=10.0)
    body = {k: v for k, v in payload.items() if not k.startswith("_")}
    body["stale"] = bool(payload.get("stale") or stale)
    return {**body, **meta(payload.get("_source", "mixed"), as_of=payload.get("_asOf"), session=us_session(), stale=body["stale"])}


# ------------------------------------------------------------------ universe
def universe_rows(active_only: bool = True) -> list[dict]:
    db = get_db()
    if db.get_pref_sync("_universe_seeded") is None:
        db.transaction([("INSERT OR IGNORE INTO universe(symbol,name,sector,active) VALUES(?,?,?,1)", s) for s in SEED])
        db.set_pref_sync("_universe_seeded", True)
    return db.query("SELECT symbol,name,sector,active FROM universe" + (" WHERE active=1" if active_only else "") + " ORDER BY sector,symbol")


# ------------------------------------------------------------------ screener (moved to screener_build.py)
_MOVED = frozenset({"SCREENER_KEY", "SCREENER_TTL", "compute_row", "build_screener", "get_screener"})


def __getattr__(name: str) -> Any:  # PEP 562: lazy re-exports (screener_build imports this module, so no import-time cycle)
    if name in _MOVED:
        from . import screener_build

        return getattr(screener_build, name)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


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
    await get_quotes(quotes, overlay=False)
    await get_spark(spark)


def tracked_symbols() -> list[str]:
    """Union of every watchlist (legacy table + named lists) and the portfolio."""
    db = get_db()
    out: list[str] = []
    for sql, col in (("SELECT symbol FROM watchlist", "symbol"), ("SELECT symbol FROM portfolio", "symbol")):
        try:
            out += [str(r[col]).upper() for r in db.query(sql)]
        except Exception:  # noqa: BLE001 - table may not exist
            pass
    try:
        for r in db.query("SELECT symbols FROM watchlists"):
            out += [str(x).upper() for x in json.loads(r["symbols"] or "[]")]
    except Exception:  # noqa: BLE001
        pass
    return list(dict.fromkeys(out))


def _jitter(seconds: float) -> float:
    return seconds * (0.9 + random.random() * 0.2)


async def _loop(name: str, first_delay: float, interval, job) -> None:
    await asyncio.sleep(first_delay)
    while True:
        try:
            await job()
        except asyncio.CancelledError:
            raise
        except Exception as e:  # noqa: BLE001  (a cooling-down Yahoo is normal; never crash the worker)
            log.warning("warmer %s failed: %s", name, e)
        await asyncio.sleep(_jitter(interval() if callable(interval) else interval))


async def _call_optional_warm(module: str) -> None:
    import importlib

    try:
        mod = importlib.import_module(f"openview.providers.{module}")
        fn = mod.warm
    except (ImportError, AttributeError) as e:
        log.info("warmer: %s.warm unavailable: %s", module, e)
        return
    await fn()


async def warm_worker() -> None:
    """Staggered background warmers (jittered, so they never fire together):
    ribbon + indices/futures 30s in US pre/regular/after (60s otherwise) - watchlists + portfolio 45s - screener
    universe quotes 10 min (no Finnhub overlay) - dashboard sparks 15 min - polymarket 3 min - FRED 6h."""
    def tick() -> float:
        return 30 if us_session() != "closed" else 60

    async def ribbon() -> None:
        await get_ribbon()

    async def dash() -> None:
        quotes, spark = await asyncio.to_thread(dashboard_symbols)
        idx = [s for s in quotes if s.startswith("^") or s.endswith(("=F", "=X", "-USD"))]
        await get_quotes(idx)
        await get_spark(spark)

    async def tracked() -> None:
        syms = await asyncio.to_thread(tracked_symbols)
        if syms:
            await get_quotes(syms)

    async def universe() -> None:
        await get_quotes([u["symbol"] for u in await asyncio.to_thread(universe_rows)], overlay=False)

    await asyncio.gather(
        _loop("ribbon", 3, tick, ribbon),
        _loop("indices", 8, tick, dash),
        _loop("tracked", 14, 45, tracked),
        _loop("universe", 25, 600, universe),
        _loop("polymarket", 40, 180, lambda: _call_optional_warm("polymarket_compute")),
        _loop("fred", 55, 6 * 3600, lambda: _call_optional_warm("fred_macro")),
    )
