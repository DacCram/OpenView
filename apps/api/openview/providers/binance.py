"""Binance public market data (no key): klines for X-USD crypto pairs + 24h ticker. api.binance.com first, then
data-api.binance.vision (the geo-unrestricted market-data mirror)."""
from __future__ import annotations

import asyncio
import calendar
import logging
import time
from typing import Any

import httpx

from ..cache import UpstreamError

log = logging.getLogger("openview.binance")

HOSTS = ["https://api.binance.com", "https://data-api.binance.vision"]
INTERVALS = {"1m": "1m", "5m": "5m", "15m": "15m", "1h": "1h", "4h": "4h", "1d": "1d", "1w": "1w", "1mo": "1M"}
STEP_S = {"1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400, "1w": 7 * 86400, "1mo": 31 * 86400}
RANGE_S = {"1d": 86400, "5d": 5 * 86400, "1mo": 31 * 86400, "3mo": 92 * 86400, "6mo": 183 * 86400, "1y": 366 * 86400,
           "2y": 731 * 86400, "5y": 1827 * 86400}
MAX_START = 1502942400  # 2017-08-17, Binance listing of BTCUSDT
PAGE = 1000
MAX_PAGES = 12
# intraday history is capped like Yahoo's (keeps page counts bounded and the chart contract identical)
INTRADAY_CAP = {"1m": "5d", "5m": "1mo", "15m": "1mo", "1h": "2y"}

_cooldown_until = 0.0
_last_ok: float | None = None
_host_idx = 0


def reset() -> None:
    global _cooldown_until, _last_ok, _host_idx
    _cooldown_until, _last_ok, _host_idx = 0.0, None, 0


def state() -> dict[str, Any]:
    out: dict[str, Any] = {"state": "cooldown" if _cooldown_until > time.monotonic() else "ok"}
    if _last_ok:
        out["lastOk"] = int(_last_ok)
    return out


def is_crypto(symbol: str) -> bool:
    return symbol.upper().endswith("-USD")


def to_pair(symbol: str) -> str:
    """BTC-USD -> BTCUSDT."""
    return symbol.upper().replace("-USD", "USDT")


async def _get(path: str, params: dict[str, Any]) -> Any:
    global _cooldown_until, _last_ok, _host_idx
    if _cooldown_until > time.monotonic():
        raise UpstreamError("binance: cooling down")
    last: str = "no host"
    for i in range(len(HOSTS)):
        host = HOSTS[(_host_idx + i) % len(HOSTS)]
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(10.0, connect=5.0)) as c:
                r = await c.get(host + path, params=params)
        except httpx.HTTPError as e:
            last = f"{type(e).__name__}"
            continue
        if r.status_code in (418, 429):
            _cooldown_until = time.monotonic() + (60.0 if r.status_code == 429 else 300.0)
            raise UpstreamError(f"binance: HTTP {r.status_code} (rate limited)")
        if r.status_code in (400, 404):
            raise UpstreamError(f"binance: unknown symbol/params ({r.status_code})", 404)
        if r.status_code != 200:
            last = f"HTTP {r.status_code}"  # 451 (geo-blocked) etc.: try the mirror
            continue
        try:
            data = r.json()
        except ValueError:
            last = "invalid JSON"
            continue
        _host_idx = (_host_idx + i) % len(HOSTS)
        _last_ok = time.time()
        return data
    raise UpstreamError(f"binance: {last}")


def map_klines(rows: list[list[Any]]) -> list[dict[str, Any]]:
    out = []
    for k in rows:
        try:
            out.append({"t": int(k[0] // 1000), "o": float(k[1]), "h": float(k[2]), "l": float(k[3]), "c": float(k[4]),
                        "v": round(float(k[5]), 6)})
        except (TypeError, ValueError, IndexError):
            continue
    return out


def plan_pages(interval: str, rng: str, now_s: float | None = None) -> list[int]:
    """startTime (ms) of each <=1000 bar page covering the range."""
    now_s = now_s or time.time()
    if rng == "max":
        start: float = MAX_START
    elif rng == "ytd":
        start = calendar.timegm((time.gmtime(now_s).tm_year, 1, 1, 0, 0, 0))
    else:
        start = now_s - RANGE_S[rng]
    cap = INTRADAY_CAP.get(interval)
    if cap:
        start = max(start, now_s - RANGE_S[cap])
    start = max(int(start), MAX_START)
    step = STEP_S[interval]
    starts: list[int] = []
    while start < now_s and len(starts) < MAX_PAGES:
        starts.append(start * 1000)
        start += PAGE * step
    return starts


async def candles(symbol: str, interval: str, rng: str) -> list[dict[str, Any]]:
    if interval not in INTERVALS:
        raise UpstreamError(f"binance: unsupported interval {interval}", 404)
    if not is_crypto(symbol):
        raise UpstreamError(f"binance: {symbol} is not a crypto pair", 404)
    pair = to_pair(symbol)
    starts = plan_pages(interval, rng)
    sem = asyncio.Semaphore(3)

    async def page(st: int) -> list[list[Any]]:
        async with sem:
            return await _get("/api/v3/klines", {"symbol": pair, "interval": INTERVALS[interval], "startTime": st, "limit": PAGE})

    pages = await asyncio.gather(*[page(st) for st in starts])
    seen: dict[int, dict[str, Any]] = {}
    for rows in pages:
        for c in map_klines(rows):
            seen[c["t"]] = c
    out = [seen[t] for t in sorted(seen)]
    if not out:
        raise UpstreamError(f"binance: no klines for {symbol}", 404)
    return out


def map_ticker(symbol: str, d: dict[str, Any]) -> dict[str, Any] | None:
    try:
        price = float(d["lastPrice"])
        return {
            "symbol": symbol.upper(), "name": symbol.upper(), "price": price, "change": float(d["priceChange"]),
            "changePct": float(d["priceChangePercent"]), "prevClose": float(d["prevClosePrice"]),
            "open": float(d["openPrice"]), "high": float(d["highPrice"]), "low": float(d["lowPrice"]),
            "volume": float(d["volume"]), "avgVolume30d": None, "marketCap": None, "pe": None, "forwardPe": None,
            "high52w": None, "low52w": None, "currency": "USD", "marketState": "REGULAR",
            "ts": int(d.get("closeTime", time.time() * 1000) // 1000),
        }
    except (KeyError, TypeError, ValueError):
        return None


async def quotes(symbols: list[str]) -> list[dict[str, Any]]:
    """24h-ticker quotes for X-USD symbols (used when Yahoo is cooling down)."""
    syms = [s.upper() for s in symbols if is_crypto(s)]
    if not syms:
        return []

    async def one(s: str) -> dict[str, Any] | None:
        try:
            return map_ticker(s, await _get("/api/v3/ticker/24hr", {"symbol": to_pair(s)}))
        except UpstreamError as e:
            log.info("binance ticker %s: %s", s, e.detail)
            return None

    res = await asyncio.gather(*[one(s) for s in syms])
    return [q for q in res if q]
