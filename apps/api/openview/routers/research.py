"""GET /api/research/{symbol}[/financials|/ownership] (contract: ARCHITECTURE.md v4 "Research")."""
from __future__ import annotations

import re
from typing import Any, Literal

from fastapi import APIRouter, HTTPException

from ..providers import research

router = APIRouter()
SYMBOL_RE = re.compile(r"^[A-Za-z0-9^.\-=]{1,20}$")


def _sym(symbol: str) -> str:
    s = symbol.strip()
    if not SYMBOL_RE.match(s):
        raise HTTPException(400, f"invalid symbol: {s[:30]}")
    return s.upper()


@router.get("/research/{symbol}")
async def get_research(symbol: str) -> dict[str, Any]:
    return await research.build_research(_sym(symbol))


@router.get("/research/{symbol}/financials")
async def get_financials(symbol: str, freq: Literal["annual", "quarterly"] = "annual") -> dict[str, Any]:
    return await research.build_financials(_sym(symbol), freq)


@router.get("/research/{symbol}/ownership")
async def get_ownership(symbol: str) -> dict[str, Any]:
    return await research.build_ownership(_sym(symbol))
