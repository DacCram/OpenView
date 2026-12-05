"""Stooq daily OHLCV fallback (CSV: https://stooq.com/q/d/l/?s={sym}&i=d).

Used by `market_router` when Yahoo is cooling down / empty for daily, weekly and monthly bars. Stooq sometimes answers
with a browser-verification page or an API-key / daily-limit notice instead of CSV. That is detected (the body is not a
CSV header) and surfaced as a clean `UpstreamError`; we never try to solve the verification, and back off for
`BLOCK_COOLDOWN_S` so a blocked Stooq costs nothing.
"""
from __future__ import annotations

import csv
import io
import logging
import time
from datetime import date, datetime, timedelta, timezone
from typing import Any

import httpx

from ..cache import UpstreamError
from .yahoo import range_days

log = logging.getLogger("openview.stooq")

URL = "https://stooq.com/q/d/l/"
BLOCK_COOLDOWN_S = 600.0
HEADER = "date,open,high,low,close"

INDEX_MAP = {
    "^GSPC": "^spx", "^NDX": "^ndx", "^DJI": "^dji", "^IXIC": "^ndq", "^FTSE": "^ukx", "^GDAXI": "^dax", "^N225": "^nkx",
}

_blocked_until = 0.0
_blocked_reason: str | None = None
_last_ok: float | None = None


def reset() -> None:
    global _blocked_until, _blocked_reason, _last_ok
    _blocked_until, _blocked_reason, _last_ok = 0.0, None, None


def state() -> dict[str, Any]:
    cooling = _blocked_until > time.monotonic()
    out: dict[str, Any] = {"state": "cooldown" if cooling else "ok"}
    if cooling:
        out["reason"] = _blocked_reason
    if _last_ok:
        out["lastOk"] = int(_last_ok)
    return out


def to_stooq_symbol(symbol: str) -> str | None:
    """Yahoo symbol -> Stooq symbol, or None when Stooq has no such instrument (futures, FX, crypto, most non-US)."""
    s = symbol.upper().strip()
    if s in INDEX_MAP:
        return INDEX_MAP[s]
    if s.startswith("^") or s.endswith(("=F", "=X", "-USD")):
        return None
    if s.endswith(".L"):
        return s[:-2].lower() + ".uk"
    if "." in s:
        return None
    return s.lower() + ".us"


def parse_csv(text: str) -> list[dict[str, Any]]:
    """Stooq CSV -> candles ascending. Raises UpstreamError('blocked'/'no data') for non-CSV bodies."""
    body = text.lstrip("﻿ \r\n\t")
    if not body.lower().startswith(HEADER):
        low = body[:400].lower()
        if "no data" in low or not body:
            raise UpstreamError("stooq: no data", 404)
        raise _Blocked("stooq: access blocked (verification page / API-key or daily-limit notice instead of CSV)")
    out: list[dict[str, Any]] = []
    for row in csv.DictReader(io.StringIO(body)):
        try:
            d = date.fromisoformat(row["Date"])
            o, h, l, c = (float(row[k]) for k in ("Open", "High", "Low", "Close"))
        except (KeyError, TypeError, ValueError):
            continue
        v = row.get("Volume")
        try:
            vol = int(float(v)) if v not in (None, "") else 0
        except ValueError:
            vol = 0
        out.append({"t": int(datetime(d.year, d.month, d.day, tzinfo=timezone.utc).timestamp()), "o": o, "h": h, "l": l, "c": c, "v": vol})
    out.sort(key=lambda x: x["t"])
    return out


class _Blocked(UpstreamError):
    pass


def resample(candles: list[dict[str, Any]], interval: str) -> list[dict[str, Any]]:
    """Daily -> weekly (Monday-anchored) / monthly (1st-anchored) bars."""
    if interval not in ("1w", "1mo"):
        return candles
    out: list[dict[str, Any]] = []
    cur: dict[str, Any] | None = None
    cur_key: Any = None
    for c in candles:
        d = datetime.fromtimestamp(c["t"], timezone.utc).date()
        if interval == "1w":
            start = d - timedelta(days=d.weekday())
        else:
            start = d.replace(day=1)
        if cur is None or cur_key != start:
            if cur:
                out.append(cur)
            cur_key = start
            cur = {"t": int(datetime(start.year, start.month, start.day, tzinfo=timezone.utc).timestamp()),
                   "o": c["o"], "h": c["h"], "l": c["l"], "c": c["c"], "v": c["v"]}
        else:
            cur["h"] = max(cur["h"], c["h"])
            cur["l"] = min(cur["l"], c["l"])
            cur["c"] = c["c"]
            cur["v"] += c["v"]
    if cur:
        out.append(cur)
    return out


def cutoff(rng: str, today: date | None = None) -> date | None:
    """First calendar day to include for a range (None = everything)."""
    if rng == "max":
        return None
    t = today or datetime.now(timezone.utc).date()
    if rng == "ytd":
        return date(t.year, 1, 1)
    return t - timedelta(days=range_days(rng))


def slice_range(candles: list[dict[str, Any]], rng: str, today: date | None = None) -> list[dict[str, Any]]:
    cut = cutoff(rng, today)
    if cut is None:
        return candles
    ts = int(datetime(cut.year, cut.month, cut.day, tzinfo=timezone.utc).timestamp())
    return [c for c in candles if c["t"] >= ts]


async def candles(symbol: str, interval: str, rng: str) -> list[dict[str, Any]]:
    global _blocked_until, _blocked_reason, _last_ok
    if interval not in ("1d", "1w", "1mo"):
        raise UpstreamError(f"stooq: no {interval} bars", 404)
    sym = to_stooq_symbol(symbol)
    if sym is None:
        raise UpstreamError(f"stooq: unsupported symbol {symbol}", 404)
    if _blocked_until > time.monotonic():
        raise UpstreamError(f"stooq: cooling down ({_blocked_reason})")
    params = {"s": sym, "i": "d"}
    cut = cutoff(rng)
    if cut is not None:
        # weekly/monthly buckets need the whole first period, so start one month early
        params["d1"] = (cut - timedelta(days=31 if interval != "1d" else 0)).strftime("%Y%m%d")
        params["d2"] = (datetime.now(timezone.utc).date() + timedelta(days=1)).strftime("%Y%m%d")
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(10.0, connect=5.0), follow_redirects=True,
                                     headers={"User-Agent": "OpenView/1.0 (+self-hosted dashboard)"}) as c:
            r = await c.get(URL, params=params)
    except httpx.HTTPError as e:
        raise UpstreamError(f"stooq: {type(e).__name__}") from None
    if r.status_code != 200:
        raise UpstreamError(f"stooq: HTTP {r.status_code}")
    try:
        data = parse_csv(r.text)
    except _Blocked as e:
        _blocked_until = time.monotonic() + BLOCK_COOLDOWN_S
        _blocked_reason = e.detail
        log.warning("%s; backing off %.0fs", e.detail, BLOCK_COOLDOWN_S)
        raise UpstreamError(e.detail) from None
    _last_ok = time.time()
    data = slice_range(resample(data, interval), rng)
    if not data:
        raise UpstreamError(f"stooq: no data for {symbol}", 404)
    return data
