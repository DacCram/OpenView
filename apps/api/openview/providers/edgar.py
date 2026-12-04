"""SEC EDGAR XBRL company facts -> compact fundamentals."""
from __future__ import annotations

from typing import Any

import httpx

from ..cache import UpstreamError, cache_get, cache_set
from ..config import settings

TICKERS_URL = "https://www.sec.gov/files/company_tickers.json"
FACTS_URL = "https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json"

# metric -> (taxonomy, candidate tags, unit)
CONCEPTS: dict[str, tuple[list[str], str]] = {
    "revenue": (["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "SalesRevenueNet"], "USD"),
    "netIncome": (["NetIncomeLoss"], "USD"),
    "operatingIncome": (["OperatingIncomeLoss"], "USD"),
    "grossProfit": (["GrossProfit"], "USD"),
    "totalAssets": (["Assets"], "USD"),
    "totalLiabilities": (["Liabilities"], "USD"),
    "equity": (["StockholdersEquity"], "USD"),
    "cash": (["CashAndCashEquivalentsAtCarryingValue"], "USD"),
    "longTermDebt": (["LongTermDebt", "LongTermDebtNoncurrent"], "USD"),
    "operatingCashFlow": (["NetCashProvidedByUsedInOperatingActivities"], "USD"),
    "epsDiluted": (["EarningsPerShareDiluted"], "USD/shares"),
    "sharesOutstanding": (["EntityCommonStockSharesOutstanding", "CommonStockSharesOutstanding"], "shares"),
}


def _headers() -> dict[str, str]:
    return {"User-Agent": settings.sec_user_agent, "Accept-Encoding": "gzip, deflate"}


async def _cik(client: httpx.AsyncClient, symbol: str) -> int | None:
    hit = await cache_get("edgar:tickers")
    data = hit[0] if hit else None
    if data is None:
        r = await client.get(TICKERS_URL, headers=_headers(), timeout=20)
        r.raise_for_status()
        data = {v["ticker"].upper(): v["cik_str"] for v in r.json().values()}
        await cache_set("edgar:tickers", data, 7 * 86400)
    sym = symbol.upper()
    # SEC lists share classes with a hyphen (BRK-B); tolerate dotted input (BRK.B) too.
    return data.get(sym) or data.get(sym.replace(".", "-")) or data.get(sym.replace("-", "."))


def extract_metrics(facts: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for name, (tags, unit) in CONCEPTS.items():
        for taxonomy in ("us-gaap", "dei"):
            node = facts.get("facts", {}).get(taxonomy, {})
            for tag in tags:
                vals = node.get(tag, {}).get("units", {}).get(unit)
                if not vals:
                    continue
                annual = [v for v in vals if v.get("fp") == "FY" and v.get("form") in ("10-K", "10-K/A", "20-F", "40-F")] or vals
                annual.sort(key=lambda v: (v.get("end", ""), v.get("filed", "")))
                latest = annual[-1]
                out[name] = latest["val"]
                out[name + "AsOf"] = latest.get("end")
                break
            if name in out:
                break
    if out.get("revenue") and out.get("netIncome") is not None:
        out["netMargin"] = out["netIncome"] / out["revenue"]
    return out


async def fundamentals(symbol: str) -> dict[str, Any]:
    async with httpx.AsyncClient() as client:
        cik = await _cik(client, symbol)
        if cik is None:
            raise UpstreamError(f"{symbol} not found in SEC EDGAR", 404)
        r = await client.get(FACTS_URL.format(cik=cik), headers=_headers(), timeout=30)
        r.raise_for_status()
        metrics = extract_metrics(r.json())
    if not metrics:
        raise UpstreamError(f"no EDGAR facts for {symbol}", 404)
    return metrics


# ---------------------------------------------------------------- v3: recent filings list
SUBMISSIONS_URL = "https://data.sec.gov/submissions/CIK{cik:010d}.json"
FILING_FORMS = ("10-K", "10-Q", "8-K")


def parse_filings(sub: dict[str, Any], cik: int, limit: int = 8, forms: tuple[str, ...] = FILING_FORMS) -> list[dict[str, Any]]:
    """EDGAR submissions JSON -> latest `limit` filings of the given forms, newest first, with direct document URLs."""
    rec = (sub.get("filings") or {}).get("recent") or {}
    form, dates, acc, docs = rec.get("form") or [], rec.get("filingDate") or [], rec.get("accessionNumber") or [], rec.get("primaryDocument") or []
    desc, items = rec.get("primaryDocDescription") or [], rec.get("items") or []
    out: list[dict[str, Any]] = []
    for i, f in enumerate(form):
        if f not in forms or i >= len(dates) or i >= len(acc):
            continue
        doc = docs[i] if i < len(docs) else ""
        nodash = str(acc[i]).replace("-", "")
        url = f"https://www.sec.gov/Archives/edgar/data/{cik}/{nodash}/{doc}" if doc else \
            f"https://www.sec.gov/Archives/edgar/data/{cik}/{nodash}/"
        d = (desc[i] if i < len(desc) else "") or None
        if d and d.strip().upper() == f:
            d = None
        if f == "8-K" and not d and i < len(items) and items[i]:
            d = f"Items {items[i]}"
        out.append({"form": f, "date": dates[i], "url": url, "description": d})
    out.sort(key=lambda x: x["date"], reverse=True)
    return out[:limit]


async def filings(symbol: str, limit: int = 8) -> list[dict[str, Any]]:
    """Latest 10-K/10-Q/8-K filings for a US-listed ticker. [] when the symbol has no CIK (non-US, crypto, index)."""
    async with httpx.AsyncClient() as client:
        cik = await _cik(client, symbol)
        if cik is None:
            return []
        r = await client.get(SUBMISSIONS_URL.format(cik=cik), headers=_headers(), timeout=20)
        r.raise_for_status()
        return parse_filings(r.json(), cik, limit)
