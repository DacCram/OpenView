"""Legacy single-watchlist routes (v1/v2 clients). Maps to the FIRST named list (see routers/watchlists.py)."""
from __future__ import annotations

import asyncio

from fastapi import APIRouter
from pydantic import BaseModel

from .market import sym
from .watchlists import first_list_sync, set_first_list_symbols_sync

router = APIRouter()


class WatchlistBody(BaseModel):
    symbols: list[str]


@router.get("/watchlist")
async def get_watchlist() -> dict:
    first = await asyncio.to_thread(first_list_sync)
    return {"symbols": first["symbols"] if first else []}


@router.put("/watchlist")
async def put_watchlist(body: WatchlistBody) -> dict:
    seen = list(dict.fromkeys(sym(s) for s in body.symbols))
    await asyncio.to_thread(set_first_list_symbols_sync, seen)
    return {"symbols": seen}
