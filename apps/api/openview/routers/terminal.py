"""Drawings, profile and compare routes (v2 terminal)."""
from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request

from .. import services
from ..cache import UpstreamError, cache_get, cache_set, swr
from ..config import redact, settings
from ..db import get_db, now
from ..providers import finnhub, yahoo

log = logging.getLogger("openview.terminal")
router = APIRouter()

DRAWINGS_MAX_BYTES = 512 * 1024
DRAWINGS_BODY_MAX = 4 * DRAWINGS_MAX_BYTES  # outer request cap; JSON escaping can inflate the inner string
SYMBOL_RE = re.compile(r"^[A-Za-z0-9^.\-=]{1,20}$")
PROFILE_TTL_FINNHUB = 7 * 86400
PROFILE_TTL_YF = 86400
PROFILE_TTL_DEGRADED = 3600  # Finnhub was expected to answer but failed
PROFILE_TTL_EMPTY = 600
COMPARE_MAX = 6


def _sym(s: str) -> str:
    s = s.strip()
    if not SYMBOL_RE.match(s):
        raise HTTPException(400, f"invalid symbol: {s[:30]}")
    return s.upper()


# ------------------------------------------------------------------ drawings
@router.get("/drawings/{symbol}")
async def get_drawings(symbol: str) -> dict[str, Any]:
    s = _sym(symbol)
    rows = await get_db().aquery("SELECT json, updatedAt FROM drawings WHERE symbol=?", (s,))
    if not rows:
        return {"symbol": s, "json": None, "updatedAt": None}
    return {"symbol": s, "json": rows[0]["json"], "updatedAt": rows[0]["updatedAt"]}


@router.put("/drawings/{symbol}")
async def put_drawings(symbol: str, request: Request) -> dict[str, Any]:
    s = _sym(symbol)
    try:
        declared = int(request.headers.get("content-length") or 0)
    except ValueError:
        declared = 0
    if declared > DRAWINGS_BODY_MAX:
        raise HTTPException(413, f"drawings payload exceeds {DRAWINGS_MAX_BYTES // 1024}KB")
    raw = await request.body()
    if len(raw) > DRAWINGS_BODY_MAX:
        raise HTTPException(413, f"drawings payload exceeds {DRAWINGS_MAX_BYTES // 1024}KB")
    try:
        body = json.loads(raw)
    except ValueError:
        raise HTTPException(422, "body must be JSON {json: string}") from None
    payload = body.get("json") if isinstance(body, dict) else None
    if not isinstance(payload, str):
        raise HTTPException(422, "json: must be a string containing the exported drawings JSON")
    if len(payload.encode("utf-8")) > DRAWINGS_MAX_BYTES:
        raise HTTPException(413, f"drawings payload exceeds {DRAWINGS_MAX_BYTES // 1024}KB")
    try:
        json.loads(payload)
    except ValueError:
        raise HTTPException(422, "json: not valid JSON") from None
    t = now()
    await get_db().aexecute(
        "INSERT INTO drawings(symbol,json,updatedAt) VALUES(?,?,?) "
        "ON CONFLICT(symbol) DO UPDATE SET json=excluded.json, updatedAt=excluded.updatedAt",
        (s, payload, t),
    )
    return {"ok": True, "updatedAt": t}


@router.delete("/drawings/{symbol}")
async def delete_drawings(symbol: str) -> dict[str, Any]:
    await get_db().aexecute("DELETE FROM drawings WHERE symbol=?", (_sym(symbol),))
    return {"ok": True}


# ------------------------------------------------------------------ profile
def _blank_profile(symbol: str) -> dict[str, Any]:
    return {
        "symbol": symbol, "name": None, "logo": None, "sector": None, "industry": None, "exchange": None,
        "country": None, "weburl": None, "currency": None, "marketCap": None, "ipo": None, "description": None,
        "source": "yfinance",
    }


async def _yf_bits(symbol: str) -> tuple[dict[str, Any], dict[str, Any]]:
    """(yfinance info, quote), each {} on failure. Shares cache entries with /api/quote."""
    async def info() -> dict[str, Any]:
        try:
            p, _ = await swr(f"profile:{symbol}", 86400, lambda: yahoo.profile(symbol))
            return p or {}
        except Exception:  # noqa: BLE001
            return {}

    async def quote() -> dict[str, Any]:
        try:
            qs, _ = await services.get_quotes([symbol])
            return qs[0] if qs else {}
        except Exception:  # noqa: BLE001
            return {}

    i, q = await asyncio.gather(info(), quote())
    return i, q


async def build_profile(symbol: str) -> tuple[dict[str, Any], int]:
    """Never raises. Returns (profile, cache ttl seconds)."""
    out = _blank_profile(symbol)
    fh_expected = bool(settings.finnhub_api_key) and finnhub.is_us_equity(symbol)

    async def fh_call() -> dict[str, Any] | None:
        if not fh_expected:
            return None
        return await finnhub.fetch_profile(symbol)

    fh_res, yf_res = await asyncio.gather(fh_call(), _yf_bits(symbol), return_exceptions=True)
    fh_failed = False
    fh: dict[str, Any] | None = None
    if isinstance(fh_res, BaseException):
        if isinstance(fh_res, asyncio.CancelledError):
            raise fh_res
        fh_failed = True
        log.warning("finnhub profile %s failed: %s", symbol, redact(f"{type(fh_res).__name__}: {fh_res}"))
    else:
        fh = fh_res
    info, quote = ({}, {}) if isinstance(yf_res, BaseException) else yf_res
    metrics = info.get("metrics") or {}

    if fh:
        out.update({k: v for k, v in fh.items() if k != "symbol" and v is not None})
        out["source"] = "finnhub"
    qname = quote.get("name")
    fallback = {
        "name": qname if qname and qname != symbol else None,
        "currency": quote.get("currency"),
        "marketCap": quote.get("marketCap") if quote.get("marketCap") is not None else metrics.get("marketCap"),
        "sector": info.get("sector"),
        "industry": info.get("industry"),
        "description": info.get("description"),
    }
    for k, v in fallback.items():
        if out.get(k) is None and v is not None:
            out[k] = v
    if out["name"] is None and qname:
        out["name"] = qname

    if fh:
        ttl = PROFILE_TTL_FINNHUB
    elif fh_failed:
        ttl = PROFILE_TTL_DEGRADED
    elif out["name"] is not None or out["description"] is not None:
        ttl = PROFILE_TTL_YF
    else:
        ttl = PROFILE_TTL_EMPTY
    return out, ttl


_profile_inflight: dict[str, asyncio.Task] = {}


async def _profile_refresh(key: str, symbol: str, previous: dict[str, Any] | None) -> dict[str, Any]:
    task = _profile_inflight.get(key)
    if task is None or task.done():
        async def run() -> dict[str, Any]:
            try:
                value, ttl = await build_profile(symbol)
                if previous and previous.get("source") == "finnhub" and value["source"] != "finnhub":
                    # transient Finnhub failure: keep the richer cached object, retry soon
                    await cache_set(key, previous, PROFILE_TTL_DEGRADED)
                    return previous
                await cache_set(key, value, ttl)
                return value
            finally:
                _profile_inflight.pop(key, None)

        task = asyncio.ensure_future(run())
        _profile_inflight[key] = task
    return await asyncio.shield(task)


_bg: set[asyncio.Task] = set()


@router.get("/profile/{symbol}")
async def profile(symbol: str, refresh: int = 0) -> dict[str, Any]:
    s = _sym(symbol)
    key = f"profile2:{s}"
    hit = await cache_get(key)
    if hit and not refresh:
        value, fetched_at, ttl = hit
        if now() - fetched_at < ttl:
            return {**value, "stale": False}
        t = asyncio.ensure_future(_profile_refresh(key, s, value))
        _bg.add(t)
        t.add_done_callback(lambda x: (_bg.discard(x), x.cancelled() or x.exception()))
        return {**value, "stale": True}
    try:
        value = await _profile_refresh(key, s, hit[0] if hit else None)
    except asyncio.CancelledError:
        raise
    except Exception as e:  # noqa: BLE001  (never 500 on a profile)
        log.warning("profile %s failed: %s", s, redact(f"{type(e).__name__}: {e}"))
        value = hit[0] if hit else _blank_profile(s)
        return {**value, "stale": True}
    return {**value, "stale": False}


# ------------------------------------------------------------------ compare
@router.get("/compare")
async def compare(
    symbols: str = Query(..., min_length=1),
    interval: str = "1d",
    range: str = "1y",
    refresh: int = 0,
) -> dict[str, Any]:
    syms = list(dict.fromkeys(_sym(x) for x in symbols.split(",") if x.strip()))[:COMPARE_MAX]
    if not syms:
        raise HTTPException(400, "symbols: at least one symbol is required")
    if interval not in yahoo.INTERVAL_MAP:
        raise HTTPException(400, f"interval must be one of {list(yahoo.INTERVAL_MAP)}")
    if range not in yahoo.RANGES:
        raise HTTPException(400, f"range must be one of {yahoo.RANGES}")

    async def one(s: str) -> tuple[list[dict[str, Any]], bool]:
        return await services.get_candles(s, interval, range, bool(refresh), reconcile=True)

    async def names() -> dict[str, str]:
        try:
            qs, _ = await services.get_quotes(syms)
        except Exception:  # noqa: BLE001
            return {}
        return {q["symbol"].upper(): q["name"] for q in qs if q.get("name")}

    results, name_map = await asyncio.gather(
        asyncio.gather(*[one(s) for s in syms], return_exceptions=True), names()
    )
    series: list[dict[str, Any]] = []
    stale = False
    errors: list[str] = []
    for s, res in zip(syms, results):
        if isinstance(res, asyncio.CancelledError):
            raise res
        if isinstance(res, BaseException):
            errors.append(f"{s}: {res}")
            log.warning("compare: %s failed: %s", s, res)
            continue
        candles, st = res
        points = [{"t": c["t"], "c": c["c"]} for c in candles if c.get("c") is not None]
        if not points:
            errors.append(f"{s}: no data")
            continue
        stale = stale or st
        series.append({"symbol": s, "name": name_map.get(s) or s, "points": points})
    if not series:
        raise UpstreamError("compare: no data for any symbol (" + "; ".join(errors)[:300] + ")")
    return {"interval": interval, "range": range, "series": series, "stale": stale}
