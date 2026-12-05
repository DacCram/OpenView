"""Saved screener screens: GET/POST /screens, DELETE /screens/{id} (paths without the /api prefix)."""
from __future__ import annotations

import asyncio
import sqlite3
from typing import Any

from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from ..db import get_db, now

router = APIRouter()
MAX_NAME = 60
MAX_QUERY = 4000
MAX_SCREENS = 100


class ScreenIn(BaseModel):
    name: str
    query: str = ""


def _list() -> list[dict[str, Any]]:
    return get_db().query("SELECT id,name,query,createdAt FROM saved_screens ORDER BY createdAt, id")


@router.get("/screens")
async def list_screens() -> dict[str, Any]:
    return {"screens": await asyncio.to_thread(_list)}


@router.post("/screens", response_model=None)
async def create_screen(body: ScreenIn) -> Any:
    name = " ".join(body.name.split())
    query = body.query.strip().lstrip("?")
    if not name or len(name) > MAX_NAME:
        raise HTTPException(400, f"name must be 1-{MAX_NAME} characters")
    if len(query) > MAX_QUERY:
        raise HTTPException(400, "query too long")

    def run() -> dict[str, Any] | None:
        db = get_db()
        if db.query("SELECT COUNT(*) AS n FROM saved_screens")[0]["n"] >= MAX_SCREENS:
            raise HTTPException(400, f"at most {MAX_SCREENS} saved screens")
        try:
            cur = db.execute("INSERT INTO saved_screens(name,query,createdAt) VALUES(?,?,?)", (name, query, now()))
        except sqlite3.IntegrityError:
            return None
        return db.query("SELECT id,name,query,createdAt FROM saved_screens WHERE id=?", (cur.lastrowid,))[0]

    row = await asyncio.to_thread(run)
    if row is None:
        return JSONResponse({"error": "duplicate_name", "detail": f"a screen named '{name}' already exists"}, status_code=409)
    return row


@router.delete("/screens/{screen_id}")
async def delete_screen(screen_id: int) -> dict[str, Any]:
    def run() -> bool:
        db = get_db()
        if not db.query("SELECT id FROM saved_screens WHERE id=?", (screen_id,)):
            return False
        db.execute("DELETE FROM saved_screens WHERE id=?", (screen_id,))
        return True

    if not await asyncio.to_thread(run):
        raise HTTPException(404, f"screen {screen_id} not found")
    return {"ok": True}
