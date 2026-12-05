"""Polymarket v4 routes: GPU compute ladder, FOMC odds, event lookup, pinned cards (paths without the /api prefix)."""
from __future__ import annotations

import asyncio
import json
import threading
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from ..db import get_db, now
from ..providers import polymarket_compute as pm

router = APIRouter()
_lock = threading.RLock()
SEED_PREF = "_polymarket_pins_seeded"
MAX_PINS = 30


# ---------------------------------------------------------------- data routes
@router.get("/polymarket/compute")
async def compute(chip: str = Query(pm.DEFAULT_CHIP, max_length=8), month: str = Query(pm.DEFAULT_MONTH, max_length=7),
                  refresh: int = 0) -> dict[str, Any]:
    if chip.upper() not in pm.CHIPS:
        raise HTTPException(400, f"chip must be one of {', '.join(pm.CHIPS)}")
    if not pm.MONTH_RE.match(month):
        raise HTTPException(400, "month must be YYYY-MM")
    return await pm.compute_payload(chip, month, force=bool(refresh))


@router.get("/polymarket/fomc")
async def fomc(refresh: int = 0) -> dict[str, Any]:
    return await pm.fomc_payload(force=bool(refresh))


@router.get("/polymarket/search")
async def search(q: str = Query("", max_length=120)) -> dict[str, Any]:
    if len(q.strip()) < 2:
        return {"results": [], **pm.meta("polymarket", session="regular")}
    return await pm.search_payload(q)


@router.get("/polymarket/event")
async def event(slug: str | None = Query(None, max_length=300), url: str | None = Query(None, max_length=600),
                refresh: int = 0) -> dict[str, Any]:
    if not slug and not url:
        raise HTTPException(400, "provide slug or url")
    try:
        s = pm.slug_from_url(url or slug or "")
    except ValueError as e:
        raise HTTPException(400, f"invalid polymarket reference: {e}") from e
    return await pm.event_payload(s, force=bool(refresh))


# ---------------------------------------------------------------- pins
class PinCreate(BaseModel):
    kind: Literal["compute", "fomc", "event"]
    ref: str | None = None
    config: dict[str, Any] | None = None


class PinPatch(BaseModel):
    position: int | None = None
    config: dict[str, Any] | None = None


class PinOrder(BaseModel):
    ids: list[int]


def _doc(r: dict[str, Any]) -> dict[str, Any]:
    try:
        cfg = json.loads(r["config"] or "{}")
    except ValueError:
        cfg = {}
    return {"id": r["id"], "kind": r["kind"], "ref": r["ref"], "position": r["position"], "config": cfg if isinstance(cfg, dict) else {}}


def _seed_once() -> None:
    db = get_db()
    with _lock:
        if db.get_pref_sync(SEED_PREF):
            return
        if not db.query("SELECT id FROM polymarket_pins LIMIT 1"):
            for i, (kind, ref, cfg) in enumerate([("compute", None, {"chip": "B300", "month": "2026-12"}), ("fomc", None, {})]):
                db.execute("INSERT INTO polymarket_pins(kind,ref,position,config,createdAt) VALUES(?,?,?,?,?)",
                           (kind, ref, i, json.dumps(cfg), now()))
        db.set_pref_sync(SEED_PREF, True)


def _list() -> list[dict[str, Any]]:
    _seed_once()
    return [_doc(r) for r in get_db().query("SELECT * FROM polymarket_pins ORDER BY position, id")]


def _get(pin_id: int) -> dict[str, Any]:
    rows = get_db().query("SELECT * FROM polymarket_pins WHERE id=?", (pin_id,))
    if not rows:
        raise HTTPException(404, f"pin {pin_id} not found")
    return _doc(rows[0])


def _clean_config(kind: str, ref: str | None, cfg: dict[str, Any] | None) -> tuple[str | None, dict[str, Any]]:
    cfg = dict(cfg or {})
    if kind == "compute":
        chip = str(cfg.get("chip") or pm.DEFAULT_CHIP).upper()
        month = str(cfg.get("month") or pm.DEFAULT_MONTH)
        if chip not in pm.CHIPS or not pm.MONTH_RE.match(month):
            raise HTTPException(400, "compute pin needs config {chip: B300|B200|H200|H100, month: YYYY-MM}")
        cfg.update({"chip": chip, "month": month})
        return None, cfg
    if kind == "fomc":
        return None, cfg
    if not ref:
        raise HTTPException(400, "event pin needs ref (slug or polymarket.com url)")
    try:
        return pm.slug_from_url(ref), cfg
    except ValueError as e:
        raise HTTPException(400, f"invalid polymarket reference: {e}") from e


@router.get("/polymarket/pins")
async def list_pins() -> dict[str, Any]:
    return {"pins": await asyncio.to_thread(_list)}


@router.post("/polymarket/pins")
async def create_pin(body: PinCreate) -> dict[str, Any]:
    ref, cfg = _clean_config(body.kind, body.ref, body.config)

    def run() -> dict[str, Any]:
        _seed_once()
        db = get_db()
        with _lock:
            if db.query("SELECT COUNT(*) AS n FROM polymarket_pins")[0]["n"] >= MAX_PINS:
                raise HTTPException(400, f"at most {MAX_PINS} pins")
            top = db.query("SELECT MAX(position) AS m FROM polymarket_pins")[0]["m"]
            pos = 0 if top is None else top + 1
            cur = db.execute("INSERT INTO polymarket_pins(kind,ref,position,config,createdAt) VALUES(?,?,?,?,?)",
                             (body.kind, ref, pos, json.dumps(cfg), now()))
            return _get(cur.lastrowid or 0)

    return await asyncio.to_thread(run)


@router.put("/polymarket/pins/order")
async def reorder_pins(body: PinOrder) -> dict[str, Any]:
    def run() -> list[dict[str, Any]]:
        _seed_once()
        db = get_db()
        with _lock:
            existing = [r["id"] for r in db.query("SELECT id FROM polymarket_pins ORDER BY position, id")]
            wanted = [i for i in dict.fromkeys(body.ids) if i in existing]
            order = wanted + [i for i in existing if i not in wanted]
            db.transaction([("UPDATE polymarket_pins SET position=? WHERE id=?", (pos, pid)) for pos, pid in enumerate(order)])
        return _list()

    return {"pins": await asyncio.to_thread(run)}


@router.patch("/polymarket/pins/{pin_id}")
async def patch_pin(pin_id: int, body: PinPatch) -> dict[str, Any]:
    def run() -> dict[str, Any]:
        db = get_db()
        with _lock:
            cur = _get(pin_id)
            if body.config is not None:
                _, cfg = _clean_config(cur["kind"], cur["ref"] or "x", body.config) if cur["kind"] != "event" else (None, dict(body.config))
                db.execute("UPDATE polymarket_pins SET config=? WHERE id=?", (json.dumps(cfg), pin_id))
            if body.position is not None:
                db.execute("UPDATE polymarket_pins SET position=? WHERE id=?", (max(0, body.position), pin_id))
            return _get(pin_id)

    return await asyncio.to_thread(run)


@router.delete("/polymarket/pins/{pin_id}")
async def delete_pin(pin_id: int) -> dict[str, Any]:
    def run() -> None:
        _get(pin_id)
        get_db().execute("DELETE FROM polymarket_pins WHERE id=?", (pin_id,))

    await asyncio.to_thread(run)
    return {"ok": True}
