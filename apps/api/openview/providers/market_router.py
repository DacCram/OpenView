"""Provider router: the single entry point `services.py` uses for quotes, candles and sparks (ARCHITECTURE v4).

Quotes   Yahoo batched v7 supplies the full Quote. Finnhub /quote (keyed, US equities, 55/min) overlays
         price/change/high/low/open/prevClose when its trade time is newer than Yahoo's (regular session) and is the
         PRIMARY when Yahoo is cooling down / failed / missing the symbol. A fresher websocket trade (ws hub) overlays
         `price`. Crypto missing from Yahoo falls back to Binance 24h tickers. Every Quote carries source/session/asOf.
Candles  crypto: Binance -> Yahoo. intraday: Yahoo (prepost -> bars outside the regular session carry `ext: true`).
         1d/1w/1mo: Yahoo -> Stooq CSV on cooldown/429/empty.
"""
from __future__ import annotations

import asyncio
import logging
import math
import time
from datetime import datetime, time as dtime, timedelta, timezone
from typing import Any

from ..cache import ProviderCooldown, UpstreamError
from ..config import settings
from ..freshness import iso
from ..market import FRA, LDN, NY, TKY, session_for, us_session
from . import binance, finnhub, stooq, yahoo

log = logging.getLogger("openview.router")

INTRADAY = {"1m", "5m", "15m", "1h", "4h"}
FINNHUB_MAX_PER_CALL = 60
_STATE_FOR_SESSION = {"regular": "REGULAR", "pre": "PRE", "after": "POST", "closed": "CLOSED"}
_QUOTE_KEYS = ("symbol", "name", "price", "change", "changePct", "prevClose", "open", "high", "low", "volume", "avgVolume30d",
               "marketCap", "pe", "forwardPe", "high52w", "low52w", "currency", "marketState", "ts")


def reset_state() -> None:
    """Fresh provider state (tests)."""
    yahoo.reset_gate()
    stooq.reset()
    binance.reset()
    finnhub.reset_quote_state()


# ------------------------------------------------------------------ health
def providers_health() -> dict[str, Any]:
    y = yahoo.breaker_state()
    return {"yahoo": {"state": y["state"], "until": y["until"], "trips": y["trips"]},
            "finnhub": finnhub.provider_state(), "stooq": stooq.state(), "binance": binance.state()}


# ------------------------------------------------------------------ quotes
def _is_us_ext(symbol: str) -> bool:
    """Symbols that follow the US pre/regular/after equity schedule."""
    s = symbol.upper()
    if s.endswith(("=F", "=X", "-USD")) or s == "DX-Y.NYB" or "." in s:
        return False
    return s not in ("^FTSE", "^N225", "^GDAXI", "^FCHI", "^STOXX50E") and not s.startswith("^")


def _finish(row: dict[str, Any], source: str, fetched: float) -> dict[str, Any]:
    """Normalise to the full Quote shape + freshness fields."""
    out = {k: row.get(k) for k in _QUOTE_KEYS}
    out.update({k: v for k, v in row.items() if k not in out})
    sym = str(out["symbol"]).upper()
    out["symbol"] = sym
    out["session"] = session_for(sym)
    if not out.get("marketState"):
        out["marketState"] = _STATE_FOR_SESSION.get(out["session"], "CLOSED")
    out["source"] = source
    out["asOf"] = iso(fetched)
    return out


def _apply_finnhub(row: dict[str, Any], fq: dict[str, Any]) -> None:
    for k in ("price", "change", "changePct", "prevClose", "ts"):
        if fq.get(k) is not None:
            row[k] = fq[k]
    for k in ("high", "low", "open"):
        if fq.get(k):  # Finnhub reports 0 before the open
            row[k] = fq[k]


def _apply_tick(row: dict[str, Any], price: float, ts: int) -> None:
    row["price"] = price
    prev = row.get("prevClose")
    if prev:
        row["change"] = price - prev
        row["changePct"] = (price / prev - 1) * 100
    if row.get("high") is not None:
        row["high"] = max(row["high"], price)
    if row.get("low") is not None:
        row["low"] = min(row["low"], price)
    row["ts"] = ts


async def get_quotes(symbols: list[str], overlay: bool = True) -> list[dict[str, Any]]:
    """Assembled quotes (input order; symbols no provider could price are omitted). Raises UpstreamError only when
    nothing at all could be fetched. `overlay=False` skips Finnhub/WS (bulk background warming of big universes)."""
    syms = list(dict.fromkeys(s.strip().upper() for s in symbols if s and s.strip()))
    if not syms:
        return []
    rows: dict[str, dict[str, Any]] = {}
    sources: dict[str, str] = {}
    err: Exception | None = None
    try:
        for r in await yahoo.quotes(syms):
            rows[str(r["symbol"]).upper()] = dict(r)
            sources[str(r["symbol"]).upper()] = "yahoo"
    except asyncio.CancelledError:
        raise
    except Exception as e:  # noqa: BLE001  (cooldown / 429 / network)
        err = e
        log.warning("yahoo quotes unavailable (%s): %s", type(e).__name__, e)

    fetched = time.time()
    # crypto Yahoo did not return -> Binance 24h ticker
    miss_crypto = [s for s in syms if s not in rows and binance.is_crypto(s)]
    if miss_crypto:
        try:
            for r in await binance.quotes(miss_crypto):
                rows[r["symbol"]] = r
                sources[r["symbol"]] = "binance"
        except Exception as e:  # noqa: BLE001
            log.info("binance quote fallback failed: %s", e)

    if overlay and settings.finnhub_api_key:
        # Finnhub is primary for symbols Yahoo could not supply; during the regular session it also refreshes the rest
        # (budget permitting: fetch_quote never waits, and non-priority calls leave headroom).
        elig = [s for s in syms if finnhub.quote_eligible(s)]
        first = [s for s in elig if s not in rows]
        rest = [s for s in elig if s in rows and session_for(s) == "regular"]
        want = (first + rest)[:FINNHUB_MAX_PER_CALL]
        results = await asyncio.gather(*[finnhub.fetch_quote(s, priority=s in first) for s in want], return_exceptions=True)
        for s, fq in zip(want, results):
            if not isinstance(fq, dict):
                continue
            if s not in rows:
                rows[s] = {"symbol": s, "name": s, "currency": "USD", "marketState": None}
                _apply_finnhub(rows[s], fq)
                sources[s] = "finnhub"
            elif fq.get("ts", 0) > (rows[s].get("ts") or 0):
                _apply_finnhub(rows[s], fq)
                sources[s] = "finnhub"
        fetched = time.time()

    if overlay:
        from ..ws import hub  # local import: ws imports providers.finnhub

        for s, row in rows.items():
            tick = hub.last_tick(s)
            if tick and tick[1] >= (row.get("ts") or 0) and tick[0] != row.get("price"):
                _apply_tick(row, tick[0], tick[1])
                sources[s] = "binance" if binance.is_crypto(s) else "finnhub"

    if not rows:
        if err is not None:
            raise err if isinstance(err, UpstreamError) else UpstreamError(f"{type(err).__name__}: {err}")
        return []
    return [_finish(rows[s], sources[s], fetched) for s in syms if s in rows and rows[s].get("price") is not None]


# ------------------------------------------------------------------ candles
def tag_ext(symbol: str, candles: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Mark pre/after-hours bars `ext: true` (US equity schedule only)."""
    if not _is_us_ext(symbol):
        return candles
    for c in candles:
        if us_session(c["t"]) in ("pre", "after"):
            c["ext"] = True
    return candles


async def _yahoo_candles(symbol: str, interval: str, rng: str, prepost: bool) -> list[dict[str, Any]]:
    if prepost and interval in INTRADAY:
        return tag_ext(symbol, await yahoo.candles(symbol, interval, rng, prepost=True))
    return await yahoo.candles(symbol, interval, rng)


async def get_candles(symbol: str, interval: str, rng: str, prepost: bool = False) -> tuple[list[dict[str, Any]], str]:
    """(candles, source). Raises UpstreamError when every provider failed."""
    s = symbol.upper()
    if binance.is_crypto(s):
        try:
            return await binance.candles(s, interval, rng), "binance"
        except asyncio.CancelledError:
            raise
        except UpstreamError as e:
            log.info("binance candles %s failed (%s), trying Yahoo", s, e.detail)
        return await _yahoo_candles(s, interval, rng, prepost), "yahoo"
    try:
        return await _yahoo_candles(s, interval, rng, prepost), "yahoo"
    except asyncio.CancelledError:
        raise
    except UpstreamError as e:
        if interval in INTRADAY:
            raise
        try:
            data = await stooq.candles(s, interval, rng)
            log.info("candles %s %s served by stooq (yahoo: %s)", s, interval, e.detail)
            return data, "stooq"
        except UpstreamError as e2:
            raise UpstreamError(f"{e.detail}; stooq: {e2.detail}", e.status) from None


# ------------------------------------------------------------------ candle <-> quote reconciliation
RECONCILE_INTERVALS = ("1d", "1w", "1mo")


def _reconcile_tz(symbol: str):
    """Exchange timezone for a symbol's daily bars; None = no reconciliation (24h futures/FX bar boundaries are
    provider-specific, so we never guess them)."""
    s = symbol.upper()
    if s.endswith(("=F", "=X")) or s == "DX-Y.NYB":
        return None
    if binance.is_crypto(s):
        return timezone.utc
    return _tz_for(s)


def _is_regular_price_ts(symbol: str, tz, ts: float) -> bool:
    """True when `ts` (quote time) falls in the instrument's regular session, so `price` is the regular-session price
    and not an extended-hours print from the Finnhub/WS overlay. US equities get 1 minute of grace past 16:00
    (Yahoo stamps the closing auction at 16:00:00-16:00:59)."""
    if tz is timezone.utc or not _is_us_ext(symbol):
        return True  # crypto / non-US: no separate extended session to leak in
    d = datetime.fromtimestamp(ts, tz)
    return d.weekday() < 5 and dtime(9, 30) <= d.time() <= dtime(16, 1)


def reconcile_with_quote(symbol: str, interval: str, candles: list[dict[str, Any]],
                         quote: dict[str, Any] | None) -> list[dict[str, Any]]:
    """Make the newest bar agree with the live regular-session quote. Yahoo sometimes returns a NaN bar for the latest
    session (dropped by `df_to_candles`) or a lagging last bar; the chart must never end on an older close than the quote.
    1d: append a bar for the quote's trading date when it is after the last bar, or patch the same-date bar.
    1w/1mo: patch the last bar when the quote date falls inside its period (never append).
    Returns a NEW list (cached input is not mutated); unchanged when the quote lacks price/ts or is not a regular price."""
    if interval not in RECONCILE_INTERVALS or not candles or not quote:
        return candles
    price, ts = quote.get("price"), quote.get("ts")
    if not isinstance(price, (int, float)) or isinstance(price, bool) or not math.isfinite(price) or price <= 0:
        return candles
    if not isinstance(ts, (int, float)) or isinstance(ts, bool) or ts <= 0:
        return candles
    tz = _reconcile_tz(symbol)
    if tz is None or not _is_regular_price_ts(symbol, tz, ts):
        return candles
    crypto = tz is timezone.utc
    last = candles[-1]
    qd = datetime.fromtimestamp(ts, tz).date()
    btz = timezone.utc if last["t"] % 86400 == 0 else tz  # UTC-midnight stamped bars (Binance/Stooq) keep their convention
    ld = datetime.fromtimestamp(last["t"], btz).date()
    qvol = quote.get("volume")
    qvol = float(qvol) if isinstance(qvol, (int, float)) and not isinstance(qvol, bool) and qvol > 0 and not crypto else None

    if interval == "1d" and qd > ld:
        tod = datetime.fromtimestamp(last["t"], btz).timetz().replace(tzinfo=None)  # match the existing bars' time-of-day
        t = int(datetime.combine(qd, tod, tzinfo=btz).timestamp())
        if t <= last["t"]:
            return candles
        o = quote.get("open")
        o = float(o) if isinstance(o, (int, float)) and not isinstance(o, bool) and o > 0 else price
        hi = quote.get("high")
        lo = quote.get("low")
        h = max(float(hi), price) if isinstance(hi, (int, float)) and not isinstance(hi, bool) and hi > 0 else price
        l = min(float(lo), price) if isinstance(lo, (int, float)) and not isinstance(lo, bool) and lo > 0 else price
        h, l = max(h, o, price), min(l, o, price)
        return [*candles, {"t": t, "o": float(o), "h": h, "l": l, "c": float(price), "v": int(qvol or 0)}]

    if interval == "1d":
        in_bar = qd == ld
    elif interval == "1w":
        in_bar = ld <= qd < ld + timedelta(days=7)
    else:
        in_bar = (qd.year, qd.month) == (ld.year, ld.month)
    if not in_bar:
        return candles
    patched = dict(last)
    patched["c"] = float(price)
    patched["h"] = max(last["h"], price)
    patched["l"] = min(last["l"], price)
    if qvol is not None and interval == "1d":
        patched["v"] = max(last.get("v") or 0, int(qvol))
    return [*candles[:-1], patched]


# ------------------------------------------------------------------ sparks (ribbon)
_H24 = ("=F", "=X", "-USD")


def _tz_for(symbol: str):
    s = symbol.upper()
    if s.endswith(".L") or s == "^FTSE":
        return LDN
    if s.endswith(".T") or s == "^N225":
        return TKY
    if s.endswith(".DE") or s in ("^GDAXI", "^FCHI", "^STOXX50E"):
        return FRA
    return NY


def session_closes(symbol: str, bars: list[dict[str, Any]], max_points: int = 120) -> list[float]:
    """Closes of the latest session from 5m bars: 24h markets (futures/FX/crypto) -> the last 24h; others -> the last
    bar's exchange-local calendar day (pre/after-hours included when present)."""
    if not bars:
        return []
    last = bars[-1]["t"]
    if symbol.upper().endswith(_H24) or symbol.upper() == "DX-Y.NYB":
        pts = [b["c"] for b in bars if b["t"] > last - 86400]
    else:
        tz = _tz_for(symbol)
        day = datetime.fromtimestamp(last, tz).date()
        pts = [b["c"] for b in bars if datetime.fromtimestamp(b["t"], tz).date() == day]
    if len(pts) > max_points:
        step = len(pts) / max_points
        pts = [pts[int(i * step)] for i in range(max_points)] + [pts[-1]]
    return pts


async def get_sparks(symbols: list[str]) -> dict[str, list[float]]:
    """Latest-session 5m closes (pre/after included) from ONE batched download; symbols without intraday bars fall
    back to the last 30 daily closes (one more batched call for just those)."""
    syms = list(dict.fromkeys(symbols))
    bars: dict[str, list[dict[str, Any]]] = {}
    try:
        bars = await yahoo.daily_bulk(syms, period="5d", interval="5m", chunk=max(len(syms), 1), prepost=True)
    except asyncio.CancelledError:
        raise
    except Exception as e:  # noqa: BLE001
        log.info("intraday sparks unavailable: %s", e)
    out: dict[str, list[float]] = {}
    for s in syms:
        pts = session_closes(s, bars.get(s, []))
        if len(pts) >= 6:
            out[s] = pts
    missing = [s for s in syms if s not in out]
    if missing:
        try:
            for s, v in (await yahoo.spark(missing)).items():
                if v:
                    out[s] = v[-30:]
        except asyncio.CancelledError:
            raise
        except Exception as e:  # noqa: BLE001
            log.info("daily sparks unavailable: %s", e)
    if not out:
        raise UpstreamError("sparks: no bars available")
    return out
