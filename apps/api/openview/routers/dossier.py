"""GET /api/dossier/{symbol} -> Dossier (see apps/web/src/lib/apiV2.ts)."""
from __future__ import annotations

import re
from typing import Any

from fastapi import APIRouter, HTTPException

from ..freshness import with_meta
from ..providers import dossier

router = APIRouter()
SYMBOL_RE = re.compile(r"^[A-Za-z0-9^.\-=]{1,20}$")


@router.get("/dossier/{symbol}")
async def get_dossier(symbol: str) -> dict[str, Any]:
    s = symbol.strip()
    if not SYMBOL_RE.match(s):
        raise HTTPException(400, f"invalid symbol: {s[:30]}")
    d = await dossier.build_dossier(s.upper())
    # v4 freshness block (asOf becomes ISO-8601; the legacy unix `asOf` is replaced per the contract). `stale` is respected.
    return with_meta(d, "mixed", symbol=s.upper())
