"""Portfolio: CRUD + validation, GBp/FX conversion, ext-hours, allocation, CSV round trip, performance alignment."""
from __future__ import annotations

from datetime import datetime, timezone

import pytest

from openview import services
from openview.providers import portfolio as pf
from tests.conftest import make_quote

GBPUSD = 1.25


def q(symbol, price, change=0.0, pct=0.0, currency="USD", **extra):
    return make_quote(symbol, price, pct) | {"currency": currency, "change": change, "changePct": pct, "name": f"{symbol} Inc", "source": "yahoo"} | extra


@pytest.fixture
def quotes(monkeypatch):
    table = {
        "NVDA": q("NVDA", 200.0, 4.0, 2.04, session="after", postMarketPrice=205.0, extPrice=205.0),
        "AAPL": q("AAPL", 100.0, -1.0, -1.0, session="closed"),
        "VOD.L": q("VOD.L", 80.0, 2.0, 2.56, currency="GBp", session="regular"),
        "GBPUSD=X": q("GBPUSD=X", GBPUSD, 0, 0),
    }
    calls = []

    async def get_quotes(symbols, force=False, **kw):
        calls.append(list(symbols))
        return [table[s] for s in symbols if s in table], False

    monkeypatch.setattr(services, "get_quotes", get_quotes)
    return table


def add(client, **kw):
    body = {"symbol": "NVDA", "quantity": 10, "avgCost": 150} | kw
    r = client.post("/api/portfolio", json=body)
    assert r.status_code == 200, r.text
    return r.json()


# ---------------------------------------------------------------- CRUD / validation
def test_crud_and_validation(client):
    h = add(client, symbol=" nvda ", account="  ISA  ", purchaseDate="2025-03-01", currency="usd")
    assert h["symbol"] == "NVDA" and h["account"] == "ISA" and h["currency"] == "USD" and h["purchaseDate"] == "2025-03-01"
    assert client.patch(f"/api/portfolio/{h['id']}", json={"quantity": 12.5, "account": None}).json()["quantity"] == 12.5
    p = client.get("/api/portfolio").json()
    assert p["holdings"][0]["account"] is None
    for bad in ({"quantity": 0}, {"quantity": -1}, {"avgCost": -0.01}, {"symbol": "bad sym"}, {"currency": "dollars"}, {"purchaseDate": "yesterday"}):
        assert client.post("/api/portfolio", json={"symbol": "NVDA", "quantity": 1, "avgCost": 1} | bad).status_code == 422, bad
    assert client.patch(f"/api/portfolio/{h['id']}", json={"quantity": 0}).status_code == 422
    assert client.patch("/api/portfolio/999", json={"quantity": 1}).status_code == 404
    assert client.delete(f"/api/portfolio/{h['id']}").json() == {"ok": True}
    assert client.delete(f"/api/portfolio/{h['id']}").status_code == 404
    assert add(client, avgCost=0)["avgCost"] == 0  # zero cost allowed


def test_empty_portfolio(client, quotes):
    j = client.get("/api/portfolio").json()
    assert j["holdings"] == [] and j["totals"]["value"] == 0 and j["best"] is None and j["worst"] is None and j["source"]


# ---------------------------------------------------------------- valuation
def test_valuation_usd_gbp_conversion_and_ext(client, quotes):
    add(client, symbol="NVDA", quantity=10, avgCost=150, account="Brokerage")
    add(client, symbol="AAPL", quantity=5, avgCost=120, account="Brokerage")
    add(client, symbol="VOD.L", quantity=1000, avgCost=60, account="ISA")  # null currency => cost in pence (quote currency)
    j = client.get("/api/portfolio?base=USD").json()
    h = {x["symbol"]: x for x in j["holdings"]}
    assert j["base"] == "USD" and j["fx"] == {"GBPUSD": GBPUSD}
    assert h["NVDA"]["value"] == 2000 and h["NVDA"]["cost"] == 1500 and h["NVDA"]["unrealized"] == 500 and h["NVDA"]["unrealizedPct"] == 33.33
    assert h["NVDA"]["dayChange"] == 40 and h["NVDA"]["extPrice"] == 205.0 and h["NVDA"]["extChange"] == 50 and h["NVDA"]["session"] == "after"
    assert h["AAPL"]["extPrice"] is None and h["AAPL"]["extChange"] is None
    # VOD.L: 80p = GBP 0.80 = USD 1.00 per share -> value USD 1000; cost 60p -> USD 750
    assert h["VOD.L"]["price"] == 1.0 and h["VOD.L"]["value"] == 1000 and h["VOD.L"]["cost"] == 750 and h["VOD.L"]["dayChange"] == 25
    t = j["totals"]
    assert t["value"] == 3500 and t["cost"] == 1500 + 600 + 750 and t["unrealized"] == 650 and t["extChange"] == 50
    assert t["dayChange"] == 40 - 5 + 25 and t["dayChangePct"] == pytest.approx(60 / 3440 * 100, abs=0.01)
    assert sum(x["weightPct"] for x in j["holdings"]) == pytest.approx(100, abs=0.05)
    assert j["best"]["symbol"] in ("NVDA", "VOD.L") and j["worst"]["symbol"] == "AAPL"  # +33.3% tie / -16.7%
    assert [s["key"] for s in j["allocation"]["bySymbol"]] == ["NVDA", "VOD.L", "AAPL"]
    assert {s["key"]: s["weightPct"] for s in j["allocation"]["byAccount"]} == {"Brokerage": 71.43, "ISA": 28.57}
    assert j["source"] == "yahoo" and j["stale"] is False and j["asOf"].endswith("Z")

    g = client.get("/api/portfolio?base=GBP").json()
    assert g["totals"]["value"] == pytest.approx(3500 / GBPUSD, abs=0.01)
    gh = {x["symbol"]: x for x in g["holdings"]}
    assert gh["VOD.L"]["price"] == 0.8 and gh["VOD.L"]["value"] == 800
    assert client.get("/api/portfolio?base=EUR").status_code == 422


def test_explicit_cost_currency(client, quotes):
    add(client, symbol="VOD.L", quantity=100, avgCost=0.6, currency="GBP")  # cost in pounds
    add(client, symbol="VOD.L", quantity=100, avgCost=60, currency="GBX")  # cost in pence
    a, b = client.get("/api/portfolio").json()["holdings"]
    assert a["cost"] == b["cost"] == 75.0  # GBP 60 -> USD 75


def test_quotes_down_degrades_not_500(client, monkeypatch):
    async def boom(symbols, force=False, **kw):
        raise services.UpstreamError("yahoo down")

    monkeypatch.setattr(services, "get_quotes", boom)
    add(client)
    r = client.get("/api/portfolio")
    j = r.json()
    assert r.status_code == 200 and j["stale"] is True and "yahoo down" in j["error"]
    assert j["holdings"][0]["price"] is None and j["holdings"][0]["value"] is None and j["totals"]["value"] == 0


def test_sector_from_universe_table(client, quotes):
    from openview.db import get_db

    get_db().execute("INSERT OR REPLACE INTO universe(symbol,name,sector,active) VALUES('NVDA','NVIDIA','Semis',1)")
    add(client)
    j = client.get("/api/portfolio").json()
    assert j["holdings"][0]["sector"] == "Semis" and j["allocation"]["bySector"][0]["key"] == "Semis"


# ---------------------------------------------------------------- pure helpers
def test_to_base_and_rates():
    rates = {"USD": 1.0, "GBP": 1.25, "EUR": 1.1}
    assert pf.to_base(100, "GBp", "USD", rates) == pytest.approx(1.25)
    assert pf.to_base(100, "USD", "GBP", rates) == pytest.approx(80.0)
    assert pf.to_base(10, "EUR", "GBP", rates) == pytest.approx(8.8)
    assert pf.to_base(10, "JPY", "USD", rates) is None and pf.to_base(None, "USD", "USD", rates) is None
    assert pf.fx_symbols({"EUR", "USD", "GBp"}) == ["EURUSD=X", "GBPUSD=X"]
    assert pf.rates_from_quotes({"GBPUSD=X": {"price": 1.3}, "AAPL": {"price": 5}}) == {"USD": 1.0, "GBP": 1.3}
    assert pf.norm_currency("GBp") == "GBp" and pf.norm_currency("gbx") == "GBp" and pf.norm_currency("gbp") == "GBP" and pf.norm_currency("") is None


# ---------------------------------------------------------------- CSV
def test_export_header_and_roundtrip(client):
    add(client, symbol="NVDA", quantity=10, avgCost=150.5, currency="USD", purchaseDate="2025-01-02", account="Main, taxable")
    add(client, symbol="VOD.L", quantity=1000.5, avgCost=60, currency="GBp")
    r = client.get("/api/portfolio/export.csv")
    assert r.headers["content-type"].startswith("text/csv") and "attachment" in r.headers["content-disposition"]
    lines = r.text.strip().splitlines()
    assert lines[0] == "symbol,quantity,avgCost,currency,purchaseDate,account"
    assert lines[1] == 'NVDA,10,150.5,USD,2025-01-02,"Main, taxable"' and lines[2] == "VOD.L,1000.5,60,GBp,,"
    res = client.post("/api/portfolio/import", json={"csv": r.text, "mode": "replace"}).json()
    assert res == {"imported": 2, "errors": []}
    assert client.get("/api/portfolio/export.csv").text == r.text


def test_import_aliases_errors_and_modes(client):
    add(client, symbol="KEEP")
    text = "Ticker;Shares;Cost;Date\nmsft;5;$310.50;2025-02-03\nbad sym;1;1;\naapl;0;100;\nnvda;2;abc;\ntsla;3;200;03/04/2025\n\nGOOG;1.5;1,234.5;\n"
    res = client.post("/api/portfolio/import", json={"csv": text, "mode": "append"}).json()
    assert res["imported"] == 2
    assert [e["line"] for e in res["errors"]] == [3, 4, 5, 6]
    assert "invalid symbol" in res["errors"][0]["detail"] and "greater than 0" in res["errors"][1]["detail"]
    assert "avgCost" in res["errors"][2]["detail"] and "YYYY-MM-DD" in res["errors"][3]["detail"]
    lines = client.get("/api/portfolio/export.csv").text.splitlines()[1:]
    assert [ln.split(",")[0] for ln in lines] == ["KEEP", "MSFT", "GOOG"] and "1234.5" in client.get("/api/portfolio/export.csv").text
    # replace with nothing valid leaves holdings untouched
    r2 = client.post("/api/portfolio/import", json={"csv": "symbol,quantity,avgCost\nx y,1,1\n", "mode": "replace"}).json()
    assert r2["imported"] == 0 and r2["errors"][0]["line"] == 0 and "unchanged" in r2["errors"][0]["detail"]
    assert len(client.get("/api/portfolio/export.csv").text.splitlines()) == 4
    r3 = client.post("/api/portfolio/import", json={"csv": "symbol,quantity,avgCost\nAAA,1,1\n", "mode": "replace"}).json()
    assert r3["imported"] == 1 and len(client.get("/api/portfolio/export.csv").text.splitlines()) == 2


def test_import_rejects_missing_columns_and_empty(client):
    assert client.post("/api/portfolio/import", json={"csv": "symbol,quantity\nA,1\n", "mode": "append"}).status_code == 400
    assert client.post("/api/portfolio/import", json={"csv": "  \n", "mode": "append"}).status_code == 400
    assert client.post("/api/portfolio/import", json={"csv": "a", "mode": "wipe"}).status_code == 422


# ---------------------------------------------------------------- performance
def ts(y, m, d):
    return int(datetime(y, m, d, 21, tzinfo=timezone.utc).timestamp())


def bars(rows):
    return [{"t": ts(*d), "o": c, "h": c, "l": c, "c": c, "v": 1} for d, c in rows]


def test_align_performance_forward_fill_start_and_benchmarks():
    a = bars([((2026, 12, 1), 10), ((2026, 12, 2), 11), ((2026, 12, 3), 12), ((2026, 12, 4), 12)])
    b = bars([((2026, 12, 2), 100), ((2026, 12, 4), 110)])  # starts a day later, no print on the 3rd (holiday)
    idx = bars([((2026, 11, 30), 1000), ((2026, 12, 2), 1000), ((2026, 12, 3), 1100), ((2026, 12, 4), 1100)])
    out = pf.align_performance([(2.0, "USD", a), (1.0, "USD", b)], {"USD": 1.0}, "USD", {"^GSPC": idx})
    # first common date = Dec 2 -> value 2*11 + 100 = 122; Dec 3 (b forward-filled) 2*12+100 = 124; Dec 4 2*12+110 = 134
    assert [p["pct"] for p in out["points"]] == [0.0, round(2 / 122 * 100, 4), round(12 / 122 * 100, 4)]
    assert [datetime.fromtimestamp(p["t"], timezone.utc).day for p in out["points"]] == [2, 3, 4]
    bm = out["benchmarks"][0]
    assert bm["symbol"] == "^GSPC" and bm["name"] == "S&P 500" and [p["pct"] for p in bm["points"]] == [0.0, 10.0, 10.0]


def test_align_performance_gbp_pence_and_since():
    uk = bars([((2026, 1, 2), 100), ((2026, 12, 2), 200)])
    out = pf.align_performance([(10.0, "GBp", uk)], {"USD": 1.0, "GBP": 1.25}, "USD", {}, since=datetime(2026, 6, 1).date())
    assert len(out["points"]) == 1 and out["points"][0]["pct"] == 0.0  # Jan bar excluded by `since`
    assert pf.align_performance([], {"USD": 1.0}, "USD", {}) == {"points": [], "benchmarks": []}


def test_performance_route(client, quotes, monkeypatch):
    add(client, symbol="NVDA", quantity=2)
    add(client, symbol="VOD.L", quantity=100, avgCost=70)
    data = {"NVDA": bars([((2026, 11, 30), 100), ((2026, 12, 1), 110), ((2026, 12, 2), 120)]),
            "VOD.L": bars([((2026, 11, 30), 80), ((2026, 12, 1), 80), ((2026, 12, 2), 100)]),
            "^GSPC": bars([((2026, 11, 30), 5000), ((2026, 12, 2), 5100)]),
            "^FTSE": None}
    seen = []

    async def get_candles(symbol, interval, rng, force=False):
        seen.append((symbol, interval, rng))
        if data.get(symbol) is None:
            raise services.UpstreamError("no data")
        return data[symbol], False

    monkeypatch.setattr(services, "get_candles", get_candles)
    j = client.get("/api/portfolio/performance?range=3m&benchmarks=^gspc,^FTSE").json()
    assert j["method"] == "current-holdings" and ("NVDA", "1d", "3mo") in seen
    # Nov 30: 2*100 + 100*0.8p->GBP0.8*1.25=1.0 => 100 -> 300; Dec 2: 240 + 125 = 365
    assert j["points"][0]["pct"] == 0.0 and j["points"][-1]["pct"] == pytest.approx((365 / 300 - 1) * 100, abs=1e-3)
    assert [b["symbol"] for b in j["benchmarks"]] == ["^GSPC"] and j["benchmarks"][0]["points"][-1]["pct"] == pytest.approx(2.0)
    assert j["stale"] is True and "^FTSE" in j["errors"]  # a failed benchmark is reported, not fatal
    assert client.get("/api/portfolio/performance?range=5y").status_code == 422
    assert client.get("/api/portfolio/performance?benchmarks=bad sym").status_code == 400


def test_performance_empty_portfolio(client, quotes):
    j = client.get("/api/portfolio/performance?range=1m").json()
    assert j["points"] == [] and j["benchmarks"] == [] and j["method"] == "current-holdings"
