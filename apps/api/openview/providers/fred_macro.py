"""FRED macro indicators + credit spreads (public CSV, no key) and the Bank of England bank rate (IADB CSV).

* FRED: `https://fred.stlouisfed.org/graph/fredgraph.csv?id=SERIES`. Production lesson: send NO custom User-Agent
  (a custom one gets throttled/blocked), so the FRED requests use plain httpx defaults.
* UK Bank Rate: FRED's BOERUKM stopped in 2017 and IUDBEDR is not on FRED (404). The Bank of England IADB CSV
  (series IUDBEDR, the official policy rate) works but sits behind Akamai, which rejects the default httpx
  User-Agent, so that single request sends a browser-style UA. If it fails the indicator is omitted (never faked).
* ICE BofA OAS series (BAMLC0A0CM / BAMLH0A0HYM2) only carry ~3 years of history on FRED (licence), so the 5y/10y
  ranges return what exists and `coverageFrom` says where the data starts.
"""
from __future__ import annotations

import asyncio
import logging
from datetime import date, datetime, timedelta, timezone
from typing import Any

import httpx

from ..cache import UpstreamError, swr
from ..freshness import meta

log = logging.getLogger("openview.fred")

FRED_CSV = "https://fred.stlouisfed.org/graph/fredgraph.csv"
BOE_CSV = "https://www.bankofengland.co.uk/boeapps/iadb/fromshowcolumns.asp"
BOE_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
TTL = 6 * 3600
TIMEOUT = httpx.Timeout(25.0, connect=8.0)
MAX_POINTS = 36
RANGE_DAYS = {"1y": 366, "5y": 5 * 366, "10y": 10 * 366}

Series = list[tuple[date, float]]
INDICATORS: list[tuple[str, str, str, str]] = [  # key, label, unit, FRED series
    ("cpi_yoy", "CPI inflation (YoY)", "%", "CPIAUCSL"),
    ("core_cpi_yoy", "Core CPI (YoY)", "%", "CPILFESL"),
    ("unemployment", "Unemployment rate", "%", "UNRATE"),
    ("nfp", "Nonfarm payrolls (monthly change)", "k", "PAYEMS"),
    ("fed_funds", "Fed funds rate", "%", "FEDFUNDS"),
    ("uk_bank_rate", "UK Bank Rate", "%", "IUDBEDR"),
]
SPREADS = [("ig", "US investment grade OAS", "BAMLC0A0CM"), ("hy", "US high yield OAS", "BAMLH0A0HYM2")]


# ---------------------------------------------------------------- pure parsing / maths
def parse_fred_csv(text: str) -> Series:
    """`observation_date,SERIES` (or legacy `DATE,SERIES`) rows; '.' / empty values are dropped."""
    out: Series = []
    lines = text.strip().splitlines()
    if not lines or "," not in lines[0] or lines[0].lstrip().startswith("<"):
        raise UpstreamError("FRED returned a non-CSV response")
    for line in lines[1:]:
        parts = line.strip().split(",")
        if len(parts) < 2 or parts[1] in ("", "."):
            continue
        try:
            out.append((date.fromisoformat(parts[0][:10]), float(parts[1])))
        except ValueError:
            continue
    return out


def parse_boe_csv(text: str) -> Series:
    """IADB `DATE,IUDBEDR` rows with dates like `03 Dec 2026`."""
    out: Series = []
    lines = text.strip().splitlines()
    if not lines or lines[0].lstrip().startswith("<") or "," not in lines[0]:
        raise UpstreamError("Bank of England returned a non-CSV response")
    for line in lines[1:]:
        parts = line.strip().split(",")
        if len(parts) < 2 or parts[1] in ("", "."):
            continue
        try:
            out.append((datetime.strptime(parts[0].strip(), "%d %b %Y").date(), float(parts[1])))
        except ValueError:
            continue
    return out


def month_start(d: date) -> date:
    return d.replace(day=1)


def monthly_last(series: Series) -> Series:
    """Daily -> month-start dated values holding the last observation of each month."""
    last: dict[date, float] = {}
    for d, v in series:
        last[month_start(d)] = v
    return sorted(last.items())


def monthly_mean(series: Series) -> Series:
    acc: dict[date, list[float]] = {}
    for d, v in series:
        acc.setdefault(month_start(d), []).append(v)
    return [(k, sum(v) / len(v)) for k, v in sorted(acc.items())]


def yoy(series: Series) -> Series:
    """Percent change vs the same month one year earlier."""
    by = {(d.year, d.month): v for d, v in series}
    out: Series = []
    for d, v in series:
        base = by.get((d.year - 1, d.month))
        if base:
            out.append((d, (v / base - 1) * 100))
    return out


def diffs(series: Series) -> Series:
    return [(series[i][0], series[i][1] - series[i - 1][1]) for i in range(1, len(series))]


def ts(d: date) -> int:
    return int(datetime(d.year, d.month, d.day, tzinfo=timezone.utc).timestamp())


def build_indicator(key: str, label: str, unit: str, series_id: str, series: Series, last_date: date | None = None) -> dict[str, Any]:
    if not series:
        raise UpstreamError(f"no data for {series_id}")
    tail = series[-MAX_POINTS:]
    value = series[-1][1]
    prev = series[-2][1] if len(series) > 1 else None
    nd = 3 if unit == "%" else 1
    return {"key": key, "label": label, "unit": unit, "value": round(value, nd), "prev": None if prev is None else round(prev, nd),
            "change": None if prev is None else round(value - prev, nd), "date": (last_date or series[-1][0]).isoformat(),
            "seriesId": series_id, "series": [{"t": ts(d), "v": round(v, nd + 1)} for d, v in tail]}


def spread_stats(bps: list[float]) -> dict[str, float | None]:
    if not bps:
        return {"current": None, "avg": None, "min": None, "max": None, "percentile": None}
    cur = bps[-1]
    return {"current": round(cur, 1), "avg": round(sum(bps) / len(bps), 1), "min": round(min(bps), 1), "max": round(max(bps), 1),
            "percentile": round(100 * sum(1 for x in bps if x <= cur) / len(bps), 1)}


def spreads_from_raw(raw: dict[str, list[list[float]]], rng: str, ts_now: float | None = None) -> dict[str, Any]:
    """raw = {key: [[t, bps], ...]} (full history). Restrict to `rng` and compute stats."""
    cutoff = (ts_now if ts_now is not None else datetime.now(timezone.utc).timestamp()) - RANGE_DAYS[rng] * 86400
    series, stats = [], {}
    coverage: int | None = None
    for key, label, sid in SPREADS:
        pts = [(int(t), float(b)) for t, b in raw.get(key, []) if t >= cutoff]
        if raw.get(key):
            first = int(raw[key][0][0])
            coverage = first if coverage is None else max(coverage, first)
        series.append({"key": key, "label": label, "seriesId": sid, "points": [{"t": t, "bps": round(b, 1)} for t, b in pts]})
        stats[key] = spread_stats([b for _, b in pts])
    return {"series": series, "stats": stats, "range": rng,
            "coverageFrom": None if coverage is None else datetime.fromtimestamp(coverage, timezone.utc).date().isoformat()}


# ---------------------------------------------------------------- fetch
async def fetch_fred(series_id: str) -> Series:
    async with httpx.AsyncClient(timeout=TIMEOUT, follow_redirects=True) as c:  # NO custom User-Agent (see module doc)
        r = await c.get(FRED_CSV, params={"id": series_id})
    if r.status_code >= 400:
        raise UpstreamError(f"FRED {series_id} -> HTTP {r.status_code}")
    return parse_fred_csv(r.text)


async def fetch_boe_bank_rate() -> Series:
    params = {"csv.x": "yes", "Datefrom": f"01/Jan/{date.today().year - 4}", "Dateto": "now", "SeriesCodes": "IUDBEDR",
              "CSVF": "TN", "UsingCodes": "Y", "VPD": "Y", "VFD": "N"}
    async with httpx.AsyncClient(timeout=TIMEOUT, follow_redirects=True, headers={"User-Agent": BOE_UA}) as c:
        r = await c.get(BOE_CSV, params=params)
    if r.status_code >= 400:
        raise UpstreamError(f"Bank of England IUDBEDR -> HTTP {r.status_code}")
    return parse_boe_csv(r.text)


async def _indicator(key: str) -> dict[str, Any]:
    _, label, unit, sid = next(i for i in INDICATORS if i[0] == key)
    last_date: date | None = None
    if key in ("cpi_yoy", "core_cpi_yoy"):
        series = yoy(await fetch_fred(sid))
    elif key == "nfp":
        series = diffs(await fetch_fred(sid))
    elif key == "fed_funds":
        monthly = await fetch_fred(sid)
        try:  # DFF (daily) is fresher than the monthly FEDFUNDS print: append its month-to-date average
            daily = await fetch_fred("DFF")
            have = monthly[-1][0] if monthly else date.min
            extra = [(d, v) for d, v in monthly_mean(daily) if d > have]
            if extra:
                monthly = monthly + extra
                last_date = max(d for d, _ in daily)
        except Exception as e:  # noqa: BLE001
            log.info("DFF top-up unavailable: %s", e)
        series = monthly
    elif key == "uk_bank_rate":
        daily = await fetch_boe_bank_rate()
        series = monthly_last(daily)
        last_date = daily[-1][0] if daily else None
    else:
        series = await fetch_fred(sid)
    return build_indicator(key, label, unit, sid, series, last_date)


async def _spread_raw(key: str) -> list[list[float]]:
    sid = next(s for k, _, s in SPREADS if k == key)
    out = [[ts(d), round(v * 100, 2)] for d, v in await fetch_fred(sid)]  # OAS % -> bps
    if not out:
        raise UpstreamError(f"no data for {sid}")
    return out


async def indicators(force: bool = False) -> tuple[list[dict[str, Any]], dict[str, str], bool]:
    keys = [k for k, *_ in INDICATORS]
    res = await asyncio.gather(*[swr(f"fred4:ind:{k}", TTL, lambda k=k: _indicator(k), force, inline_timeout=25.0) for k in keys],
                               return_exceptions=True)
    out, errors, stale = [], {}, False
    for k, r in zip(keys, res):
        if isinstance(r, asyncio.CancelledError):
            raise r
        if isinstance(r, BaseException):
            errors[k] = str(r)[:160]
            stale = True
            continue
        out.append(r[0])
        stale = stale or r[1]
    return out, errors, stale


async def spreads(rng: str = "1y", force: bool = False) -> tuple[dict[str, Any] | None, dict[str, str], bool]:
    res = await asyncio.gather(*[swr(f"fred4:spread:{k}", TTL, lambda k=k: _spread_raw(k), force, inline_timeout=25.0)
                                 for k, _, _ in SPREADS], return_exceptions=True)
    raw: dict[str, list[list[float]]] = {}
    errors, stale = {}, False
    for (k, _, _), r in zip(SPREADS, res):
        if isinstance(r, asyncio.CancelledError):
            raise r
        if isinstance(r, BaseException):
            errors[k] = str(r)[:160]
            stale = True
            continue
        raw[k] = r[0]
        stale = stale or r[1]
    if not raw:
        return None, errors, True
    return spreads_from_raw(raw, rng), errors, stale


async def macro_payload(force: bool = False) -> dict[str, Any]:
    (inds, ierr, s1), (sp, serr, s2) = await asyncio.gather(indicators(force), spreads("1y", force))
    if not inds and sp is None:
        raise UpstreamError("FRED unavailable: " + "; ".join(list(ierr.values())[:2] or list(serr.values())[:2]))
    errors = {**ierr, **{f"spread_{k}": v for k, v in serr.items()}}
    out: dict[str, Any] = {"indicators": inds, "spreads": sp, **meta("fred", session="closed", stale=s1 or s2)}
    if errors:
        out["errors"] = errors
    return out


async def spreads_payload(rng: str, force: bool = False) -> dict[str, Any]:
    sp, errors, stale = await spreads(rng, force)
    if sp is None:
        raise UpstreamError("FRED spreads unavailable: " + "; ".join(errors.values())[:200])
    out = {**sp, **meta("fred", session="closed", stale=stale)}
    if errors:
        out["errors"] = errors
    return out


async def warm() -> None:
    """Refresh every FRED/BoE series (6h cadence; never raises)."""
    try:
        await asyncio.gather(indicators(True), spreads("1y", True))
    except Exception as e:  # noqa: BLE001
        log.warning("fred warm failed: %s", e)
