from __future__ import annotations

import httpx
import pytest

from openview.db import get_db
from openview.providers import bonds, corporate_bonds as cb, yahoo
from openview import services
from openview.cache import UpstreamError

# Real FRED responses captured 2026-12-04 (ICE BofA US Corporate Index effective yield %, and OAS %), trimmed.
# The "." row mimics FRED's missing-observation marker.
IG_YIELD_CSV = """observation_date,BAMLC0A0CMEY
2026-11-24,5.85
2026-11-25,5.81
2026-11-26,5.81
2026-11-27,5.86
2026-11-30,5.88
2026-12-01,5.98
2026-12-02,5.99
2026-12-03,5.99
2026-12-04,.
"""
IG_OAS_CSV = """observation_date,BAMLC0A0CM
2026-11-24,0.98
2026-11-25,0.99
2026-11-26,0.99
2026-11-27,0.97
2026-11-30,0.96
2026-12-01,0.95
2026-12-02,0.94
2026-12-03,0.93
"""


def rows(csv: str) -> list[list]:
    return [[d, v] for d, v in bonds.parse_fred_csv(csv)]


# ---------------------------------------------------------------- tier math
def test_build_tier_from_real_fixture():
    t = cb.build_tier("IG", "Investment Grade", rows(IG_YIELD_CSV), rows(IG_OAS_CSV))
    assert t["yield"] == 5.99
    assert t["oasBps"] == 93.0  # 0.93% * 100
    assert t["treasuryYield"] == 5.06  # 5.99 - 0.93
    assert t["changeBps"] == 0.0  # 5.99 vs previous valid row 5.99; the '.' row is ignored
    assert t["spark"][-3:] == [5.98, 5.99, 5.99] and len(t["spark"]) == 8
    assert t["asOf"] == "2026-12-03"


def test_change_bps_vs_previous_valid_row():
    t = cb.build_tier("IG", "x", rows(IG_YIELD_CSV)[:-1], rows(IG_OAS_CSV))  # ends 12-02 (5.99) after 12-01 (5.98)
    assert t["changeBps"] == 1.0
    t = cb.build_tier("HY", "x", [["2026-12-01", 7.0], ["2026-12-02", 6.8]], [["2026-12-02", 2.9]])
    assert t["changeBps"] == -20.0 and t["oasBps"] == 290.0 and t["treasuryYield"] == 3.9


def test_yield_oas_alignment_and_missing_oas():
    y = [["2026-12-01", 6.0], ["2026-12-02", 6.1], ["2026-12-03", 6.2]]
    o = [["2026-12-02", 1.0]]  # OAS lags a day: pair at the latest common date
    t = cb.build_tier("A", "A", y, o)
    assert t["yield"] == 6.1 and t["oasBps"] == 100.0 and t["treasuryYield"] == 5.1 and t["asOf"] == "2026-12-02"
    t = cb.build_tier("A", "A", y, None)  # OAS series down: yield still shown, derived fields null
    assert t["yield"] == 6.2 and t["oasBps"] is None and t["treasuryYield"] is None
    t = cb.build_tier("A", "A", None, o)
    assert t["yield"] is None and t["spark"] == []


def test_spark_capped_at_60():
    y = [[f"2026-{1 + i // 28:02d}-{1 + i % 28:02d}", 5.0 + i / 100] for i in range(80)]
    t = cb.build_tier("IG", "x", y, None)
    assert len(t["spark"]) == 60 and t["spark"][-1] == round(5.79, 3)


# ---------------------------------------------------------------- route (mocked upstreams)
SERIES = {
    "BAMLC0A0CMEY": 5.99, "BAMLC0A0CM": 0.93, "BAMLC0A1CAAAEY": 4.9, "BAMLC0A1CAAA": 0.4, "BAMLC0A2CAAEY": 5.1, "BAMLC0A2CAA": 0.5,
    "BAMLC0A3CAEY": 5.4, "BAMLC0A3CA": 0.7, "BAMLC0A4CBBBEY": 6.0, "BAMLC0A4CBBB": 1.1, "BAMLH0A0HYM2EY": 7.2, "BAMLH0A0HYM2": 2.9,
}


def quote(sym: str, price=100.0) -> dict:
    return {"symbol": sym, "name": sym, "price": price, "change": 0.5, "changePct": 0.5}


@pytest.fixture
def mocks(monkeypatch):
    state = {"fred_fail": set(), "fred_all": False, "yahoo_fail": False, "finra": {"status": "blocked", "detail": "HTTP 401"}, "calls": 0}

    async def fred(sid, sem=None):
        state["calls"] += 1
        if state["fred_all"] or sid in state["fred_fail"]:
            raise UpstreamError(f"FRED {sid}: boom")
        v = SERIES[sid]
        return [["2026-12-02", v - 0.01], ["2026-12-03", v]]

    async def quotes(symbols):
        if state["yahoo_fail"]:
            raise UpstreamError("yahoo down")
        return [quote(s) for s in symbols]

    async def spark(symbols):
        return {s: [1.0, 2.0] for s in symbols}, False

    async def finra():
        return state["finra"]

    monkeypatch.setattr(bonds, "fetch_fred_series", fred)
    monkeypatch.setattr(yahoo, "quotes", quotes)
    monkeypatch.setattr(services, "get_spark", spark)
    monkeypatch.setattr(cb, "probe_finra", finra)
    return state


def test_corporate_route_happy_path(client, mocks):
    d = client.get("/api/bonds/corporate").json()
    assert d["asOf"] == "2026-12-03" and d["issuers"] == [] and d["stale"] is False
    assert [t["id"] for t in d["tiers"]] == ["IG", "AAA", "AA", "A", "BBB", "HY"]
    ig, hy = d["tiers"][0], d["tiers"][-1]
    assert ig == {"id": "IG", "name": "Investment Grade", "yield": 5.99, "oasBps": 93.0, "treasuryYield": 5.06,
                  "changeBps": 1.0, "spark": [5.98, 5.99]}
    assert hy["oasBps"] == 290.0 and "asOf" not in hy
    assert [e["symbol"] for e in d["etfs"]] == ["LQD", "VCIT", "HYG", "JNK"]
    assert d["etfs"][0]["spark"] == [1.0, 2.0] and "yield" not in d["etfs"][0]
    by = {s["name"]: s for s in d["sources"]}
    assert by["FRED ICE BofA indices"]["status"] == "ok" and by["Yahoo Finance ETFs"]["status"] == "ok"
    assert by["FINRA TRACE"]["status"] == "blocked"
    assert all(s["status"] in ("ok", "blocked", "error", "skipped") for s in d["sources"])


def test_partial_fred_failure(client, mocks):
    mocks["fred_fail"] = {"BAMLC0A3CA", "BAMLH0A0HYM2EY"}
    d = client.get("/api/bonds/corporate").json()
    tiers = {t["id"]: t for t in d["tiers"]}
    assert tiers["A"]["yield"] == 5.4 and tiers["A"]["oasBps"] is None  # OAS missing -> yield kept
    assert tiers["HY"]["yield"] is None and tiers["HY"]["spark"] == []
    assert tiers["IG"]["oasBps"] == 93.0
    assert d["stale"] is True
    fred = next(s for s in d["sources"] if s["name"].startswith("FRED"))
    assert fred["status"] == "ok" and "2 of 12" in fred["detail"]


def test_yahoo_down_keeps_tiers(client, mocks):
    mocks["yahoo_fail"] = True
    d = client.get("/api/bonds/corporate").json()
    assert d["etfs"] == [] and d["tiers"][0]["yield"] == 5.99 and d["stale"] is True
    assert next(s for s in d["sources"] if s["name"].startswith("Yahoo"))["status"] == "error"


def test_all_down_no_cache_is_503(client, mocks):
    mocks["fred_all"] = True
    mocks["yahoo_fail"] = True
    r = client.get("/api/bonds/corporate")
    assert r.status_code == 503 and r.json()["error"] == "upstream_unavailable"


def test_all_down_serves_stale_cache(client, mocks):
    assert client.get("/api/bonds/corporate").json()["stale"] is False
    mocks["fred_all"] = True
    mocks["yahoo_fail"] = True
    d = client.get("/api/bonds/corporate?refresh=1").json()
    assert d["stale"] is True and d["tiers"][0]["yield"] == 5.99 and len(d["etfs"]) == 4


def test_second_call_is_cached(client, mocks):
    client.get("/api/bonds/corporate")
    n = mocks["calls"]
    client.get("/api/bonds/corporate")
    assert mocks["calls"] == n and n == 12
    ttl = get_db().query("SELECT ttl FROM cache WHERE key='fredc:BAMLC0A0CM'")[0]["ttl"]
    assert ttl == 6 * 3600


# ---------------------------------------------------------------- FINRA probe status mapping
@pytest.mark.parametrize("code,status", [(401, "blocked"), (403, "blocked"), (200, "skipped"), (500, "error")])
async def test_probe_finra_status(monkeypatch, code, status):
    real = httpx.AsyncClient
    monkeypatch.setattr(cb.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(lambda r: httpx.Response(code, json={})), **kw))
    r = await cb.probe_finra()
    assert r["status"] == status and r["detail"]


async def test_probe_finra_network_error(monkeypatch):
    def boom(request):
        raise httpx.ConnectError("no route")

    real = httpx.AsyncClient
    monkeypatch.setattr(cb.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(boom), **kw))
    assert (await cb.probe_finra())["status"] == "error"


# ---------------------------------------------------------------- live
@pytest.mark.live
async def test_live_fred_tiers_sane():
    tiers, _stale, failed = await cb.fetch_tiers(force=True)
    assert not failed
    t = {x["id"]: x for x in tiers}
    assert 3.5 < t["IG"]["yield"] < 9 and 40 < t["IG"]["oasBps"] < 250
    assert 150 < t["HY"]["oasBps"] < 800
    assert t["IG"]["oasBps"] < t["BBB"]["oasBps"] < t["HY"]["oasBps"]
    assert t["AAA"]["oasBps"] < t["AA"]["oasBps"] < t["A"]["oasBps"] < t["BBB"]["oasBps"]
    assert len(t["IG"]["spark"]) > 30
