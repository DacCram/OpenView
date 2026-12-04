"""`GET /api/bonds/corporate` -> CorporateBonds (see providers/corporate_bonds.py)."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter

from ..providers import corporate_bonds

router = APIRouter()


@router.get("/bonds/corporate")
async def bonds_corporate(refresh: int = 0) -> dict[str, Any]:
    return await corporate_bonds.get_corporate_bonds(bool(refresh))
