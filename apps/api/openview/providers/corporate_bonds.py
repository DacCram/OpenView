"""Corporate credit dashboard data: FRED ICE BofA tiers + corporate-bond ETFs (+ honest FINRA TRACE status).

* Tiers: FRED public CSV (no key) - effective yield series ``...EY`` and OAS series (OAS is in PERCENT -> oasBps = x*100;
  treasuryYield = yield - oas/100). NO custom User-Agent (FRED tarpits them from datacenter IPs).
* ETFs: LQD, VCIT, HYG, JNK via the shared Yahoo quote/spark helpers. No yield is ever invented.
* Issuers: only from a real FINRA source. Investigated live (see FINRA_NOTE): every keyless FINRA endpoint is
  authenticated or retired, so `issuers` is always [] and `sources[]` says why. The status probe is cached 6h.
"""
from __future__ import annotations

import asyncio
import logging
from typing import Any

import httpx

from .. import services
from ..cache import UpstreamError, swr
from . import bonds, market_router, yahoo

log = logging.getLogger("openview.corpbonds")

FRED_TTL = 6 * 3600
FINRA_TTL = 6 * 3600
SPARK_POINTS = 60
KEEP_ROWS = 90
CONCURRENCY = 3

# id, name, yield series, OAS series
TIERS: list[tuple[str, str, str, str]] = [
    ("IG", "Investment Grade", "BAMLC0A0CMEY", "BAMLC0A0CM"),
    ("AAA", "AAA", "BAMLC0A1CAAAEY", "BAMLC0A1CAAA"),
    ("AA", "AA", "BAMLC0A2CAAEY", "BAMLC0A2CAA"),
    ("A", "A", "BAMLC0A3CAEY", "BAMLC0A3CA"),
    ("BBB", "BBB", "BAMLC0A4CBBBEY", "BAMLC0A4CBBB"),
    ("HY", "High Yield", "BAMLH0A0HYM2EY", "BAMLH0A0HYM2"),
]
ETFS = [("LQD", "iShares iBoxx $ IG Corporate Bond"), ("VCIT", "Vanguard Intermediate-Term Corporate Bond"),
        ("HYG", "iShares iBoxx $ High Yield Corporate Bond"), ("JNK", "SPDR Bloomberg High Yield Bond")]

FINRA_PROBE_URL = "https://api.finra.org/data/group/fixedIncomeMarket/name/corporateAndAgencyCapMarketBreadth?limit=1"
FINRA_NOTE = ("FINRA TRACE bond data needs credentials: api.finra.org fixedIncomeMarket and the BondSearch service behind "
              "finra.org's Fixed Income Data both answer HTTP 401 without OAuth/session auth; the old Morningstar BondCenter "
              "host now redirects away. No keyless source, so issuer rows are omitted.")


# ---------------------------------------------------------------- tier math
def _trim(rows: list[list[Any]]) -> list[list[Any]]:
    return [[d, v] for d, v in rows[-KEEP_ROWS:]]


def build_tier(tid: str, name: str, yrows: list[list[Any]] | None, orows: list[list[Any]] | None) -> dict[str, Any]:
    """One CreditTier from FRED yield rows and OAS rows (both ascending [[YYYY-MM-DD, value], ...]).

    The yield/OAS pair is taken at the latest date for which both exist, so treasuryYield is internally consistent.
    """
    tier: dict[str, Any] = {"id": tid, "name": name, "yield": None, "oasBps": None, "treasuryYield": None,
                            "changeBps": None, "spark": []}
    if not yrows:
        return tier
    oas = {d: v for d, v in (orows or [])}
    pick = next((i for i in range(len(yrows) - 1, -1, -1) if yrows[i][0] in oas), None)
    idx = pick if pick is not None else len(yrows) - 1
    y = yrows[idx][1]
    tier["yield"] = round(y, 3)
    if pick is not None:
        o = oas[yrows[idx][0]]
        tier["oasBps"] = round(o * 100, 1)
        tier["treasuryYield"] = round(y - o, 3)  # y% - oas% (oas/100 in bps terms == oas percent)
    if idx > 0:
        tier["changeBps"] = round((y - yrows[idx - 1][1]) * 100, 1)
    tier["spark"] = [round(v, 3) for _, v in yrows[max(0, idx + 1 - SPARK_POINTS): idx + 1]]
    tier["asOf"] = yrows[idx][0]  # internal; stripped before output
    return tier


# ---------------------------------------------------------------- fetch
async def _series(sid: str, sem: asyncio.Semaphore, force: bool) -> tuple[list[list[Any]], bool]:
    async def fetch() -> list[list[Any]]:
        return _trim(await bonds.fetch_fred_series(sid, sem))

    return await swr(f"fredc:{sid}", FRED_TTL, fetch, force)


async def fetch_tiers(force: bool = False) -> tuple[list[dict[str, Any]], bool, list[str]]:
    """-> (tiers, stale, failed series ids). Partial failure leaves that tier's numbers null."""
    sem = asyncio.Semaphore(CONCURRENCY)
    ids = [s for t in TIERS for s in (t[2], t[3])]
    res = await asyncio.gather(*[_series(s, sem, force) for s in ids], return_exceptions=True)
    data: dict[str, list[list[Any]] | None] = {}
    stale, failed = False, []
    for sid, r in zip(ids, res):
        if isinstance(r, asyncio.CancelledError):
            raise r
        if isinstance(r, BaseException):
            log.warning("FRED %s failed: %s", sid, r)
            data[sid] = None
            failed.append(sid)
        else:
            data[sid], st = r
            stale = stale or st
    return [build_tier(t, n, data.get(y), data.get(o)) for t, n, y, o in TIERS], stale or bool(failed), failed


async def _fetch_etfs() -> dict[str, Any]:
    qs = await market_router.get_quotes([s for s, _ in ETFS])
    try:
        spark, _ = await services.get_spark([s for s, _ in ETFS])
    except UpstreamError as e:
        log.info("corp ETF sparklines unavailable: %s", e)
        spark = {}
    return {"quotes": {q["symbol"].upper(): q for q in qs}, "spark": spark}


async def probe_finra() -> dict[str, str]:
    """One unauthenticated request to FINRA's documented API; reports what it really answers."""
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(8.0, connect=4.0)) as c:
            r = await c.get(FINRA_PROBE_URL)
    except httpx.HTTPError as e:
        return {"status": "error", "detail": f"FINRA unreachable ({type(e).__name__})"}
    if r.status_code in (401, 403):
        return {"status": "blocked", "detail": f"HTTP {r.status_code}. {FINRA_NOTE}"}
    if r.status_code == 200:
        return {"status": "skipped", "detail": "FINRA API answered without credentials but exposes no per-issuer bond quotes; issuers omitted"}
    return {"status": "error", "detail": f"FINRA HTTP {r.status_code}"}


# ---------------------------------------------------------------- assembly
def etf_rows(quotes: dict[str, dict[str, Any]], spark: dict[str, list[float]]) -> list[dict[str, Any]]:
    return [r for s, n in ETFS if (r := bonds._row(s, n, quotes.get(s), spark.get(s, [])))]


async def get_corporate_bonds(force: bool = False) -> dict[str, Any]:
    tiers_res, etf_res, finra_res = await asyncio.gather(
        fetch_tiers(force),
        swr("bondscorp:etfs", bonds.yahoo_ttl, _fetch_etfs, force),
        swr("bondscorp:finra", FINRA_TTL, probe_finra, force),
        return_exceptions=True,
    )
    for r in (tiers_res, etf_res, finra_res):
        if isinstance(r, asyncio.CancelledError):
            raise r
    sources: list[dict[str, str]] = []
    stale = False

    if isinstance(tiers_res, BaseException):
        tiers = [build_tier(t, n, None, None) for t, n, _, _ in TIERS]
        sources.append({"name": "FRED ICE BofA indices", "status": "error", "detail": f"{type(tiers_res).__name__}: {tiers_res}"[:200]})
        stale = True
    else:
        tiers, t_stale, failed = tiers_res
        stale = stale or t_stale
        ok = any(t["yield"] is not None for t in tiers)
        detail = "FRED public CSV, no key; OAS x100 = bps"
        if failed:
            detail = f"{len(failed)} of {len(TIERS) * 2} series unavailable: {', '.join(failed)[:150]}"
        sources.append({"name": "FRED ICE BofA indices", "status": "ok" if ok else "error", "detail": detail})

    etfs: list[dict[str, Any]] = []
    if isinstance(etf_res, BaseException):
        log.warning("corp ETFs failed: %s", etf_res)
        sources.append({"name": "Yahoo Finance ETFs", "status": "error", "detail": f"{type(etf_res).__name__}"})
        stale = True
    else:
        v, e_stale = etf_res
        stale = stale or e_stale
        etfs = etf_rows(v["quotes"], v["spark"])
        sources.append({"name": "Yahoo Finance ETFs", "status": "ok" if etfs else "error", "detail": "LQD, VCIT, HYG, JNK; no SEC yield (not offered keyless)"})

    if isinstance(finra_res, BaseException):
        sources.append({"name": "FINRA TRACE", "status": "error", "detail": f"{type(finra_res).__name__}"})
    else:
        sources.append({"name": "FINRA TRACE", **finra_res[0]})

    if not any(t["yield"] is not None for t in tiers) and not etfs:
        raise UpstreamError("corporate bond data unavailable (FRED and Yahoo both failed)")

    dates = [t.pop("asOf") for t in tiers if "asOf" in t]
    return {"asOf": max(dates) if dates else None, "tiers": tiers, "issuers": [], "etfs": etfs, "sources": sources, "stale": stale}
