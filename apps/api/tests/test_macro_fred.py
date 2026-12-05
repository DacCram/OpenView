"""FRED macro: CSV parsing, YoY, NFP diff, BoE parsing, spread stats, routes (mocked HTTP)."""
from __future__ import annotations

from datetime import date, datetime, timezone

import pytest

from openview.providers import fred_macro as fm

D = date


def monthly(start_year: int, values: list[float]) -> fm.Series:
    out, y, m = [], start_year, 1
    for v in values:
        out.append((D(y, m, 1), v))
        m += 1
        if m == 13:
            y, m = y + 1, 1
    return out


def test_parse_fred_csv_skips_missing_and_rejects_html():
    s = fm.parse_fred_csv("observation_date,X\n2026-01-01,1.5\n2026-02-01,.\n2026-03-01,\n2026-04-01,2\n")
    assert s == [(D(2026, 1, 1), 1.5), (D(2026, 4, 1), 2.0)]
    assert fm.parse_fred_csv("DATE,X\n2020-01-01,3\n") == [(D(2020, 1, 1), 3.0)]  # legacy header
    with pytest.raises(Exception):
        fm.parse_fred_csv("<!DOCTYPE html><html></html>")


def test_parse_boe_csv_and_monthly_last():
    s = fm.parse_boe_csv("DATE,IUDBEDR\r\n30 Oct 2026,4.25\r\n05 Nov 2026,4\r\n03 Dec 2026,4\r\n")
    assert s[0] == (D(2026, 10, 30), 4.25)
    assert fm.monthly_last(s) == [(D(2026, 10, 1), 4.25), (D(2026, 11, 1), 4.0), (D(2026, 12, 1), 4.0)]
    with pytest.raises(Exception):
        fm.parse_boe_csv("<HTML>Access Denied</HTML>")


def test_yoy_and_diffs():
    s = monthly(2025, [100.0] * 12 + [103.0, 104.0])
    y = fm.yoy(s)
    assert [(d.isoformat(), round(v, 2)) for d, v in y] == [("2026-01-01", 3.0), ("2026-02-01", 4.0)]
    assert [round(v, 1) for _, v in fm.diffs(monthly(2026, [159215, 159209, 159300]))] == [-6.0, 91.0]


def test_build_indicator_shape_and_36_point_cap():
    s = monthly(2020, [float(i) for i in range(60)])
    ind = fm.build_indicator("nfp", "x", "k", "PAYEMS", s)
    assert len(ind["series"]) == 36 and ind["value"] == 59.0 and ind["prev"] == 58.0 and ind["change"] == 1.0
    assert ind["date"] == "2024-12-01" and ind["series"][-1]["t"] == int(datetime(2024, 12, 1, tzinfo=timezone.utc).timestamp())


def test_spread_stats_percentile():
    st = fm.spread_stats([100.0, 90.0, 80.0, 95.0])
    assert st == {"current": 95.0, "avg": 91.2, "min": 80.0, "max": 100.0, "percentile": 75.0}
    assert fm.spread_stats([])["current"] is None


def test_spreads_from_raw_range_filter():
    now = datetime(2026, 12, 4, tzinfo=timezone.utc).timestamp()
    old, recent = now - 800 * 86400, now - 10 * 86400
    raw = {"ig": [[old, 150.0], [recent, 95.0]], "hy": [[old, 500.0], [recent, 348.0]]}
    one = fm.spreads_from_raw(raw, "1y", now)
    assert [len(s["points"]) for s in one["series"]] == [1, 1] and one["stats"]["ig"]["current"] == 95.0
    five = fm.spreads_from_raw(raw, "5y", now)
    assert [len(s["points"]) for s in five["series"]] == [2, 2] and five["stats"]["hy"]["max"] == 500.0
    assert five["stats"]["ig"]["percentile"] == 50.0 and five["coverageFrom"]


@pytest.fixture
def fred(monkeypatch):
    cpi = monthly(2025, [300.0 + i for i in range(24)])
    data = {
        "CPIAUCSL": cpi, "CPILFESL": cpi, "UNRATE": monthly(2025, [4.0] * 22 + [4.1, 4.0]),
        "PAYEMS": monthly(2025, [159000.0 + i * 10 for i in range(24)]),
        "FEDFUNDS": monthly(2025, [4.0] * 22 + [3.88]),
        "DFF": [(D(2026, 12, 1), 3.9), (D(2026, 12, 2), 3.7)],
        "BAMLC0A0CM": [(D(2026, 11, 1) , 0.9), (D(2026, 12, 3), 0.93)],
        "BAMLH0A0HYM2": [(D(2026, 11, 1), 3.4), (D(2026, 12, 3), 3.48)],
    }

    async def fetch_fred(sid):
        if sid not in data:
            raise fm.UpstreamError("nope")
        return data[sid]

    async def boe():
        return [(D(2026, 11, 28), 4.0), (D(2026, 12, 3), 4.0)]

    monkeypatch.setattr(fm, "fetch_fred", fetch_fred)
    monkeypatch.setattr(fm, "fetch_boe_bank_rate", boe)
    return data


def test_macro_route(client, fred):
    j = client.get("/api/macro").json()
    inds = {i["key"]: i for i in j["indicators"]}
    assert list(inds) == ["cpi_yoy", "core_cpi_yoy", "unemployment", "nfp", "fed_funds", "uk_bank_rate"]
    assert inds["cpi_yoy"]["unit"] == "%" and inds["cpi_yoy"]["value"] == pytest.approx((323 / 311 - 1) * 100, abs=1e-3)
    assert inds["nfp"]["unit"] == "k" and inds["nfp"]["value"] == 10.0
    assert inds["unemployment"]["prev"] == 4.1 and inds["unemployment"]["change"] == -0.1
    assert inds["fed_funds"]["date"] == "2026-12-02" and inds["fed_funds"]["value"] == pytest.approx(3.8)  # DFF month-to-date top-up
    assert inds["uk_bank_rate"]["value"] == 4.0 and inds["uk_bank_rate"]["seriesId"] == "IUDBEDR"
    assert j["spreads"]["stats"]["ig"]["current"] == 93.0 and j["spreads"]["stats"]["hy"]["current"] == 348.0
    assert j["source"] == "fred" and j["stale"] is False and "errors" not in j
    assert all(len(i["series"]) <= 36 for i in inds.values())


def test_macro_partial_failure_reports_errors(client, fred, monkeypatch):
    async def boe():
        raise fm.UpstreamError("Access Denied")

    monkeypatch.setattr(fm, "fetch_boe_bank_rate", boe)
    j = client.get("/api/macro").json()
    assert "uk_bank_rate" not in {i["key"] for i in j["indicators"]} and "uk_bank_rate" in j["errors"] and len(j["indicators"]) == 5


def test_macro_all_down_is_typed_error(client, monkeypatch):
    async def down(sid):
        raise fm.UpstreamError("down")

    monkeypatch.setattr(fm, "fetch_fred", down)
    monkeypatch.setattr(fm, "fetch_boe_bank_rate", lambda: down("x"))
    r = client.get("/api/macro")
    assert r.status_code == 503 and r.json()["error"] == "upstream_unavailable"


def test_spreads_route_and_validation(client, fred):
    j = client.get("/api/macro/spreads?range=5y").json()
    assert [s["key"] for s in j["series"]] == ["ig", "hy"] and j["series"][0]["seriesId"] == "BAMLC0A0CM"
    assert j["series"][0]["points"][-1]["bps"] == 93.0 and j["source"] == "fred" and j["range"] == "5y"
    assert client.get("/api/macro/spreads?range=2y").status_code == 422


async def test_fetch_fred_sends_no_custom_user_agent(monkeypatch):
    seen = {}

    class R:
        status_code, text = 200, "observation_date,X\n2026-01-01,1\n"

    class C:
        def __init__(self, **kw):
            seen["kw"] = kw

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def get(self, url, params=None):
            return R()

    monkeypatch.setattr(fm.httpx, "AsyncClient", C)
    assert await fm.fetch_fred("X") == [(D(2026, 1, 1), 1.0)]
    assert "headers" not in seen["kw"]


async def test_warm_never_raises(monkeypatch):
    async def down(sid):
        raise RuntimeError("x")

    monkeypatch.setattr(fm, "fetch_fred", down)
    await fm.warm()
