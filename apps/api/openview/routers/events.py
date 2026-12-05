"""GET /api/events?symbols=A,B -> upcoming earnings + ex-dividend dates + curated macro calendar."""
from __future__ import annotations

import asyncio
import re
from typing import Any

from fastapi import APIRouter, HTTPException, Query

from ..providers import events

router = APIRouter()
SYMBOL_RE = re.compile(r"^[A-Za-z0-9^.\-=]{1,20}$")
MAX_SYMBOLS = 60


@router.get("/events")
async def get_events(symbols: str = Query("", max_length=1500)) -> dict[str, Any]:
    syms: list[str] = []
    for s in symbols.split(","):
        s = s.strip()
        if not s:
            continue
        if not SYMBOL_RE.match(s):
            raise HTTPException(400, f"invalid symbol: {s[:30]}")
        syms.append(s.upper())
    syms = syms[:MAX_SYMBOLS]
    (earnings, stale), (dividends, dstale) = await asyncio.gather(events.earnings_events(syms), events.dividend_events(syms))
    return {"earnings": earnings, "dividends": dividends, "macro": events.macro_events(), "stale": stale or dstale}
