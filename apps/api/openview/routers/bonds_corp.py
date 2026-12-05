"""`GET /api/bonds/corporate` -> CorporateBonds (see providers/corporate_bonds.py)."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter

from ..freshness import meta
from ..market import us_session
from ..providers import corporate_bonds

router = APIRouter()


@router.get("/bonds/corporate")
async def bonds_corporate(refresh: int = 0) -> dict[str, Any]:
    data = await corporate_bonds.get_corporate_bonds(bool(refresh))
    m = meta("mixed", session=us_session(), stale=bool(data.get("stale")))  # `asOf` stays the index date; fetch time = fetchedAt
    return {**data, "fetchedAt": m["asOf"], "source": m["source"], "session": m["session"]}
