"""Predictions + bonds routes (owned by backend worker A)."""
from __future__ import annotations

import asyncio
import logging
import re
from typing import Any

from fastapi import APIRouter, HTTPException, Query

from ..cache import UpstreamError, swr
from ..db import now
from ..freshness import meta
from ..market import us_session
from ..providers import bonds as bonds_provider, predictions as pred

log = logging.getLogger("openview.macro")
router = APIRouter()

CATEGORY_RE = "^(all|" + "|".join(pred.CATEGORIES) + ")$"
ID_RE = re.compile(r"^(pm|ka):[A-Za-z0-9._\-]{1,80}$")


@router.get("/predictions")
async def predictions(
    category: str = Query("all", pattern=CATEGORY_RE),
    symbol: str | None = Query(None, max_length=20),
    limit: int = Query(30, ge=1, le=100),
    refresh: int = 0,
) -> dict[str, Any]:
    force = bool(refresh)
    results = await asyncio.gather(
        swr("pred:pm", pred.CACHE_TTL, pred.fetch_pm_cached, force, inline_timeout=12.0),
        swr("pred:ka", pred.CACHE_TTL, pred.fetch_kalshi, force, inline_timeout=15.0),
        return_exceptions=True,
    )
    items: list[dict[str, Any]] = []
    stale = False
    errors: list[str] = []
    for name, res in zip(("polymarket", "kalshi"), results):
        if isinstance(res, asyncio.CancelledError):
            raise res
        if isinstance(res, BaseException):
            log.warning("%s unavailable: %s", name, res)
            errors.append(f"{name}: {res}")
            stale = True
            continue
        items += res[0]
        stale = stale or res[1]
    if len(errors) == 2:
        raise UpstreamError("; ".join(errors))
    chosen = pred.select(items, category, symbol.strip() if symbol else None, limit)
    t = now()
    return {"items": [pred.public(i) for i in chosen], "updatedAt": t, **meta("mixed", as_of=t, session=us_session(), stale=stale)}


@router.get("/predictions/{pid}/history")
async def prediction_history(pid: str, window: str = Query("1w", pattern="^(1d|1w|1m|max)$"), refresh: int = 0) -> dict[str, Any]:
    if not ID_RE.match(pid):
        raise HTTPException(400, "invalid prediction id")
    ttl = 120 if window == "1d" else 300
    key = f"predh:{pid}:{window}"
    if pid.startswith("ka:"):
        ticker = pid[3:]
        pts, stale = await swr(key, ttl, lambda: pred.fetch_kalshi_history(ticker, window), bool(refresh))
        return {"id": pid, "points": pts, "stale": stale}

    token = await pred.resolve_pm_token(pid)
    if token is None:
        # lazily refresh the list (may map new ids), then retry once
        try:
            await swr("pred:pm", pred.CACHE_TTL, pred.fetch_pm_cached, True)
        except UpstreamError:
            pass
        token = await pred.resolve_pm_token(pid)
    if token is None:
        raise UpstreamError(f"unknown prediction market {pid}", 404)
    pts, stale = await swr(key, ttl, lambda: pred.fetch_pm_history(token, window), bool(refresh))
    return {"id": pid, "points": pts, "stale": stale}


@router.get("/bonds")
async def bonds(refresh: int = 0) -> dict[str, Any]:
    data = await bonds_provider.get_bonds(bool(refresh))
    # `asOf` stays the Treasury curve date (v2 contract, rendered by the Macro page); the fetch time is `fetchedAt`.
    m = meta("mixed", session=us_session(), stale=bool(data.get("stale")))
    return {**data, "fetchedAt": m["asOf"], "source": m["source"], "session": m["session"]}
