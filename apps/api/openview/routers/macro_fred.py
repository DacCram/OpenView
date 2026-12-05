"""FRED macro routes: GET /macro, GET /macro/spreads (paths without the /api prefix; /predictions and /bonds live in macro.py)."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Query

from ..providers import fred_macro

router = APIRouter()


@router.get("/macro")
async def macro(refresh: int = 0) -> dict[str, Any]:
    return await fred_macro.macro_payload(force=bool(refresh))


@router.get("/macro/spreads")
async def macro_spreads(range: str = Query("1y", pattern="^(1y|5y|10y)$"), refresh: int = 0) -> dict[str, Any]:  # noqa: A002
    return await fred_macro.spreads_payload(range, force=bool(refresh))
