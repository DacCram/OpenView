import asyncio
import re
from pathlib import Path

import pytest

from openview import cache, screener_build as sb, services
from openview.cache import UpstreamError
from openview.db import get_db
from openview.providers import yahoo
from openview.universe import SEED, SP500, meta_for
from tests.conftest import make_candles, make_quote

TS = Path(__file__).resolve().parents[2] / "web" / "src" / "lib" / "apiV4.ts"


def ts_row_fields() -> list[str]:
    src = TS.read_text(encoding="utf-8")
    body = src[src.index("export interface ScreenerRowV4 {"):]
    body = body[: body.index("\n}\n")]
    fields = re.findall(r"(?:^|[;{\n])\s*([a-zA-Z0-9]+)\??:", body.split("{", 1)[1])
    return list(dict.fromkeys(fields))


@pytest.fixture
def mocked(monkeypatch):
    async def quotes(symbols):
        return [make_quote(s, 100 + i, pct=(i % 7) - 3) | {"marketCap": 1e9 * (i + 1), "forwardPe": None, "pe": None} for i, s in enumerate(symbols)]

    async def candles(symbol, interval, rng):
        if symbol == "NOPE":
            raise UpstreamError("no candle data", 404)
        return make_candles(400)

    async def daily_bulk(symbols, period="1y", interval="1d", chunk=20, **kw):
        return {s: make_candles(400) for s in symbols[:-1]}  # last symbol has no bars

    async def fund(symbol):
        return {"shortName": f"{symbol} Corp", "sector": "Technology", "industry": "Software", "currency": "USD", "marketCap": 5e9,
                "forwardPE": 15.0, "revenueGrowth": 0.2, "grossMargins": 0.6, "fullExchangeName": "NasdaqGS", "country": "United States"}

    monkeypatch.setattr(yahoo, "quotes", quotes)
    monkeypatch.setattr(yahoo, "candles", candles)
    monkeypatch.setattr(yahoo, "daily_bulk", daily_bulk)
    monkeypatch.setattr(sb, "fetch_fundamentals", fund)


def test_universe_shape():
    assert len(SEED) >= 120 and len({s for s, _, _ in SEED}) == len(SEED)
    syms = {s for s, _, _ in SEED}
    uk = [s for s in syms if s.endswith(".L")]
    assert len(uk) >= 20 and {"SHEL.L", "AZN.L", "HSBA.L", "BA.L", "AAL.L"} <= syms
    assert {"SPY", "QQQ", "XLK", "XLRE", "TLT", "HYG", "GLD", "EEM", "VGK", "EWU", "NVDA", "SAP", "MC.PA", "005930.KS", "7203.T"} <= syms
    assert SP500 <= syms
    assert meta_for("SHEL.L")["region"] == "UK" and meta_for("SHEL.L")["indices"] == ["ftse"]
    assert meta_for("NVDA")["indices"] == ["sp500", "ndx"] and meta_for("MC.PA")["region"] == "EU" and meta_for("TSM")["region"] == "Asia"
    assert meta_for("BTC-USD")["region"] is None


def test_row_has_every_ts_field(client, mocked):
    fields = ts_row_fields()
    assert len(fields) == 42 and {"symbol", "spark", "grades", "indices", "rangePos52w", "epsRev30dPct"} <= set(fields)
    j = client.get("/api/screener").json()
    row = next(r for r in j["rows"] if r["symbol"] == "AAPL")
    assert set(fields) <= set(row), set(fields) - set(row)
    assert set(row) - set(fields) == set()  # nothing outside the contract
    assert len(row["spark"]) == 30 and 0 <= row["rangePos52w"] <= 100 and row["perf1y"] is not None and row["sma20"] is not None
    assert row["region"] == "US" and row["indices"] == ["sp500", "ndx"] and row["pctFrom52wLow"] > 0
    assert {"asOf", "source", "session", "stale", "updatedAt"} <= set(j) and j["source"] == "yahoo"
    assert j["fundamentals"]["ready"] == 0 and j["fundamentals"]["total"] > 100  # cold build: fundamentals fill later


def test_fundamentals_merge_and_grades_after_refresh(client, mocked):
    client.get("/api/screener")  # builds the snapshot
    tech = [s for s, _, sec in SEED if sec == "Tech/AI"][:8]
    for i, s in enumerate(tech):
        cache._write(sb.FUND_PREFIX + s, {"forwardPE": 10.0 + i, "revenueGrowth": 0.05 * i, "grossMargins": 0.5, "pegRatio": 1.0 + i,
                                          "priceToSalesTrailing12Months": 5.0 + i, "enterpriseToEbitda": 12.0 + i, "dividendYield": 0.5,
                                          "dividendRate": 1.0, "currentPrice": 200.0, "fullExchangeName": "NasdaqGS"}, 86400)
    cache._write(sb.EST_PREFIX + tech[0], {"trend": {"+1y": {"current": 11.0, "30daysAgo": 10.0}}, "revisions": {"0y": {"upLast30days": 9, "downLast30days": 2}},
                                          "rev": {"+1y": {"growth": 0.3}}}, 86400)
    assert asyncio.run(sb.refresh_rows()) is True
    j = client.get("/api/screener").json()
    rows = {r["symbol"]: r for r in j["rows"]}
    a = rows[tech[0]]
    assert a["epsRev30dPct"] == 10.0 and a["peg"] == 1.0 and a["ps"] == 5.0 and a["revenueGrowthPct"] == 0.0 and a["exchange"] == "NASDAQ"
    assert a["dividendYieldPct"] == pytest.approx(0.5, abs=0.01)
    assert a["grades"] is not None and a["grades"]["valuation"] == "A+"  # cheapest of its sector peers on every multiple
    assert set(a["grades"]) == {"valuation", "growth", "profitability", "momentum", "revisions", "overall"}
    assert rows[tech[7]]["grades"]["valuation"] == "F"
    assert j["fundamentals"]["ready"] == 8
    assert rows["SPY"]["grades"]["overall"] is None and rows["SPY"]["grades"]["valuation"] is None  # ETF: momentum only, no overall opinion


def test_on_demand_symbols_not_persisted(client, mocked):
    base = client.get("/api/screener").json()
    n = len(base["rows"])
    j = client.get("/api/screener?symbols=zzzz,NOPE,AAPL").json()
    assert len(j["rows"]) == n + 1 and j["rows"][-1]["symbol"] == "ZZZZ" and j["missing"] == ["NOPE"]
    z = j["rows"][-1]
    assert z["sector"] == "Tech/AI" and z["spark"] and z["exchange"] == "NASDAQ" and z["forwardPe"] == 15.0 and z["grades"]["momentum"] is not None
    uni = client.get("/api/screener/universe").json()["symbols"]
    assert "ZZZZ" not in {u["symbol"] for u in uni}  # on-demand only
    assert len(client.get("/api/screener").json()["rows"]) == n


def test_universe_v4_merge_into_old_db(client, mocked):
    db = get_db()
    db.execute("DELETE FROM universe")
    db.set_pref_sync("_universe_seeded", True)
    db.execute("DELETE FROM prefs WHERE key='_universe_seed_v4'")
    db.execute("INSERT INTO universe(symbol,name,sector,active) VALUES('AAPL','Apple','Tech/AI',1)")
    db.execute("INSERT INTO universe(symbol,name,sector,active) VALUES('NEE','NextEra','Energy',1)")
    rows = sb.universe_rows(False)
    assert len(rows) == len(SEED)
    assert next(r for r in rows if r["symbol"] == "NEE")["sector"] == "Utilities"
    assert sb.universe_rows(False) and len(sb.universe_rows(False)) == len(SEED)  # idempotent


def test_symbol_restriction_env(monkeypatch, client):
    monkeypatch.setenv("OPENVIEW_SCREENER_SYMBOLS", "NVDA, SHEL.L")
    assert [r["symbol"] for r in sb.universe_rows()] == ["SHEL.L", "NVDA"]  # ordered by sector, symbol


# ---------------------------------------------------------------- heatmap
ROWS = [
    {"symbol": "AAA", "name": "A", "sector": "Tech/AI", "marketCap": 3e12, "changePct": 1.5, "perf1w": 2.0, "perf1m": 3.0, "perfYtd": 4.0, "indices": ["sp500", "ndx"]},
    {"symbol": "BBB", "name": "B", "sector": "Energy", "marketCap": 1e12, "changePct": -1.0, "perf1w": -2.0, "perf1m": -3.0, "perfYtd": -4.0, "indices": ["sp500"]},
    {"symbol": "CCC.L", "name": "C", "sector": "Energy", "marketCap": 2e11, "changePct": 0.1, "perf1w": 0.2, "perf1m": 0.3, "perfYtd": 0.4, "indices": ["ftse"]},
    {"symbol": "ETF", "name": "E", "sector": "ETF", "marketCap": None, "changePct": 2.0, "perf1w": 1, "perf1m": 1, "perfYtd": 1, "indices": []},
]


def test_heatmap_period_mapping_and_coverage_note():
    for period, field, vals in (("1d", "changePct", [1.5, -1.0]), ("1w", "perf1w", [2.0, -2.0]), ("1m", "perf1m", [3.0, -3.0]), ("ytd", "perfYtd", [4.0, -4.0])):
        tiles, cov = sb.build_heatmap(ROWS, "sp500", period)
        assert [t["changePct"] for t in tiles] == vals, period
        assert [t["symbol"] for t in tiles] == ["AAA", "BBB"]  # largest first
        assert set(tiles[0]) == {"symbol", "name", "sector", "marketCap", "changePct"}
    _, cov = sb.build_heatmap(ROWS, "sp500", "1d")
    assert cov == {"tracked": 2, "note": "2 of 503 S&P 500 constituents tracked (a large-cap subset of the screener universe)."}
    assert sb.build_heatmap(ROWS, "ndx", "1d")[1]["tracked"] == 1
    t, c = sb.build_heatmap(ROWS, "ftse", "1d")
    assert [x["symbol"] for x in t] == ["CCC.L"] and "of 100 FTSE 100" in c["note"]
    t, c = sb.build_heatmap(ROWS, "tracked", "1d")
    assert len(t) == 3 and c["tracked"] == 3  # the ETF has no market cap -> no tile


def test_heatmap_endpoint(client, mocked):
    j = client.get("/api/heatmap?index=sp500&period=1w").json()
    assert j["index"] == "sp500" and j["period"] == "1w" and j["tiles"] and j["coverage"]["tracked"] == len(j["tiles"])
    assert {"asOf", "source", "session", "stale"} <= set(j)
    assert "S&P 500 constituents tracked" in j["coverage"]["note"]
    assert client.get("/api/heatmap?index=dow&period=1d").status_code == 422
    assert client.get("/api/heatmap?index=ftse&period=ytd").json()["tiles"]


def test_services_reexports_still_work():
    assert services.SCREENER_KEY == sb.SCREENER_KEY and services.get_screener is sb.get_screener
    assert services.compute_row("X", "X", "Tech/AI", make_candles(), make_quote("X", 230))["sma200"]
