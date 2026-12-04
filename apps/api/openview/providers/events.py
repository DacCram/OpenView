"""Events radar: upcoming earnings (yfinance, cached 12h per symbol) + curated, source-verified macro calendar."""
from __future__ import annotations

import asyncio
import json
import logging
import re
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from ..cache import swr
from ..db import now
from . import yahoo

log = logging.getLogger("openview.events")

MACRO_FILE = Path(__file__).resolve().parent.parent / "data" / "macro_calendar.json"
TTL_EARNINGS = 12 * 3600
EARNINGS_HORIZON_DAYS = 60
MACRO_HORIZON_DAYS = 90


def asset_class(symbol: str) -> str:
    """equity | index | future | fx | crypto (Yahoo symbol conventions)."""
    s = symbol.upper()
    if s.startswith("^"):
        return "index"
    if s.endswith("=F"):
        return "future"
    if s.endswith("=X"):
        return "fx"
    if re.search(r"-(USD|USDT|USDC|EUR|GBP|BTC|ETH)$", s):
        return "crypto"
    return "equity"


# ------------------------------------------------------------------ macro calendar
@lru_cache(maxsize=1)
def _load_macro_file() -> tuple[dict[str, Any], ...]:
    try:
        raw = json.loads(MACRO_FILE.read_text(encoding="utf-8"))
        return tuple(raw.get("events", []))
    except (OSError, ValueError) as e:
        log.warning("macro calendar unavailable: %s", type(e).__name__)
        return ()


def event_ts(e: dict[str, Any]) -> int | None:
    """Unix seconds. With `time`+`tz` the exact instant; date-only entries are pinned to 12:00 UTC (right calendar day
    everywhere from the Americas to Asia)."""
    try:
        d = date.fromisoformat(e["date"])
        if e.get("time"):
            hh, mm = (int(x) for x in e["time"].split(":"))
            return int(datetime(d.year, d.month, d.day, hh, mm, tzinfo=ZoneInfo(e.get("tz") or "UTC")).timestamp())
        return int(datetime(d.year, d.month, d.day, 12, tzinfo=timezone.utc).timestamp())
    except (KeyError, ValueError):
        return None


def macro_events(ts_now: int | None = None, horizon_days: int = MACRO_HORIZON_DAYS,
                 entries: tuple[dict[str, Any], ...] | list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    """Upcoming macro events (today onwards, <= horizon) in contract shape, ascending."""
    t = ts_now if ts_now is not None else now()
    day_start = t - t % 86400  # keep today's releases visible all day
    out: list[dict[str, Any]] = []
    for e in (_load_macro_file() if entries is None else entries):
        ts = event_ts(e)
        if ts is None or ts < day_start or ts > t + horizon_days * 86400:
            continue
        out.append({"date": ts, "title": e["title"], "region": e["region"], "kind": e["kind"], "source": e["source"]})
    out.sort(key=lambda x: x["date"])
    return out


# ------------------------------------------------------------------ earnings
async def _earnings_rows(symbol: str) -> list[dict[str, Any]]:
    rows, _ = await swr(f"earn:{symbol}", TTL_EARNINGS, lambda: yahoo.earnings(symbol))
    return rows


def pick_next(rows: list[dict[str, Any]], ts_now: int | None = None) -> dict[str, Any] | None:
    t = ts_now if ts_now is not None else now()
    nxt = next((r for r in sorted(rows, key=lambda r: r["ts"]) if r["ts"] >= t), None)
    if not nxt:
        return None
    return {"date": nxt["ts"], "time": nxt.get("time"), "epsEstimate": nxt.get("epsEstimate"),
            "daysUntil": max(0, (datetime.fromtimestamp(nxt["ts"], timezone.utc).date() - datetime.fromtimestamp(t, timezone.utc).date()).days)}


async def next_earnings(symbol: str) -> dict[str, Any] | None:
    """Next upcoming earnings for an equity: {date, time, epsEstimate, daysUntil}; None for none/non-equity."""
    if asset_class(symbol) != "equity":
        return None
    return pick_next(await _earnings_rows(symbol))


async def earnings_events(symbols: list[str]) -> tuple[list[dict[str, Any]], bool]:
    """Upcoming (<= 60 days) earnings for the given symbols. Returns (events, stale) where stale = some lookup failed."""
    from .. import services

    syms = [s for s in dict.fromkeys(symbols) if asset_class(s) == "equity"]
    if not syms:
        return [], False
    res = await asyncio.gather(*[_earnings_rows(s) for s in syms], return_exceptions=True)
    t = now()
    found: list[tuple[str, dict[str, Any]]] = []
    stale = False
    for s, r in zip(syms, res):
        if isinstance(r, BaseException):
            stale = True
            log.info("earnings %s unavailable: %s", s, type(r).__name__)
            continue
        n = pick_next(r, t)
        if n and n["date"] <= t + EARNINGS_HORIZON_DAYS * 86400:
            found.append((s, n))
    names: dict[str, str | None] = {}
    if found:
        try:
            qs, _ = await services.get_quotes([s for s, _ in found])
            names = {q["symbol"].upper(): q.get("name") for q in qs}
        except Exception:  # noqa: BLE001 - names are decoration only
            pass
    out = [{"symbol": s, "name": names.get(s), "date": n["date"], "time": n["time"], "epsEstimate": n["epsEstimate"]} for s, n in found]
    out.sort(key=lambda e: (e["date"], e["symbol"]))
    return out, stale
