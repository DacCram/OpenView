"""Optional Finnhub: websocket trade stream for US equities + /stock/profile2 company profile.

The API key never leaves the server and is never logged: the websocket token goes in the connect URL (required by
Finnhub) so every log/exception string that might contain it is passed through `redact()`; REST calls use the
`X-Finnhub-Token` header instead of a query parameter.
"""
from __future__ import annotations

import asyncio
import logging
import re
import json
import time
from typing import Any, Awaitable, Callable

import httpx
import websockets

from ..config import redact, settings

log = logging.getLogger("openview.finnhub")
# websockets logs the request line (including ?token=) at DEBUG; keep its wire logger quiet.
_wire_log = logging.getLogger("openview.finnhub.wire")
_wire_log.setLevel(logging.WARNING)

TickCb = Callable[[str, float, int, float | None], Awaitable[None]]

WS_URL = "wss://ws.finnhub.io"
PROFILE_URL = "https://finnhub.io/api/v1/stock/profile2"
MAX_SYMBOLS = 50  # Finnhub free tier websocket cap

# Plain US tickers incl. share classes (BRK-B / BRK.B). Excludes indices (^), futures (=F), FX (=X), crypto (-USD)
# and Yahoo exchange-suffixed foreign tickers (.NS, .L, ...), none of which the free tier streams/profiles.
US_EQUITY_RE = re.compile(r"^[A-Z]{1,5}(?:[-.][A-Z])?$")
_RATE_LIMIT_RE = re.compile(r"429|rate|limit|too many", re.I)


def is_us_equity(symbol: str) -> bool:
    return bool(US_EQUITY_RE.match(symbol.upper()))


def to_finnhub_symbol(symbol: str) -> str:
    """Yahoo style share-class symbols (BRK-B) -> Finnhub style (BRK.B)."""
    s = symbol.upper()
    return re.sub(r"^([A-Z]{1,5})-([A-Z])$", r"\1.\2", s)


def from_finnhub_symbol(symbol: str) -> str:
    return re.sub(r"^([A-Z]{1,5})\.([A-Z])$", r"\1-\2", symbol.upper())


class FinnhubError(Exception):
    """Sanitized error (message never contains the API key)."""

    def __init__(self, detail: str, status: int | None = None):
        super().__init__(redact(detail))
        self.status = status


# ---------------------------------------------------------------- websocket
class FinnhubStream:
    def __init__(self, on_tick: TickCb):
        self.on_tick = on_tick
        self.symbols: set[str] = set()  # active subscriptions (client-side symbols, e.g. BRK-B), <= MAX_SYMBOLS
        self.max_symbols = MAX_SYMBOLS
        self._lru: dict[str, None] = {}  # every wanted symbol, oldest request first; newest win when over the cap
        self.dropped: set[str] = set()  # wanted but over the cap right now
        self._ws = None
        self._task: asyncio.Task | None = None
        self._healthy = False  # received a non-error frame on the current connection
        self._rate_limited = False
        self._last_error_log = 0.0
        self.last_error: str | None = None

    @property
    def enabled(self) -> bool:
        return bool(settings.finnhub_api_key)

    @property
    def status(self) -> str:
        if not self.enabled:
            return "disabled"
        return "connected" if self._ws is not None else "disconnected"

    def _plan(self, wanted: set[str]) -> set[str]:
        """Refcount/LRU: drop symbols nobody wants, append new ones as newest, keep the newest `max_symbols`."""
        for s in [s for s in self._lru if s not in wanted]:
            del self._lru[s]
        for s in sorted(wanted):
            self._lru.setdefault(s, None)
        order = list(self._lru)
        active = set(order[-self.max_symbols:]) if self.max_symbols > 0 else set()
        self.dropped = set(order) - active
        if self.dropped:
            log.warning("finnhub: %d symbols over the %d symbol cap are not streamed", len(self.dropped), self.max_symbols)
        return active

    async def set_symbols(self, symbols: set[str]) -> None:
        if not self.enabled:
            return
        old = self.symbols
        self.symbols = self._plan({s.upper() for s in symbols})
        if self._ws is not None:
            try:
                for s in sorted(self.symbols - old):
                    await self._ws.send(json.dumps({"type": "subscribe", "symbol": to_finnhub_symbol(s)}))
                for s in sorted(old - self.symbols):
                    await self._ws.send(json.dumps({"type": "unsubscribe", "symbol": to_finnhub_symbol(s)}))
                if not self.symbols:
                    await self._ws.close()  # nobody wants anything: let _run exit
            except Exception:  # noqa: BLE001
                pass
        if self.symbols and (self._task is None or self._task.done()):
            self._task = asyncio.create_task(self._run())

    async def _run(self) -> None:
        backoff = 1
        while self.symbols:
            self._healthy = False
            try:
                async with websockets.connect(
                    f"{WS_URL}?token={settings.finnhub_api_key}", open_timeout=10, logger=_wire_log
                ) as ws:
                    self._ws = ws
                    for s in sorted(self.symbols):
                        await ws.send(json.dumps({"type": "subscribe", "symbol": to_finnhub_symbol(s)}))
                    async for raw in ws:
                        await self._handle(raw)
            except asyncio.CancelledError:
                raise
            except Exception as e:  # noqa: BLE001
                status = getattr(getattr(e, "response", None), "status_code", None)
                if status == 429:
                    self._rate_limited = True
                self.last_error = redact(f"{type(e).__name__}: {e}")
                log.warning("finnhub ws error: %s", self.last_error)
            finally:
                self._ws = None
            if self._healthy:
                backoff = 1  # a working connection dropped: retry quickly, but only once it actually worked
            delay = min(backoff, 30)
            if self._rate_limited:
                delay, self._rate_limited = max(delay, 60), False
            await asyncio.sleep(delay)
            backoff *= 2

    def _log_error_frame(self, msg: Any) -> None:
        text = redact(str(msg))[:200]
        self.last_error = text
        if _RATE_LIMIT_RE.search(text):
            self._rate_limited = True
        mono = time.monotonic()
        if mono - self._last_error_log > 30:  # frames can repeat per message; don't flood the log
            self._last_error_log = mono
            log.warning("finnhub ws error frame: %s", text)

    async def _handle(self, raw: str | bytes) -> None:
        """Parse one frame; malformed frames/ticks are skipped instead of dropping the connection."""
        try:
            msg = json.loads(raw)
        except ValueError:
            return
        if not isinstance(msg, dict):
            return
        kind = msg.get("type")
        if kind == "error":
            self._log_error_frame(msg.get("msg"))
            return
        if kind == "ping":
            self._healthy = True
            return
        if kind != "trade" or not isinstance(msg.get("data"), list):
            return  # unknown frames
        self._healthy = True
        for t in msg["data"]:
            try:
                tick = (from_finnhub_symbol(str(t["s"])), float(t["p"]), int(t["t"] / 1000), t.get("v"))
            except (KeyError, TypeError, ValueError, AttributeError):
                continue
            try:
                await self.on_tick(*tick)
            except Exception as e:  # noqa: BLE001
                log.warning("finnhub tick callback failed: %s", type(e).__name__)

    async def stop(self) -> None:
        self.symbols = set()
        self._lru.clear()
        self.dropped = set()
        if self._task:
            self._task.cancel()


# ---------------------------------------------------------------- REST: company profile
def map_profile(symbol: str, d: dict[str, Any]) -> dict[str, Any]:
    """Finnhub profile2 -> OpenView profile fields (marketCapitalization is in millions of the listing currency)."""
    cap = d.get("marketCapitalization")
    try:
        cap = float(cap) * 1_000_000 if cap not in (None, "") else None
    except (TypeError, ValueError):
        cap = None

    def s(k: str) -> str | None:
        v = d.get(k)
        return str(v) if v not in (None, "") else None

    return {
        "symbol": symbol.upper(), "name": s("name"), "logo": s("logo"), "industry": s("finnhubIndustry"),
        "exchange": s("exchange"), "country": s("country"), "weburl": s("weburl"), "currency": s("currency"),
        "marketCap": cap, "ipo": s("ipo"),
    }


async def fetch_profile(symbol: str) -> dict[str, Any] | None:
    """Mapped profile fields, or None when Finnhub has no data for the symbol / no key / unsupported symbol.
    Raises FinnhubError on transport or HTTP failure (429, 5xx, ...)."""
    key = settings.finnhub_api_key
    if not key or not is_us_equity(symbol):
        return None
    try:
        async with httpx.AsyncClient(timeout=10) as c:
            r = await c.get(PROFILE_URL, params={"symbol": to_finnhub_symbol(symbol)}, headers={"X-Finnhub-Token": key})
    except httpx.HTTPError as e:
        raise FinnhubError(f"profile request failed: {type(e).__name__}") from None
    if r.status_code in (401, 403, 404):
        if r.status_code == 401:
            raise FinnhubError("profile: invalid API key", 401)
        return None  # symbol/plan not covered
    if r.status_code != 200:
        raise FinnhubError(f"profile: HTTP {r.status_code}", r.status_code)
    try:
        data = r.json()
    except ValueError:
        raise FinnhubError("profile: invalid JSON") from None
    if not isinstance(data, dict) or not data.get("name"):
        return None  # Finnhub answers {} for unknown symbols
    return map_profile(symbol, data)


# ---------------------------------------------------------------- REST: company news + analyst recommendations (v3 dossier)
API_BASE = "https://finnhub.io/api/v1"


async def _get_json(path: str, params: dict[str, Any]) -> Any:
    """GET a Finnhub REST endpoint (header auth, never a query token). Returns parsed JSON; raises FinnhubError."""
    key = settings.finnhub_api_key
    if not key:
        raise FinnhubError("no API key")
    try:
        async with httpx.AsyncClient(timeout=10) as c:
            r = await c.get(f"{API_BASE}{path}", params=params, headers={"X-Finnhub-Token": key})
    except httpx.HTTPError as e:
        raise FinnhubError(f"{path} request failed: {type(e).__name__}") from None
    if r.status_code != 200:
        raise FinnhubError(f"{path}: HTTP {r.status_code}", r.status_code)
    try:
        return r.json()
    except ValueError:
        raise FinnhubError(f"{path}: invalid JSON") from None


def map_company_news(rows: Any) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    if not isinstance(rows, list):
        return out
    for n in rows:
        if not isinstance(n, dict):
            continue
        title, url, ts = n.get("headline"), n.get("url"), n.get("datetime")
        if not title or not url or not isinstance(ts, (int, float)) or ts <= 0:
            continue
        item: dict[str, Any] = {"id": f"fh:{n.get('id') or url}", "title": str(title), "url": str(url),
                                "source": str(n.get("source") or "Finnhub"), "publishedAt": int(ts)}
        if n.get("summary"):
            item["summary"] = str(n["summary"])[:400]
        if n.get("image"):
            item["imageUrl"] = str(n["image"])
        out.append(item)
    return out


async def company_news(symbol: str, days: int = 14) -> list[dict[str, Any]]:
    """Company news for the last `days` days. [] when unkeyed / non-US symbol."""
    if not settings.finnhub_api_key or not is_us_equity(symbol):
        return []
    from datetime import date, timedelta

    today = date.today()
    data = await _get_json("/company-news", {"symbol": to_finnhub_symbol(symbol), "from": (today - timedelta(days=days)).isoformat(),
                                             "to": today.isoformat()})
    return map_company_news(data)


def map_recommendation(rows: Any) -> dict[str, int] | None:
    """Finnhub /stock/recommendation (newest period first) -> counts of the latest period."""
    if not isinstance(rows, list) or not rows or not isinstance(rows[0], dict):
        return None
    latest = max((r for r in rows if isinstance(r, dict)), key=lambda r: str(r.get("period") or ""))
    try:
        return {k: int(latest.get(k) or 0) for k in ("strongBuy", "buy", "hold", "sell", "strongSell")}
    except (TypeError, ValueError):
        return None


async def recommendation_counts(symbol: str) -> dict[str, int] | None:
    if not settings.finnhub_api_key or not is_us_equity(symbol):
        return None
    return map_recommendation(await _get_json("/stock/recommendation", {"symbol": to_finnhub_symbol(symbol)}))


# ---------------------------------------------------------------- REST: real-time quote (v4 provider router)
from ..cache import TokenBucket  # noqa: E402  (kept next to its only user)

QUOTE_BUDGET_PER_MIN = 55  # free tier is 60/min: keep headroom for profile/news/recommendation calls
quote_bucket = TokenBucket(QUOTE_BUDGET_PER_MIN / 60.0, 10)  # steady 55/min, short bursts of 10
_quote_cooldown_until = 0.0
_quote_last_ok: float | None = None
_QUOTE_MEMO_S = 5.0
_quote_memo: dict[str, tuple[float, dict[str, Any] | None]] = {}


def reset_quote_state() -> None:
    global quote_bucket, _quote_cooldown_until, _quote_last_ok
    quote_bucket = TokenBucket(QUOTE_BUDGET_PER_MIN / 60.0, 10)
    _quote_cooldown_until, _quote_last_ok = 0.0, None
    _quote_memo.clear()


def quote_eligible(symbol: str) -> bool:
    """US equities/ETFs only: no indices (^), futures (=F), FX (=X), crypto (-USD) or exchange-suffixed tickers (.L ...).
    Share classes written BRK-B are plain US tickers for Finnhub (BRK.B) and stay eligible."""
    s = symbol.upper()
    if s.endswith("-USD") or "^" in s or "=" in s:
        return False
    return bool(re.match(r"^[A-Z]{1,5}(?:-[A-Z])?$", s))


def provider_state() -> dict[str, Any]:
    keyed = bool(settings.finnhub_api_key)
    cooling = _quote_cooldown_until > time.monotonic()
    out: dict[str, Any] = {"state": "disabled" if not keyed else "cooldown" if cooling else "ok", "keyed": keyed,
                           "budgetPerMin": QUOTE_BUDGET_PER_MIN}
    if _quote_last_ok:
        out["lastOk"] = int(_quote_last_ok)
    return out


def map_quote(symbol: str, d: Any) -> dict[str, Any] | None:
    """Finnhub /quote {c,d,dp,h,l,o,pc,t} -> partial OpenView Quote. None when Finnhub has no data (c == 0 / t == 0)."""
    if not isinstance(d, dict):
        return None

    def f(k: str) -> float | None:
        v = d.get(k)
        try:
            return float(v) if v is not None else None
        except (TypeError, ValueError):
            return None

    c, t = f("c"), f("t")
    if not c or not t:
        return None
    return {"symbol": symbol.upper(), "price": c, "change": f("d"), "changePct": f("dp"), "high": f("h"), "low": f("l"),
            "open": f("o"), "prevClose": f("pc"), "ts": int(t)}


async def fetch_quote(symbol: str, *, priority: bool = True) -> dict[str, Any] | None:
    """One /quote call, rate-limited by `quote_bucket` (55/min). Never waits: returns None when the budget is spent
    (`priority=False` callers leave 12 tokens of headroom for interactive ones), when unkeyed/ineligible, or on any
    failure. Results are memoised for 5s. 429 -> 60s cool-down. Errors are redacted."""
    global _quote_cooldown_until, _quote_last_ok
    key = settings.finnhub_api_key
    s = symbol.upper()
    if not key or not quote_eligible(s):
        return None
    mono = time.monotonic()
    memo = _quote_memo.get(s)
    if memo and mono - memo[0] < _QUOTE_MEMO_S:
        return memo[1]
    if _quote_cooldown_until > mono or not quote_bucket.try_acquire(1.0, reserve=0.0 if priority else 12.0):
        return None
    try:
        data = await _get_json("/quote", {"symbol": to_finnhub_symbol(s)})
    except FinnhubError as e:
        if e.status == 429:
            _quote_cooldown_until = time.monotonic() + 60.0
        log.warning("finnhub quote %s failed: %s", s, e)
        return None
    except Exception as e:  # noqa: BLE001
        log.warning("finnhub quote %s failed: %s", s, redact(f"{type(e).__name__}: {e}"))
        return None
    _quote_last_ok = time.time()
    q = map_quote(s, data)
    _quote_memo[s] = (time.monotonic(), q)
    return q
