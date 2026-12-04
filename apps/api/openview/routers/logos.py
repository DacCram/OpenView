"""`GET /api/logo/{symbol}` -> normalised 192x192 opaque PNG (see providers/logos.py)."""
from __future__ import annotations

from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse, Response

from ..providers import logos

router = APIRouter()


@router.get("/logo/{symbol}")
async def logo(symbol: str) -> Response:
    sym = symbol.strip().upper()
    if not logos.valid_symbol(sym):
        raise HTTPException(400, f"invalid symbol: {symbol[:30]}")
    res = await logos.get_logo(sym)
    if res is None:
        return JSONResponse({"error": "logo_not_found", "detail": f"no logo available for {sym}"}, status_code=404,
                            headers={"Cache-Control": "public, max-age=3600"})
    png, source = res
    return Response(png, media_type="image/png", headers={"Cache-Control": "public, max-age=604800", "X-Logo-Source": source})
