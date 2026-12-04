"""Bonds: FRED parsing, curve lookbacks, spread status, Yahoo override, route (mocked HTTP) and live smoke tests."""
from __future__ import annotations

from datetime import date
from typing import Callable

import httpx
import pytest

from openview import services
from openview.cache import UpstreamError
from openview.db import get_db
from openview.providers import bonds, yahoo
from tests.conftest import make_quote

_RealAsyncClient = httpx.AsyncClient

# FRED shape: header observation_date,<ID>; missing values are blank (older exports used ".")
FRED_2Y = """observation_date,DGS2
2025-12-01,3.51
2025-12-02,3.52
2026-10-30,4.55
2026-11-02,4.59
2026-11-26,
2026-11-27,4.69
2026-11-30,.
2026-12-01,4.84
2026-12-02,4.86
"""


def fred_csv(series: str, last: float = 4.5, prev: float = 4.4, m1: float = 4.0, y1: float = 3.5) -> str:
    return (f"observation_date,{series}\n2025-12-01,{y1}\n2026-11-02,{m1}\n2026-11-26,\n2026-12-01,{prev}\n2026-12-02,{last}\n")


# ---------------------------------------------------------------- parsing / maths
def test_parse_fred_csv_skips_missing():
    rows = bonds.parse_fred_csv(FRED_2Y)
    assert rows[0] == ("2025-12-01", 3.51) and rows[-1] == ("2026-12-02", 4.86)
    assert all(d not in ("2026-11-26", "2026-11-30") for d, _ in rows) and len(rows) == 7
    assert bonds.parse_fred_csv("DATE,X\n2026-01-01,.\n") == []
    assert bonds.parse_fred_csv("garbage") == []
    assert bonds.parse_fred_csv("DATE,X\nnot-a-date,1\n2026-01-02,abc\n2026-01-03,2.5") == [("2026-01-03", 2.5)]


def test_curve_point_lookbacks():
    rows = [[d, v] for d, v in bonds.parse_fred_csv(FRED_2Y)]
    p = bonds.curve_point("2Y", rows)
    assert p["tenor"] == "2Y" and p["current"] == 4.86
    assert p["changeBps"] == 2.0  # 4.86 - 4.84, previous *valid* row (11-30 is '.')
    assert p["m1Ago"] == 4.59  # target 2026-11-02 (exact)
    assert p["y1Ago"] == 3.52  # target 2025-12-02 exact


def test_curve_point_nearest_on_or_before_and_clamp():
    rows = [["2025-01-30", 1.0], ["2025-02-27", 2.0], ["2025-03-31", 3.0]]
    # 1 month before 03-31 is 02-28 (clamped) -> nearest on/before is 02-27
    assert bonds.curve_point("X", rows)["m1Ago"] == 2.0
    # nothing on/before the target -> None
    assert bonds.curve_point("X", rows)["y1Ago"] is None
    assert bonds.curve_point("X", [["2026-01-02", 4.0]]) == {"tenor": "X", "current": 4.0, "m1Ago": None, "y1Ago": None, "changeBps": None}
    assert bonds.curve_point("X", None)["current"] is None
    assert bonds._minus(date(2026, 3, 31), months=1) == date(2026, 2, 28)
    assert bonds._minus(date(2026, 1, 15), months=2) == date(2025, 11, 15)
    assert bonds._minus(date(2024, 2, 29), years=1) == date(2023, 2, 28)


@pytest.mark.parametrize("bps,status", [(-0.1, "Inverted"), (-50, "Inverted"), (0, "Flat"), (24.9, "Flat"), (25, "Normal"), (120, "Normal"), (None, None)])
def test_spread_status(bps, status):
    assert bonds.spread_status(bps) == status


def test_spread_and_curve_override():
    series = {sid: [["2026-12-01", 4.0], ["2026-12-02", 4.0 + i * 0.1]] for i, (_t, sid) in enumerate(bonds.TENORS)}
    series["DGS6MO"] = None  # failed series -> nulls
    base = bonds.build_curve(series, {})
    assert [p["tenor"] for p in base] == ["1M", "3M", "6M", "1Y", "2Y", "5Y", "10Y", "20Y", "30Y"]
    assert base[2]["current"] is None and base[2]["changeBps"] is None
    assert bonds.spread(base, "10Y", "2Y") == {"bps": 20.0, "status": "Flat"}
    assert bonds.spread(base, "10Y", "3M") == {"bps": 50.0, "status": "Normal"}
    assert bonds.spread(base, "10Y", "6M") == {"bps": None, "status": None}
    # Yahoo overrides 3M/5Y/10Y/30Y current + change; legacy x10 quotes are normalised
    q = {"^TNX": {"price": 4.25, "change": -0.05}, "^FVX": {"price": 38.0, "change": -0.4}, "^IRX": {"price": None}}
    c = bonds.build_curve(series, q)
    by = {p["tenor"]: p for p in c}
    assert by["10Y"]["current"] == 4.25 and by["10Y"]["changeBps"] == -5.0
    assert by["5Y"]["current"] == 3.8 and by["5Y"]["changeBps"] == -4.0
    assert by["3M"]["current"] == base[1]["current"] and by["2Y"] == base[4]


def test_inverted_curve_status():
    series = {"DGS2": [["2026-12-02", 4.9]], "DGS10": [["2026-12-02", 4.2]], "DGS3MO": [["2026-12-02", 5.0]]}
    curve = bonds.build_curve(series, {})
    assert bonds.spread(curve, "10Y", "2Y") == {"bps": -70.0, "status": "Inverted"}
    assert bonds.spread(curve, "10Y", "3M")["status"] == "Inverted"


# ---------------------------------------------------------------- mocked routes
@pytest.fixture
def mock_http(monkeypatch):
    seen: list[httpx.Request] = []

    def install(handler: Callable[[httpx.Request], httpx.Response]) -> list[httpx.Request]:
        def wrapped(req: httpx.Request) -> httpx.Response:
            seen.append(req)
            return handler(req)

        def factory(*a, **kw):
            kw["transport"] = httpx.MockTransport(wrapped)
            return _RealAsyncClient(*a, **kw)

        monkeypatch.setattr(httpx, "AsyncClient", factory)
        return seen

    return install


@pytest.fixture
def yahoo_ok(monkeypatch):
    async def quotes(symbols):
        px = {"^IRX": 4.21, "^FVX": 4.85, "^TNX": 5.01, "^TYX": 5.36, "DX-Y.NYB": 104.8, "^VIX": 20.1, "GC=F": 3750.0, "CL=F": 82.0}
        return [make_quote(s, px.get(s, 90.0), pct=0.5) for s in symbols]

    async def spark(symbols):
        return {s: [1.0, 2.0, 3.0] for s in symbols}

    monkeypatch.setattr(yahoo, "quotes", quotes)
    monkeypatch.setattr(yahoo, "spark", spark)


def fred_handler(fail: set[str] | None = None, all_down: bool = False) -> Callable[[httpx.Request], httpx.Response]:
    def h(req: httpx.Request) -> httpx.Response:
        assert req.url.host == "fred.stlouisfed.org" and req.url.path == "/graph/fredgraph.csv"
        sid = req.url.params["id"]
        assert "cosd" in req.url.params  # payload limited to ~13 months
        if all_down or (fail and sid in fail):
            return httpx.Response(500, text="nope")
        return httpx.Response(200, text=fred_csv(sid))
    return h


def test_route_bonds_happy_path(client, mock_http, yahoo_ok):
    seen = mock_http(fred_handler())
    j = client.get("/api/bonds").json()
    assert j["stale"] is False and j["asOf"] == "2026-12-02"
    assert [p["tenor"] for p in j["curve"]] == ["1M", "3M", "6M", "1Y", "2Y", "5Y", "10Y", "20Y", "30Y"]
    assert all(p["current"] is not None and p["m1Ago"] == 4.0 and p["y1Ago"] == 3.5 for p in j["curve"])
    by = {p["tenor"]: p for p in j["curve"]}
    assert by["10Y"]["current"] == 5.01 and by["3M"]["current"] == 4.21 and by["30Y"]["current"] == 5.36  # Yahoo overrides
    assert by["2Y"]["changeBps"] == 10.0  # FRED: 4.5 vs previous valid row 4.4 (blank 11-26 ignored)
    assert set(j["spreads"]) == {"s2s10", "s3m10"} and j["spreads"]["s2s10"]["status"] in ("Normal", "Flat", "Inverted")
    assert [r["symbol"] for r in j["rates"]] == ["^IRX", "^FVX", "^TNX", "^TYX"]
    assert [r["symbol"] for r in j["etfs"]] == ["TLT", "IEF", "SHY", "HYG", "LQD"] and j["etfs"][0]["spark"] == [1.0, 2.0, 3.0]
    assert [r["symbol"] for r in j["macro"]] == ["DX-Y.NYB", "^VIX", "GC=F", "CL=F"]
    assert set(j["etfs"][0]) == {"symbol", "name", "price", "change", "changePct", "spark"}
    assert set(j["rates"][0]) == {"symbol", "name", "price", "change", "changePct"}
    assert len(seen) == 9  # one FRED request per series
    client.get("/api/bonds")
    assert len(seen) == 9  # FRED cached for 1h


def test_route_bonds_spreads_use_same_date_fred(client, mock_http, yahoo_ok):
    def h(req):
        sid = req.url.params["id"]
        last = {"DGS2": 4.86, "DGS10": 5.07, "DGS3MO": 4.30}.get(sid, 4.5)
        return httpx.Response(200, text=fred_csv(sid, last=last))
    mock_http(h)
    s = client.get("/api/bonds").json()["spreads"]
    assert s["s2s10"] == {"bps": 21.0, "status": "Flat"} and s["s3m10"] == {"bps": 77.0, "status": "Normal"}


def test_route_bonds_one_series_fails_gives_nulls(client, mock_http, yahoo_ok):
    mock_http(fred_handler(fail={"DGS20", "DGS2"}))
    j = client.get("/api/bonds").json()
    by = {p["tenor"]: p for p in j["curve"]}
    assert by["20Y"] == {"tenor": "20Y", "current": None, "m1Ago": None, "y1Ago": None, "changeBps": None}
    assert by["2Y"]["current"] is None and by["10Y"]["current"] == 5.01 and by["1Y"]["current"] is not None
    assert j["spreads"]["s2s10"] == {"bps": None, "status": None}  # 2Y missing
    assert j["spreads"]["s3m10"] == {"bps": 0.0, "status": "Flat"}
    assert j["stale"] is True


def test_route_bonds_fred_down_still_serves_yahoo(client, mock_http, yahoo_ok):
    mock_http(fred_handler(all_down=True))
    j = client.get("/api/bonds").json()
    by = {p["tenor"]: p["current"] for p in j["curve"]}
    assert by["10Y"] == 5.01 and by["2Y"] is None and j["rates"] and j["etfs"]
    assert j["spreads"]["s2s10"]["bps"] is None


def test_route_bonds_yahoo_down_still_serves_fred(client, mock_http, monkeypatch):
    async def boom(symbols):
        raise UpstreamError("yfinance: down")

    monkeypatch.setattr(yahoo, "quotes", boom)
    mock_http(fred_handler())
    j = client.get("/api/bonds").json()
    assert j["rates"] == [] and j["etfs"] == [] and j["macro"] == [] and j["stale"] is True
    assert all(p["current"] is not None for p in j["curve"])


def test_route_bonds_both_down_503_and_stale_cache(client, mock_http, monkeypatch, yahoo_ok):
    mock_http(fred_handler())
    assert client.get("/api/bonds").json()["stale"] is False
    # expire everything, then take both upstreams down: stale cache is served, never an error
    get_db().execute("UPDATE cache SET fetched_at = fetched_at - 1000000")
    async def boom(symbols):
        raise UpstreamError("down")
    monkeypatch.setattr(yahoo, "quotes", boom)
    mock_http(fred_handler(all_down=True))
    j = client.get("/api/bonds?refresh=1").json()
    assert j["stale"] is True and all(p["current"] is not None for p in j["curve"])
    # nothing cached at all -> typed 503
    get_db().execute("DELETE FROM cache")
    r = client.get("/api/bonds")
    assert r.status_code == 503 and r.json()["error"] == "upstream_unavailable"


# ---------------------------------------------------------------- live smoke tests (pytest -m live)
@pytest.mark.live
async def test_live_fred_series():
    rows = await bonds.fetch_fred_series("DGS10")
    assert len(rows) > 150 and 0.5 < rows[-1][1] < 12
    assert rows[0][0] < rows[-1][0]
    t10y2y = await bonds.fetch_fred_series("T10Y2Y")
    two = dict(await bonds.fetch_fred_series("DGS2"))
    ten = dict(rows)
    d = max(set(two) & set(ten) & {r[0] for r in t10y2y})
    assert abs((ten[d] - two[d]) - dict(t10y2y)[d]) < 0.02  # our 2s10s matches FRED's published spread


@pytest.mark.live
async def test_live_bonds_route_shape():
    services_quotes, _stale = await services.get_quotes(["^TNX", "^IRX"])
    assert all(0.5 < q["price"] < 12 for q in services_quotes)  # percent, not x10
    j = await bonds.get_bonds(force=True)
    assert len(j["curve"]) == 9 and sum(p["current"] is not None for p in j["curve"]) >= 8
    assert j["spreads"]["s2s10"]["status"] in ("Normal", "Flat", "Inverted")
    assert len(j["rates"]) == 4 and len(j["etfs"]) >= 4 and len(j["macro"]) >= 3
