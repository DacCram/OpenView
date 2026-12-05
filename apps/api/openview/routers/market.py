from __future__ import annotations

import asyncio
import re
from datetime import datetime
from typing import Any

from fastapi import APIRouter, HTTPException, Query

from .. import __version__, services
from ..cache import UpstreamError, swr, swr_ex
from ..config import settings
from ..db import get_db, now
from ..freshness import iso, meta, with_meta
from ..market import session_for, us_session
from ..providers import edgar, market_router, news as news_provider, yahoo
from ..ws import hub

router = APIRouter()

SYMBOL_RE = re.compile(r"^[A-Za-z0-9.\-^=]{1,15}$")
INTERVALS = list(yahoo.INTERVAL_MAP)
INDICES = [("^GSPC", "S&P 500"), ("^IXIC", "Nasdaq Composite"), ("^NDX", "Nasdaq 100"), ("^FTSE", "FTSE 100"),
           ("^N225", "Nikkei 225"), ("^GDAXI", "DAX"), ("^FCHI", "CAC 40"), ("^RUT", "Russell 2000")]
YIELDS = [("3M", "^IRX"), ("5Y", "^FVX"), ("10Y", "^TNX"), ("30Y", "^TYX")]


def sym(s: str) -> str:
    if not SYMBOL_RE.match(s):
        raise HTTPException(400, f"invalid symbol: {s}")
    return s.upper()


@router.get("/health")
async def health() -> dict[str, Any]:
    ok = True
    try:
        await get_db().aquery("SELECT 1")
    except Exception:  # noqa: BLE001
        ok = False
    return {"status": "ok", "version": __version__, "time": now(), "db": ok,
            "finnhub": bool(settings.finnhub_api_key), "finnhubWs": hub.finnhub.status,
            "notifiers": settings.notifiers, "providers": market_router.providers_health()}


def quotes_meta(qs: list[dict[str, Any]], stale: bool, default_symbol: str = "SPY") -> dict[str, Any]:
    """Freshness block for a set of quotes: source = the single provider or "mixed"; asOf = the OLDEST quote's fetch time."""
    srcs = {q.get("source") for q in qs if q.get("source")}
    source = next(iter(srcs)) if len(srcs) == 1 else "mixed" if srcs else "yahoo"
    stamps = []
    for q in qs:
        try:
            stamps.append(int(datetime.fromisoformat(str(q["asOf"]).replace("Z", "+00:00")).timestamp()))
        except (KeyError, ValueError):
            pass
    sym = qs[0]["symbol"] if len(qs) == 1 else default_symbol
    return meta(source, as_of=min(stamps) if stamps else None, session=session_for(sym), stale=stale)


@router.get("/quotes")
async def quotes(symbols: str = Query(..., min_length=1), refresh: int = 0) -> dict[str, Any]:
    syms = [sym(s) for s in symbols.split(",") if s.strip()][:100]
    qs, stale = await services.get_quotes(syms, bool(refresh))
    return {"quotes": qs, **quotes_meta(qs, stale)}


@router.get("/quote/{symbol}")
async def quote(symbol: str, refresh: int = 0) -> dict[str, Any]:
    s = sym(symbol)
    async def prof() -> dict[str, Any]:
        try:
            p, _ = await swr(f"profile:{s}", 86400, lambda: yahoo.profile(s))
            return p
        except Exception:  # noqa: BLE001
            return {}
    (qs, stale), p = await asyncio.gather(services.get_quotes([s], bool(refresh)), prof())
    if not qs:
        raise UpstreamError(f"no quote for {s}", 404)
    out = dict(qs[0])
    for k in ("description", "sector", "industry"):
        if p.get(k):
            out[k] = p[k]
    return {**out, **quotes_meta(qs[:1], stale)}


@router.get("/candles/{symbol}")
async def candles(symbol: str, interval: str = "1d", range: str = "1y", prepost: int = 0, refresh: int = 0) -> dict[str, Any]:
    s = sym(symbol)
    if interval not in INTERVALS:
        raise HTTPException(400, f"interval must be one of {INTERVALS}")
    if range not in yahoo.RANGES:
        raise HTTPException(400, f"range must be one of {yahoo.RANGES}")
    r = await services.get_candles_full(s, interval, range, bool(refresh), bool(prepost))
    return {"symbol": s, "interval": interval, "candles": r["candles"],
            **meta(r["source"], as_of=r["fetchedAt"], session=session_for(s), stale=r["stale"])}


@router.get("/ribbon")
async def ribbon(refresh: int = 0) -> dict[str, Any]:
    return await services.get_ribbon(bool(refresh))


@router.get("/search")
async def search(q: str = Query("", max_length=60)) -> dict[str, Any]:
    q = q.strip()
    if not q:
        return {"results": []}
    data, stale = await swr(f"search:{q.lower()}", 3600, lambda: yahoo.search(q))
    return {"results": data, "stale": stale}


@router.get("/news")
async def news(scope: str = "market", symbol: str | None = None, refresh: int = 0) -> dict[str, Any]:
    if symbol:
        syms: list[str] | None = [sym(symbol)]
        key = f"news:sym:{syms[0]}"
    elif scope == "watchlist":
        rows = await get_db().aquery("SELECT symbol FROM watchlist ORDER BY position")
        syms = [r["symbol"] for r in rows][:10]
        key = "news:wl:" + ",".join(syms)
    elif scope == "market":
        syms, key = None, "news:market"
    else:
        raise HTTPException(400, "scope must be market or watchlist")
    known = {u["symbol"] for u in services.universe_rows()} if syms is None else None
    items, stale, fetched = await swr_ex(key, 600, lambda: news_provider.fetch_news(syms, known), bool(refresh))
    if not items:
        raise UpstreamError("no news available from any feed")
    return {"items": items, **meta("mixed", as_of=fetched, session=us_session(), stale=stale)}


@router.get("/fundamentals/{symbol}")
async def fundamentals(symbol: str, refresh: int = 0) -> dict[str, Any]:
    s = sym(symbol)

    async def fetch() -> dict[str, Any]:
        try:
            p = await yahoo.profile(s)
            metrics = {k: v for k, v in p["metrics"].items() if v is not None}
            if metrics:
                return {"symbol": s, "source": "yfinance", "metrics": metrics}
        except UpstreamError:
            pass
        return {"symbol": s, "source": "edgar", "metrics": await edgar.fundamentals(s)}

    data, stale = await swr(f"fund:{s}", 86400, fetch, bool(refresh))
    return {**data, "stale": stale}


@router.get("/dashboard")
async def dashboard() -> dict[str, Any]:
    uni = [u["symbol"] for u in await asyncio.to_thread(services.universe_rows)]
    idx_syms = [s for s, _ in INDICES]
    macro_syms = ["DX-Y.NYB", "^VIX", "BTC-USD"]
    yield_syms = [s for _, s in YIELDS]
    (qs, st1), (mv, st2) = await asyncio.gather(
        services.get_quotes(idx_syms + macro_syms + yield_syms),
        services.get_quotes(uni),
    )
    try:
        spark, st3 = await services.get_spark(idx_syms + macro_syms)
    except UpstreamError:
        spark, st3 = {}, True
    q = {x["symbol"].upper(): x for x in qs}
    indices = [{"symbol": s, "name": n, "quote": q[s], "spark": spark.get(s, [])} for s, n in INDICES if s in q]
    gspc = next((i for i in indices if i["symbol"] == "^GSPC"), indices[0] if indices else None)
    eq = [x for x in mv if x.get("changePct") is not None and not x["symbol"].endswith("-USD")]
    hero = {
        "symbol": gspc["symbol"] if gspc else None, "name": gspc["name"] if gspc else None,
        "quote": gspc["quote"] if gspc else None, "spark": gspc["spark"] if gspc else [],
        "breadth": {"advancers": sum(1 for x in eq if x["changePct"] > 0), "decliners": sum(1 for x in eq if x["changePct"] < 0)},
    }
    macro: dict[str, Any] = {}
    for key, s in (("dxy", "DX-Y.NYB"), ("vix", "^VIX")):
        macro[key] = {"symbol": s, "quote": q.get(s), "spark": spark.get(s, [])}
    macro["btc"] = {"quote": q.get("BTC-USD"), "spark": spark.get("BTC-USD", [])}
    curve = [{"tenor": t, "symbol": s, "yield": q[s]["price"], "change": q[s].get("change")} for t, s in YIELDS if s in q]
    by = sorted(eq, key=lambda x: x["changePct"], reverse=True)
    movers = {
        "gainers": [x for x in by if x["changePct"] > 0][:8],
        "losers": [x for x in reversed(by) if x["changePct"] < 0][:8],
        "active": sorted(eq, key=lambda x: x.get("volume") or 0, reverse=True)[:8],
    }
    return {"indices": indices, "hero": hero, "macro": macro, "yieldCurve": curve, "movers": movers,
            **quotes_meta(qs + mv, bool(st1 or st2 or st3))}
