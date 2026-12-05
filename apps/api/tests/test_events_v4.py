"""Events v4: ex-dividend radar + verified ECB meeting dates."""
import json
from datetime import date, datetime, timezone

import pytest

from openview.providers import events, yahoo
from tests.conftest import make_quote

T0 = int(datetime(2026, 12, 4, 14, 0, tzinfo=timezone.utc).timestamp())


def test_ecb_dates_in_calendar_file():
    ev = [e for e in json.loads(events.MACRO_FILE.read_text(encoding="utf-8"))["events"] if e["kind"] == "ECB"]
    dates = {e["date"] for e in ev}
    # official ecb.europa.eu Governing Council schedule (monetary policy decision days)
    assert {"2026-12-17", "2027-02-04", "2027-03-18", "2027-04-29", "2027-06-10", "2027-07-22", "2027-09-09", "2027-10-28", "2027-12-16"} <= dates
    assert all(e["region"] == "EU" and e["source"].startswith("https://www.ecb.europa.eu/") for e in ev)
    assert all(date.fromisoformat(e["date"]).weekday() == 3 for e in ev)  # all Thursdays
    out = [e for e in events.macro_events(T0) if e["kind"] == "ECB"]
    assert [datetime.fromtimestamp(e["date"], timezone.utc).date().isoformat() for e in out] == ["2026-12-17", "2027-02-04"]


def test_to_unix_variants():
    assert events._to_unix(date(2026, 12, 11)) == int(datetime(2026, 12, 11, 12, tzinfo=timezone.utc).timestamp())
    assert events._to_unix(1794441600) == 1794441600 and events._to_unix(None) is None and events._to_unix(0) is None


@pytest.fixture
def divs(monkeypatch):
    t = events.now()
    data = {"AAPL": {"exDate": t + 5 * 86400, "payDate": t + 9 * 86400, "amount": 0.27},
            "KO": {"exDate": t + 120 * 86400, "payDate": None, "amount": 0.5},  # beyond 90 days
            "TSLA": {},  # pays nothing
            "OLD": {"exDate": t - 10 * 86400, "payDate": None, "amount": 1.0},
            "MSFT": {"exDate": t + 2 * 86400, "payDate": None, "amount": None}}

    def sync(symbol):
        if symbol == "FAIL":
            raise RuntimeError("down")
        return data[symbol]

    async def earnings(symbol):
        return []

    async def quotes(symbols):
        return [make_quote(s) | {"name": f"{s} Inc"} for s in symbols]

    monkeypatch.setattr(events, "_dividend_sync", sync)
    monkeypatch.setattr(yahoo, "earnings", earnings)
    monkeypatch.setattr(yahoo, "quotes", quotes)
    return data


def test_events_route_dividends(client, divs):
    j = client.get("/api/events?symbols=aapl,KO,TSLA,OLD,MSFT,BTC-USD,^GSPC").json()
    assert [d["symbol"] for d in j["dividends"]] == ["MSFT", "AAPL"]  # sorted by ex-date; >90d, none, past, non-equity dropped
    a = j["dividends"][1]
    assert set(a) == {"symbol", "name", "exDate", "payDate", "amount"} and a["name"] == "AAPL Inc" and a["amount"] == 0.27
    assert isinstance(a["exDate"], int) and isinstance(a["payDate"], int)
    assert j["dividends"][0]["amount"] is None and j["dividends"][0]["payDate"] is None  # never fabricated
    assert j["stale"] is False and "earnings" in j and j["macro"]


def test_events_route_dividend_failure_marks_stale(client, divs, monkeypatch):
    divs["FAIL"] = {}
    j = client.get("/api/events?symbols=AAPL,FAIL").json()
    assert [d["symbol"] for d in j["dividends"]] == ["AAPL"] and j["stale"] is True
    assert client.get("/api/events").json()["dividends"] == []
