"""Portfolio v4: holdings CRUD (table `portfolio`), live valuation, CSV import/export, current-holdings performance.

Currency rules
* Quote currency `GBp`/`GBX` (LSE pence) is divided by 100 and treated as GBP.
* A holding's `currency` says what `avgCost` is expressed in. When it is null the instrument's quote currency is assumed
  (so for a `.L` line an unlabelled avgCost is pence, matching the price shown on Yahoo/London Stock Exchange).
* Everything is valued in `base` (USD|GBP) through Yahoo FX quotes `GBPUSD=X` (and `<CCY>USD=X` for any other currency).
"""
from __future__ import annotations

import asyncio
import csv
import io
import logging
import re
from datetime import date, datetime, timezone
from typing import Any

from .. import services
from ..cache import UpstreamError, cache_get
from ..db import get_db, now
from ..freshness import meta
from ..market import session_for

log = logging.getLogger("openview.portfolio")

SYMBOL_RE = re.compile(r"^[A-Z0-9^.\-=]{1,20}$")
CCY_RE = re.compile(r"^[A-Za-z]{3}$")
CSV_COLUMNS = ["symbol", "quantity", "avgCost", "currency", "purchaseDate", "account"]
MAX_HOLDINGS = 500
MAX_ACCOUNT = 60
BASES = ("USD", "GBP")
PERF_RANGES = {"1m": "1mo", "3m": "3mo", "6m": "6mo", "ytd": "1y", "1y": "1y"}
BENCH_NAMES = {"^GSPC": "S&P 500", "^FTSE": "FTSE 100", "^NDX": "Nasdaq 100", "^IXIC": "Nasdaq Composite", "^DJI": "Dow Jones",
               "^RUT": "Russell 2000", "^GDAXI": "DAX", "^N225": "Nikkei 225", "URTH": "MSCI World (URTH)"}

ALIASES: dict[str, set[str]] = {
    "symbol": {"symbol", "ticker", "sym", "instrument", "code", "stock"},
    "quantity": {"quantity", "shares", "qty", "units", "amount", "position", "holding"},
    "avgCost": {"avgcost", "averagecost", "avgprice", "averageprice", "cost", "price", "costbasis", "buyprice", "purchaseprice", "unitcost"},
    "currency": {"currency", "ccy", "cur"},
    "purchaseDate": {"purchasedate", "date", "bought", "boughton", "buydate", "tradedate", "acquired"},
    "account": {"account", "broker", "portfolio", "wallet"},
}


class ValidationFailure(ValueError):
    """Raised for bad holding input; the router turns it into a 400/422."""


# ---------------------------------------------------------------- validation
def norm_currency(c: Any) -> str | None:
    if c is None:
        return None
    s = str(c).strip()
    if not s:
        return None
    if s in ("GBp", "GBX") or s.upper() == "GBX":
        return "GBp"
    if not CCY_RE.match(s):
        raise ValidationFailure(f"invalid currency: {s[:12]}")
    return s.upper()


def parse_number(v: Any) -> float:
    if isinstance(v, bool):
        raise ValueError("not a number")
    if isinstance(v, (int, float)):
        f = float(v)
    else:
        s = re.sub(r"[\s$£€,]", "", str(v))
        f = float(s)
    if f != f or f in (float("inf"), float("-inf")):
        raise ValueError("not a finite number")
    return f


def parse_date(v: Any) -> str | None:
    if v is None or str(v).strip() == "":
        return None
    s = str(v).strip()
    try:
        return date.fromisoformat(s[:10].replace("/", "-")).isoformat()
    except ValueError as e:
        raise ValidationFailure(f"purchaseDate must be YYYY-MM-DD, got '{s[:20]}'") from e


def clean_holding(d: dict[str, Any], partial: bool = False) -> dict[str, Any]:
    """Validate + normalise holding fields. With partial=True only the supplied keys are returned."""
    out: dict[str, Any] = {}
    if "symbol" in d or not partial:
        s = str(d.get("symbol") or "").strip().upper()
        if not SYMBOL_RE.match(s):
            raise ValidationFailure(f"invalid symbol: {s[:30] or '(empty)'}")
        out["symbol"] = s
    if "quantity" in d or not partial:
        try:
            q = parse_number(d.get("quantity"))
        except (ValueError, TypeError) as e:
            raise ValidationFailure("quantity must be a number") from e
        if q <= 0:
            raise ValidationFailure("quantity must be greater than 0")
        out["quantity"] = q
    if "avgCost" in d or not partial:
        try:
            c = parse_number(d.get("avgCost"))
        except (ValueError, TypeError) as e:
            raise ValidationFailure("avgCost must be a number") from e
        if c < 0:
            raise ValidationFailure("avgCost must be 0 or more")
        out["avgCost"] = c
    if "currency" in d or not partial:
        out["currency"] = norm_currency(d.get("currency"))
    if "purchaseDate" in d or not partial:
        out["purchaseDate"] = parse_date(d.get("purchaseDate"))
    if "account" in d or not partial:
        a = d.get("account")
        a = " ".join(str(a).split()) if a is not None else ""
        if len(a) > MAX_ACCOUNT:
            raise ValidationFailure(f"account must be at most {MAX_ACCOUNT} characters")
        out["account"] = a or None
    return out


# ---------------------------------------------------------------- db
def list_rows() -> list[dict[str, Any]]:
    return get_db().query("SELECT * FROM portfolio ORDER BY id")


def get_row(hid: int) -> dict[str, Any] | None:
    rows = get_db().query("SELECT * FROM portfolio WHERE id=?", (hid,))
    return rows[0] if rows else None


def insert_row(h: dict[str, Any]) -> dict[str, Any]:
    db = get_db()
    if db.query("SELECT COUNT(*) AS n FROM portfolio")[0]["n"] >= MAX_HOLDINGS:
        raise ValidationFailure(f"a portfolio holds at most {MAX_HOLDINGS} lines")
    t = now()
    cur = db.execute("INSERT INTO portfolio(symbol,quantity,avgCost,currency,purchaseDate,account,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?)",
                     (h["symbol"], h["quantity"], h["avgCost"], h["currency"], h["purchaseDate"], h["account"], t, t))
    return get_row(cur.lastrowid or 0) or {}


def update_row(hid: int, patch: dict[str, Any]) -> dict[str, Any] | None:
    if get_row(hid) is None:
        return None
    if patch:
        sets = ",".join(f"{k}=?" for k in patch)
        get_db().execute(f"UPDATE portfolio SET {sets},updatedAt=? WHERE id=?", (*patch.values(), now(), hid))
    return get_row(hid)


def delete_row(hid: int) -> bool:
    if get_row(hid) is None:
        return False
    get_db().execute("DELETE FROM portfolio WHERE id=?", (hid,))
    return True


# ---------------------------------------------------------------- CSV
def _fmt_num(x: float) -> str:
    return str(int(x)) if float(x).is_integer() else repr(float(x))


def export_csv(rows: list[dict[str, Any]]) -> str:
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(CSV_COLUMNS)
    for r in rows:
        w.writerow([r["symbol"], _fmt_num(r["quantity"]), _fmt_num(r["avgCost"]), r["currency"] or "", r["purchaseDate"] or "", r["account"] or ""])
    return buf.getvalue()


def _alias(header: str) -> str | None:
    key = re.sub(r"[^a-z0-9]", "", header.lower())
    for canon, names in ALIASES.items():
        if key in names:
            return canon
    return None


def parse_import(text: str) -> tuple[list[tuple[int, dict[str, Any]]], list[dict[str, Any]]]:
    """-> ([(line, validated holding)], [{line, detail}]). Tolerant header aliases + delimiter sniffing; per-line errors."""
    text = text.lstrip("﻿")
    lines = text.splitlines()
    if not any(ln.strip() for ln in lines):
        raise ValidationFailure("CSV is empty")
    head = next(ln for ln in lines if ln.strip())
    delim = max([",", ";", "\t"], key=head.count)
    reader = csv.reader(io.StringIO(text), delimiter=delim)
    cols: dict[int, str] = {}
    header_line = 0
    good: list[tuple[int, dict[str, Any]]] = []
    errors: list[dict[str, Any]] = []
    seen_header = False
    for row in reader:
        line = reader.line_num
        if not any(c.strip() for c in row):
            continue
        if not seen_header:
            seen_header = True
            header_line = line
            for i, h in enumerate(row):
                canon = _alias(h)
                if canon and canon not in cols.values():
                    cols[i] = canon
            missing = [c for c in ("symbol", "quantity", "avgCost") if c not in cols.values()]
            if missing:
                raise ValidationFailure(f"CSV header must include {', '.join(missing)} (accepted aliases: ticker, shares/qty, cost/price)")
            continue
        raw = {cols[i]: row[i].strip() for i in cols if i < len(row)}
        try:
            good.append((line, clean_holding(raw)))
        except ValidationFailure as e:
            errors.append({"line": line, "detail": str(e)})
    if not header_line:
        raise ValidationFailure("CSV has no header row")
    return good, errors


def import_rows(text: str, mode: str) -> dict[str, Any]:
    good, errors = parse_import(text)
    db = get_db()
    if mode == "replace" and good:
        db.execute("DELETE FROM portfolio")
    elif mode == "replace" and errors:
        errors.append({"line": 0, "detail": "no valid rows; existing holdings were left unchanged"})
    n = 0
    for line, h in good:
        try:
            insert_row(h)
            n += 1
        except ValidationFailure as e:
            errors.append({"line": line, "detail": str(e)})
    errors.sort(key=lambda e: e["line"])
    return {"imported": n, "errors": errors}


# ---------------------------------------------------------------- currency
def quote_currency(q: dict[str, Any] | None, symbol: str) -> str:
    c = (q or {}).get("currency")
    if c:
        try:
            return norm_currency(c) or "USD"
        except ValidationFailure:
            pass
    return "GBp" if symbol.endswith(".L") else "USD"


def to_base(amount: float | None, cur: str, base: str, rates: dict[str, float]) -> float | None:
    """`rates` = {CCY: USD per 1 CCY}, always containing USD=1. Pence are /100 first. None if a rate is missing."""
    if amount is None:
        return None
    if cur == "GBp":
        amount, cur = amount / 100.0, "GBP"
    rc, rb = rates.get(cur), rates.get(base)
    if rc is None or rb is None or rb == 0:
        return None
    return amount * rc / rb


def fx_symbols(currencies: set[str]) -> list[str]:
    out = {"GBPUSD=X"}
    for c in currencies:
        c = "GBP" if c == "GBp" else c
        if c not in ("USD", "GBP"):
            out.add(f"{c}USD=X")
    return sorted(out)


def rates_from_quotes(quotes: dict[str, dict[str, Any]]) -> dict[str, float]:
    rates = {"USD": 1.0}
    for sym, q in quotes.items():
        m = re.match(r"^([A-Z]{3})USD=X$", sym)
        if m and q.get("price"):
            rates[m.group(1)] = float(q["price"])
    return rates


def _r(x: float | None, n: int = 4) -> float | None:
    return None if x is None else round(x, n)


# ---------------------------------------------------------------- valuation
def ext_price_for(q: dict[str, Any], session: str) -> float | None:
    if session == "pre":
        v = q.get("preMarketPrice") or q.get("extPrice")
    elif session == "after":
        v = q.get("postMarketPrice") or q.get("extPrice")
    else:
        return None
    return float(v) if v else None


def _slices(items: list[tuple[str, float]], total: float) -> list[dict[str, Any]]:
    agg: dict[str, float] = {}
    for k, v in items:
        agg[k] = agg.get(k, 0.0) + v
    return [{"key": k, "value": _r(v), "weightPct": _r(v / total * 100 if total else 0.0, 2)}
            for k, v in sorted(agg.items(), key=lambda kv: -kv[1])]


def valuate(rows: list[dict[str, Any]], quotes: dict[str, dict[str, Any]], rates: dict[str, float], base: str,
            sectors: dict[str, str | None]) -> dict[str, Any]:
    holdings: list[dict[str, Any]] = []
    for r in rows:
        sym = r["symbol"]
        q = quotes.get(sym)
        qcur = quote_currency(q, sym)
        ccur = r.get("currency") or qcur
        session = (q or {}).get("session") or session_for(sym)
        price = to_base(q.get("price"), qcur, base, rates) if q and q.get("price") is not None else None
        ext_native = ext_price_for(q, session) if q else None
        ext = to_base(ext_native, qcur, base, rates) if ext_native is not None else None
        cost_unit = to_base(r["avgCost"], ccur, base, rates)
        cost = None if cost_unit is None else r["quantity"] * cost_unit
        value = None if price is None else r["quantity"] * price
        unreal = None if value is None or cost is None else value - cost
        day_unit = to_base(q.get("change"), qcur, base, rates) if q and q.get("change") is not None else None
        ext_change = None if ext is None or price is None else r["quantity"] * (ext - price)
        holdings.append({
            "id": r["id"], "symbol": sym, "name": (q or {}).get("name"), "quantity": r["quantity"], "avgCost": r["avgCost"],
            "currency": r.get("currency"), "purchaseDate": r.get("purchaseDate"), "account": r.get("account"),
            "price": _r(price, 6), "extPrice": _r(ext, 6), "value": _r(value), "cost": _r(cost), "unrealized": _r(unreal),
            "unrealizedPct": _r(unreal / cost * 100, 2) if unreal is not None and cost else None,
            "dayChange": _r(None if day_unit is None else r["quantity"] * day_unit),
            "dayChangePct": _r((q or {}).get("changePct"), 2), "extChange": _r(ext_change),
            "sector": sectors.get(sym), "weightPct": None, "session": session,
        })
    valued = [h for h in holdings if h["value"] is not None]
    total_value = sum(h["value"] for h in valued)
    priced_cost = sum(h["cost"] for h in valued if h["cost"] is not None)
    unreal = sum(h["unrealized"] for h in valued if h["unrealized"] is not None)
    day = sum(h["dayChange"] for h in holdings if h["dayChange"] is not None)
    for h in holdings:
        h["weightPct"] = _r(h["value"] / total_value * 100, 2) if h["value"] is not None and total_value else None
    exts = [h["extChange"] for h in holdings if h["extChange"] is not None]
    ranked = sorted((h for h in holdings if h["unrealizedPct"] is not None), key=lambda h: h["unrealizedPct"])
    prev_value = total_value - day
    totals = {
        "value": _r(total_value), "cost": _r(sum(h["cost"] for h in holdings if h["cost"] is not None)), "unrealized": _r(unreal),
        "unrealizedPct": _r(unreal / priced_cost * 100, 2) if priced_cost else None, "dayChange": _r(day),
        "dayChangePct": _r(day / prev_value * 100, 2) if prev_value else None, "extChange": _r(sum(exts)) if exts else None,
    }
    alloc = {
        "bySymbol": _slices([(h["symbol"], h["value"]) for h in valued], total_value),
        "bySector": _slices([(h["sector"] or "Unclassified", h["value"]) for h in valued], total_value),
        "byAccount": _slices([(h["account"] or "Unassigned", h["value"]) for h in valued], total_value),
    }
    return {"base": base, "holdings": holdings, "totals": totals, "allocation": alloc,
            "best": ranked[-1] if ranked else None, "worst": ranked[0] if len(ranked) > 1 else None,
            "fx": {f"{c}USD": _r(v, 6) for c, v in sorted(rates.items()) if c != "USD"}}


async def _sector(symbol: str, universe: dict[str, str | None]) -> str | None:
    if universe.get(symbol):
        return universe[symbol]
    for key in (f"profile:{symbol}", f"info:{symbol}"):
        hit = await cache_get(key)
        if hit and isinstance(hit[0], dict) and hit[0].get("sector"):
            return str(hit[0]["sector"])
    return None


async def sectors_for(symbols: list[str]) -> dict[str, str | None]:
    from ..universe import SEED  # static screener universe: cheap sector source before any network profile

    uni = {sym: sec for sym, _, sec in SEED}
    uni.update({r["symbol"]: r["sector"] for r in await asyncio.to_thread(get_db().query, "SELECT symbol,sector FROM universe") if r["sector"]})
    vals = await asyncio.gather(*[_sector(s, uni) for s in symbols])
    return dict(zip(symbols, vals))


async def portfolio_payload(base: str = "USD", force: bool = False) -> dict[str, Any]:
    rows = await asyncio.to_thread(list_rows)
    symbols = list(dict.fromkeys(r["symbol"] for r in rows))
    quotes: dict[str, dict[str, Any]] = {}
    stale, error = False, None
    if rows:
        currencies = {r["currency"] for r in rows if r.get("currency")} | {"GBP"}
        try:
            qs, stale = await services.get_quotes(symbols + fx_symbols(currencies), force=force)
            quotes = {q["symbol"].upper(): q for q in qs}
            # currencies seen only on quotes (e.g. EUR listings) need their FX pair too
            need = {quote_currency(quotes.get(s), s) for s in symbols} - {"USD", "GBP", "GBp"}
            missing = [f"{c}USD=X" for c in need if f"{c}USD=X" not in quotes]
            if missing:
                qs2, st2 = await services.get_quotes(missing, force=force)
                quotes.update({q["symbol"].upper(): q for q in qs2})
                stale = stale or st2
        except UpstreamError as e:
            stale, error = True, f"quotes unavailable: {e.detail}"
        except Exception as e:  # noqa: BLE001
            stale, error = True, f"quotes unavailable: {type(e).__name__}"
    rates = rates_from_quotes(quotes)
    out = valuate(rows, quotes, rates, base, await sectors_for(symbols))
    sources = {q.get("source") for s, q in quotes.items() if s in symbols and q.get("source")}
    source = next(iter(sources)) if len(sources) == 1 else "mixed" if sources else "yahoo"
    ts = max((q.get("ts") or 0 for q in quotes.values()), default=0) or None
    return {**out, **meta(source, as_of=ts, stale=stale, error=error, session=_portfolio_session(out["holdings"]))}


def _portfolio_session(holdings: list[dict[str, Any]]) -> str:
    sessions = {h["session"] for h in holdings}
    for s in ("regular", "pre", "after"):
        if s in sessions:
            return s
    return "closed"


# ---------------------------------------------------------------- performance (current-holdings)
def _day(t: int) -> date:
    return datetime.fromtimestamp(t, timezone.utc).date()


def align_performance(holding_closes: list[tuple[float, str, list[dict[str, Any]]]], rates: dict[str, float], base: str,
                      benchmarks: dict[str, list[dict[str, Any]]], since: date | None = None) -> dict[str, Any]:
    """holding_closes = [(quantity, quote currency, candles)]. Value of CURRENT quantities over daily closes; percent
    change from the first date on which every holding has a price. Benchmarks are forward-filled onto the same dates and
    rebased to 0% there."""
    series: list[tuple[float, dict[date, float]]] = []
    stamps: dict[date, int] = {}
    for qty, cur, candles in holding_closes:
        closes: dict[date, float] = {}
        for c in candles:
            d = _day(c["t"])
            if since and d < since:
                continue
            unit = to_base(c["c"], cur, base, rates)
            if unit is None:
                continue
            closes[d] = qty * unit
            stamps[d] = min(stamps.get(d, c["t"]), c["t"])
        if closes:
            series.append((qty, closes))
    if not series:
        return {"points": [], "benchmarks": []}
    start = max(min(s) for _, s in series)  # first date every holding is priced
    dates = sorted(d for d in stamps if d >= start)
    last = [None] * len(series)
    totals: list[tuple[date, float]] = []
    for d in dates:
        ok = True
        v = 0.0
        for i, (_, s) in enumerate(series):
            if d in s:
                last[i] = s[d]
            if last[i] is None:
                ok = False
                break
            v += last[i]
        if ok:
            totals.append((d, v))
    if not totals or totals[0][1] == 0:
        return {"points": [], "benchmarks": []}
    base_v = totals[0][1]
    points = [{"t": stamps[d], "pct": round((v / base_v - 1) * 100, 4)} for d, v in totals]
    bench_out = []
    day_list = [d for d, _ in totals]
    for sym, candles in benchmarks.items():
        by = {_day(c["t"]): c["c"] for c in sorted(candles, key=lambda c: c["t"])}
        filled: list[float | None] = []
        cur_v: float | None = None
        prior = [v for d, v in sorted(by.items()) if d <= day_list[0]]
        if prior:
            cur_v = prior[-1]
        for d in day_list:
            cur_v = by.get(d, cur_v)
            filled.append(cur_v)
        first = next((v for v in filled if v), None)
        if first is None:
            continue
        pts = [{"t": stamps[d], "pct": round((v / first - 1) * 100, 4)} for d, v in zip(day_list, filled) if v is not None]
        bench_out.append({"symbol": sym, "name": BENCH_NAMES.get(sym, sym), "points": pts})
    return {"points": points, "benchmarks": bench_out}


async def performance_payload(rng: str, benchmarks: list[str], base: str = "USD") -> dict[str, Any]:
    rows = await asyncio.to_thread(list_rows)
    symbols = list(dict.fromkeys(r["symbol"] for r in rows))
    today = datetime.now(timezone.utc).date()
    since = date(today.year, 1, 1) if rng == "ytd" else None
    fetch_rng = PERF_RANGES[rng]
    errors: dict[str, str] = {}
    stale = False
    if not rows:
        return {"method": "current-holdings", "points": [], "benchmarks": [], **meta("yahoo", stale=False)}
    quotes: dict[str, dict[str, Any]] = {}
    try:
        qs, stale = await services.get_quotes(symbols + fx_symbols({r["currency"] for r in rows if r.get("currency")} | {"GBP"}))
        quotes = {q["symbol"].upper(): q for q in qs}
    except Exception as e:  # noqa: BLE001
        errors["quotes"] = str(e)[:120]
    rates = rates_from_quotes(quotes)

    async def candles(sym: str) -> list[dict[str, Any]]:
        c, st = await services.get_candles(sym, "1d", fetch_rng)
        return c

    wanted = symbols + [b for b in benchmarks if b not in symbols]
    res = await asyncio.gather(*[candles(s) for s in wanted], return_exceptions=True)
    got: dict[str, list[dict[str, Any]]] = {}
    for s, r in zip(wanted, res):
        if isinstance(r, asyncio.CancelledError):
            raise r
        if isinstance(r, BaseException):
            errors[s] = str(r)[:120]
            stale = True
        else:
            got[s] = r
    held = []
    for r in rows:
        if r["symbol"] in got:
            held.append((r["quantity"], quote_currency(quotes.get(r["symbol"]), r["symbol"]), got[r["symbol"]]))
    if not held:
        raise UpstreamError("no price history available for the holdings: " + "; ".join(errors.values())[:200])
    bench = {b: got[b] for b in benchmarks if b in got}
    out = align_performance(held, rates, base, bench, since)
    res_out: dict[str, Any] = {"method": "current-holdings", **out, **meta("yahoo", stale=stale)}
    if errors:
        res_out["errors"] = errors
    return res_out
