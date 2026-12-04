"""Named watchlists (v3). `GET/POST /watchlists`, `PATCH/DELETE /watchlists/{id}`.

The legacy single `watchlist` table is kept as a mirror of the FIRST list (by position) so code that still reads it
(news scope=watchlist, ...) and the legacy `GET/PUT /api/watchlist` routes keep working unchanged.
"""
from __future__ import annotations

import asyncio
import json
import re
import threading
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from ..db import get_db

router = APIRouter()

SYMBOL_RE = re.compile(r"^[A-Z0-9^.\-=]{1,20}$")
MAX_SYMBOLS = 100
MAX_LISTS = 12
MAX_NAME = 40
_lock = threading.RLock()  # serialises read-modify-write across threads (sqlite calls run via to_thread)


class ListCreate(BaseModel):
    name: str
    symbols: list[str] | None = None


class ListPatch(BaseModel):
    name: str | None = None
    symbols: list[str] | None = None
    position: int | None = None


# ------------------------------------------------------------------ helpers
def clean_symbols(raw: list[str]) -> list[str]:
    out: list[str] = []
    for s in raw:
        u = str(s).strip().upper()
        if not SYMBOL_RE.match(u):
            raise HTTPException(400, f"invalid symbol: {str(s)[:30]}")
        if u not in out:
            out.append(u)
    if len(out) > MAX_SYMBOLS:
        raise HTTPException(400, f"a list holds at most {MAX_SYMBOLS} symbols")
    return out


def clean_name(raw: str) -> str:
    name = " ".join(raw.split())
    if not name or len(name) > MAX_NAME:
        raise HTTPException(400, f"name must be 1-{MAX_NAME} characters")
    return name


def _doc(r: dict[str, Any]) -> dict[str, Any]:
    try:
        syms = json.loads(r["symbols"])
    except ValueError:
        syms = []
    return {"id": r["id"], "name": r["name"], "symbols": syms if isinstance(syms, list) else [], "position": r["position"]}


def _all() -> list[dict[str, Any]]:
    rows = get_db().query("SELECT id,name,position,symbols FROM watchlists ORDER BY position, id")
    return [_doc(r) for r in rows]


def _renumber(order: list[int]) -> list[tuple[str, tuple]]:
    return [("UPDATE watchlists SET position=? WHERE id=?", (i, lid)) for i, lid in enumerate(order)]


def _mirror_stmts(first_symbols: list[str]) -> list[tuple[str, tuple]]:
    return [("DELETE FROM watchlist", ())] + [("INSERT OR IGNORE INTO watchlist(symbol,position) VALUES(?,?)", (s, i)) for i, s in enumerate(first_symbols)]


def _commit(stmts: list[tuple[str, tuple]]) -> None:
    """Run statements, then re-mirror the first list into the legacy table (all in one transaction)."""
    db = get_db()
    db.transaction(stmts)  # list changes first so the mirror can read the final state
    lists = _all()
    db.transaction(_mirror_stmts(lists[0]["symbols"] if lists else []))


def all_watchlist_symbols_sync() -> list[str]:
    """Union of every list's symbols (first list first, order kept, deduped)."""
    out: dict[str, None] = {}
    for lst in _all():
        for s in lst["symbols"]:
            out.setdefault(s, None)
    return list(out)


async def all_watchlist_symbols() -> list[str]:
    """Union of all watchlists' symbols - handy for the warmer / WS hub."""
    return await asyncio.to_thread(all_watchlist_symbols_sync)


def first_list_sync() -> dict[str, Any] | None:
    lists = _all()
    return lists[0] if lists else None


def set_first_list_symbols_sync(symbols: list[str]) -> list[str]:
    """Replace the first list's symbols (legacy PUT /watchlist)."""
    with _lock:
        first = first_list_sync()
        if first is None:
            _commit([("INSERT INTO watchlists(name,position,symbols) VALUES('Core',0,?)", (json.dumps(symbols),))])
        else:
            _commit([("UPDATE watchlists SET symbols=? WHERE id=?", (json.dumps(symbols), first["id"]))])
        return symbols


# ------------------------------------------------------------------ sync ops
def _create(name: str, symbols: list[str]) -> dict[str, Any]:
    with _lock:
        lists = _all()
        if len(lists) >= MAX_LISTS:
            raise HTTPException(409, f"at most {MAX_LISTS} watchlists")
        if any(x["name"].lower() == name.lower() for x in lists):
            raise HTTPException(409, f"a watchlist named '{name}' already exists")
        stmts = [("INSERT INTO watchlists(name,position,symbols) VALUES(?,?,?)", (name, len(lists), json.dumps(symbols)))]
        _commit(stmts)
        return _all()[-1]


def _patch(lid: int, body: ListPatch) -> dict[str, Any]:
    with _lock:
        lists = _all()
        cur = next((x for x in lists if x["id"] == lid), None)
        if cur is None:
            raise HTTPException(404, f"watchlist {lid} not found")
        stmts: list[tuple[str, tuple]] = []
        if body.name is not None:
            name = clean_name(body.name)
            if any(x["id"] != lid and x["name"].lower() == name.lower() for x in lists):
                raise HTTPException(409, f"a watchlist named '{name}' already exists")
            stmts.append(("UPDATE watchlists SET name=? WHERE id=?", (name, lid)))
        if body.symbols is not None:
            stmts.append(("UPDATE watchlists SET symbols=? WHERE id=?", (json.dumps(clean_symbols(body.symbols)), lid)))
        if body.position is not None:
            order = [x["id"] for x in lists if x["id"] != lid]
            order.insert(max(0, min(body.position, len(order))), lid)
            stmts += _renumber(order)
        if stmts:
            _commit(stmts)
        return next(x for x in _all() if x["id"] == lid)


def _delete(lid: int) -> None:
    with _lock:
        lists = _all()
        if not any(x["id"] == lid for x in lists):
            raise HTTPException(404, f"watchlist {lid} not found")
        if len(lists) <= 1:
            raise HTTPException(409, "cannot delete the last watchlist")
        _commit([("DELETE FROM watchlists WHERE id=?", (lid,))] + _renumber([x["id"] for x in lists if x["id"] != lid]))


# ------------------------------------------------------------------ routes
@router.get("/watchlists")
async def get_watchlists() -> dict[str, Any]:
    return {"lists": await asyncio.to_thread(_all)}


@router.post("/watchlists")
async def create_watchlist(body: ListCreate) -> dict[str, Any]:
    name = clean_name(body.name)
    symbols = clean_symbols(body.symbols or [])
    return await asyncio.to_thread(_create, name, symbols)


@router.patch("/watchlists/{lid}")
async def patch_watchlist(lid: int, body: ListPatch) -> dict[str, Any]:
    return await asyncio.to_thread(_patch, lid, body)


@router.delete("/watchlists/{lid}")
async def delete_watchlist(lid: int) -> dict[str, Any]:
    await asyncio.to_thread(_delete, lid)
    return {"ok": True}
