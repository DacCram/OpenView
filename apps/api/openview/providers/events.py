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


# ------------------------------------------------------------------ dividends (v4)
TTL_DIVIDENDS = 12 * 3600
DIVIDEND_HORIZON_DAYS = 90


def _to_unix(v: Any) -> int | None:
    """yfinance gives date/datetime/epoch seconds; date-only values are pinned to 12:00 UTC (right calendar day)."""
    if v is None:
        return None
    if isinstance(v, datetime):
        return int((v if v.tzinfo else v.replace(tzinfo=timezone.utc)).timestamp())
    if isinstance(v, date):
        return int(datetime(v.year, v.month, v.day, 12, tzinfo=timezone.utc).timestamp())
    if isinstance(v, (int, float)) and not isinstance(v, bool) and v > 0:
        return int(v)
    return None


def _dividend_sync(symbol: str) -> dict[str, Any]:
    """Blocking yfinance lookup -> {exDate, payDate, amount} (all nullable; {} when the symbol pays no dividend)."""
    import yfinance as yf

    t = yf.Ticker(symbol)
    try:
        cal = t.calendar or {}
    except Exception:  # noqa: BLE001
        cal = {}
    ex, pay = _to_unix(cal.get("Ex-Dividend Date")), _to_unix(cal.get("Dividend Date"))
    info: dict[str, Any] = {}
    if ex is None or ex >= now() - 86400:  # only pay for the heavier info call when the date can matter
        try:
            info = t.get_info() or {}
        except Exception:  # noqa: BLE001
            info = {}
    ex = ex or _to_unix(info.get("exDividendDate"))
    if ex is None:
        return {}
    amt = info.get("lastDividendValue")
    amount = float(amt) if isinstance(amt, (int, float)) and not isinstance(amt, bool) and amt > 0 else None
    return {"exDate": ex, "payDate": pay, "amount": amount}


async def _dividend_row(symbol: str) -> dict[str, Any]:
    row, _ = await swr(f"div:{symbol}", TTL_DIVIDENDS, lambda: yahoo.call(_dividend_sync, symbol, retries=2))
    return row


async def dividend_events(symbols: list[str], ts_now: int | None = None) -> tuple[list[dict[str, Any]], bool]:
    """Upcoming (<= 90 days) ex-dividend dates for equities: [{symbol,name,exDate,payDate,amount}]. Returns (events, stale)."""
    from .. import services

    syms = [s for s in dict.fromkeys(symbols) if asset_class(s) == "equity"]
    if not syms:
        return [], False
    res = await asyncio.gather(*[_dividend_row(s) for s in syms], return_exceptions=True)
    t = ts_now if ts_now is not None else now()
    found: list[tuple[str, dict[str, Any]]] = []
    stale = False
    for s, r in zip(syms, res):
        if isinstance(r, BaseException):
            stale = True
            log.info("dividends %s unavailable: %s", s, type(r).__name__)
            continue
        ex = r.get("exDate") if r else None
        if ex and t - 86400 <= ex <= t + DIVIDEND_HORIZON_DAYS * 86400:
            found.append((s, r))
    names: dict[str, str | None] = {}
    if found:
        try:
            qs, _ = await services.get_quotes([s for s, _ in found])
            names = {q["symbol"].upper(): q.get("name") for q in qs}
        except Exception:  # noqa: BLE001
            pass
    out = [{"symbol": s, "name": names.get(s), "exDate": r["exDate"], "payDate": r.get("payDate"), "amount": r.get("amount")}
           for s, r in found]
    out.sort(key=lambda e: (e["exDate"], e["symbol"]))
    return out, stale
