"""yfinance-backed provider. All blocking calls run via asyncio.to_thread behind a semaphore with retry/backoff."""
from __future__ import annotations

import asyncio
import logging
import math
import random
import re
import time
from datetime import datetime, timezone
from typing import Any, Callable, TypeVar

from ..cache import ProviderCooldown, TokenBucket, UpstreamError

# Import yfinance eagerly, once, on the main thread: its first import is not thread-safe, and the gate runs fetchers in
# worker threads (concurrent first use raised "cannot import name 'YfData' from partially initialized module").
try:  # pragma: no cover - import guard
    import yfinance  # noqa: F401
    from yfinance.data import YfData  # noqa: F401
except Exception:  # noqa: BLE001
    pass

log = logging.getLogger("openview.yahoo")
T = TypeVar("T")

QUOTE_URL = "https://query1.finance.yahoo.com/v7/finance/quote"

INTERVAL_MAP = {"1m": "1m", "5m": "5m", "15m": "15m", "1h": "60m", "4h": "60m", "1d": "1d", "1w": "1wk", "1mo": "1mo"}
RANGES = ["1d", "5d", "1mo", "3mo", "6mo", "ytd", "1y", "2y", "5y", "max"]
# longest range Yahoo allows per base interval
MAX_RANGE = {"1m": "5d", "5m": "1mo", "15m": "1mo", "60m": "2y"}
INTRADAY_BASE = {"1m", "5m", "15m", "60m"}
_RANGE_DAYS = {"1d": 1, "5d": 5, "1mo": 30, "3mo": 90, "6mo": 180, "1y": 365, "2y": 730, "5y": 1825, "max": 10**6}


# ---------------------------------------------------------------- gate: token bucket + semaphore + singleflight + 429 breaker
BREAKER_BASE_S = 30.0
BREAKER_MAX_S = 900.0
RATE_PER_SEC = 2.0
BURST = 4
CONCURRENCY = 4

_RATE_RE = re.compile(r"\b429\b|too many requests|rate.?limit", re.I)
_clock: Callable[[], float] = time.monotonic  # tests may swap this (breaker timing only)
bucket = TokenBucket(RATE_PER_SEC, BURST)


def is_rate_limited(e: BaseException) -> bool:
    """HTTP 429 / yfinance YFRateLimitError / 'Too Many Requests' text, anywhere in the exception chain."""
    seen: set[int] = set()
    cur: BaseException | None = e
    while cur is not None and id(cur) not in seen:
        seen.add(id(cur))
        if type(cur).__name__ == "YFRateLimitError":
            return True
        if getattr(cur, "status", None) == 429 or getattr(getattr(cur, "response", None), "status_code", None) == 429:
            return True
        if _RATE_RE.search(f"{cur}"):
            return True
        cur = cur.__cause__ or cur.__context__
    return False


class Breaker:
    """429 circuit breaker. Open for 30s, doubling per consecutive trip up to 900s. After the cool-down a single
    probe call is allowed (half-open); success closes it, another 429 re-opens it with the doubled cool-down."""

    def __init__(self) -> None:
        self.reset()

    def reset(self) -> None:
        self.trips = 0  # consecutive trips (drives the doubling); 0 once a call succeeds
        self.total = 0
        self.open_until = 0.0  # monotonic
        self.until_wall: float | None = None
        self.probing = False

    def remaining(self) -> float:
        return max(0.0, self.open_until - _clock())

    def check(self) -> bool:
        """Raise ProviderCooldown while open; True if the caller is the half-open probe."""
        rem = self.remaining()
        if rem > 0:
            raise ProviderCooldown(f"Yahoo rate-limited; cooling down {rem:.0f}s", self.until_wall)
        if self.trips > 0:
            if self.probing:
                raise ProviderCooldown("Yahoo rate-limited; probing for recovery", self.until_wall)
            self.probing = True
            return True
        return False

    def success(self) -> None:
        if self.remaining() > 0:
            return  # a call that was already in flight when the breaker opened
        self.trips, self.open_until, self.until_wall, self.probing = 0, 0.0, None, False

    def trip(self) -> ProviderCooldown:
        self.trips += 1
        self.total += 1
        cd = min(BREAKER_BASE_S * 2 ** (self.trips - 1), BREAKER_MAX_S)
        self.open_until = _clock() + cd
        self.until_wall = time.time() + cd
        self.probing = False
        log.warning("yahoo 429: breaker open for %.0fs (consecutive trips=%d)", cd, self.trips)
        return ProviderCooldown(f"Yahoo rate-limited; cooling down {cd:.0f}s", self.until_wall)

    def state(self) -> dict[str, Any]:
        cooling = self.remaining() > 0
        return {"state": "cooldown" if cooling else "ok", "until": int(self.until_wall) if cooling and self.until_wall else None,
                "trips": self.trips, "totalTrips": self.total}


breaker = Breaker()


def breaker_state() -> dict[str, Any]:
    """{state: "ok"|"cooldown", until: unix seconds|None, trips: consecutive trips}."""
    return breaker.state()


class _Gate:
    """Per-event-loop primitives (asyncio objects must not be shared across loops, e.g. one loop per pytest test)."""

    def __init__(self) -> None:
        self.loop: asyncio.AbstractEventLoop | None = None
        self.sem = asyncio.Semaphore(CONCURRENCY)
        self.inflight: dict[str, asyncio.Future] = {}


_gate = _Gate()


def _g() -> _Gate:
    loop = asyncio.get_running_loop()
    if _gate.loop is not loop:
        _gate.loop, _gate.sem, _gate.inflight = loop, asyncio.Semaphore(CONCURRENCY), {}
    return _gate


def reset_gate() -> None:
    """Fresh breaker/bucket/singleflight state (tests, and recovery after a manual operator reset)."""
    global bucket
    breaker.reset()
    bucket = TokenBucket(RATE_PER_SEC, BURST)
    _gate.loop = None


def _flight_key(fn: Callable[..., Any], args: tuple, kwargs: dict[str, Any]) -> str | None:
    """Singleflight key = function identity + arguments. Lambdas/closures/partials are never coalesced (their captured
    state is invisible here), so only module-level functions and methods participate."""
    name = getattr(fn, "__qualname__", None)
    if not name or "<lambda>" in name or "<locals>" in name:
        return None
    return f"{getattr(fn, '__module__', '')}.{name}|{args!r}|{sorted(kwargs.items())!r}"


def _consume(t: asyncio.Future) -> None:
    if not t.cancelled():
        t.exception()


async def _execute(fn: Callable[..., T], args: tuple, kwargs: dict[str, Any], retries: int, cost: float) -> T:
    g = _g()
    last: Exception | None = None
    for attempt in range(retries):
        probe = breaker.check()  # ProviderCooldown while open: no retries, no sleep
        try:
            await bucket.acquire(cost)
            if breaker.remaining() > 0:  # opened while we waited for a token
                raise ProviderCooldown(f"Yahoo rate-limited; cooling down {breaker.remaining():.0f}s", breaker.until_wall)
            async with g.sem:
                res = await asyncio.to_thread(fn, *args, **kwargs)
            breaker.success()
            return res
        except ProviderCooldown:
            raise
        except asyncio.CancelledError:
            raise
        except Exception as e:  # noqa: BLE001
            if is_rate_limited(e):
                raise breaker.trip() from e
            last = e
            log.warning("yfinance call %s failed (attempt %d): %s", getattr(fn, "__name__", fn), attempt + 1, e)
        finally:
            if probe:
                breaker.probing = False
        if attempt < retries - 1:
            await asyncio.sleep(0.6 * (2**attempt) + random.random() * 0.3)
    raise UpstreamError(f"yfinance: {last}")


async def call(fn: Callable[..., T], *args: Any, retries: int = 3, cost: float = 1.0, **kwargs: Any) -> T:
    """Run blocking `fn` in a thread behind the Yahoo gate (every Yahoo caller in the repo goes through here):
    429 circuit breaker (raises ProviderCooldown at once while open) -> singleflight (identical concurrent calls share
    one upstream call) -> token bucket (~2 req/s, burst 4; `cost` = number of upstream HTTP requests the call makes)
    -> semaphore(4). Non-429 errors retry with exponential backoff + jitter."""
    if breaker.remaining() > 0:
        raise ProviderCooldown(f"Yahoo rate-limited; cooling down {breaker.remaining():.0f}s", breaker.until_wall)
    key = _flight_key(fn, args, kwargs)
    if key is None:
        return await _execute(fn, args, kwargs, retries, cost)
    g = _g()
    task = g.inflight.get(key)
    if task is None or task.done():
        task = asyncio.ensure_future(_execute(fn, args, kwargs, retries, cost))
        task.add_done_callback(_consume)
        g.inflight[key] = task
        task.add_done_callback(lambda _t, k=key, inflight=g.inflight: inflight.pop(k, None) if inflight.get(k) is _t else None)
    # shield: one caller giving up must not cancel the shared call
    return await asyncio.shield(task)


def range_days(rng: str, today: datetime | None = None) -> int:
    if rng == "ytd":
        d = today or datetime.now(timezone.utc)
        return d.timetuple().tm_yday
    return _RANGE_DAYS[rng]


def clamp_range(base_interval: str, rng: str) -> str:
    cap = MAX_RANGE.get(base_interval)
    if cap and range_days(rng) > range_days(cap):
        return cap
    return rng


def _num(v: Any) -> float | None:
    if v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(f) or math.isinf(f) else f


def df_to_candles(df: Any) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    if df is None or len(df) == 0:
        return out
    for ts, row in zip(df.index, df.to_dict("records")):
        o, h, l, c = (_num(row.get(k)) for k in ("Open", "High", "Low", "Close"))
        if o is None or h is None or l is None or c is None:
            continue
        out.append({"t": int(ts.timestamp()), "o": o, "h": h, "l": l, "c": c, "v": int(_num(row.get("Volume")) or 0)})
    out.sort(key=lambda x: x["t"])
    return out


def resample_4h(candles: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    bucket = 4 * 3600
    cur: dict[str, Any] | None = None
    for c in candles:
        b = c["t"] - (c["t"] % bucket)
        if cur is None or cur["t"] != b:
            if cur:
                out.append(cur)
            cur = {"t": b, "o": c["o"], "h": c["h"], "l": c["l"], "c": c["c"], "v": c["v"]}
        else:
            cur["h"] = max(cur["h"], c["h"])
            cur["l"] = min(cur["l"], c["l"])
            cur["c"] = c["c"]
            cur["v"] += c["v"]
    if cur:
        out.append(cur)
    return out


def _fetch_history(symbol: str, period: str, interval: str, prepost: bool = False) -> list[dict[str, Any]]:
    import yfinance as yf

    df = yf.Ticker(symbol).history(period=period, interval=interval, auto_adjust=False, actions=False, prepost=prepost)
    return df_to_candles(df)


async def candles(symbol: str, interval: str, rng: str, prepost: bool = False) -> list[dict[str, Any]]:
    """OHLCV bars. `prepost` (intraday only) includes pre/after-hours bars; callers tag them `ext` (market_router)."""
    base = INTERVAL_MAP[interval]
    period = clamp_range(base, rng)
    if prepost and base in INTRADAY_BASE:
        data = await call(_fetch_history, symbol, period, base, True)
    else:
        data = await call(_fetch_history, symbol, period, base)
    if not data:
        raise UpstreamError(f"no candle data for {symbol}", 404)
    return resample_4h(data) if interval == "4h" else data


# ---------------------------------------------------------------- quotes
def map_quote(r: dict[str, Any]) -> dict[str, Any]:
    """Yahoo v7 quote row -> contract Quote. Extended-hours fields follow the market state: PRE -> preMarket*,
    POST/CLOSED/PREPRE -> postMarket* (the last after-hours move), REGULAR -> none (Yahoo leaves yesterday's values)."""
    state = r.get("marketState")
    pre_p, pre_c = _num(r.get("preMarketPrice")), _num(r.get("preMarketChangePercent"))
    post_p, post_c = _num(r.get("postMarketPrice")), _num(r.get("postMarketChangePercent"))
    q: dict[str, Any] = {
        "symbol": r.get("symbol"),
        "name": r.get("shortName") or r.get("longName") or r.get("symbol"),
        "price": _num(r.get("regularMarketPrice")),
        "change": _num(r.get("regularMarketChange")),
        "changePct": _num(r.get("regularMarketChangePercent")),
        "prevClose": _num(r.get("regularMarketPreviousClose")),
        "open": _num(r.get("regularMarketOpen")),
        "high": _num(r.get("regularMarketDayHigh")),
        "low": _num(r.get("regularMarketDayLow")),
        "volume": _num(r.get("regularMarketVolume")),
        "avgVolume30d": _num(r.get("averageDailyVolume3Month")),
        "marketCap": _num(r.get("marketCap")),
        "pe": _num(r.get("trailingPE")),
        "forwardPe": _num(r.get("forwardPE")),
        "high52w": _num(r.get("fiftyTwoWeekHigh")),
        "low52w": _num(r.get("fiftyTwoWeekLow")),
        "currency": r.get("currency"),
        "marketState": state,
        "ts": int(r.get("regularMarketTime") or 0),
    }
    if state in ("PRE",) and pre_p is not None:
        q.update(preMarketPrice=pre_p, preMarketChangePct=pre_c, extPrice=pre_p, extChangePct=pre_c)
    elif state in ("POST", "POSTPOST", "CLOSED", "PREPRE") and post_p is not None:
        q.update(postMarketPrice=post_p, postMarketChangePct=post_c, extPrice=post_p, extChangePct=post_c)
    return q


def _fetch_quotes(symbols: list[str]) -> list[dict[str, Any]]:
    from yfinance.data import YfData

    resp = YfData().get(QUOTE_URL, params={"symbols": ",".join(symbols)})
    resp.raise_for_status()
    return [map_quote(r) for r in resp.json()["quoteResponse"]["result"]]


FALLBACK_MAX = 12  # per-symbol history fallback is one Yahoo request per symbol: keep it small


def _fetch_quotes_fallback(symbols: list[str]) -> list[dict[str, Any]]:
    import yfinance as yf

    out = []
    for s in symbols:
        df = yf.Ticker(s).history(period="5d", interval="1d", auto_adjust=False, actions=False)
        if df is None or len(df) == 0:
            continue
        last = df.iloc[-1]
        prev = float(df.iloc[-2]["Close"]) if len(df) > 1 else None
        price = float(last["Close"])
        out.append({
            "symbol": s, "name": s, "price": price,
            "change": price - prev if prev else None,
            "changePct": (price / prev - 1) * 100 if prev else None,
            "prevClose": prev, "open": _num(last["Open"]), "high": _num(last["High"]), "low": _num(last["Low"]),
            "volume": _num(last["Volume"]), "avgVolume30d": None, "marketCap": None, "pe": None, "forwardPe": None,
            "high52w": None, "low52w": None, "currency": "USD", "marketState": None, "ts": int(df.index[-1].timestamp()),
        })
    return out


async def quotes(symbols: list[str]) -> list[dict[str, Any]]:
    """Batched v7 quotes (<=50 per upstream call; identical concurrent batches are coalesced by `call`)."""
    symbols = list(dict.fromkeys(s for s in symbols if s))
    if not symbols:
        return []
    out: list[dict[str, Any]] = []
    for i in range(0, len(symbols), 50):
        chunk = symbols[i : i + 50]
        try:
            res = await call(_fetch_quotes, chunk, retries=2)
        except ProviderCooldown:
            if out:
                break  # serve what we have; the caller fills the rest from its cache
            raise
        except UpstreamError:
            fb = chunk[:FALLBACK_MAX]
            res = await call(_fetch_quotes_fallback, fb, retries=1, cost=len(fb))
        out.extend(res)
    order = {s.upper(): i for i, s in enumerate(symbols)}
    out = [q for q in out if q.get("symbol") and q.get("price") is not None]
    out.sort(key=lambda q: order.get(str(q["symbol"]).upper(), 999))
    return out


# ---------------------------------------------------------------- bulk daily / spark
def _split(df: Any, symbols: list[str]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    if df is None or len(df) == 0:
        return out
    if getattr(df.columns, "nlevels", 1) > 1:
        lvl0 = set(df.columns.get_level_values(0))
        for s in symbols:
            if s in lvl0:
                sub = df[s].dropna(how="all")
                if len(sub):
                    out[s] = sub
    elif len(symbols) == 1:
        out[symbols[0]] = df.dropna(how="all")
    return out


class _YfLogCapture(logging.Handler):
    """yf.download swallows per-ticker errors (incl. 429) into log lines: capture them so the gate can see a 429."""

    def __init__(self) -> None:
        super().__init__(logging.ERROR)
        self.rate_limited = False

    def emit(self, record: logging.LogRecord) -> None:
        try:
            if _RATE_RE.search(record.getMessage()):
                self.rate_limited = True
        except Exception:  # noqa: BLE001
            pass


def _download(symbols: list[str], period: str, interval: str, prepost: bool = False) -> dict[str, Any]:
    import yfinance as yf

    cap = _YfLogCapture()
    ylog = logging.getLogger("yfinance")
    ylog.addHandler(cap)
    try:
        df = yf.download(
            symbols, period=period, interval=interval, group_by="ticker", auto_adjust=False, prepost=prepost,
            progress=False, threads=min(len(symbols), CONCURRENCY), timeout=30,
        )
    finally:
        ylog.removeHandler(cap)
    out = _split(df, symbols)
    if cap.rate_limited and not out:
        raise RuntimeError("Too Many Requests (yfinance download)")
    return out


async def daily_bulk(symbols: list[str], period: str = "1y", interval: str = "1d", chunk: int = 20,
                     prepost: bool = False) -> dict[str, list[dict[str, Any]]]:
    result: dict[str, list[dict[str, Any]]] = {}
    for i in range(0, len(symbols), chunk):
        part = symbols[i : i + chunk]
        try:
            args = (part, period, interval, True) if prepost else (part, period, interval)
            frames = await call(_download, *args, cost=max(1.0, len(part) / 2))
        except ProviderCooldown as e:
            log.warning("bulk download skipped: %s", e)
            break
        except UpstreamError as e:
            log.warning("bulk download chunk failed: %s", e)
            continue
        for s, df in frames.items():
            c = df_to_candles(df)
            if c:
                result[s] = c
    return result


async def spark(symbols: list[str]) -> dict[str, list[float]]:
    bars = await daily_bulk(symbols, period="1mo", interval="1d")
    return {s: [c["c"] for c in v] for s, v in bars.items()}


# ---------------------------------------------------------------- search / profile
def _search(q: str) -> list[dict[str, Any]]:
    import yfinance as yf

    res = yf.Search(q, max_results=10, news_count=0).quotes
    out = []
    for r in res:
        if not r.get("symbol"):
            continue
        out.append({
            "symbol": r["symbol"],
            "name": r.get("shortname") or r.get("longname") or r["symbol"],
            "exchange": r.get("exchDisp") or r.get("exchange") or "",
            "type": r.get("quoteType") or r.get("typeDisp") or "",
        })
    return out


async def search(q: str) -> list[dict[str, Any]]:
    return await call(_search, q, retries=2)


def _profile(symbol: str) -> dict[str, Any]:
    import yfinance as yf

    info = yf.Ticker(symbol).get_info()
    return {
        "description": info.get("longBusinessSummary"),
        "sector": info.get("sector"),
        "industry": info.get("industry"),
        "metrics": {
            k: _num(info.get(k)) for k in (
                "trailingPE", "forwardPE", "priceToBook", "priceToSalesTrailing12Months", "enterpriseToEbitda",
                "profitMargins", "operatingMargins", "grossMargins", "returnOnEquity", "returnOnAssets",
                "revenueGrowth", "earningsGrowth", "debtToEquity", "currentRatio", "dividendYield", "beta",
                "totalRevenue", "ebitda", "netIncomeToCommon", "freeCashflow", "totalCash", "totalDebt",
                "trailingEps", "forwardEps", "marketCap", "sharesOutstanding",
            )
        },
    }


async def profile(symbol: str) -> dict[str, Any]:
    return await call(_profile, symbol, retries=2)


# ---------------------------------------------------------------- v3 dossier helpers (additive)
INFO_FIELDS = (
    "shortName", "longName", "fullExchangeName", "exchange", "sector", "industry", "currency",
    "currentPrice", "regularMarketPrice", "marketCap", "trailingPE", "forwardPE", "trailingEps",
    "priceToSalesTrailing12Months", "priceToBook", "enterpriseToEbitda", "pegRatio", "trailingPegRatio", "earningsGrowth",
    "dividendYield", "dividendRate", "trailingAnnualDividendYield",
    "profitMargins", "grossMargins", "operatingMargins", "revenueGrowth", "returnOnEquity", "debtToEquity",
    "beta", "shortPercentOfFloat", "fiftyTwoWeekHigh", "fiftyTwoWeekLow", "averageVolume", "averageDailyVolume3Month",
    "recommendationMean", "numberOfAnalystOpinions", "targetLowPrice", "targetMeanPrice", "targetMedianPrice", "targetHighPrice",
    "quoteType",
)
_INFO_STR = {"shortName", "longName", "fullExchangeName", "exchange", "sector", "industry", "currency", "quoteType"}


def _info(symbol: str) -> dict[str, Any]:
    import yfinance as yf

    raw = yf.Ticker(symbol).get_info() or {}
    return {k: (raw.get(k) if k in _INFO_STR else _num(raw.get(k))) for k in INFO_FIELDS}


async def info(symbol: str) -> dict[str, Any]:
    """Selected yfinance `info` fields (numbers are float|None, strings str|None)."""
    data = await call(_info, symbol, retries=2)
    if not any(v is not None for v in data.values()):
        raise UpstreamError(f"no info for {symbol}", 404)
    return data


def _rec_counts(symbol: str) -> dict[str, int] | None:
    import yfinance as yf

    df = yf.Ticker(symbol).recommendations_summary
    if df is None or len(df) == 0:
        return None
    row = df.iloc[0]
    try:
        return {k: int(row[k]) for k in ("strongBuy", "buy", "hold", "sell", "strongSell")}
    except (KeyError, TypeError, ValueError):
        return None


async def recommendation_counts(symbol: str) -> dict[str, int] | None:
    return await call(_rec_counts, symbol, retries=2)


def _news_item(n: dict[str, Any]) -> dict[str, Any] | None:
    """Map one yfinance news dict (new `content` shape or legacy flat shape) to a DossierNews dict."""
    from datetime import datetime

    c = n.get("content") if isinstance(n.get("content"), dict) else n
    title = c.get("title")
    url = ((c.get("canonicalUrl") or {}).get("url") or (c.get("clickThroughUrl") or {}).get("url") or c.get("link") or c.get("url"))
    if not title or not url:
        return None
    ts = 0
    pd = c.get("pubDate") or c.get("displayTime")
    if isinstance(pd, str):
        try:
            ts = int(datetime.fromisoformat(pd.replace("Z", "+00:00")).timestamp())
        except ValueError:
            ts = 0
    elif c.get("providerPublishTime"):
        ts = int(c["providerPublishTime"])
    if not ts:
        return None
    out: dict[str, Any] = {
        "id": f"yf:{n.get('id') or c.get('id') or url}", "title": str(title), "url": str(url),
        "source": ((c.get("provider") or {}).get("displayName") or c.get("publisher") or "Yahoo Finance"),
        "publishedAt": ts,
    }
    if c.get("summary") or c.get("description"):
        out["summary"] = str(c.get("summary") or c.get("description"))[:400]
    res = (c.get("thumbnail") or {}).get("resolutions") or []
    img = next((r.get("url") for r in res if r.get("tag") != "original" and r.get("url")), None) or (res[0].get("url") if res else None)
    if img:
        out["imageUrl"] = img
    return out


def _ticker_news(symbol: str) -> list[dict[str, Any]]:
    import yfinance as yf

    items = yf.Ticker(symbol).get_news(count=20) or []
    return [m for m in (_news_item(n) for n in items if isinstance(n, dict)) if m]


async def ticker_news(symbol: str) -> list[dict[str, Any]]:
    return await call(_ticker_news, symbol, retries=2)


def earnings_time_of_day(hour: int, minute: int = 0) -> str | None:
    """bmo (before market open) / amc (after market close) from the exchange-local announcement time; None if unknown."""
    if hour == 0 and minute == 0:
        return None
    return "bmo" if hour < 12 else "amc"


def _earnings(symbol: str) -> list[dict[str, Any]]:
    """Upcoming/recent earnings dates [{ts, time, epsEstimate}] ascending. Raises only if every source errored."""
    import yfinance as yf

    t = yf.Ticker(symbol)
    rows: list[dict[str, Any]] = []
    errors = 0
    try:
        df = t.get_earnings_dates(limit=8)
        if df is not None and len(df):
            for ts, r in zip(df.index, df.to_dict("records")):
                rows.append({"ts": int(ts.timestamp()), "time": earnings_time_of_day(ts.hour, ts.minute),
                             "epsEstimate": _num(r.get("EPS Estimate"))})
    except Exception as e:  # noqa: BLE001
        errors += 1
        log.info("earnings dates %s: %s", symbol, type(e).__name__)
    if not rows:
        try:
            cal = t.calendar or {}
            eps = _num(cal.get("Earnings Average"))
            for d in cal.get("Earnings Date") or []:
                # date-only: pin to 13:00 UTC so every timezone shows the right calendar day
                rows.append({"ts": int(datetime(d.year, d.month, d.day, 13, tzinfo=timezone.utc).timestamp()), "time": None, "epsEstimate": eps})
        except Exception as e:  # noqa: BLE001
            errors += 1
            log.info("calendar %s: %s", symbol, type(e).__name__)
        if not rows and errors == 2:
            raise RuntimeError("earnings lookup failed")
    rows.sort(key=lambda r: r["ts"])
    return rows


async def earnings(symbol: str) -> list[dict[str, Any]]:
    return await call(_earnings, symbol, retries=2)
