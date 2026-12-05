"""Treasury yield curve (FRED public CSV, no key) + Yahoo rates / bond ETFs / macro gauges."""
from __future__ import annotations

import asyncio
import calendar
import csv
import io
import logging
from datetime import date, datetime, timedelta, timezone
from typing import Any

import httpx

from .. import services
from ..cache import UpstreamError, swr
from ..market import us_market_open
from . import market_router, yahoo

log = logging.getLogger("openview.bonds")

# NOTE: FRED's edge tarpits custom/browser User-Agents from datacenter IPs (Oracle) but serves the stock httpx UA -> do not set one.
UA = {"Accept": "text/csv,*/*"}
FRED_URL = "https://fred.stlouisfed.org/graph/fredgraph.csv"
FRED_TTL = 3600
FRED_LOOKBACK_DAYS = 400  # ~13 months: enough for the 1y-ago point
FRED_CONCURRENCY = 3

TENORS: list[tuple[str, str]] = [
    ("1M", "DGS1MO"), ("3M", "DGS3MO"), ("6M", "DGS6MO"), ("1Y", "DGS1"), ("2Y", "DGS2"),
    ("5Y", "DGS5"), ("10Y", "DGS10"), ("20Y", "DGS20"), ("30Y", "DGS30"),
]
# Yahoo intraday yields override FRED `current` for these tenors
YAHOO_TENOR = {"3M": "^IRX", "5Y": "^FVX", "10Y": "^TNX", "30Y": "^TYX"}
RATES = [("^IRX", "13-Week T-Bill"), ("^FVX", "5-Year Yield"), ("^TNX", "10-Year Yield"), ("^TYX", "30-Year Yield")]
ETFS = [("TLT", "iShares 20+ Yr Treasury"), ("IEF", "iShares 7-10 Yr Treasury"), ("SHY", "iShares 1-3 Yr Treasury"),
        ("HYG", "iShares High Yield Corp"), ("LQD", "iShares IG Corp Bond")]
MACRO = [("DX-Y.NYB", "US Dollar Index"), ("^VIX", "VIX"), ("GC=F", "Gold"), ("CL=F", "Crude Oil (WTI)")]


def yahoo_ttl() -> int:
    return 60 if us_market_open() else 300


# ---------------------------------------------------------------- FRED
def parse_fred_csv(text: str) -> list[tuple[str, float]]:
    """`observation_date|DATE,<SERIES>` rows -> [(YYYY-MM-DD, value)] ascending. Skips '.'/blank/NaN."""
    rows: list[tuple[str, float]] = []
    rd = csv.reader(io.StringIO(text.strip()))
    next(rd, None)  # header
    for rec in rd:
        if len(rec) < 2:
            continue
        d, v = rec[0].strip(), rec[1].strip()
        if not d or v in ("", ".", "NaN", "nan"):
            continue
        try:
            date.fromisoformat(d)
            f = float(v)
        except ValueError:
            continue
        rows.append((d, f))
    rows.sort(key=lambda r: r[0])
    return rows


async def fetch_fred_series(series: str, sem: asyncio.Semaphore | None = None) -> list[list[Any]]:
    start = (datetime.now(timezone.utc) - timedelta(days=FRED_LOOKBACK_DAYS)).date().isoformat()
    async with sem or asyncio.Semaphore(1):
        async with httpx.AsyncClient(headers=UA, timeout=httpx.Timeout(10.0, connect=5.0), follow_redirects=True) as c:
            r = await c.get(FRED_URL, params={"id": series, "cosd": start})
            r.raise_for_status()
    rows = parse_fred_csv(r.text)
    if not rows:
        raise UpstreamError(f"FRED {series}: no valid observations")
    return [[d, v] for d, v in rows]


def _minus(d: date, months: int = 0, years: int = 0) -> date:
    m = d.month - months - 12 * years
    y = d.year + (m - 1) // 12
    m = (m - 1) % 12 + 1
    return date(y, m, min(d.day, calendar.monthrange(y, m)[1]))


def on_or_before(rows: list[list[Any]], target: date) -> float | None:
    """Value of the nearest observation dated on/before `target` (rows ascending)."""
    ts = target.isoformat()
    best = None
    for d, v in rows:
        if d <= ts:
            best = v
        else:
            break
    return best


def curve_point(tenor: str, rows: list[list[Any]] | None) -> dict[str, Any]:
    pt: dict[str, Any] = {"tenor": tenor, "current": None, "m1Ago": None, "y1Ago": None, "changeBps": None}
    if not rows:
        return pt
    last_d, last_v = date.fromisoformat(rows[-1][0]), rows[-1][1]
    pt["current"] = last_v
    pt["m1Ago"] = on_or_before(rows, _minus(last_d, months=1))
    pt["y1Ago"] = on_or_before(rows, _minus(last_d, years=1))
    if len(rows) > 1:
        pt["changeBps"] = round((last_v - rows[-2][1]) * 100, 1)
    return pt


def spread_status(bps: float | None) -> str | None:
    if bps is None:
        return None
    return "Inverted" if bps < 0 else "Flat" if bps < 25 else "Normal"


def spread(curve: list[dict[str, Any]], long_t: str, short_t: str) -> dict[str, Any]:
    by = {p["tenor"]: p["current"] for p in curve}
    a, b = by.get(long_t), by.get(short_t)
    bps = round((a - b) * 100, 1) if a is not None and b is not None else None
    return {"bps": bps, "status": spread_status(bps)}


def _yield_pct(v: float | None) -> float | None:
    """Yahoo ^TNX style quotes are percent in current yfinance; legacy feeds were x10 (e.g. 42.5)."""
    if v is None:
        return None
    return v / 10.0 if v > 25 else v


def build_curve(series: dict[str, list[list[Any]] | None], quotes: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    curve = []
    for tenor, sid in TENORS:
        pt = curve_point(tenor, series.get(sid))
        q = quotes.get(YAHOO_TENOR.get(tenor, ""))
        px = _yield_pct(q.get("price")) if q else None
        if px is not None and px > 0:
            pt["current"] = round(px, 4)
            ch = q.get("change") if q else None
            if ch is not None:
                scale = 0.1 if (q.get("price") or 0) > 25 else 1.0
                pt["changeBps"] = round(ch * scale * 100, 1)
        curve.append(pt)
    return curve


# ---------------------------------------------------------------- Yahoo
def _row(sym: str, name: str, q: dict[str, Any] | None, spark: list[float] | None = None, is_yield: bool = False) -> dict[str, Any] | None:
    if not q or q.get("price") is None:
        return None
    price, change = q["price"], q.get("change")
    if is_yield and price > 25:  # legacy x10 scaling
        price, change = price / 10.0, (change / 10.0 if change is not None else None)
    out: dict[str, Any] = {"symbol": sym, "name": name, "price": round(price, 4) if is_yield else price,
                           "change": (round(change, 4) if is_yield else change) if change is not None else 0.0,
                           "changePct": q.get("changePct") if q.get("changePct") is not None else 0.0}
    if spark is not None:
        out["spark"] = spark
    return out


async def fetch_yahoo_part() -> dict[str, Any]:
    syms = [s for s, _ in RATES + ETFS + MACRO]
    qs = await market_router.get_quotes(syms)
    try:
        spark, _stale = await services.get_spark([s for s, _ in ETFS + MACRO])
    except UpstreamError as e:
        log.info("bond sparklines unavailable: %s", e)
        spark = {}
    return {"quotes": {q["symbol"].upper(): q for q in qs}, "spark": spark}


# ---------------------------------------------------------------- assembly
async def get_bonds(force: bool = False) -> dict[str, Any]:
    sem = asyncio.Semaphore(FRED_CONCURRENCY)  # per call: a module-level one would bind to a single event loop

    async def one(sid: str) -> tuple[list[list[Any]], bool]:
        return await swr(f"fred:{sid}", FRED_TTL, lambda: fetch_fred_series(sid, sem), force)

    fred_res, ypart = await asyncio.gather(
        asyncio.gather(*[one(sid) for _, sid in TENORS], return_exceptions=True),
        swr("bonds:yahoo", yahoo_ttl, fetch_yahoo_part, force),
        return_exceptions=True,
    )
    series: dict[str, list[list[Any]] | None] = {}
    stale = False
    if isinstance(fred_res, BaseException):
        fred_res = [fred_res] * len(TENORS)
    for (tenor, sid), res in zip(TENORS, fred_res):
        if isinstance(res, BaseException):
            log.warning("FRED %s failed: %s", sid, res)
            series[sid] = None
            stale = True
        else:
            series[sid] = res[0]
            stale = stale or res[1]
    y_ok = not isinstance(ypart, BaseException)
    if y_ok:
        yq, y_stale = ypart
        stale = stale or y_stale
        quotes, spark = yq["quotes"], yq["spark"]
    else:
        log.warning("bonds yahoo part failed: %s", ypart)
        quotes, spark, stale = {}, {}, True
    if not any(series.values()) and not quotes:
        raise UpstreamError("bond data unavailable (FRED and Yahoo both failed)")

    curve = build_curve(series, quotes)
    # spreads use same-date FRED closes (comparable with FRED T10Y2Y/T10Y3M); fall back to the displayed curve
    base = build_curve(series, {}) if any(series.values()) else curve
    latest = max((r[-1][0] for r in series.values() if r), default=None)
    as_of = latest or datetime.now(timezone.utc).date().isoformat()
    return {
        "asOf": as_of,
        "curve": curve,
        "spreads": {"s2s10": spread(base, "10Y", "2Y"), "s3m10": spread(base, "10Y", "3M")},
        "rates": [r for s, n in RATES if (r := _row(s, n, quotes.get(s), is_yield=True))],
        "etfs": [r for s, n in ETFS if (r := _row(s, n, quotes.get(s), spark.get(s, [])))],
        "macro": [r for s, n in MACRO if (r := _row(s, n, quotes.get(s), spark.get(s, [])))],
        "stale": stale,
    }
