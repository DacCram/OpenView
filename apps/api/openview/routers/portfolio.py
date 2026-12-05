"""Portfolio routes (paths without the /api prefix). Fixed paths are registered before `/portfolio/{hid}`."""
from __future__ import annotations

import asyncio
import re
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel

from ..providers import portfolio as pf

router = APIRouter()
BENCH_RE = re.compile(r"^[A-Za-z0-9^.\-=]{1,20}$")
MAX_CSV = 512 * 1024


class HoldingIn(BaseModel):
    symbol: str
    quantity: float
    avgCost: float
    currency: str | None = None
    purchaseDate: str | None = None
    account: str | None = None


class HoldingPatch(BaseModel):
    symbol: str | None = None
    quantity: float | None = None
    avgCost: float | None = None
    currency: str | None = None
    purchaseDate: str | None = None
    account: str | None = None


class ImportIn(BaseModel):
    csv: str
    mode: Literal["append", "replace"] = "append"


def _bad(e: Exception) -> HTTPException:
    return HTTPException(422, str(e))


@router.get("/portfolio")
async def get_portfolio(base: str = Query("USD", pattern="^(USD|GBP|usd|gbp)$"), refresh: int = 0) -> dict[str, Any]:
    return await pf.portfolio_payload(base.upper(), force=bool(refresh))


@router.get("/portfolio/export.csv")
async def export_csv() -> Response:
    text = pf.export_csv(await asyncio.to_thread(pf.list_rows))
    return Response(text, media_type="text/csv", headers={"Content-Disposition": 'attachment; filename="openview-portfolio.csv"'})


@router.get("/portfolio/performance")
async def performance(range: str = Query("3m", pattern="^(1m|3m|6m|ytd|1y)$"), benchmarks: str = Query("^GSPC,^FTSE", max_length=200),  # noqa: A002
                      base: str = Query("USD", pattern="^(USD|GBP|usd|gbp)$")) -> dict[str, Any]:
    bench: list[str] = []
    for b in benchmarks.split(","):
        b = b.strip().upper()
        if not b:
            continue
        if not BENCH_RE.match(b):
            raise HTTPException(400, f"invalid benchmark symbol: {b[:30]}")
        if b not in bench:
            bench.append(b)
    return await pf.performance_payload(range, bench[:4], base.upper())


@router.post("/portfolio/import")
async def import_csv(body: ImportIn) -> dict[str, Any]:
    if len(body.csv) > MAX_CSV:
        raise HTTPException(413, "CSV too large")
    try:
        return await asyncio.to_thread(pf.import_rows, body.csv, body.mode)
    except pf.ValidationFailure as e:
        raise HTTPException(400, str(e)) from e


@router.post("/portfolio")
async def add_holding(body: HoldingIn) -> dict[str, Any]:
    try:
        h = pf.clean_holding(body.model_dump())
        return await asyncio.to_thread(pf.insert_row, h)
    except pf.ValidationFailure as e:
        raise _bad(e) from e


@router.patch("/portfolio/{hid}")
async def patch_holding(hid: int, body: HoldingPatch) -> dict[str, Any]:
    try:
        patch = pf.clean_holding(body.model_dump(exclude_unset=True), partial=True)
    except pf.ValidationFailure as e:
        raise _bad(e) from e
    row = await asyncio.to_thread(pf.update_row, hid, patch)
    if row is None:
        raise HTTPException(404, f"holding {hid} not found")
    return row


@router.delete("/portfolio/{hid}")
async def delete_holding(hid: int) -> dict[str, Any]:
    if not await asyncio.to_thread(pf.delete_row, hid):
        raise HTTPException(404, f"holding {hid} not found")
    return {"ok": True}
