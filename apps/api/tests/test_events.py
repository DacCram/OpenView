"""Events radar: macro calendar file integrity, selection windows, earnings mapping, route (mocked) and live smoke."""
import json
from datetime import date, datetime, timezone

import pytest

from openview.providers import events, yahoo
from tests.conftest import make_quote

T0 = int(datetime(2026, 12, 4, 14, 0, tzinfo=timezone.utc).timestamp())


def test_macro_file_integrity():
    raw = json.loads(events.MACRO_FILE.read_text(encoding="utf-8"))
    ev = raw["events"]
    assert len(ev) >= 30
    kinds = {e["kind"] for e in ev}
    assert {"FOMC", "CPI", "NFP", "BoE"} <= kinds
    for e in ev:
        assert set(e) >= {"date", "title", "region", "kind", "source"}
        date.fromisoformat(e["date"])
        assert e["region"] in ("US", "UK", "EU") and e["source"].startswith("https://")
        assert events.event_ts(e) is not None
    # known official dates
    have = {(e["kind"], e["date"]) for e in ev}
    assert ("FOMC", "2026-12-09") in have and ("CPI", "2026-12-10") in have and ("BoE", "2026-12-17") in have and ("NFP", "2027-01-08") in have
    assert all(e["region"] == "UK" for e in ev if e["kind"] == "BoE")


def test_event_ts_with_and_without_time():
    # 08:30 America/New_York in December = 13:30 UTC
    assert events.event_ts({"date": "2026-12-10", "time": "08:30", "tz": "America/New_York"}) == int(datetime(2026, 12, 10, 13, 30, tzinfo=timezone.utc).timestamp())
    assert events.event_ts({"date": "2026-12-17"}) == int(datetime(2026, 12, 17, 12, tzinfo=timezone.utc).timestamp())
    assert events.event_ts({"date": "garbage"}) is None


def test_macro_events_window_and_order():
    out = events.macro_events(T0)
    assert out and all(isinstance(e["date"], int) for e in out)
    assert [e["date"] for e in out] == sorted(e["date"] for e in out)
    assert max(e["date"] for e in out) <= T0 + 90 * 86400
    # today's 08:30 NFP print (already out at T0=14:00 UTC) stays visible for the whole UTC day; yesterday's would not
    assert any(e["kind"] == "NFP" and datetime.fromtimestamp(e["date"], timezone.utc).date() == date(2026, 12, 4) for e in out)
    assert set(out[0]) == {"date", "title", "region", "kind", "source"}
    entries = [{"date": "2026-12-03", "title": "past", "region": "US", "kind": "X", "source": "s"},
               {"date": "2027-03-04", "title": "just in", "region": "US", "kind": "X", "source": "s"},
               {"date": "2027-03-06", "title": "too far", "region": "US", "kind": "X", "source": "s"}]
    assert [e["title"] for e in events.macro_events(T0, entries=entries)] == ["just in"]


def test_asset_class():
    ac = events.asset_class
    assert [ac("AAPL"), ac("BRK-B"), ac("^GSPC"), ac("GC=F"), ac("EURUSD=X"), ac("BTC-USD"), ac("VOD.L")] == [
        "equity", "equity", "index", "future", "fx", "crypto", "equity"]


def test_earnings_time_of_day_and_pick_next():
    assert yahoo.earnings_time_of_day(16, 0) == "amc" and yahoo.earnings_time_of_day(8, 30) == "bmo" and yahoo.earnings_time_of_day(0, 0) is None
    rows = [{"ts": T0 - 86400, "time": "amc", "epsEstimate": 1.0}, {"ts": T0 + 3 * 86400, "time": "bmo", "epsEstimate": 2.0},
            {"ts": T0 + 90 * 86400, "time": None, "epsEstimate": None}]
    n = events.pick_next(rows, T0)
    assert n == {"date": T0 + 3 * 86400, "time": "bmo", "epsEstimate": 2.0, "daysUntil": 3}
    assert events.pick_next([], T0) is None and events.pick_next(rows[:1], T0) is None


@pytest.fixture
def earn(monkeypatch):
    t = events.now()
    data = {"NVDA": [{"ts": t + 10 * 86400, "time": "amc", "epsEstimate": 2.9}],
            "AAPL": [{"ts": t + 5 * 86400, "time": "amc", "epsEstimate": 2.0}],
            "MSFT": [{"ts": t + 70 * 86400, "time": None, "epsEstimate": None}],  # beyond 60 days
            "SPY": []}
    calls = []

    async def earnings(symbol):
        calls.append(symbol)
        if symbol == "FAIL":
            raise RuntimeError("down")
        return data[symbol]

    async def quotes(symbols):
        return [make_quote(s) | {"name": f"{s} Inc"} for s in symbols]

    monkeypatch.setattr(yahoo, "earnings", earnings)
    monkeypatch.setattr(yahoo, "quotes", quotes)
    monkeypatch.setattr(events, "_dividend_sync", lambda symbol: {})  # v4 dividends: no network in unit tests
    return calls


def test_events_route(client, earn):
    j = client.get("/api/events?symbols=nvda,AAPL,MSFT,SPY,BTC-USD,^GSPC").json()
    assert [e["symbol"] for e in j["earnings"]] == ["AAPL", "NVDA"]  # sorted by date; >60d, empty and non-equities dropped
    a = j["earnings"][0]
    assert set(a) == {"symbol", "name", "date", "time", "epsEstimate"} and a["name"] == "AAPL Inc" and a["time"] == "amc" and a["epsEstimate"] == 2.0
    assert isinstance(a["date"], int) and j["stale"] is False and j["macro"]
    assert set(earn) == {"NVDA", "AAPL", "MSFT", "SPY"}  # crypto/index never looked up
    earn.clear()
    client.get("/api/events?symbols=NVDA,AAPL")
    assert earn == []  # cached 12h


def test_events_route_failure_and_validation(client, earn):
    j = client.get("/api/events?symbols=NVDA,FAIL").json()
    assert [e["symbol"] for e in j["earnings"]] == ["NVDA"] and j["stale"] is True
    j = client.get("/api/events").json()
    assert j["earnings"] == [] and j["macro"] and j["stale"] is False
    assert client.get("/api/events?symbols=a b").status_code == 400


# ---------------------------------------------------------------- live smoke tests (pytest -m live)
@pytest.mark.live
async def test_live_earnings_and_events():
    rows = await yahoo.earnings("NVDA")
    assert rows and all({"ts", "time", "epsEstimate"} <= set(r) for r in rows)
    ev, stale = await events.earnings_events(["NVDA", "AAPL", "MSFT"])
    assert isinstance(stale, bool) and all(e["symbol"] in ("NVDA", "AAPL", "MSFT") and e["date"] > events.now() - 86400 for e in ev)
    assert events.macro_events()
