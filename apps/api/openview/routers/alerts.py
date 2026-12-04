from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ..alerts import ALERT_COLS, alert_row, kick
from ..db import get_db, now
from .market import sym

router = APIRouter()
AlertType = Literal["price_above", "price_below", "pct_move", "rsi_overbought", "rsi_oversold"]


class AlertIn(BaseModel):
    symbol: str
    type: AlertType
    threshold: float | None = None
    cooldownSec: int = Field(3600, ge=0)


class AlertPatch(BaseModel):
    active: bool | None = None
    threshold: float | None = None


@router.get("/alerts")
async def list_alerts() -> dict[str, Any]:
    rows = await get_db().aquery(f"SELECT {ALERT_COLS} FROM alerts ORDER BY id")
    return {"alerts": [alert_row(r) for r in rows]}


@router.get("/alerts/events")
async def events(since: int = 0, limit: int = 200) -> dict[str, Any]:
    rows = await get_db().aquery(
        "SELECT id,alertId,symbol,message,price,ts FROM alert_events WHERE ts>? ORDER BY ts DESC,id DESC LIMIT ?", (since, min(limit, 1000)))
    return {"events": rows}


@router.post("/alerts", status_code=201)
async def create_alert(body: AlertIn) -> dict[str, Any]:
    if body.threshold is None and body.type in ("price_above", "price_below", "pct_move"):
        raise HTTPException(422, f"threshold required for {body.type}")
    aid = await get_db().aexecute(
        "INSERT INTO alerts(symbol,type,threshold,active,createdAt,cooldownSec) VALUES(?,?,?,1,?,?)",
        (sym(body.symbol), body.type, body.threshold, now(), body.cooldownSec))
    kick()
    rows = await get_db().aquery(f"SELECT {ALERT_COLS} FROM alerts WHERE id=?", (aid,))
    return alert_row(rows[0])


@router.patch("/alerts/{alert_id}")
async def patch_alert(alert_id: int, body: AlertPatch) -> dict[str, Any]:
    db = get_db()
    if not await db.aquery("SELECT 1 FROM alerts WHERE id=?", (alert_id,)):
        raise HTTPException(404, "alert not found")
    if body.active is not None:
        await db.aexecute("UPDATE alerts SET active=? WHERE id=?", (int(body.active), alert_id))
    if "threshold" in body.model_fields_set:
        await db.aexecute("UPDATE alerts SET threshold=? WHERE id=?", (body.threshold, alert_id))
    rows = await db.aquery(f"SELECT {ALERT_COLS} FROM alerts WHERE id=?", (alert_id,))
    return alert_row(rows[0])


@router.delete("/alerts/{alert_id}")
async def delete_alert(alert_id: int) -> dict[str, Any]:
    await get_db().aexecute("DELETE FROM alerts WHERE id=?", (alert_id,))
    return {"deleted": alert_id}
