from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel

from ..db import get_db
from .market import sym

router = APIRouter()


class WatchlistBody(BaseModel):
    symbols: list[str]


@router.get("/watchlist")
async def get_watchlist() -> dict:
    rows = await get_db().aquery("SELECT symbol FROM watchlist ORDER BY position")
    return {"symbols": [r["symbol"] for r in rows]}


@router.put("/watchlist")
async def put_watchlist(body: WatchlistBody) -> dict:
    seen = list(dict.fromkeys(sym(s) for s in body.symbols))
    stmts = [("DELETE FROM watchlist", ())] + [("INSERT INTO watchlist(symbol,position) VALUES(?,?)", (s, i)) for i, s in enumerate(seen)]
    import asyncio
    await asyncio.to_thread(get_db().transaction, stmts)
    return {"symbols": seen}
