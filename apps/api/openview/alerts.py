"""Alert evaluation + background worker."""
from __future__ import annotations

import asyncio
import logging
from typing import Any, Awaitable, Callable

from . import indicators as ind
from .config import settings
from .db import get_db, now
from .market import us_market_open

log = logging.getLogger("openview.alerts")

ALERT_TYPES = {"price_above", "price_below", "pct_move", "rsi_overbought", "rsi_oversold"}
_wake: asyncio.Event | None = None


def kick() -> None:
    """Wake the worker to evaluate immediately (e.g. after an alert is created)."""
    if _wake is not None:
        _wake.set()


ALERT_COLS = "id,symbol,type,threshold,active,createdAt,lastTriggeredAt,cooldownSec"


def alert_row(r: dict) -> dict:
    r = dict(r)
    r["active"] = bool(r["active"])
    return r


def check(alert: dict, price: float | None, change_pct: float | None, rsi: float | None) -> str | None:
    """Return a message if the alert condition holds, else None."""
    t, th, sym = alert["type"], alert.get("threshold"), alert["symbol"]
    if t == "price_above" and price is not None and th is not None and price >= th:
        return f"{sym} is at {price:.2f}, above {th:g}"
    if t == "price_below" and price is not None and th is not None and price <= th:
        return f"{sym} is at {price:.2f}, below {th:g}"
    if t == "pct_move" and change_pct is not None and th is not None and abs(change_pct) >= th:
        return f"{sym} moved {change_pct:+.2f}% today (threshold {th:g}%)"
    if t == "rsi_overbought" and rsi is not None and rsi >= (th if th is not None else 70):
        return f"{sym} RSI14 is {rsi:.1f} (overbought)"
    if t == "rsi_oversold" and rsi is not None and rsi <= (th if th is not None else 30):
        return f"{sym} RSI14 is {rsi:.1f} (oversold)"
    return None


QuotesFn = Callable[[list[str]], Awaitable[dict[str, dict]]]
RsiFn = Callable[[str], Awaitable[float | None]]
EmitFn = Callable[[dict], Awaitable[None]]


async def evaluate_once(quotes_fn: QuotesFn, rsi_fn: RsiFn, emit: EmitFn, ts: int | None = None) -> list[dict]:
    db = get_db()
    ts = ts or now()
    alerts = await db.aquery(f"SELECT {ALERT_COLS} FROM alerts WHERE active=1")
    due = [a for a in alerts if a["lastTriggeredAt"] is None or ts - a["lastTriggeredAt"] >= a["cooldownSec"]]
    if not due:
        return []
    quotes = await quotes_fn(sorted({a["symbol"] for a in due}))
    events: list[dict] = []
    rsi_cache: dict[str, float | None] = {}
    for a in due:
        q = quotes.get(a["symbol"].upper())
        if not q:
            continue
        rsi = None
        if a["type"].startswith("rsi"):
            if a["symbol"] not in rsi_cache:
                try:
                    rsi_cache[a["symbol"]] = await rsi_fn(a["symbol"])
                except Exception as e:  # noqa: BLE001
                    log.warning("rsi %s failed: %s", a["symbol"], e)
                    rsi_cache[a["symbol"]] = None
            rsi = rsi_cache[a["symbol"]]
        msg = check(a, q.get("price"), q.get("changePct"), rsi)
        if not msg:
            continue
        eid = await db.aexecute("INSERT INTO alert_events(alertId,symbol,message,price,ts) VALUES(?,?,?,?,?)", (a["id"], a["symbol"], msg, q.get("price"), ts))
        await db.aexecute("UPDATE alerts SET lastTriggeredAt=? WHERE id=?", (ts, a["id"]))
        ev = {"id": eid, "alertId": a["id"], "symbol": a["symbol"], "message": msg, "price": q.get("price"), "ts": ts}
        events.append(ev)
        try:
            await emit(ev)
        except Exception as e:  # noqa: BLE001
            log.warning("emit failed: %s", e)
    return events


async def worker(hub: Any) -> None:
    from . import services
    from .notifiers import notify_all

    async def quotes_fn(symbols: list[str]) -> dict[str, dict]:
        qs, _ = await services.get_quotes(symbols)
        return {q["symbol"].upper(): q for q in qs}

    async def rsi_fn(symbol: str) -> float | None:
        c, _ = await services.get_candles(symbol, "1d", "1y")
        return ind.rsi([x["c"] for x in c], 14)

    async def emit(ev: dict) -> None:
        await hub.broadcast_alert(ev)
        if settings.notifiers:
            await notify_all(f"OpenView alert: {ev['symbol']}", ev["message"])

    global _wake
    _wake = asyncio.Event()
    await asyncio.sleep(5)
    while True:
        _wake.clear()
        try:
            await evaluate_once(quotes_fn, rsi_fn, emit)
        except asyncio.CancelledError:
            raise
        except Exception as e:  # noqa: BLE001
            log.warning("alert cycle failed: %s", e)
        try:
            await asyncio.wait_for(_wake.wait(), settings.alert_interval_market if us_market_open() else settings.alert_interval_off)
        except asyncio.TimeoutError:
            pass


async def screener_worker() -> None:
    """Build screener snapshot at startup if missing/old, then rebuild daily; keeps the paced fundamentals fill going."""
    from . import screener_build as sb
    from .cache import cache_get

    await asyncio.sleep(2)
    while True:
        try:
            hit = await cache_get(sb.SCREENER_KEY)
            built = hit[0].get("barsAt", hit[1]) if hit and isinstance(hit[0], dict) else 0
            if hit is None or now() - built > 20 * 3600:
                await sb.get_screener(force=True)
            sb.kick_fill()
        except asyncio.CancelledError:
            raise
        except Exception as e:  # noqa: BLE001
            log.warning("screener rebuild failed: %s", e)
        await asyncio.sleep(3600)
