from __future__ import annotations

import asyncio
import json
from typing import Any, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from .. import screener_build as sb, services
from ..cache import UpstreamError
from ..db import get_db
from ..freshness import with_meta
from .market import sym

router = APIRouter()
_tasks: set[asyncio.Task] = set()


@router.get("/screener")
async def screener(refresh: int = 0, symbols: str | None = None) -> dict[str, Any]:
    data, stale = await sb.get_screener(bool(refresh))
    rows = data["rows"]
    out: dict[str, Any] = {"rows": rows, "updatedAt": data["updatedAt"], "stale": stale}
    if "fundamentals" in data:
        out["fundamentals"] = data["fundamentals"]  # {ready,total}: fundamentals fill progressively after a cold build
    if symbols:
        want = [sym(s) for s in symbols.split(",") if s.strip()]
        extra, missing = await sb.extra_rows(want, rows, data.get("extras") or {})
        out["rows"] = rows + extra
        if missing:
            out["missing"] = missing
    return with_meta(out, "yahoo", stale=stale, as_of=data.get("barsAt") or data["updatedAt"])


@router.get("/heatmap")
async def heatmap(index: Literal["sp500", "ndx", "ftse", "tracked"] = "sp500",
                  period: Literal["1d", "1w", "1m", "ytd"] = "1d") -> dict[str, Any]:
    data, stale = await sb.get_screener(False)
    tiles, coverage = sb.build_heatmap(data["rows"], index, period)
    return with_meta({"index": index, "period": period, "tiles": tiles, "coverage": coverage, "stale": stale}, "yahoo",
                     stale=stale, as_of=data.get("barsAt") or data["updatedAt"])


@router.post("/screener/refresh")
async def refresh() -> dict[str, bool]:
    async def go() -> None:
        try:
            await sb.get_screener(force=True)
        except Exception:  # noqa: BLE001
            pass

    t = asyncio.create_task(go())
    _tasks.add(t)
    t.add_done_callback(_tasks.discard)
    return {"started": True}


class UniverseBody(BaseModel):
    symbol: str
    sector: str | None = None
    name: str | None = None


@router.get("/screener/universe")
async def universe() -> dict[str, Any]:
    rows = await asyncio.to_thread(sb.universe_rows, False)
    return {"symbols": [{**r, "active": bool(r["active"])} for r in rows]}


@router.post("/screener/universe")
async def add_universe(body: UniverseBody) -> dict[str, Any]:
    s = sym(body.symbol)
    await asyncio.to_thread(sb.universe_rows)  # ensure seeded
    name = body.name
    if not name:
        try:
            qs, _ = await services.get_quotes([s])
            name = qs[0]["name"] if qs else s
        except UpstreamError:
            name = s
    await get_db().aexecute(
        "INSERT INTO universe(symbol,name,sector,active) VALUES(?,?,?,1) ON CONFLICT(symbol) DO UPDATE SET "
        "active=1, sector=COALESCE(?,sector), name=COALESCE(name,excluded.name)",
        (s, name, body.sector or "Other", body.sector),
    )
    return {"symbol": s, "name": name, "sector": body.sector or "Other", "active": True}


async def _delete(symbol: str) -> dict[str, Any]:
    s = sym(symbol)
    await get_db().aexecute("DELETE FROM universe WHERE symbol=?", (s,))
    return {"deleted": s}


@router.delete("/screener/universe")
async def delete_universe(symbol: str | None = None) -> dict[str, Any]:
    if not symbol:
        raise HTTPException(400, "symbol query parameter required")
    return await _delete(symbol)


@router.delete("/screener/universe/{symbol}")
async def delete_universe_path(symbol: str) -> dict[str, Any]:
    return await _delete(symbol)


# ---- presets / prefs
class PresetBody(BaseModel):
    kind: str
    name: str
    json: Any


@router.get("/presets")
async def presets(kind: str | None = None) -> dict[str, Any]:
    rows = await get_db().aquery(
        "SELECT id,kind,name,json FROM presets" + (" WHERE kind=?" if kind else "") + " ORDER BY id", (kind,) if kind else ())
    return {"presets": [{**r, "json": json.loads(r["json"])} for r in rows]}


@router.post("/presets")
async def add_preset(body: PresetBody) -> dict[str, Any]:
    if body.kind not in ("screener", "indicators"):
        raise HTTPException(400, "kind must be screener or indicators")
    pid = await get_db().aexecute("INSERT INTO presets(kind,name,json) VALUES(?,?,?)", (body.kind, body.name, json.dumps(body.json)))
    return {"id": pid, "kind": body.kind, "name": body.name, "json": body.json}


@router.delete("/presets/{preset_id}")
async def delete_preset(preset_id: int) -> dict[str, Any]:
    await get_db().aexecute("DELETE FROM presets WHERE id=?", (preset_id,))
    return {"deleted": preset_id}


class PrefBody(BaseModel):
    json: Any


@router.get("/prefs/{key}")
async def get_pref(key: str) -> dict[str, Any]:
    v = await asyncio.to_thread(get_db().get_pref_sync, key)
    return {"key": key, "json": v}


@router.put("/prefs/{key}")
async def put_pref(key: str, body: PrefBody) -> dict[str, Any]:
    await asyncio.to_thread(get_db().set_pref_sync, key, body.json)
    return {"key": key, "json": body.json}
